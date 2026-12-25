use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
};

const PROTOCOL: &str = "2025-11-25";
const MAX_RESPONSE: usize = 8 * 1024 * 1024;

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
struct Config {
    id: String,
    name: String,
    transport: String,
    url: String,
    bearer_token: String,
    allow_insecure_http: bool,
    command: String,
    args: Vec<String>,
    env: HashMap<String, String>,
    working_dir: String,
    timeout_ms: u64,
    enabled: bool,
}

#[derive(Default)]
struct Registry {
    configs: Vec<Config>,
    sessions: HashMap<String, Session>,
    errors: HashMap<String, String>,
}

#[derive(Default)]
pub(crate) struct McpHost(Mutex<Option<Registry>>);

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}
fn config_path() -> Result<PathBuf, String> {
    Ok(dirs::config_dir()
        .ok_or("사용자 설정 폴더를 찾을 수 없습니다.")?
        .join("lemonade")
        .join("mcp_servers.json"))
}
fn read_configs() -> Result<Vec<Config>, String> {
    let path = config_path()?;
    if !path.exists() {
        return Ok(vec![]);
    }
    let bytes = std::fs::read(path).map_err(message)?;
    if bytes.len() > 1024 * 1024 {
        return Err("MCP 설정 파일이 너무 큽니다.".into());
    }
    let configs: Vec<Config> = serde_json::from_slice(&bytes).map_err(message)?;
    for config in &configs {
        validate(config)?;
    }
    Ok(configs)
}
fn save_configs(configs: &[Config]) -> Result<(), String> {
    let path = config_path()?;
    std::fs::create_dir_all(path.parent().ok_or("설정 경로 오류")?).map_err(message)?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, serde_json::to_vec_pretty(configs).map_err(message)?).map_err(message)?;
    std::fs::rename(temp, path).map_err(message)
}
fn variable_name(value: &str) -> bool {
    !value.is_empty()
        && value.bytes().enumerate().all(|(index, byte)| {
            byte == b'_' || byte.is_ascii_alphabetic() || (index > 0 && byte.is_ascii_digit())
        })
}
fn reference(value: &str) -> Option<&str> {
    value
        .strip_prefix("${")
        .and_then(|v| v.strip_suffix('}'))
        .filter(|v| variable_name(v))
}
fn resolve(value: &str) -> Result<String, String> {
    let key = reference(value).ok_or("비밀 값은 ${ENV_VARIABLE} 참조로 설정해 주세요.")?;
    std::env::var(key).map_err(|_| {
        format!("환경 변수 {key}가 설정되어 있지 않습니다. 환경 변수를 설정한 뒤 앱을 다시 여세요.")
    })
}
fn validate(config: &Config) -> Result<(), String> {
    if config.name.trim().is_empty()
        || config.name.len() > 160
        || config.id.len() > 40
        || !config
            .id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("MCP 이름 또는 식별자가 올바르지 않습니다.".into());
    }
    if !(1000..=300000).contains(&config.timeout_ms) {
        return Err("제한 시간은 1,000~300,000ms입니다.".into());
    }
    if config.transport == "stdio" {
        if config.command.trim().is_empty()
            || config.command.len() > 2048
            || config.args.len() > 128
            || config
                .args
                .iter()
                .any(|arg| arg.len() > 8192 || arg.contains('\0'))
        {
            return Err("MCP 실행 명령 또는 인수가 올바르지 않습니다.".into());
        }
        for (key, value) in &config.env {
            if !variable_name(key) || reference(value) != Some(key.as_str()) {
                return Err("환경 변수는 NAME=${NAME} 형식만 저장할 수 있습니다.".into());
            }
        }
    } else if config.transport == "streamable-http" {
        let url = url::Url::parse(&config.url).map_err(message)?;
        let local = matches!(
            url.host_str(),
            Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
        );
        if !matches!(url.scheme(), "https" | "http")
            || !url.username().is_empty()
            || url.password().is_some()
            || url.fragment().is_some()
            || (url.scheme() == "http" && !local && !config.allow_insecure_http)
        {
            return Err("HTTPS 또는 로컬 HTTP MCP 주소를 입력해 주세요.".into());
        }
        if !config.bearer_token.is_empty() && reference(&config.bearer_token).is_none() {
            return Err("토큰은 ${ENV_VARIABLE} 참조만 저장할 수 있습니다.".into());
        }
    } else {
        return Err("지원하는 MCP 연결 형식은 stdio와 streamable-http입니다.".into());
    }
    Ok(())
}

