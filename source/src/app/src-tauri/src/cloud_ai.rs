use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tokio::sync::oneshot;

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

#[tauri::command]
pub(crate) async fn cloud_ai_request(request: CloudRequest, state: tauri::State<'_, CloudRequests>) -> Result<Value, String> {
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
        if !response.status().is_success() {
            return Err(format!("AI API HTTP {}. 키·모델·할당량을 확인하세요.", response.status().as_u16()));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "AI 응답 수신 실패")? {
            if bytes.len() + chunk.len() > 16_000_000 { return Err("AI 응답 크기 한도를 초과했습니다.".into()); }
            bytes.extend_from_slice(&chunk);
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
    fn restrict_destinations_and_credential_urls() {
        assert!(validate_url("https://api.example.com/v1/chat/completions").is_ok());
        assert!(validate_url("https://generativelanguage.googleapis.com/v1beta/openai/models").is_ok());
        assert!(validate_url("http://127.0.0.1:8080/v1/chat/completions").is_ok());
        for value in ["http://api.example.com/v1/chat/completions", "https://key@example.com/v1/chat/completions", "https://example.com/v1/chat/completions?key=secret", "file:///chat/completions", "https://example.com/other"] {
            assert!(validate_url(value).is_err());
        }
    }
}
