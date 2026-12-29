use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};

#[derive(Default)]
pub(crate) struct Projects(
    Mutex<HashMap<String, PathBuf>>,
    Mutex<HashMap<String, std::sync::Arc<tokio::sync::Notify>>>,
);

#[derive(Serialize)]
pub(crate) struct Project {
    id: String,
    path: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum WorkspaceScope { Chat, Agent }

#[derive(Deserialize, Serialize)]
struct RememberedProject {
    version: u32,
    path: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProjectFile {
    name: String,
    content: String,
    bytes: Option<Vec<u8>>,
    expected_content: Option<String>,
}

fn error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn workspace_config_path() -> Result<PathBuf, String> {
    Ok(dirs::config_dir()
        .ok_or("사용자 설정 폴더를 찾을 수 없습니다.")?
        .join("lemonade")
        .join("project_workspace.json"))
}

fn scoped_workspace_config(scope: WorkspaceScope) -> Result<PathBuf, String> {
    let config = workspace_config_path()?;
    Ok(match scope {
        WorkspaceScope::Agent => config,
        WorkspaceScope::Chat => config.with_file_name("chat_workspace.json"),
    })
}

fn paths_overlap(first: &Path, second: &Path) -> bool {
    #[cfg(windows)]
    let (first, second) = (
        PathBuf::from(first.to_string_lossy().to_lowercase()),
        PathBuf::from(second.to_string_lossy().to_lowercase()),
    );
    first.starts_with(&second) || second.starts_with(&first)
}

fn ensure_workspace_separation(path: &Path, scope: WorkspaceScope) -> Result<(), String> {
    let other = match scope { WorkspaceScope::Chat => WorkspaceScope::Agent, WorkspaceScope::Agent => WorkspaceScope::Chat };
    if let Some(other) = remembered_project(&scoped_workspace_config(other)?)? {
        if paths_overlap(path, &other) {
            return Err("Chat 파일 폴더와 Agent 작업 폴더는 서로 다른 위치를 선택해 주세요. 같은 폴더나 서로의 하위 폴더는 사용할 수 없습니다.".into());
        }
    }
    if matches!(scope, WorkspaceScope::Agent) {
        if let Some(base) = remembered_project(&export_config_path()?)? {
            if paths_overlap(path, &base.join("Lemonade Chat")) {
                return Err("Lemonade Chat 폴더는 Chat 결과물 전용입니다. Agent는 다른 작업 폴더를 선택해 주세요.".into());
            }
        }
    }
    Ok(())
}

fn remember_project(config: &Path, path: &Path) -> Result<(), String> {
    let path = path.canonicalize().map_err(error)?;
    if !path.is_dir() {
        return Err("프로젝트 폴더가 아닙니다.".into());
    }
    let parent = config
        .parent()
        .ok_or("프로젝트 설정 경로가 올바르지 않습니다.")?;
    fs::create_dir_all(parent).map_err(error)?;
    static NEXT_CONFIG: AtomicU64 = AtomicU64::new(1);
    let temp = config.with_file_name(format!(
        ".project-workspace-{}-{}.tmp",
        std::process::id(),
        NEXT_CONFIG.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| {
        use std::io::Write;
        let bytes = serde_json::to_vec(&RememberedProject { version: 1, path }).map_err(error)?;
        if bytes.len() > 16 * 1024 {
            return Err("프로젝트 경로가 너무 깁니다.".into());
        }
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(error)?;
        output.write_all(&bytes).map_err(error)?;
        output.sync_all().map_err(error)?;
        drop(output);
        fs::rename(&temp, config).map_err(error)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn remembered_project(config: &Path) -> Result<Option<PathBuf>, String> {
    let file = match fs::File::open(config) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(error(e)),
    };
    let mut bytes = Vec::new();
    file.take(16 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() > 16 * 1024 {
        return Err("프로젝트 설정 파일이 너무 큽니다.".into());
    }
    let saved: RememberedProject = serde_json::from_slice(&bytes).map_err(error)?;
    if saved.version != 1 || !saved.path.is_absolute() {
        return Err("저장된 프로젝트 설정이 올바르지 않습니다.".into());
    }
    let canonical = match saved.path.canonicalize() {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(error(e)),
    };
    if canonical != saved.path {
        return Err("저장된 프로젝트 경로가 변경되었습니다. 폴더를 다시 선택해 주세요.".into());
    }
    if !canonical.is_dir() {
        return Ok(None);
    }
    Ok(Some(canonical))
}

fn forget_remembered_project(config: &Path) -> Result<(), String> {
    match fs::remove_file(config) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(error(e)),
    }
}

fn register_and_remember(
    state: &Projects,
    path: PathBuf,
    config: &Path,
) -> Result<Project, String> {
    remember_project(config, &path)?;
    register(state, path)
}

fn register(state: &Projects, path: PathBuf) -> Result<Project, String> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let path = path.canonicalize().map_err(error)?;
    let id = NEXT.fetch_add(1, Ordering::Relaxed).to_string();
    state
        .0
        .lock()
        .map_err(error)?
        .insert(id.clone(), path.clone());
    Ok(Project {
        id,
        path: path.display().to_string(),
    })
}

pub(crate) fn root(state: &Projects, id: &str) -> Result<PathBuf, String> {
    state
        .0
        .lock()
        .map_err(error)?
        .get(id)
        .cloned()
        .ok_or("프로젝트 폴더를 다시 선택해 주세요.".into())
}

fn folder_open_path(state: &Projects, id: &str) -> Result<String, String> {
    let path = root(state, id)?;
    if !path.is_dir() || path.canonicalize().map_err(error)? != path {
        return Err("프로젝트 폴더가 없거나 경로가 변경되었습니다. 폴더를 다시 선택하세요.".into());
    }
    let path = path.to_string_lossy().into_owned();
    #[cfg(windows)] {
        if let Some(unc) = path.strip_prefix(r"\\?\UNC\") { return Ok(format!(r"\\{unc}")); }
        if let Some(local) = path.strip_prefix(r"\\?\") { return Ok(local.to_string()); }
    }
    Ok(path)
}

#[tauri::command]
pub(crate) fn open_project_folder(app: tauri::AppHandle, state: tauri::State<'_, Projects>, id: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_path(folder_open_path(&state, &id)?, None::<&str>).map_err(error)
}

fn validate_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 720
        || name.split('/').any(|part| {
            let stem = part.split('.').next().unwrap_or("").to_uppercase();
            part.is_empty()
                || part == "."
                || part == ".."
                || part.ends_with(['.', ' '])
                || part
                    .chars()
                    .any(|c| c.is_control() || "<>:\\|?*\"".contains(c))
                || ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
                || (stem.len() == 4
                    && (stem.starts_with("COM") || stem.starts_with("LPT"))
                    && matches!(stem.as_bytes()[3], b'1'..=b'9'))
        })
    {
        return Err("안전한 상대 파일 경로를 사용해 주세요.".into());
    }
    Ok(())
}

fn checked_path(root: &Path, name: &str) -> Result<PathBuf, String> {
    validate_name(name)?;
    let mut path = root.to_path_buf();
    for part in name.split('/') {
        path.push(part);
        match fs::symlink_metadata(&path) {
            Ok(meta) => {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x400 != 0 {
                        return Err("연결된 폴더/파일은 지원하지 않습니다.".into());
                    }
                }
                if meta.file_type().is_symlink()
                    || !path.canonicalize().map_err(error)?.starts_with(root)
                {
                    return Err("선택한 폴더 밖에는 접근할 수 없습니다.".into());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(error(e)),
        }
    }
    Ok(path)
}

fn read_text(path: &Path) -> Result<String, String> {
    if !fs::metadata(path).map_err(error)?.is_file() {
        return Err("일반 텍스트 파일만 편집할 수 있습니다.".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(error)?
        .take(5 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() > 5 * 1024 * 1024 {
        return Err("텍스트 파일은 5MB까지 지원합니다.".into());
    }
    if bytes.contains(&0) {
        return Err("바이너리 파일은 편집할 수 없습니다.".into());
    }
    String::from_utf8(bytes).map_err(error)
}

#[tauri::command]
pub(crate) async fn select_project(
    state: tauri::State<'_, Projects>, scope: Option<WorkspaceScope>,
) -> Result<Option<Project>, String> {
    let scope = scope.unwrap_or(WorkspaceScope::Agent);
    let folder = rfd::AsyncFileDialog::new()
        .set_title(match scope { WorkspaceScope::Chat => "Chat 파일 폴더 선택 · Agent 작업 폴더와 별도", WorkspaceScope::Agent => "Agent 작업 폴더 선택 · Chat 파일과 별도" })
        .pick_folder()
        .await;
    let Some(folder) = folder else {
        return Ok(None);
    };
    let path = folder.path().canonicalize().map_err(error)?;
    ensure_workspace_separation(&path, scope)?;
    register_and_remember(&state, path, &scoped_workspace_config(scope)?).map(Some)
}

fn export_config_path() -> Result<PathBuf, String> {
    Ok(workspace_config_path()?.with_file_name("chat_export_folder.json"))
}

#[tauri::command]
pub(crate) async fn select_chat_export_folder(
    state: tauri::State<'_, Projects>,
) -> Result<Option<Project>, String> {
    let mut dialog =
        rfd::AsyncFileDialog::new().set_title("채팅 파일 기본 저장 위치 선택 · 다운로드 또는 문서");
    if let Some(path) = dirs::download_dir().or_else(dirs::document_dir) {
        dialog = dialog.set_directory(path);
    }
    let Some(folder) = dialog.pick_folder().await else {
        return Ok(None);
    };
    let path = folder.path().canonicalize().map_err(error)?;
    ensure_workspace_separation(&path.join("Lemonade Chat"), WorkspaceScope::Chat)?;
    register_and_remember(&state, path, &export_config_path()?).map(Some)
}

#[tauri::command]
pub(crate) fn restore_chat_export_folder(
    state: tauri::State<'_, Projects>,
) -> Result<Option<Project>, String> {
    remembered_project(&export_config_path()?)?
        .map(|path| register(&state, path))
        .transpose()
}

#[tauri::command]
pub(crate) fn create_chat_export_folder(
    state: tauri::State<'_, Projects>,
    id: String,
    name: String,
) -> Result<Project, String> {
    let path = checked_path(&root(&state, &id)?, &format!("Lemonade Chat/{name}"))?;
    ensure_workspace_separation(&path, WorkspaceScope::Chat)?;
    let folder = create_export_folder(&state, &id, &name)?;
    remember_project(&scoped_workspace_config(WorkspaceScope::Chat)?, &root(&state, &folder.id)?)?;
    Ok(folder)
}

fn create_export_folder(state: &Projects, id: &str, name: &str) -> Result<Project, String> {
    validate_name(name)?;
    if name.contains('/') {
        return Err("새 폴더 이름 하나를 입력해 주세요.".into());
    }
    let parent = root(state, id)?;
    create_directory(&parent, "Lemonade Chat")?;
    let path = checked_path(&parent, &format!("Lemonade Chat/{name}"))?;
    fs::create_dir(&path).map_err(error)?;
    register(state, path)
}

#[tauri::command]
pub(crate) fn restore_project(
    state: tauri::State<'_, Projects>, scope: Option<WorkspaceScope>,
) -> Result<Option<Project>, String> {
    let scope = scope.unwrap_or(WorkspaceScope::Agent);
    remembered_project(&scoped_workspace_config(scope)?)?
        .map(|path| { ensure_workspace_separation(&path, scope)?; register(&state, path) })
        .transpose()
}

#[tauri::command]
pub(crate) fn forget_project(state: tauri::State<'_, Projects>, scope: Option<WorkspaceScope>) -> Result<(), String> {
    let config = scoped_workspace_config(scope.unwrap_or(WorkspaceScope::Agent))?;
    let path = remembered_project(&config)?;
    forget_remembered_project(&config)?;
    if let Some(path) = path { state.0.lock().map_err(error)?.retain(|_, root| !root.starts_with(&path)); }
    Ok(())
}

#[tauri::command]
pub(crate) fn create_project_folder(
    state: tauri::State<'_, Projects>,
    id: String,
    name: String,
    scope: Option<WorkspaceScope>,
) -> Result<Project, String> {
    let parent = root(&state, &id)?;
    validate_name(&name)?;
    if name.contains('/') {
        return Err("새 폴더 이름 하나를 입력해 주세요.".into());
    }
    let path = checked_path(&parent, &name)?;
    let scope = scope.unwrap_or(WorkspaceScope::Agent);
    ensure_workspace_separation(&path, scope)?;
    fs::create_dir(&path).map_err(error)?;
    register_and_remember(&state, path, &scoped_workspace_config(scope)?)
}

fn create_directory(root: &Path, name: &str) -> Result<(), String> {
    validate_name(name)?;
    let mut relative = String::new();
    for part in name.split('/') {
        if !relative.is_empty() {
            relative.push('/');
        }
        relative.push_str(part);
        let path = checked_path(root, &relative)?;
        match fs::create_dir(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && path.is_dir() => {}
            Err(e) => return Err(error(e)),
        }
        checked_path(root, &relative)?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn create_project_directory(
    state: tauri::State<'_, Projects>,
    id: String,
    name: String,
) -> Result<(), String> {
    create_directory(&root(&state, &id)?, &name)
}

#[derive(Serialize)]
pub(crate) struct FileList {
    files: Vec<String>,
    directories: Vec<String>,
    truncated: bool,
}

fn list(root: &Path, dir: &Path, depth: usize, result: &mut FileList) -> Result<(), String> {
    if depth > 12 {
        result.truncated = true;
        return Ok(());
    }
    let mut entries = fs::read_dir(dir)
        .map_err(error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(error)?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        if result.files.len() + result.directories.len() >= 1000 {
            result.truncated = true;
            break;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.')
            || ["node_modules", "target", "dist", "models", "__pycache__"].contains(&name.as_str())
        {
            continue;
        }
        let relative = entry
            .path()
            .strip_prefix(root)
            .map_err(error)?
            .to_string_lossy()
            .replace('\\', "/");
        let Ok(path) = checked_path(root, &relative) else {
            continue;
        };
        if path.is_dir() {
            result.directories.push(relative);
            list(root, &path, depth + 1, result)?;
        } else if path.is_file() {
            result.files.push(relative);
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn list_project_files(
    state: tauri::State<'_, Projects>,
    id: String,
) -> Result<FileList, String> {
    let root = root(&state, &id)?;
    let mut result = FileList {
        files: vec![],
        directories: vec![],
        truncated: false,
    };
    list(&root, &root, 0, &mut result)?;
    Ok(result)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DirectoryEntry {
    name: String,
    path: String,
    kind: String,
    blocked_reason: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DirectoryPage {
    entries: Vec<DirectoryEntry>,
    total: usize,
    next_offset: Option<usize>,
}

fn directory_page(root: &Path, name: &str, offset: usize, limit: usize) -> Result<DirectoryPage, String> {
    if root.canonicalize().map_err(error)? != root { return Err("프로젝트 경로가 변경되었습니다. 폴더를 다시 선택해 주세요.".into()); }
    let directory = if name.is_empty() { root.to_path_buf() } else { checked_path(root, name)? };
    let mut entries = fs::read_dir(&directory).map_err(error)?.collect::<Result<Vec<_>, _>>().map_err(error)?;
    entries.sort_by_key(|entry| entry.file_name());
    let total = entries.len();
    let limit = limit.clamp(1, 500);
    let mut result = Vec::new();
    for entry in entries.into_iter().skip(offset).take(limit) {
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path().strip_prefix(root).map_err(error)?.to_string_lossy().replace('\\', "/");
        let metadata = fs::symlink_metadata(entry.path());
        let (kind, mut blocked_reason) = match metadata {
            Ok(metadata) => {
                let kind = if metadata.file_type().is_symlink() { "link" } else if metadata.is_dir() { "directory" } else if metadata.is_file() { "file" } else { "other" };
                (kind.to_string(), None)
            }
            Err(e) => ("other".into(), Some(error(e))),
        };
        if let Err(e) = checked_path(root, &path) { blocked_reason = Some(e); }
        if kind == "other" && blocked_reason.is_none() { blocked_reason = Some("일반 파일이나 폴더가 아닌 항목입니다.".into()); }
        result.push(DirectoryEntry { name, path, kind, blocked_reason });
    }
    let end = offset.saturating_add(result.len());
    Ok(DirectoryPage { entries: result, total, next_offset: if end < total { Some(end) } else { None } })
}

#[tauri::command]
pub(crate) fn list_project_directory(
    state: tauri::State<'_, Projects>,
    id: String,
    name: String,
    offset: usize,
) -> Result<DirectoryPage, String> {
    directory_page(&root(&state, &id)?, &name, offset, 200)
}

#[tauri::command]
pub(crate) fn read_project_file(
    state: tauri::State<'_, Projects>,
    id: String,
    name: String,
) -> Result<String, String> {
    read_text(&checked_path(&root(&state, &id)?, &name)?)
}

fn write_files(root: &Path, files: &[ProjectFile]) -> Result<(), String> {
    if files.is_empty()
        || files.len() > 100
        || files.iter().map(|f| f.content.len()).sum::<usize>() > 5 * 1024 * 1024
        || files.iter().map(|f| f.bytes.as_ref().map_or(f.content.len(), Vec::len)).sum::<usize>() > 5 * 1024 * 1024
    {
        return Err("파일은 1~100개, 전체 5MB까지 지원합니다.".into());
    }
    let mut names = std::collections::HashSet::new();
    let mut paths = vec![];
    for file in files {
        if !names.insert(file.name.to_lowercase()) {
            return Err("파일 이름이 중복됩니다.".into());
        }
        let extension = Path::new(&file.name).extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        let document = ["docx", "hwp", "hwpx"].contains(&extension.as_str());
        if document {
            let bytes = file.bytes.as_ref().ok_or("문서 변환 결과가 필요합니다. 텍스트를 문서 확장자로 저장할 수 없습니다.")?;
            let signature: &[u8] = if extension == "hwp" { b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" } else { b"PK\x03\x04" };
            if !bytes.starts_with(signature) || file.expected_content.is_some() {
                return Err("문서 형식이 올바르지 않거나 기존 문서를 덮어쓰려 했습니다. 새 파일 이름으로 저장하세요.".into());
            }
        } else if file.bytes.is_some() || ["doc", "pdf", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "epub", "rtf", "hwt", "zip", "rar", "7z", "gz", "tar", "tgz", "bz2", "xz", "zst", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp", "ico", "exe", "dll", "msi", "wasm", "class", "jar", "ttf", "woff", "woff2", "mp3", "wav", "flac", "mp4", "webm", "sqlite", "db", "pkl", "pickle", "parquet", "feather", "npy", "npz", "rds", "rda", "sav", "sas7bdat", "dta", "mat"].contains(&extension.as_str()) {
            return Err("이 형식은 UTF-8 텍스트로 저장할 수 없습니다. 전용 변환 도구를 사용하세요.".into());
        }
        let path = checked_path(root, &file.name)?;
        if path.exists() {
            if file.expected_content.as_ref() != Some(&read_text(&path)?) {
                return Err(format!("{}: 기존 파일을 먼저 읽어 주세요. 내용이 변경되었다면 다시 읽고 수정해야 합니다.", file.name));
            }
        } else if file.expected_content.is_some() {
            return Err(format!(
                "{}: 파일이 삭제되었습니다. 새로고침해 주세요.",
                file.name
            ));
        }
        paths.push(path);
    }
    for (file, path) in files.iter().zip(paths) {
        fs::create_dir_all(path.parent().ok_or("잘못된 경로")?).map_err(error)?;
        checked_path(root, &file.name)?;
        use std::io::Write;
        static NEXT_TEMP: AtomicU64 = AtomicU64::new(1);
        let temp = path.with_file_name(format!(
            ".lemonade-{}-{}.tmp",
            std::process::id(),
            NEXT_TEMP.fetch_add(1, Ordering::Relaxed)
        ));
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(error)?;
        let result = (|| {
            output.write_all(file.bytes.as_deref().unwrap_or_else(|| file.content.as_bytes())).map_err(error)?;
            output.sync_all().map_err(error)?;
            drop(output);
            checked_path(root, &file.name)?;
            if let Some(expected) = &file.expected_content {
                if read_text(&path)? != *expected {
                    return Err(format!("{}: 내용이 변경되었습니다.", file.name));
                }
                fs::rename(&temp, &path).map_err(error)?;
            } else {
                let mut destination = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&path)
                    .map_err(error)?;
                if let Err(e) = destination
                    .write_all(file.bytes.as_deref().unwrap_or_else(|| file.content.as_bytes()))
                    .and_then(|_| destination.sync_all())
                {
                    drop(destination);
                    let _ = fs::remove_file(&path);
                    return Err(error(e));
                }
                fs::remove_file(&temp).map_err(error)?;
            }
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn write_project_files(
    state: tauri::State<'_, Projects>,
    id: String,
    files: Vec<ProjectFile>,
) -> Result<(), String> {
    write_files(&root(&state, &id)?, &files)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CommandResult {
    stdout: String,
    stderr: String,
    exit_code: Option<i32>,
    timed_out: bool,
    cancelled: bool,
}

type CommandObserver = std::sync::Arc<dyn Fn(&str, &str) + Send + Sync>;

#[cfg(test)]
async fn command_output(stream: impl tokio::io::AsyncRead + Unpin) -> String {
    command_output_observed(stream, "stdout", None).await
}

async fn command_output_observed(mut stream: impl tokio::io::AsyncRead + Unpin, kind: &str, observer: Option<CommandObserver>) -> String {
    use tokio::io::AsyncReadExt;
    let mut output = Vec::new();
    let mut buffer = [0; 8192];
    let mut truncated = false;
    loop {
        match stream.read(&mut buffer).await {
            Ok(0) => break,
            Ok(count) => {
                let keep = count.min((64 * 1024usize).saturating_sub(output.len()));
                output.extend_from_slice(&buffer[..keep]);
                truncated |= keep < count;
                if keep > 0 {
                    if let Some(observer) = &observer { observer(kind, &String::from_utf8_lossy(&output)); }
                }
            }
            Err(e) => {
                output.extend_from_slice(format!("\n[output read error: {e}]").as_bytes());
                break;
            }
        }
    }
    let mut output = String::from_utf8_lossy(&output).into_owned();
    if truncated {
        output.push_str("\n[output truncated at 64 KiB]");
    }
    if let Some(observer) = &observer { observer(kind, &output); }
    output
}

async fn stop_command(child: &mut tokio::process::Child) {
    if let Some(id) = child.id() {
        #[cfg(windows)]
        {
            let mut kill = tokio::process::Command::new("taskkill.exe");
            kill.args(["/PID", &id.to_string(), "/T", "/F"])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .creation_flags(0x08000000);
            let _ = tokio::time::timeout(std::time::Duration::from_secs(5), kill.status()).await;
        }
        #[cfg(unix)]
        {
            let _ = tokio::process::Command::new("kill")
                .args(["-KILL", "--", &format!("-{id}")])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .await;
        }
    }
    let _ = child.kill().await;
    let _ = child.wait().await;
}

async fn execute_command_observed(
    root: &Path,
    command: &str,
    timeout: std::time::Duration,
    cancel: std::sync::Arc<tokio::sync::Notify>,
    observer: Option<CommandObserver>,
) -> Result<CommandResult, String> {
    if command.trim().is_empty() || command.len() > 8192 || command.contains('\0') {
        return Err("명령은 비어 있지 않은 8KB 이하 문자열이어야 합니다.".into());
    }
    if !root.is_dir() || root.canonicalize().map_err(error)? != root {
        return Err("프로젝트 경로가 변경되었습니다. 폴더를 다시 선택해 주세요.".into());
    }
    #[cfg(windows)]
    let mut process = {
        let mut process = tokio::process::Command::new("powershell.exe");
        process.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command]);
        process.creation_flags(0x08000000);
        process
    };
    #[cfg(not(windows))]
    let mut process = {
        let mut process = tokio::process::Command::new("sh");
        process.args(["-c", command]);
        #[cfg(unix)]
        process.process_group(0);
        process
    };
    let mut child = process
        .current_dir(root)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(error)?;
    let mut stdout = tokio::spawn(command_output_observed(child.stdout.take().ok_or("stdout unavailable")?, "stdout", observer.clone()));
    let mut stderr = tokio::spawn(command_output_observed(child.stderr.take().ok_or("stderr unavailable")?, "stderr", observer));
    let deadline = tokio::time::Instant::now() + timeout;
    let status = tokio::select! {
        result = tokio::time::timeout_at(deadline, child.wait()) => Some(result),
        _ = cancel.notified() => None,
    };
    let cancelled = status.is_none();
    let (exit_code, mut timed_out) = match status {
        Some(Ok(Ok(status))) => (status.code(), false),
        Some(Ok(Err(e))) => {
            stop_command(&mut child).await;
            stdout.abort();
            stderr.abort();
            return Err(error(e));
        }
        Some(Err(_)) | None => {
            stop_command(&mut child).await;
            (None, !cancelled)
        }
    };
    let output_deadline = if timed_out || cancelled {
        tokio::time::Instant::now() + std::time::Duration::from_secs(2)
    } else {
        deadline
    };
    let outputs = tokio::time::timeout_at(output_deadline, async {
        let (out, err) = tokio::join!(&mut stdout, &mut stderr);
        (out.unwrap_or_default(), err.unwrap_or_default())
    }).await;
    let (stdout_text, stderr_text) = match outputs {
        Ok(output) => output,
        Err(_) => {
            timed_out = true;
            stop_command(&mut child).await;
            stdout.abort();
            stderr.abort();
            (String::new(), "명령 출력 수집 시간이 초과되었습니다. 백그라운드 서버 명령 대신 종료되는 검증 명령을 사용하세요.".into())
        }
    };
    Ok(CommandResult { stdout: stdout_text, stderr: stderr_text, exit_code, timed_out, cancelled })
}

#[cfg(test)]
async fn execute_command(root: &Path, command: &str, timeout: std::time::Duration, cancel: std::sync::Arc<tokio::sync::Notify>) -> Result<CommandResult, String> {
    execute_command_observed(root, command, timeout, cancel, None).await
}

#[tauri::command]
pub(crate) async fn run_project_command(
    state: tauri::State<'_, Projects>,
    id: String,
    command: String,
    run_id: String,
    on_output: Option<tauri::ipc::JavaScriptChannelId>,
    webview: tauri::Webview,
) -> Result<CommandResult, String> {
    let on_output = on_output.map(|id| id.channel_on::<_, serde_json::Value>(webview));
    let root = root(&state, &id)?;
    if run_id.is_empty() || run_id.len() > 128 {
        return Err("실행 ID가 올바르지 않습니다.".into());
    }
    let cancel = std::sync::Arc::new(tokio::sync::Notify::new());
    {
        let mut running = state.1.lock().map_err(error)?;
        if running.contains_key(&run_id) {
            return Err("같은 실행 ID의 명령이 이미 실행 중입니다.".into());
        }
        running.insert(run_id.clone(), cancel.clone());
    }
    let observer: Option<CommandObserver> = on_output.map(|channel| std::sync::Arc::new(move |kind: &str, text: &str| {
        let _ = channel.send(serde_json::json!({ "stream": kind, "text": text }));
    }) as CommandObserver);
    let result = execute_command_observed(&root, &command, std::time::Duration::from_secs(60), cancel, observer).await;
    state.1.lock().map_err(error)?.remove(&run_id);
    result
}

#[tauri::command]
pub(crate) fn cancel_project_command(
    state: tauri::State<'_, Projects>,
    run_id: String,
) -> Result<(), String> {
    if let Some(cancel) = state.1.lock().map_err(error)?.get(&run_id) {
        cancel.notify_one();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folder_opener_requires_an_existing_registered_directory() {
        let state = Projects::default();
        assert!(folder_open_path(&state, "unknown").is_err());
        let dir = test_directory("open folder with spaces");
        let project = register(&state, dir.clone()).unwrap();
        let path = folder_open_path(&state, &project.id).unwrap();
        assert!(Path::new(&path).is_dir());
        #[cfg(windows)]
        assert!(!path.starts_with(r"\\?\"));
        remove_test_directory(dir);
        assert!(folder_open_path(&state, &project.id).is_err());
    }
    #[tokio::test]
    async fn command_streams_output_before_process_exit() {
        let dir = test_directory("streaming-command");
        let ready = std::sync::Arc::new(tokio::sync::Notify::new());
        let output = std::sync::Arc::new(Mutex::new(String::new()));
        let observer: CommandObserver = {
            let ready = ready.clone();
            let output = output.clone();
            std::sync::Arc::new(move |kind, text| {
                if kind == "stdout" && text.contains("first-marker") {
                    *output.lock().unwrap() = text.to_string();
                    ready.notify_one();
                }
            })
        };
        #[cfg(windows)]
        let command = "Write-Output first-marker; Start-Sleep -Seconds 2; Write-Output last-marker";
        #[cfg(not(windows))]
        let command = "echo first-marker; sleep 2; echo last-marker";
        let root = dir.clone();
        let running = tokio::spawn(async move {
            execute_command_observed(&root, command, std::time::Duration::from_secs(10), Default::default(), Some(observer)).await
        });
        tokio::time::timeout(std::time::Duration::from_secs(5), ready.notified()).await.unwrap();
        assert!(!running.is_finished());
        assert!(!output.lock().unwrap().contains("last-marker"));
        let result = running.await.unwrap().unwrap();
        assert_eq!(result.exit_code, Some(0));
        assert!(result.stdout.contains("last-marker"));
        remove_test_directory(dir);
    }
    #[tokio::test]
    async fn command_execution_uses_selected_directory_and_captures_failures() {
        let dir = test_directory("commands");
        fs::write(dir.join("marker.txt"), "project-marker").unwrap();
        #[cfg(windows)]
        let script = "Get-Content marker.txt; [Console]::Error.WriteLine('failure-marker'); exit 7";
        #[cfg(not(windows))]
        let script = "cat marker.txt; echo failure-marker >&2; exit 7";
        let result = execute_command(&dir, script, std::time::Duration::from_secs(15), Default::default()).await.unwrap();
        assert!(result.stdout.contains("project-marker"));
        assert!(result.stderr.contains("failure-marker"));
        assert_eq!(result.exit_code, Some(7));
        assert!(!result.timed_out && !result.cancelled);
        assert!(execute_command(&dir, " ", std::time::Duration::from_secs(1), Default::default()).await.is_err());
        remove_test_directory(dir);
    }

    #[tokio::test]
    async fn command_timeout_and_cancellation_stop_running_processes() {
        let dir = test_directory("command-stop");
        #[cfg(windows)]
        let script = "Start-Sleep -Seconds 20; Set-Content should-not-exist.txt late";
        #[cfg(not(windows))]
        let script = "sleep 20; echo late > should-not-exist.txt";
        let result = execute_command(&dir, script, std::time::Duration::from_millis(300), Default::default()).await.unwrap();
        assert!(result.timed_out && !result.cancelled);
        assert_eq!(result.exit_code, None);
        let cancel = std::sync::Arc::new(tokio::sync::Notify::new());
        let notifier = cancel.clone();
        let signal = tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            notifier.notify_one();
        });
        let result = execute_command(&dir, script, std::time::Duration::from_secs(15), cancel).await.unwrap();
        signal.await.unwrap();
        assert!(result.cancelled && !result.timed_out);
        assert_eq!(result.exit_code, None);
        assert!(!dir.join("should-not-exist.txt").exists());
        remove_test_directory(dir);
    }

    #[tokio::test]
    async fn command_output_is_bounded_while_pipe_is_drained() {
        let input = vec![b'x'; 128 * 1024];
        let output = command_output(input.as_slice()).await;
        assert!(output.len() < 66 * 1024);
        assert!(output.ends_with("[output truncated at 64 KiB]"));
    }

    fn test_directory(name: &str) -> PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("project-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }
    fn remove_test_directory(dir: PathBuf) {
        let allowed = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .canonicalize()
            .unwrap();
        let resolved = dir.canonicalize().unwrap();
        assert!(resolved.starts_with(&allowed) && resolved != allowed);
        fs::remove_dir_all(resolved).unwrap();
    }
    #[test]
    fn directory_pages_include_every_kind_without_recursive_limits() {
        let dir = test_directory("pages");
        for name in [".git", "node_modules", "target", "dist", "models", "__pycache__"] {
            fs::create_dir_all(dir.join(name)).unwrap();
            fs::write(dir.join(name).join("visible.txt"), "contents").unwrap();
        }
        fs::write(dir.join(".env"), "fixture-only=true").unwrap();
        fs::write(dir.join("image.bin"), [0, 255, 1]).unwrap();
        for index in 0..1100 { fs::write(dir.join(format!("item-{index:04}.txt")), "").unwrap(); }
        let mut all = vec![];
        let mut offset = 0;
        loop {
            let page = directory_page(&dir, "", offset, 200).unwrap();
            assert!(page.entries.len() <= 200);
            assert_eq!(page.total, 1108);
            all.extend(page.entries);
            if let Some(next) = page.next_offset { assert!(next > offset); offset = next; } else { break; }
        }
        assert_eq!(all.len(), 1108);
        for name in [".env", ".git", "node_modules", "target", "dist", "models", "__pycache__", "image.bin", "item-1099.txt"] {
            assert!(all.iter().any(|entry| entry.name == name), "{name}");
        }
        assert_eq!(directory_page(&dir, "node_modules", 0, 200).unwrap().entries[0].path, "node_modules/visible.txt");
        let deep = (0..18).map(|i| format!("level-{i}")).collect::<Vec<_>>().join("/");
        fs::create_dir_all(dir.join(&deep)).unwrap();
        fs::write(dir.join(&deep).join("deep.txt"), "deep").unwrap();
        assert_eq!(directory_page(&dir, &deep, 0, 200).unwrap().entries[0].name, "deep.txt");
        assert!(directory_page(&dir, "../escape", 0, 200).is_err());
        remove_test_directory(dir);
    }
    #[test]
    fn project_creation_edit_conflict_and_paths() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("project-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let dir = dir.canonicalize().unwrap();
        let state = Projects::default();
        assert!(root(&state, "unselected").is_err());
        let project = register(&state, dir.clone()).unwrap();
        assert_eq!(root(&state, &project.id).unwrap(), dir);
        for name in [
            "../escape",
            "/root",
            "C:/root",
            "a\\b",
            "CON.txt",
            "a/../b",
            "a.",
            "",
        ] {
            assert!(checked_path(&dir, name).is_err(), "{name}");
        }
        let make = |text: &str, expected: Option<&str>| ProjectFile {
            name: "src/hello.txt".into(),
            content: text.into(),
            bytes: None,
            expected_content: expected.map(str::to_owned),
        };
        write_files(&dir, &[make("안녕", None)]).unwrap();
        assert!(write_files(&dir, &[make("wrong", None)]).is_err());
        assert!(write_files(&dir, &[make("wrong", Some("stale"))]).is_err());
        write_files(&dir, &[make("수정됨", Some("안녕"))]).unwrap();
        assert_eq!(read_text(&dir.join("src/hello.txt")).unwrap(), "수정됨");
        let mut document = ProjectFile { name: "report.docx".into(), content: "한글 본문".into(), bytes: None, expected_content: None };
        assert!(write_files(&dir, &[document]).is_err());
        document = ProjectFile { name: "report.docx".into(), content: "한글 본문".into(), bytes: Some(b"PK\x03\x04test-document".to_vec()), expected_content: None };
        let original = document.bytes.clone().unwrap();
        write_files(&dir, &[document]).unwrap();
        assert_eq!(fs::read(dir.join("report.docx")).unwrap(), original);
        assert!(write_files(&dir, &[ProjectFile { name: "fake.hwp".into(), content: "plain text".into(), bytes: Some(b"plain text".to_vec()), expected_content: None }]).is_err());
        fs::remove_file(dir.join("report.docx")).unwrap();
        let mut result = FileList {
            files: vec![],
            directories: vec![],
            truncated: false,
        };
        list(&dir, &dir, 0, &mut result).unwrap();
        assert_eq!(result.files, vec!["src/hello.txt"]);
        assert_eq!(result.directories, vec!["src"]);
        assert!(dir.starts_with(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .canonicalize()
                .unwrap()
        ));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn creates_nested_directories_without_changing_project_root() {
        let dir = test_directory("directories");
        let state = Projects::default();
        let project = register(&state, dir.clone()).unwrap();
        create_directory(&dir, "src/empty").unwrap();
        create_directory(&dir, "empty").unwrap();
        create_directory(&dir, "src/empty").unwrap();
        assert_eq!(root(&state, &project.id).unwrap(), dir);
        assert!(create_directory(&dir, "../outside").is_err());
        fs::write(dir.join("file.txt"), "content").unwrap();
        assert!(create_directory(&dir, "file.txt/nested").is_err());
        let mut result = FileList {
            files: vec![],
            directories: vec![],
            truncated: false,
        };
        list(&dir, &dir, 0, &mut result).unwrap();
        assert_eq!(result.files, vec!["file.txt"]);
        assert_eq!(result.directories, vec!["empty", "src", "src/empty"]);
        assert!(!result.truncated);
        remove_test_directory(dir);
    }
    #[test]
    fn listing_limits_combined_files_and_directories() {
        let dir = test_directory("listing-limit");
        fs::write(dir.join("000-file.txt"), "test").unwrap();
        for index in 0..1005 {
            fs::create_dir(dir.join(format!("folder-{index:04}"))).unwrap();
        }
        let mut result = FileList {
            files: vec![],
            directories: vec![],
            truncated: false,
        };
        list(&dir, &dir, 0, &mut result).unwrap();
        assert_eq!(result.files.len(), 1);
        assert_eq!(result.files.len() + result.directories.len(), 1000);
        assert!(result.truncated);
        remove_test_directory(dir);
    }
    #[test]
    fn remembers_restores_and_forgets_only_saved_selection() {
        let dir = test_directory("persistence");
        let project_dir = dir.join("workspace");
        fs::create_dir(&project_dir).unwrap();
        let project_dir = project_dir.canonicalize().unwrap();
        let config = dir.join("settings/project_workspace.json");
        assert!(remembered_project(&config).unwrap().is_none());
        let state = Projects::default();
        let project = register_and_remember(&state, project_dir.clone(), &config).unwrap();
        assert_eq!(root(&state, &project.id).unwrap(), project_dir);
        assert_eq!(
            remembered_project(&config).unwrap(),
            Some(project_dir.clone())
        );
        let restored_state = Projects::default();
        let restored = register(
            &restored_state,
            remembered_project(&config).unwrap().unwrap(),
        )
        .unwrap();
        assert_eq!(root(&restored_state, &restored.id).unwrap(), project_dir);
        remember_project(&config, &project_dir).unwrap();
        forget_remembered_project(&config).unwrap();
        assert!(remembered_project(&config).unwrap().is_none());
        forget_remembered_project(&config).unwrap();
        fs::write(&config, r#"{"version":1,"path":"relative/path"}"#).unwrap();
        assert!(remembered_project(&config).is_err());
        fs::write(&config, vec![b'x'; 16 * 1024 + 1]).unwrap();
        assert!(remembered_project(&config).is_err());
        remember_project(&config, &project_dir).unwrap();
        fs::remove_dir(&project_dir).unwrap();
        assert!(remembered_project(&config).unwrap().is_none());
        remove_test_directory(dir);
    }
    #[test]
    fn chat_export_creates_only_new_child_without_changing_remembered_base() {
        let dir = test_directory("chat-export");
        let config = dir.join("base.json");
        let state = Projects::default();
        let base = register_and_remember(&state, dir.clone(), &config).unwrap();
        let output = create_export_folder(&state, &base.id, "분석 결과").unwrap();
        assert_eq!(root(&state, &output.id).unwrap(), dir.join("Lemonade Chat/분석 결과"));
        assert_eq!(remembered_project(&config).unwrap(), Some(dir.clone()));
        fs::write(dir.join("Lemonade Chat/분석 결과/analysis.R"), "x <- 1").unwrap();
        for name in ["분석 결과", "../escape", "a/b", "C:\\escape", "", "NUL"] {
            assert!(
                create_export_folder(&state, &base.id, name).is_err(),
                "{name}"
            );
        }
        assert_eq!(
            fs::read_to_string(dir.join("Lemonade Chat/분석 결과/analysis.R")).unwrap(),
            "x <- 1"
        );
        assert_ne!(
            export_config_path().unwrap(),
            workspace_config_path().unwrap()
        );
        remove_test_directory(dir);
    }
    #[test]
    fn chat_and_agent_config_and_paths_are_distinct() {
        assert_ne!(scoped_workspace_config(WorkspaceScope::Chat).unwrap(), scoped_workspace_config(WorkspaceScope::Agent).unwrap());
        let base = test_directory("scope-paths");
        assert!(paths_overlap(&base.join("agent"), &base.join("agent")));
        assert!(paths_overlap(&base.join("agent"), &base.join("agent/sub")));
        assert!(paths_overlap(&base.join("agent/sub"), &base.join("agent")));
        assert!(!paths_overlap(&base.join("agent"), &base.join("agent-copy")));
        assert!(!paths_overlap(&base.join("agent"), &base.join("Lemonade Chat/report")));
        #[cfg(windows)]
        assert!(paths_overlap(&base.join("Agent"), &base.join("agent/sub")));
        let chat_config = base.join("chat.json");
        let agent_config = base.join("agent.json");
        fs::create_dir(base.join("chat")).unwrap();
        fs::create_dir(base.join("agent")).unwrap();
        remember_project(&chat_config, &base.join("chat")).unwrap();
        remember_project(&agent_config, &base.join("agent")).unwrap();
        forget_remembered_project(&chat_config).unwrap();
        assert!(remembered_project(&chat_config).unwrap().is_none());
        assert_eq!(remembered_project(&agent_config).unwrap(), Some(base.join("agent")));
        remove_test_directory(base);
    }

}