struct ProcessTransport {
    _child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}
impl Drop for ProcessTransport {
    fn drop(&mut self) {
        if let Some(id) = self._child.id() {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                let _ = std::process::Command::new("taskkill.exe")
                    .args(["/PID", &id.to_string(), "/T", "/F"])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .creation_flags(0x08000000)
                    .status();
            }
            #[cfg(unix)]
            {
                let _ = std::process::Command::new("kill")
                    .args(["-TERM", &format!("-{id}")])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
        }
    }
}
struct HttpTransport {
    client: reqwest::Client,
    url: String,
    token: Option<String>,
    session: Option<String>,
    protocol: String,
}
enum Transport {
    Process(ProcessTransport),
    Http(HttpTransport),
}
struct Session {
    transport: Transport,
    next_id: u64,
    initialized: Value,
    tools: Vec<Value>,
}

fn process_command(config: &Config) -> Result<Command, String> {
    let executable = config.command.trim();
    let mut command;
    if cfg!(windows)
        && matches!(
            executable.to_ascii_lowercase().as_str(),
            "npx" | "npx.cmd" | "npm" | "npm.cmd"
        )
    {
        let script = if executable.to_ascii_lowercase().starts_with("npx") {
            "npx-cli.js"
        } else {
            "npm-cli.js"
        };
        let candidates = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .flat_map(|dir| {
                [
                    dir.join("node_modules/npm/bin").join(script),
                    dir.join("../lib/node_modules/npm/bin").join(script),
                ]
            })
            .collect::<Vec<_>>();
        let script = candidates
            .into_iter()
            .find(|p| p.is_file())
            .ok_or("Node.js/npm을 설치하고 앱을 다시 여세요. npx-cli.js를 찾지 못했습니다.")?;
        command = Command::new("node");
        command.arg(script);
    } else {
        if executable.to_ascii_lowercase().ends_with(".cmd")
            || executable.to_ascii_lowercase().ends_with(".bat")
        {
            return Err(
                "MCP 명령에는 실행 파일을 사용해 주세요. npm/npx는 자동 지원됩니다.".into(),
            );
        }
        command = Command::new(executable);
    }
    command
        .args(&config.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if !config.working_dir.is_empty() {
        command.current_dir(&config.working_dir);
    }
    for (key, value) in &config.env {
        command.env(key, resolve(value)?);
    }
    #[cfg(windows)]
    command.creation_flags(0x08000000);
    #[cfg(unix)]
    command.process_group(0);
    Ok(command)
}

fn rpc_result(body: Value, id: &Value) -> Result<Option<Value>, String> {
    if body.get("id") != Some(id) {
        return Ok(None);
    }
    if let Some(error) = body.get("error") {
        return Err(format!(
            "MCP: {}",
            error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("요청 실패")
        ));
    }
    Ok(body.get("result").cloned())
}

impl Session {
    async fn connect(config: &Config) -> Result<Self, String> {
        validate(config)?;
        let transport = if config.transport == "stdio" {
            let mut child = process_command(config)?
                .spawn()
                .map_err(|e| format!("MCP 실행 실패: {e}. 명령/Node.js 설치를 확인해 주세요."))?;
            let input = child.stdin.take().ok_or("MCP stdin 오류")?;
            let output = BufReader::new(child.stdout.take().ok_or("MCP stdout 오류")?);
            Transport::Process(ProcessTransport {
                _child: child,
                input,
                output,
            })
        } else {
            Transport::Http(HttpTransport {
                client: reqwest::Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .build()
                    .map_err(message)?,
                url: config.url.clone(),
                token: if config.bearer_token.is_empty() {
                    None
                } else {
                    Some(resolve(&config.bearer_token)?)
                },
                session: None,
                protocol: PROTOCOL.into(),
            })
        };
        let mut session = Self {
            transport,
            next_id: 0,
            initialized: Value::Null,
            tools: vec![],
        };
        session.initialized = session.request("initialize", json!({"protocolVersion":PROTOCOL,"capabilities":{},"clientInfo":{"name":"Lemonade Jena","version":"1.0.0"}})).await?;
        let negotiated = session.initialized["protocolVersion"]
            .as_str()
            .ok_or("MCP 초기화 응답에 protocolVersion이 없습니다.")?
            .to_string();
        if !matches!(
            negotiated.as_str(),
            "2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25"
        ) {
            return Err(format!("지원하지 않는 MCP 프로토콜: {negotiated}"));
        }
        if let Transport::Http(http) = &mut session.transport {
            http.protocol = negotiated;
        }
        session
            .send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
            .await?;
        session.refresh().await?;
        Ok(session)
    }
    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.next_id += 1;
        self.send(json!({"jsonrpc":"2.0","id":self.next_id,"method":method,"params":params}))
            .await
    }
    async fn send(&mut self, request: Value) -> Result<Value, String> {
        let id = request.get("id").cloned();
        match &mut self.transport {
            Transport::Process(process) => {
                let mut bytes = serde_json::to_vec(&request).map_err(message)?;
                bytes.push(b'\n');
                process.input.write_all(&bytes).await.map_err(message)?;
                process.input.flush().await.map_err(message)?;
                let Some(id) = id else {
                    return Ok(Value::Null);
                };
                loop {
                    let mut line = Vec::new();
                    if (&mut process.output)
                        .take((MAX_RESPONSE + 1) as u64)
                        .read_until(b'\n', &mut line)
                        .await
                        .map_err(message)?
                        == 0
                    {
                        return Err("MCP 프로세스 연결이 종료되었습니다.".into());
                    }
                    if line.len() > MAX_RESPONSE {
                        return Err("MCP 응답 크기 제한(8MB)을 초과했습니다.".into());
                    }
                    let body: Value = serde_json::from_slice(&line)
                        .map_err(|_| "MCP stdout에 JSON이 아닌 출력이 있습니다.".to_string())?;
                    if body.get("method").is_some() && body.get("id").is_some() {
                        let reply = json!({"jsonrpc":"2.0","id":body["id"],"error":{"code":-32601,"message":"Client method not supported"}});
                        let mut bytes = serde_json::to_vec(&reply).map_err(message)?;
                        bytes.push(b'\n');
                        process.input.write_all(&bytes).await.map_err(message)?;
                        continue;
                    }
                    if let Some(result) = rpc_result(body, &id)? {
                        return Ok(result);
                    }
                }
            }
            Transport::Http(http) => {
                let mut call = http
                    .client
                    .post(&http.url)
                    .header("Accept", "application/json, text/event-stream")
                    .header("Content-Type", "application/json")
                    .header("MCP-Protocol-Version", &http.protocol)
                    .body(request.to_string());
                if let Some(token) = &http.token {
                    call = call.bearer_auth(token);
                }
                if let Some(session) = &http.session {
                    call = call.header("Mcp-Session-Id", session);
                }
                let mut response = call
                    .send()
                    .await
                    .map_err(message)?
                    .error_for_status()
                    .map_err(message)?;
                if let Some(session) = response
                    .headers()
                    .get("Mcp-Session-Id")
                    .and_then(|v| v.to_str().ok())
                {
                    http.session = Some(session.into());
                }
                let Some(id) = id else {
                    return Ok(Value::Null);
                };
                let sse = response
                    .headers()
                    .get("content-type")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .starts_with("text/event-stream");
                let mut data = Vec::new();
                while let Some(chunk) = response.chunk().await.map_err(message)? {
                    data.extend_from_slice(&chunk);
                    if data.len() > MAX_RESPONSE {
                        return Err("MCP 응답 크기 제한(8MB)을 초과했습니다.".into());
                    }
                    if sse {
                        let text = String::from_utf8_lossy(&data).replace("\r\n", "\n");
                        for event in text.split("\n\n").take(text.matches("\n\n").count()) {
                            let payload = event
                                .lines()
                                .filter_map(|line| line.strip_prefix("data:").map(str::trim_start))
                                .collect::<Vec<_>>()
                                .join("\n");
                            if payload.is_empty() {
                                continue;
                            }
                            if let Ok(body) = serde_json::from_str::<Value>(&payload) {
                                if let Some(result) = rpc_result(body, &id)? {
                                    return Ok(result);
                                }
                            }
                        }
                    }
                }
                if !sse {
                    if let Some(result) =
                        rpc_result(serde_json::from_slice(&data).map_err(message)?, &id)?
                    {
                        return Ok(result);
                    }
                }
                Err("MCP 응답에서 요청 결과를 찾지 못했습니다.".into())
            }
        }
    }
    async fn refresh(&mut self) -> Result<(), String> {
        let mut tools = vec![];
        let mut cursor = Value::Null;
        for _ in 0..100 {
            let params = if cursor.is_null() {
                json!({})
            } else {
                json!({"cursor":cursor})
            };
            let result = self.request("tools/list", params).await?;
            tools.extend(
                result["tools"]
                    .as_array()
                    .ok_or("잘못된 MCP 도구 목록")?
                    .iter()
                    .cloned(),
            );
            if tools.len() > 5000 {
                return Err("MCP 도구 목록이 너무 큽니다.".into());
            }
            cursor = result.get("nextCursor").cloned().unwrap_or(Value::Null);
            if cursor.is_null() {
                self.tools = tools;
                return Ok(());
            }
        }
        Err("MCP 도구 페이지 제한을 초과했습니다.".into())
    }
}

