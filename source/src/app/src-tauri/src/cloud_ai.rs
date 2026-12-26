use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tokio::sync::oneshot;

fn cloud_settings_path() -> Result<std::path::PathBuf, String> {
    Ok(dirs::data_local_dir().ok_or("로컬 설정 폴더를 찾지 못했습니다.")?
        .join("lemonade_server").join("user-settings").join("cloud-ai.json"))
}

#[tauri::command]
pub(crate) fn load_cloud_ai_settings() -> Result<Value, String> {
    let path = cloud_settings_path()?;
    let data = match std::fs::read(&path) {
        Ok(data) => Some(serde_json::from_slice::<Value>(&data)
            .map_err(|_| "Cloud AI JSON 파일이 올바르지 않습니다. 파일을 확인하세요.")?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => return Err("Cloud AI JSON 파일을 읽지 못했습니다.".into()),
    };
    Ok(serde_json::json!({ "path": path.to_string_lossy(), "data": data }))
}

fn write_cloud_settings(path: &std::path::Path, data: &Value) -> Result<(), String> {
    if data.get("version").and_then(Value::as_u64) != Some(1)
        || !data["settings"]["profiles"].is_array()
        || !data["settings"]["roles"].is_object()
        || !data["apiKeys"].is_object() {
        return Err("Cloud AI 저장 형식이 올바르지 않습니다.".into());
    }
    let bytes = serde_json::to_vec_pretty(data).map_err(|_| "Cloud AI JSON 변환 실패")?;
    if bytes.len() > 1_000_000 { return Err("Cloud AI 설정 파일이 너무 큽니다.".into()); }
    std::fs::create_dir_all(path.parent().ok_or("저장 경로 오류")?)
        .map_err(|_| "Cloud AI 설정 폴더를 만들지 못했습니다.")?;
    let temp = path.with_extension("json.tmp");
    let result = (|| {
        use std::io::Write;
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        { use std::os::unix::fs::OpenOptionsExt; options.mode(0o600); }
        let mut file = options.open(&temp).map_err(|_| "Cloud AI 임시 파일을 열지 못했습니다.")?;
        file.write_all(&bytes).and_then(|_| file.sync_all())
            .map_err(|_| "Cloud AI JSON 파일을 저장하지 못했습니다.")?;
        drop(file);
        std::fs::rename(&temp, path).map_err(|_| "Cloud AI JSON 파일을 교체하지 못했습니다.")
    })();
    if result.is_err() { let _ = std::fs::remove_file(temp); }
    result.map_err(str::to_string)
}

#[tauri::command]
pub(crate) fn save_cloud_ai_settings(data: Value) -> Result<(), String> {
    write_cloud_settings(&cloud_settings_path()?, &data)
}

#[derive(Default)]
pub(crate) struct CloudRequests(Mutex<HashMap<String, oneshot::Sender<()>>>);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CloudRequest {
    id: String,
    url: String,
    api_key: String,
    body: Value,
    timeout_seconds: u64,
    after: Option<String>,
}

fn validate_url(raw: &str) -> Result<url::Url, String> {
    let url = url::Url::parse(raw).map_err(|_| "AI API 주소를 확인하세요.")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]" | "::1"));
    if (url.scheme() != "https" && !(url.scheme() == "http" && local))
        || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some()
        || !(url.path().ends_with("/chat/completions") || url.path().ends_with("/models"))
    {
        return Err("HTTPS chat/completions 또는 models 주소가 필요합니다. 로컬 호스트만 HTTP를 허용합니다.".into());
    }
    Ok(url)
}

