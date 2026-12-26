use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::{Arc, Mutex},
};
use tauri::{ipc::Channel, State};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.killer.kill();
    }
}

#[derive(Default)]
pub(crate) struct Terminals(Arc<Mutex<HashMap<String, Session>>>);

impl Terminals {
    pub(crate) fn close_all(&self) {
        let sessions = self
            .0
            .lock()
            .ok()
            .map(|mut sessions| std::mem::take(&mut *sessions));
        drop(sessions);
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Output {
    Data { bytes: Vec<u8> },
    Exit,
    Error { message: String },
}

fn error(value: impl std::fmt::Display) -> String {
    value.to_string()
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 500),
        rows: rows.clamp(1, 200),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn spawn_shell(
    cwd: &std::path::Path,
    cols: u16,
    rows: u16,
) -> Result<(Session, Box<dyn Read + Send>, Box<dyn Child + Send + Sync>), String> {
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(error)?;
    #[cfg(windows)]
    let mut command = CommandBuilder::new("powershell.exe");
    #[cfg(windows)]
    command.args(["-NoLogo", "-NoProfile"]);
    #[cfg(not(windows))]
    let mut command =
        CommandBuilder::new(std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into()));
    command.cwd(cwd);
    command.env("TERM", "xterm-256color");
    let reader = pair.master.try_clone_reader().map_err(error)?;
    let writer = pair.master.take_writer().map_err(error)?;
    let child = pair.slave.spawn_command(command).map_err(error)?;
    let killer = child.clone_killer();
    drop(pair.slave);
    Ok((
        Session {
            master: pair.master,
            writer: Arc::new(Mutex::new(writer)),
            killer,
        },
        reader,
        child,
    ))
}

#[tauri::command]
pub(crate) async fn open_terminal(
    state: State<'_, Terminals>,
    projects: State<'_, crate::project::Projects>,
    id: String,
    project_id: Option<String>,
    cols: u16,
    rows: u16,
    output: Channel<Output>,
) -> Result<String, String> {
    let cwd = match project_id {
        Some(id) => crate::project::root(&projects, &id)?,
        None => dirs::home_dir().ok_or("사용자 홈 폴더를 찾을 수 없습니다.")?,
    };
    let sessions = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut map = sessions.lock().map_err(error)?;
        if map.contains_key(&id) || map.len() >= 8 {
            return Err("터미널은 최대 8개까지 열 수 있습니다.".into());
        }
        let (session, mut reader, mut child) = spawn_shell(&cwd, cols, rows)?;
        map.insert(id.clone(), session);
        drop(map);
        let waiting_sessions = sessions.clone();
        let waiting_id = id.clone();
        std::thread::spawn(move || {
            let _ = child.wait();
            let session = waiting_sessions
                .lock()
                .ok()
                .and_then(|mut map| map.remove(&waiting_id));
            drop(session);
        });
        std::thread::spawn(move || {
            let mut buffer = [0; 8192];
            let mut delivering = true;
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => {
                        if delivering
                            && output
                                .send(Output::Data {
                                    bytes: buffer[..count].to_vec(),
                                })
                                .is_err()
                        {
                            delivering = false;
                            let session = sessions.lock().ok().and_then(|mut map| map.remove(&id));
                            // ConPTY shutdown must run while this thread continues draining output.
                            std::thread::spawn(move || drop(session));
                        }
                    }
                    Err(e) => {
                        let _ = output.send(Output::Error {
                            message: e.to_string(),
                        });
                        break;
                    }
                }
            }
            // Drop the reader before closing ConPTY so its output pipe cannot block shutdown.
            drop(reader);
            let session = sessions.lock().ok().and_then(|mut map| map.remove(&id));
            drop(session);
            let _ = output.send(Output::Exit);
        });
        Ok(cwd.display().to_string())
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub(crate) async fn write_terminal(
    state: State<'_, Terminals>,
    id: String,
    data: String,
) -> Result<(), String> {
    if data.len() > 1024 * 1024 {
        return Err("입력은 한 번에 1MB까지 보낼 수 있습니다.".into());
    }
    let writer = state
        .0
        .lock()
        .map_err(error)?
        .get(&id)
        .ok_or("종료된 터미널입니다.")?
        .writer
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut writer = writer.lock().map_err(error)?;
        writer.write_all(data.as_bytes()).map_err(error)?;
        writer.flush().map_err(error)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub(crate) fn resize_terminal(
    state: State<'_, Terminals>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state
        .0
        .lock()
        .map_err(error)?
        .get(&id)
        .ok_or("종료된 터미널입니다.")?
        .master
        .resize(size(cols, rows))
        .map_err(error)
}

#[tauri::command]
pub(crate) async fn close_terminal(state: State<'_, Terminals>, id: String) -> Result<(), String> {
    let session = state.0.lock().map_err(error)?.remove(&id);
    tauri::async_runtime::spawn_blocking(move || drop(session))
        .await
        .map_err(error)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{
        sync::mpsc,
        time::{Duration, Instant},
    };

    #[test]
    fn powershell_pty_supports_working_directory_unicode_resize_and_exit() {
        let cwd = std::env::temp_dir().join(format!("jena terminal 한글 {}", std::process::id()));
        std::fs::create_dir_all(&cwd).unwrap();
        let (session, mut reader, mut child) = spawn_shell(&cwd, 80, 24).unwrap();
        let (send, receive) = mpsc::channel();
        let reading = std::thread::spawn(move || {
            let mut buffer = [0; 8192];
            while let Ok(count) = reader.read(&mut buffer) {
                if count == 0 || send.send(buffer[..count].to_vec()).is_err() {
                    break;
                }
            }
        });
        session.master.resize(size(120, 32)).unwrap();
        session.writer.lock().unwrap().write_all("[Console]::WriteLine(('TER'+'MINAL_OK 한글')); [Console]::WriteLine((Get-Location).Path); exit\r".as_bytes()).unwrap();
        session.writer.lock().unwrap().flush().unwrap();
        let writer = session.writer.clone();
        let waiting = std::thread::spawn(move || {
            let status = child.wait().unwrap();
            drop(session);
            status
        });
        let deadline = Instant::now() + Duration::from_secs(20);
        let mut bytes = Vec::new();
        while Instant::now() < deadline {
            match receive.recv_timeout(Duration::from_millis(200)) {
                Ok(chunk) => {
                    if chunk.windows(4).any(|part| part == b"\x1b[6n") {
                        let _ = writer.lock().unwrap().write_all(b"\x1b[1;1R");
                    }
                    bytes.extend(chunk);
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(_) => {}
            }
        }
        let output = String::from_utf8_lossy(&bytes);
        assert!(output.contains("TERMINAL_OK 한글"), "{output}");
        assert!(output.contains(cwd.to_str().unwrap()), "{output}");
        assert!(
            waiting.is_finished(),
            "shell did not exit or ConPTY did not close"
        );
        assert!(waiting.join().unwrap().success());
        reading.join().unwrap();
        std::fs::remove_dir(&cwd).unwrap();
    }
}