fn state(config: &Config, registry: &Registry) -> Value {
    let mut result = serde_json::to_value(config).unwrap();
    let session = registry.sessions.get(&config.id);
    result["connected"] = json!(session.is_some());
    result["status"] = json!(if session.is_some() {
        "connected"
    } else {
        "disconnected"
    });
    result["last_error"] = json!(registry.errors.get(&config.id));
    if let Some(session) = session {
        result["tools"] = json!(session.tools);
        result["protocol_version"] = session.initialized["protocolVersion"].clone();
        result["server_info"] = session.initialized["serverInfo"].clone();
        result["capabilities"] = session.initialized["capabilities"].clone();
    }
    result
}

#[tauri::command]
pub(crate) async fn mcp_client_action(
    host: tauri::State<'_, McpHost>,
    action: String,
    payload: Value,
) -> Result<Value, String> {
    let mut lock = host.0.lock().await;
    if lock.is_none() {
        *lock = Some(Registry {
            configs: read_configs()?,
            ..Default::default()
        });
    }
    let registry = lock.as_mut().unwrap();
    if action == "list" {
        return Ok(json!(registry
            .configs
            .iter()
            .map(|config| state(config, registry))
            .collect::<Vec<_>>()));
    }
    if action == "save" {
        let mut config: Config = serde_json::from_value(payload).map_err(message)?;
        if config.id.is_empty() {
            config.id = format!(
                "mcp-{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(message)?
                    .as_nanos()
            );
        }
        validate(&config)?;
        let mut configs = registry.configs.clone();
        configs.retain(|item| item.id != config.id);
        configs.push(config.clone());
        if configs.len() > 50 {
            return Err("외부 MCP는 최대 50개까지 등록할 수 있습니다.".into());
        }
        save_configs(&configs)?;
        registry.sessions.remove(&config.id);
        registry.configs = configs;
        return Ok(serde_json::to_value(config).map_err(message)?);
    }
    if action == "tools" {
        let mut tools = vec![];
        for config in &registry.configs {
            if let Some(session) = registry.sessions.get(&config.id) {
                for (index, tool) in session.tools.iter().enumerate() {
                    tools.push(json!({"server_id":config.id,"server_name":config.name,"name":tool["name"],"chat_name":format!("ext_{}_{}", config.id.replace('-', "_"), index),"title":tool["title"],"description":tool["description"],"inputSchema":tool["inputSchema"],"tool":tool}));
                }
            }
        }
        return Ok(json!(tools));
    }
    if action == "test" {
        let config: Config = serde_json::from_value(payload).map_err(message)?;
        validate(&config)?;
        let session = tokio::time::timeout(
            Duration::from_millis(config.timeout_ms),
            Session::connect(&config),
        )
        .await
        .map_err(|_| "MCP 초기화 제한 시간을 초과했습니다.")??;
        return Ok(
            json!({"connected":true,"tools":session.tools,"protocol_version":session.initialized["protocolVersion"]}),
        );
    }
    let id = payload["id"]
        .as_str()
        .ok_or("MCP 식별자가 필요합니다.")?
        .to_string();
    let config = registry
        .configs
        .iter()
        .find(|config| config.id == id)
        .cloned()
        .ok_or("등록된 MCP를 찾을 수 없습니다.")?;
    if action == "remove" {
        let configs = registry
            .configs
            .iter()
            .filter(|config| config.id != id)
            .cloned()
            .collect::<Vec<_>>();
        save_configs(&configs)?;
        registry.sessions.remove(&id);
        registry.configs = configs;
        registry.errors.remove(&id);
        return Ok(Value::Null);
    }
    if action == "disconnect" {
        registry.sessions.remove(&id);
        registry.errors.remove(&id);
        return Ok(state(&config, registry));
    }
    if action == "connect" {
        registry.sessions.remove(&id);
        let result = tokio::time::timeout(Duration::from_millis(config.timeout_ms), Session::connect(&config)).await.map_err(|_| "MCP 설치/초기화 제한 시간을 초과했습니다. 제한 시간을 늘리거나 실행 환경을 확인해 주세요.".to_string()).and_then(|v| v);
        match result {
            Ok(session) => {
                registry.sessions.insert(id.clone(), session);
                registry.errors.remove(&id);
            }
            Err(error) => {
                registry.errors.insert(id, error.clone());
                return Err(error);
            }
        }
        return Ok(state(&config, registry));
    }
    let session = registry
        .sessions
        .get_mut(&id)
        .ok_or("MCP를 먼저 연결해 주세요.")?;
    let timeout = payload["timeoutMs"]
        .as_u64()
        .unwrap_or(config.timeout_ms)
        .clamp(1000, 300000);
    let result = if action == "refresh" {
        tokio::time::timeout(Duration::from_millis(timeout), session.refresh())
            .await
            .map_err(|_| "MCP 요청 제한 시간 초과".to_string())
            .and_then(|v| v)
            .map(|_| Value::Null)
    } else if action == "call" {
        let name = payload["name"].as_str().ok_or("도구 이름이 필요합니다.")?;
        if !session
            .tools
            .iter()
            .any(|tool| tool["name"].as_str() == Some(name))
        {
            return Err("연결된 MCP의 도구 목록에 없는 도구입니다.".into());
        }
        let arguments = payload.get("arguments").cloned().unwrap_or(json!({}));
        if !arguments.is_object() {
            return Err("도구 인수는 객체여야 합니다.".into());
        }
        tokio::time::timeout(
            Duration::from_millis(timeout),
            session.request("tools/call", json!({"name":name,"arguments":arguments})),
        )
        .await
        .map_err(|_| "MCP 도구 제한 시간 초과".to_string())
        .and_then(|v| v)
    } else {
        return Err("알 수 없는 MCP 동작입니다.".into());
    };
    match result {
        Ok(result) if action == "call" => {
            Ok(json!({"server_id":id,"tool":payload["name"],"result":result}))
        }
        Ok(_) => Ok(state(&config, registry)),
        Err(error) => {
            registry.sessions.remove(&id);
            registry.errors.insert(id, error.clone());
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_env_references_and_endpoint() {
        let mut config = Config {
            id: "test".into(),
            name: "test".into(),
            transport: "stdio".into(),
            command: "node".into(),
            timeout_ms: 30000,
            ..Default::default()
        };
        assert!(validate(&config).is_ok());
        config.env.insert("TOKEN".into(), "raw-secret".into());
        assert!(validate(&config).is_err());
        config.env.insert("TOKEN".into(), "${TOKEN}".into());
        assert!(validate(&config).is_ok());
        config.transport = "streamable-http".into();
        config.url = "http://example.com/mcp".into();
        assert!(validate(&config).is_err());
        config.url = "http://127.0.0.1:3000/mcp".into();
        assert!(validate(&config).is_ok());
        config.bearer_token = "raw-secret".into();
        assert!(validate(&config).is_err());
    }
    #[tokio::test]
    async fn stdio_initialization_discovery_and_call() {
        let script = r#"let b='';process.stdin.on('data',d=>{b+=d;let n;while((n=b.indexOf('\n'))>=0){let q=JSON.parse(b.slice(0,n));b=b.slice(n+1);if(!q.id)continue;let r=q.method==='initialize'?{protocolVersion:'2025-11-25',serverInfo:{name:'fixture',version:'1'},capabilities:{tools:{}}}:q.method==='tools/list'?{tools:[{name:'echo',inputSchema:{type:'object'}}]}:{content:[{type:'text',text:q.params.arguments.text}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:q.id,result:r})+'\n')}});"#;
        let config = Config {
            id: "fixture".into(),
            name: "fixture".into(),
            transport: "stdio".into(),
            command: "node".into(),
            args: vec!["-e".into(), script.into()],
            timeout_ms: 5000,
            ..Default::default()
        };
        let mut session = tokio::time::timeout(Duration::from_secs(5), Session::connect(&config))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(session.tools[0]["name"], "echo");
        let result = session
            .request(
                "tools/call",
                json!({"name":"echo","arguments":{"text":"한글 MCP"}}),
            )
            .await
            .unwrap();
        assert_eq!(result["content"][0]["text"], "한글 MCP");
    }
    #[tokio::test]
    async fn bounds_stdout_before_allocating_unlimited_lines() {
        let config = Config {
            id: "limit".into(),
            name: "limit".into(),
            transport: "stdio".into(),
            command: "node".into(),
            args: vec![
                "-e".into(),
                format!(
                    "process.stdin.once('data',()=>process.stdout.write('x'.repeat({})))",
                    MAX_RESPONSE + 1024
                ),
            ],
            timeout_ms: 5000,
            ..Default::default()
        };
        let result = tokio::time::timeout(Duration::from_secs(5), Session::connect(&config))
            .await
            .unwrap();
        assert!(result.err().unwrap().contains("8MB"));
    }
    #[tokio::test]
    async fn timeout_drops_owned_process_tree() {
        let marker = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("mcp-child-{}.txt", std::process::id()));
        let child = "const fs=require('fs');fs.appendFileSync(process.argv[1],'x');setInterval(()=>fs.appendFileSync(process.argv[1],'x'),20)";
        let script = format!("require('child_process').spawn(process.execPath,['-e',{},process.argv[1]],{{stdio:'ignore'}});process.stdin.on('data',()=>{{}})", serde_json::to_string(child).unwrap());
        let config = Config {
            id: "timeout".into(),
            name: "timeout".into(),
            transport: "stdio".into(),
            command: "node".into(),
            args: vec!["-e".into(), script, marker.to_string_lossy().into_owned()],
            timeout_ms: 1000,
            ..Default::default()
        };
        assert!(
            tokio::time::timeout(Duration::from_millis(700), Session::connect(&config))
                .await
                .is_err()
        );
        tokio::time::sleep(Duration::from_millis(150)).await;
        let size = std::fs::metadata(&marker).unwrap().len();
        assert!(size > 0);
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(
            size,
            std::fs::metadata(&marker).unwrap().len(),
            "owned MCP descendant must stop after timeout"
        );
        std::fs::remove_file(marker).unwrap();
    }
    #[tokio::test]
    async fn http_session_protocol_json_and_sse() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            for index in 0..4 {
                let (socket, _) = listener.accept().await.unwrap();
                let mut socket = BufReader::new(socket);
                let mut headers = String::new();
                loop {
                    let mut line = String::new();
                    socket.read_line(&mut line).await.unwrap();
                    if line == "\r\n" {
                        break;
                    }
                    headers.push_str(&line);
                }
                let headers = headers.to_lowercase();
                let length: usize = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length:"))
                    .unwrap()
                    .trim()
                    .parse()
                    .unwrap();
                let mut bytes = vec![0; length];
                socket.read_exact(&mut bytes).await.unwrap();
                let request: Value = serde_json::from_slice(&bytes).unwrap();
                if index > 0 {
                    assert!(headers.contains("mcp-session-id: fixture-session"));
                    assert!(headers.contains("mcp-protocol-version: 2025-06-18"));
                }
                let id = request["id"].clone();
                let (status, content_type, body) = match request["method"].as_str().unwrap() {
                    "initialize" => ("200 OK", "application/json", json!({"jsonrpc":"2.0","id":id,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"http-fixture","version":"1"}}}).to_string()),
                    "notifications/initialized" => ("202 Accepted", "application/json", String::new()),
                    "tools/list" => ("200 OK", "application/json", json!({"jsonrpc":"2.0","id":id,"result":{"tools":[{"name":"echo","inputSchema":{"type":"object"}}]}}).to_string()),
                    "tools/call" => ("200 OK", "text/event-stream", format!("event: message\ndata: {}\n\n", json!({"jsonrpc":"2.0","id":id,"result":{"content":[{"type":"text","text":"HTTP SSE 한글"}]}}))),
                    _ => panic!("unexpected request"),
                };
                let response = format!("HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nMcp-Session-Id: fixture-session\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                socket
                    .get_mut()
                    .write_all(response.as_bytes())
                    .await
                    .unwrap();
            }
        });
        let config = Config {
            id: "http".into(),
            name: "http".into(),
            transport: "streamable-http".into(),
            url: format!("http://{address}/mcp"),
            timeout_ms: 5000,
            ..Default::default()
        };
        let mut session = tokio::time::timeout(Duration::from_secs(5), Session::connect(&config))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(session.tools[0]["name"], "echo");
        let result = tokio::time::timeout(
            Duration::from_secs(5),
            session.request("tools/call", json!({"name":"echo","arguments":{}})),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(result["content"][0]["text"], "HTTP SSE 한글");
        server.await.unwrap();
    }
}
