use serde::Serialize;

#[derive(Clone, Serialize)]
pub(crate) struct OutputTarget { id: String, title: String, x: i32, y: i32 }

#[cfg(windows)]
mod native {
    use super::OutputTarget;
    use std::{collections::HashMap, sync::{Mutex, OnceLock}, time::{SystemTime, UNIX_EPOCH}};
    use windows::Win32::{Foundation::{HWND, POINT, RECT}, Graphics::Gdi::{ClientToScreen, ScreenToClient}, UI::{Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, MOUSEINPUT, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, VIRTUAL_KEY, VK_SHIFT, VK_RETURN, GetAsyncKeyState}, WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId, GetGUIThreadInfo, GUITHREADINFO, IsWindow, SetForegroundWindow, GetCursorPos, SetCursorPos, GetClientRect, WindowFromPoint, GetAncestor, GA_ROOT}}};

    #[derive(Clone)]
    struct Target { window: isize, focus: isize, process: u32, title: String, x: i32, y: i32, width: i32, height: i32 }
    struct Session { target: Target, content: String, started: bool, failed: bool }
    #[derive(Default)]
    struct State { target: Option<(String, Target)>, sessions: HashMap<String, Session> }
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    fn state() -> &'static Mutex<State> { STATE.get_or_init(Default::default) }
    fn id() -> String { SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos().to_string() }
    fn focus(window: HWND) -> Result<isize, String> {
        let mut info = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        unsafe { GetGUIThreadInfo(GetWindowThreadProcessId(window, None), &mut info) }.map_err(|e| e.to_string())?;
        if info.hwndFocus.0.is_null() { return Err("입력 칸을 클릭한 후 다시 지정하세요.".into()); }
        Ok(info.hwndFocus.0 as isize)
    }
    fn title(window: HWND) -> String {
        let mut text = [0u16; 512];
        let len = unsafe { GetWindowTextW(window, &mut text) };
        String::from_utf16_lossy(&text[..len.max(0) as usize])
    }
    pub(super) fn capture() -> Result<OutputTarget, String> {
        let window = unsafe { GetForegroundWindow() };
        let mut process = 0;
        unsafe { GetWindowThreadProcessId(window, Some(&mut process)); }
        if process == 0 || process == std::process::id() { return Err("외부 앱의 입력 칸을 클릭한 후 다시 지정하세요.".into()); }
        let title = title(window);
        let mut point = POINT::default();
        let mut rect = RECT::default();
        unsafe {
            GetCursorPos(&mut point).map_err(|e| e.to_string())?;
            if !ScreenToClient(window, &mut point).as_bool() { return Err("입력 지점의 위치를 확인할 수 없습니다.".into()); }
            GetClientRect(window, &mut rect).map_err(|e| e.to_string())?;
        }
        if !super::point_inside(point.x, point.y, rect.right, rect.bottom) { return Err("문서의 입력 지점을 클릭하고 마우스를 그대로 두세요.".into()); }
        let target = Target { window: window.0 as isize, focus: focus(window)?, process, title: title.clone(), x: point.x, y: point.y, width: rect.right, height: rect.bottom };
        let id = id();
        let mut state = state().lock().map_err(|e| e.to_string())?;
        if !state.sessions.is_empty() { return Err("외부 전송 종료 후 위치를 지정하세요.".into()); }
        state.target = Some((id.clone(), target));
        Ok(OutputTarget { id, title, x: point.x, y: point.y })
    }
    pub(super) fn begin(target_id: &str) -> Result<String, String> {
        let mut state = state().lock().map_err(|e| e.to_string())?;
        if !state.sessions.is_empty() { return Err("다른 외부 전송이 진행 중입니다.".into()); }
        let target = state.target.as_ref().filter(|(id, _)| id == target_id).ok_or("외부 입력 위치를 다시 지정하세요.")?.1.clone();
        state.target = None;
        let id = id();
        state.sessions.insert(id.clone(), Session { target, content: String::new(), started: false, failed: false });
        Ok(id)
    }
    pub(super) fn write(id: &str, content: &str) -> Result<(), String> {
        let mut state = state().lock().map_err(|e| e.to_string())?;
        let session = state.sessions.get_mut(id).ok_or("외부 전송이 종료되었습니다.")?;
        if session.failed { return Err("외부 입력이 중단되었습니다. 입력 위치를 확인하고 다시 보내세요.".into()); }
        let result = (|| {
            let delta = super::suffix(&session.content, content)?;
            if delta.is_empty() { return Ok(()); }
            let folder = dirs::data_local_dir().ok_or("앱 데이터 폴더를 찾을 수 없습니다.")?.join("lemonade_server").join("external-output");
            std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
            // Keep the previous snapshot until the new one is fully written.
            let pending = folder.join(format!("{id}.pending.json"));
            std::fs::write(&pending, serde_json::to_vec(&serde_json::json!({ "target": session.target.title, "content": content })).map_err(|e| e.to_string())?).map_err(|e| format!("내부 저장 실패: {e}"))?;
            std::fs::rename(&pending, folder.join(format!("{id}.json"))).map_err(|e| format!("내부 저장 실패: {e}"))?;
            let window = HWND(session.target.window as *mut _);
            let mut process = 0;
            unsafe { GetWindowThreadProcessId(window, Some(&mut process)); }
            if !unsafe { IsWindow(Some(window)) }.as_bool() || process != session.target.process { return Err("대상 창이 닫혔습니다. 외부 입력 위치를 다시 지정하세요.".into()); }
            if !session.started {
                let mut rect = RECT::default();
                unsafe { GetClientRect(window, &mut rect) }.map_err(|e| e.to_string())?;
                if title(window) != session.target.title || rect.right != session.target.width || rect.bottom != session.target.height {
                    return Err("지정한 문서 또는 창 크기가 바뀌었습니다. P1 입력 지점을 다시 지정하세요.".into());
                }
                if !unsafe { SetForegroundWindow(window) }.as_bool() { return Err("대상 창을 활성화할 수 없습니다. 직접 클릭한 후 다시 보내세요.".into()); }
                std::thread::sleep(std::time::Duration::from_millis(120));
                if unsafe { GetForegroundWindow() } != window { return Err("대상 창을 활성화할 수 없습니다. P1을 다시 지정하세요.".into()); }
                if [0x01, 0x02, 0x10, 0x11, 0x12, 0x5B, 0x5C].iter().any(|key| unsafe { GetAsyncKeyState(*key) } < 0) { return Err("마우스 버튼과 보조 키를 놓고 P1을 다시 지정하세요.".into()); }
                let mut point = POINT { x: session.target.x, y: session.target.y };
                unsafe {
                    if !ClientToScreen(window, &mut point).as_bool() { return Err("P1 입력 지점을 복원할 수 없습니다.".into()); }
                    if GetAncestor(WindowFromPoint(point), GA_ROOT) != window { return Err("P1이 다른 창에 가려져 있습니다. 대상 문서를 확인하고 다시 지정하세요.".into()); }
                    SetCursorPos(point.x, point.y).map_err(|e| e.to_string())?;
                }
                let clicks: Vec<INPUT> = [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP].into_iter().map(|flags| INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dwFlags: flags, ..Default::default() } } }).collect();
                if unsafe { SendInput(&clicks, std::mem::size_of::<INPUT>() as i32) } != 2 { return Err("P1 입력 지점을 클릭할 수 없습니다.".into()); }
                std::thread::sleep(std::time::Duration::from_millis(100));
                session.started = true;
            }
            for character in delta.replace('\t', "    ").chars().filter(|c| *c != '\r') {
                if unsafe { GetForegroundWindow() } != window || focus(window)? != session.target.focus { return Err("입력 창 또는 커서 대상이 변경되어 외부 전송을 중단했습니다.".into()); }
                if [0x10, 0x11, 0x12, 0x5B, 0x5C].iter().any(|key| unsafe { GetAsyncKeyState(*key) } < 0) { return Err("보조 키가 눌려 외부 전송을 중단했습니다. 키를 놓고 다시 보내세요.".into()); }
                let mut units = [0; 2];
                let mut inputs = Vec::new();
                if character == '\n' {
                    // VK_PACKET control characters are discarded by browser editors.
                    // Shift+Enter inserts a line break without the usual Enter-to-send action.
                    for (key, flags) in [(VK_SHIFT, Default::default()), (VK_RETURN, Default::default()), (VK_RETURN, KEYEVENTF_KEYUP), (VK_SHIFT, KEYEVENTF_KEYUP)] {
                        inputs.push(INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: key, dwFlags: flags, ..Default::default() } } });
                    }
                } else {
                    for unit in character.encode_utf16(&mut units) {
                        for flags in [KEYEVENTF_UNICODE, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP] {
                            inputs.push(INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0), wScan: *unit, dwFlags: flags, ..Default::default() } } });
                        }
                    }
                }
                if unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) } != inputs.len() as u32 { return Err("외부 입력이 차단되었습니다. 앱의 실행 권한과 입력 칸을 확인하세요.".into()); }
            }
            session.content = content.to_string();
            Ok(())
        })();
        if result.is_err() { session.failed = true; }
        result
    }
    pub(super) fn end(id: &str) { if let Ok(mut state) = state().lock() { state.sessions.remove(id); } }
}

