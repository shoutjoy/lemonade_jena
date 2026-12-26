#[tauri::command]
pub(crate) async fn convert_hancom_document(content: String, format: String) -> Result<Vec<u8>, String> {
    if content.len() > 5 * 1024 * 1024 || !["HWP", "HWPX"].contains(&format.as_str()) {
        return Err("HWP/HWPX 문서는 5MB 이하 텍스트로 생성하세요.".into());
    }
    #[cfg(not(windows))]
    {
        Err("HWP/HWPX 변환은 한컴오피스가 설치된 Windows에서 지원합니다.".into())
    }
    #[cfg(windows)]
    {
        static CONVERSION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _conversion = CONVERSION.lock().await;
        use std::{fs, sync::atomic::{AtomicU64, Ordering}, time::Duration};
        static NEXT: AtomicU64 = AtomicU64::new(1);
        struct Temp(std::path::PathBuf);
        impl Drop for Temp {
            fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
        }
        let directory = std::env::temp_dir().join(format!("lemonade-document-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir(&directory).map_err(|e| e.to_string())?;
        let temp = Temp(directory);
        let input = temp.0.join("input.txt");
        let output = temp.0.join(format!("document.{}", format.to_lowercase()));
        fs::write(&input, content).map_err(|e| e.to_string())?;
        let mut process = tokio::process::Command::new("powershell.exe");
        process.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-Command", include_str!("hancom-export.ps1")])
            .env("LEMONADE_DOCUMENT_INPUT", input)
            .env("LEMONADE_DOCUMENT_OUTPUT", &output)
            .env("LEMONADE_DOCUMENT_FORMAT", &format)
            .stdin(std::process::Stdio::null()).kill_on_drop(true).creation_flags(0x08000000);
        let result = tokio::time::timeout(Duration::from_secs(45), process.output()).await
            .map_err(|_| "한컴 변환 시간이 초과되었습니다. 한컴오피스의 보안 확인 창을 확인하세요.".to_string())?
            .map_err(|e| format!("한컴 변환기를 시작할 수 없습니다: {e}"))?;
        if !result.status.success() {
            return Err(format!("HWP/HWPX 변환 실패. Windows 한컴오피스와 자동화 권한을 확인하세요. {}", String::from_utf8_lossy(&result.stderr)));
        }
        let size = fs::metadata(&output).map_err(|e| e.to_string())?.len();
        if size > 5 * 1024 * 1024 { return Err("변환된 문서가 5MB를 초과했습니다.".into()); }
        let bytes = fs::read(output).map_err(|e| e.to_string())?;
        let signature: &[u8] = if format == "HWP" { b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" } else { b"PK\x03\x04" };
        if !bytes.starts_with(signature) { return Err("변환 결과의 문서 형식이 올바르지 않습니다.".into()); }
        Ok(bytes)
    }
}
