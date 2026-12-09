use std::time::Duration;

#[tauri::command]
pub(crate) async fn search_research(provider: String, query: String) -> Result<String, String> {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 500 {
        return Err("검색어를 1~500자로 입력하세요.".into());
    }
    let (base, parameters): (&str, Vec<(&str, String)>) = match provider.as_str() {
        "openalex" => ("https://api.openalex.org/works", vec![("search.title_and_abstract", query.into()), ("per_page", "16".into())]),
        "crossref" => ("https://api.crossref.org/works", vec![("query.bibliographic", query.into()), ("rows", "16".into())]),
        "arxiv" => ("https://export.arxiv.org/api/query", vec![("search_query", query.split_whitespace().take(10).map(|word| format!("all:\"{}\"", word.replace(['"', '\\'], " "))).collect::<Vec<_>>().join(" AND ")), ("max_results", "16".into())]),
        "bing" => ("https://www.bing.com/search", vec![("q", query.into()), ("format", "rss".into())]),
        "duckduckgo" => ("https://html.duckduckgo.com/html/", vec![("q", query.into())]),
        _ => return Err("지원하지 않는 검색원입니다.".into()),
    };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("LemonadeJena/1.0 (research search)")
        .build().map_err(|e| e.to_string())?;
    let mut url = url::Url::parse(base).map_err(|e| e.to_string())?;
    url.query_pairs_mut().extend_pairs(parameters);
    let mut response = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("{}: HTTP {} (사용량 제한 또는 검색원 상태를 확인하세요)", provider, response.status()));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > 4_000_000 { return Err("검색 응답이 너무 큽니다.".into()); }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|e| e.to_string())
}