fn suffix<'a>(previous: &str, content: &'a str) -> Result<&'a str, String> {
    if content.len() > 2 * 1024 * 1024 || content.chars().any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t') { return Err("외부 입력 내용이 너무 크거나 지원하지 않는 제어 문자가 있습니다.".into()); }
    content.strip_prefix(previous).ok_or_else(|| "답변 내용이 변경되어 외부 입력을 중단했습니다. 완성된 답변을 다시 보내세요.".into())
}

#[tauri::command]
pub(crate) async fn capture_external_output(window: tauri::WebviewWindow) -> Result<OutputTarget, String> {
    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
    #[cfg(windows)] {
        let result = native::capture();
        if result.is_ok() { let _ = window.set_focus(); }
        result
    }
    #[cfg(not(windows))] { let _ = window; Err("외부 입력은 Windows 데스크톱 앱에서 지원합니다.".into()) }
}
#[tauri::command]
pub(crate) fn begin_external_output(target_id: String) -> Result<String, String> {
    #[cfg(windows)] { native::begin(&target_id) }
    #[cfg(not(windows))] { let _ = target_id; Err("Windows 전용 기능입니다.".into()) }
}
#[tauri::command]
pub(crate) async fn write_external_output(id: String, content: String) -> Result<(), String> {
    #[cfg(windows)] { tauri::async_runtime::spawn_blocking(move || native::write(&id, &content)).await.map_err(|e| e.to_string())? }
    #[cfg(not(windows))] { let _ = (id, content); Err("Windows 전용 기능입니다.".into()) }
}
#[tauri::command]
pub(crate) fn end_external_output(id: String) {
    #[cfg(windows)] native::end(&id);
    #[cfg(not(windows))] let _ = id;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn append_only_unicode_and_revisions() {
        assert_eq!(suffix("한😀", "한😀글\n둘\t셋").unwrap(), "글\n둘\t셋");
        assert_eq!(suffix("완료", "완료").unwrap(), "");
        assert!(suffix("원문", "변경").is_err());
        assert!(suffix("", "\u{1b}").is_err());
        assert!(suffix("", &"x".repeat(2 * 1024 * 1024 + 1)).is_err());
    }
    #[test]
    fn input_point_must_be_inside_document_window() {
        assert!(point_inside(0, 0, 100, 80));
        assert!(point_inside(99, 79, 100, 80));
        assert!(!point_inside(-1, 10, 100, 80));
        assert!(!point_inside(100, 10, 100, 80));
        assert!(!point_inside(10, 80, 100, 80));
    }
}

fn point_inside(x: i32, y: i32, width: i32, height: i32) -> bool { x >= 0 && y >= 0 && x < width && y < height }