fn forward_stream_line(line: &[u8], channel: &tauri::ipc::Channel<Value>, api_key: &str) -> Result<(), String> {
    let text = std::str::from_utf8(line).map_err(|_| "AI 스트림 인코딩 오류")?;
    if let Some(payload) = text.trim().strip_prefix("data:") {
        let payload = payload.trim();
        if !payload.is_empty() && payload != "[DONE]" {
            let data: Value = serde_json::from_str(payload).map_err(|_| "AI 스트림 JSON 오류")?;
            if let Some(error) = data.get("error") {
                let message = error["message"].as_str().unwrap_or("AI 스트림 오류");
                return Err(if api_key.is_empty() { message.to_string() } else { message.replace(api_key, "[redacted]") });
            }
            channel.send(data).map_err(|_| "AI 응답 표시 연결이 종료되었습니다.")?;
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn cloud_ai_request(request: CloudRequest, state: tauri::State<'_, CloudRequests>, on_chunk: Option<tauri::ipc::JavaScriptChannelId>, webview: tauri::Webview) -> Result<Value, String> {
    let on_chunk = on_chunk.map(|id| id.channel_on::<_, Value>(webview));
    let url = validate_url(&request.url)?;
    let listing = url.path().ends_with("/models");
    if request.id.is_empty() || request.id.len() > 128
        || (listing && !request.body.is_null()) || (!listing && !request.body.is_object()) {
        return Err("AI 요청 형식이 올바르지 않습니다.".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(request.timeout_seconds.clamp(10, 600)))
        .redirect(reqwest::redirect::Policy::none())
        .build().map_err(|_| "AI 연결을 준비하지 못했습니다.")?;
    let (sender, receiver) = oneshot::channel();
    {
        let mut pending = state.0.lock().map_err(|_| "AI 요청 상태 오류")?;
        if pending.contains_key(&request.id) { return Err("중복 AI 요청입니다.".into()); }
        pending.insert(request.id.clone(), sender);
    }
    let transfer = async {
        let mut builder = if listing { client.get(url) } else { client.post(url).header("Content-Type", "application/json") };
        if listing {
            if let Some(after) = &request.after { builder = builder.query(&[("after", after)]); }
        } else { builder = builder.body(request.body.to_string()); }
        if !request.api_key.is_empty() { builder = builder.bearer_auth(&request.api_key); }
        let mut response = builder.send().await
            .map_err(|_| "AI API 연결 실패 또는 시간 초과. 주소와 네트워크를 확인하세요.".to_string())?;
        let status = response.status();
        let streaming = status.is_success() && on_chunk.is_some()
            && response.headers().get("content-type").and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.contains("text/event-stream"));
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "AI 응답 수신 실패")? {
            if bytes.len() + chunk.len() > 16_000_000 { return Err("AI 응답 크기 한도를 초과했습니다.".into()); }
            bytes.extend_from_slice(&chunk);
            if streaming {
                while let Some(end) = bytes.iter().position(|byte| *byte == b'\n') {
                    let line: Vec<u8> = bytes.drain(..=end).collect();
                    forward_stream_line(&line, on_chunk.as_ref().unwrap(), &request.api_key)?;
                }
            }
        }
        if streaming {
            if !bytes.is_empty() { forward_stream_line(&bytes, on_chunk.as_ref().unwrap(), &request.api_key)?; }
            return Ok(serde_json::json!({}));
        }
        if !status.is_success() {
            let detail = serde_json::from_slice::<Value>(&bytes).ok()
                .and_then(|data| {
                    let data = if data.is_array() { &data[0] } else { &data };
                    data["error"]["message"].as_str().map(str::to_owned)
                })
                .unwrap_or_else(|| "공급자 연결 상태와 모델 사용 가능 여부를 확인하세요.".into());
            let detail = if request.api_key.is_empty() { detail } else { detail.replace(&request.api_key, "[redacted]") };
            let hint = if status.as_u16() == 503 { "공급자 모델이 일시적으로 혼잡합니다. 잠시 후 다시 시도하거나 다른 모델을 선택하세요. " } else { "" };
            return Err(format!("AI API HTTP {} · {}{}", status.as_u16(), hint, detail.chars().take(2000).collect::<String>()));
        }
        serde_json::from_slice(&bytes).map_err(|_| "AI API가 올바른 JSON 응답을 반환하지 않았습니다.".into())
    };
    let result = tokio::select! {
        _ = receiver => Err("AI 요청이 취소되었습니다.".into()),
        result = transfer => result,
    };
    state.0.lock().map_err(|_| "AI 요청 상태 오류")?.remove(&request.id);
    result
}

#[tauri::command]
pub(crate) fn cancel_cloud_ai_request(id: String, state: tauri::State<'_, CloudRequests>) -> Result<(), String> {
    if let Some(sender) = state.0.lock().map_err(|_| "AI 요청 상태 오류")?.remove(&id) {
        let _ = sender.send(());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn json_roundtrip_replaces_keys_and_preserves_file_on_invalid_input() {
        let path = std::env::temp_dir().join(format!("jena-cloud-test-{}.json", std::process::id()));
        let mut data = serde_json::json!({ "version": 1, "settings": { "profiles": [], "roles": {} }, "apiKeys": { "test": "fixture-key" } });
        write_cloud_settings(&path, &data).unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap(), data);
        data["apiKeys"] = serde_json::json!({});
        write_cloud_settings(&path, &data).unwrap();
        assert!(write_cloud_settings(&path, &serde_json::json!({})).is_err());
        assert_eq!(serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap(), data);
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn restrict_destinations_and_credential_urls() {
        assert!(validate_url("https://api.example.com/v1/chat/completions").is_ok());
        assert!(validate_url("https://generativelanguage.googleapis.com/v1beta/openai/models").is_ok());
        assert!(validate_url("http://127.0.0.1:8080/v1/chat/completions").is_ok());
        for value in ["http://api.example.com/v1/chat/completions", "https://key@example.com/v1/chat/completions", "https://example.com/v1/chat/completions?key=secret", "file:///chat/completions", "https://example.com/other"] {
            assert!(validate_url(value).is_err());
        }
    }
}
