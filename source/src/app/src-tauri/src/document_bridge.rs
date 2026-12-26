use serde_json::{json, Value};
use std::path::PathBuf;

#[cfg(windows)]
fn executable() -> Result<PathBuf, String> {
    let current = std::env::current_exe().map_err(|e| e.to_string())?;
    let adjacent = current.parent().and_then(|path| path.parent()).ok_or("앱 설치 경로를 확인할 수 없습니다.")?.join("bridge/LemonadeBridge.exe");
    if adjacent.is_file() { return Ok(adjacent); }
    #[cfg(debug_assertions)] {
        let source = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../payload/bridge/LemonadeBridge.exe");
        if source.is_file() { return Ok(source); }
    }
    Err("문서 브릿지가 설치되지 않았습니다. 원본에서 앱을 다시 빌드·설치하세요.".into())
}

#[cfg(windows)]
fn request(request: Value) -> Result<Value, String> {
    use std::{io::{BufRead, BufReader, Read, Write}, process::{Command, Stdio}, os::windows::process::CommandExt, sync::{Mutex, OnceLock}};
    let action = request.get("action").and_then(Value::as_str).unwrap_or("");
    if !["status", "discover", "bindFile", "bind", "begin", "update", "finish", "pause", "resume", "cancel", "unbind", "inspect"].contains(&action) { return Err("지원하지 않는 브릿지 요청입니다.".into()); }
    let data = serde_json::to_vec(&request).map_err(|e| e.to_string())?;
    if data.len() > 8 * 1024 * 1024 { return Err("브릿지 요청이 너무 큽니다.".into()); }
    let executable = executable()?;
    static NAME: OnceLock<Mutex<Option<String>>> = OnceLock::new();
    let name = {
        let mut cached = NAME.get_or_init(|| Mutex::new(None)).lock().map_err(|e| e.to_string())?;
        if cached.is_none() {
            let output = Command::new(&executable).arg("--pipe-name").creation_flags(0x0800_0000).stdin(Stdio::null()).output().map_err(|e| e.to_string())?;
            let candidate = String::from_utf8(output.stdout).map_err(|e| e.to_string())?;
            if !output.status.success() || !candidate.starts_with("LemonadeDocumentBridge-") || candidate.len() > 256 || !candidate.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') { return Err("브릿지 연결 주소를 확인할 수 없습니다.".into()); }
            *cached = Some(candidate);
        }
        cached.as_ref().unwrap().clone()
    };
    let pipe_path = format!(r"\\.\pipe\{}", name);
    let mut pipe = None;
    for attempt in 0..60 {
        match std::fs::OpenOptions::new().read(true).write(true).open(&pipe_path) {
            Ok(value) => { pipe = Some(value); break; }
            Err(error) => {
                if attempt == 0 {
                    if executable.parent().unwrap().join(".maintenance").exists() { return Err("브릿지를 업데이트 중입니다. 잠시 후 다시 연결하세요.".into()); }
                    Command::new(&executable).arg("--broker").creation_flags(0x0800_0000).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
                }
                if attempt == 59 { return Err(format!("문서 브릿지 연결 실패: {error}")); }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    }
    let mut pipe = pipe.ok_or("브릿지 연결을 열 수 없습니다.")?;
    pipe.write_all(&data).and_then(|_| pipe.write_all(b"\n")).map_err(|e| e.to_string())?;
    let mut response = String::new();
    let mut reader = BufReader::new(pipe).take(8 * 1024 * 1024 + 1);
    reader.read_line(&mut response).map_err(|e| e.to_string())?;
    if response.len() > 8 * 1024 * 1024 { return Err("브릿지 응답이 너무 큽니다.".into()); }
    serde_json::from_str(&response).map_err(|e| format!("브릿지 응답을 읽을 수 없습니다: {e}"))
}

#[tauri::command]
pub(crate) async fn document_bridge_request(request: Value) -> Result<Value, String> {
    #[cfg(windows)] {
        tokio::time::timeout(std::time::Duration::from_secs(35), tauri::async_runtime::spawn_blocking(move || self::request(request)))
            .await.map_err(|_| "문서 브릿지 응답이 지연됩니다. 자동 재전송하지 않고 문서와 전송 기록을 확인하세요.".to_string())?
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))] { let _ = request; Ok(json!({"ok":false,"code":"unsupported","error":"문서 브릿지는 Windows 데스크톱 앱에서 지원합니다."})) }
}

#[tauri::command]
pub(crate) async fn document_bridge_select_txt() -> Result<Value, String> {
    let file = rfd::AsyncFileDialog::new().set_title("브릿지로 기록할 UTF-8 TXT 파일").add_filter("UTF-8 텍스트", &["txt"]).set_file_name("Lemonade-output.txt").save_file().await;
    let Some(file) = file else { return Ok(Value::Null); };
    let path = file.path().to_str().ok_or("파일 경로를 읽을 수 없습니다.")?.to_string();
    document_bridge_request(json!({"action":"bind","kind":"txt","path":path})).await
}

#[tauri::command]
pub(crate) async fn document_bridge_select_file() -> Result<Value, String> {
    let file = rfd::AsyncFileDialog::new().set_title("화면을 열지 않고 작성할 문서 파일")
        .add_filter("지원 문서", &["hwp", "hwpx", "docx", "txt"])
        .add_filter("한글", &["hwp", "hwpx"]).add_filter("Word", &["docx"]).add_filter("UTF-8 텍스트", &["txt"])
        .pick_file().await;
    let Some(file) = file else { return Ok(Value::Null); };
    let path = file.path().to_str().ok_or("파일 경로를 읽을 수 없습니다.")?.to_string();
    document_bridge_request(json!({"action":"bindFile","path":path})).await
}

#[tauri::command]
pub(crate) async fn document_bridge_open_extension() -> Result<(), String> {
    #[cfg(windows)] {
        use std::{process::Command, os::windows::process::CommandExt};
        let folder = executable()?.parent().ok_or("브릿지 경로를 확인할 수 없습니다.")?.join("browser-extension");
        if !folder.is_dir() { return Err("브라우저 확장 파일이 설치되지 않았습니다.".into()); }
        Command::new("explorer.exe").arg(folder).creation_flags(0x0800_0000).spawn().map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(windows))] { Err("Windows 데스크톱 앱에서 사용하세요.".into()) }
}
