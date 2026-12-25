# Lemonade Jena

작성자: 박중희 (연세대 심리학과 겸임교수)  
강의파트: 생성형인공지능

로컬 생성형 AI를 사용하는 Lemonade의 수정 앱과 서버 배포 소스입니다. [GitHub 저장소](https://github.com/shoutjoy/lemonade_jena)에서 Windows 설치 파일과 Windows·macOS·Linux 빌드 소스를 제공합니다. Windows 설치는 기존 설치를 찾아 업그레이드하고 앱과 서버를 현재 사용자 시작프로그램에 등록합니다. macOS·Linux는 아래 스크립트로 각 플랫폼에서 빌드하여 사용자 폴더에 설치합니다.

데스크톱 앱에서 `Ctrl + =`(또는 `Ctrl + +`)로 UI 글자와 화면 요소를 확대하고, `Ctrl + -`로 축소할 수 있습니다. 입력창에서도 동작하며 숫자 키패드의 `+`·`-`도 지원합니다. 배율은 50~250% 범위에서 한 번에 10%p씩 변경되고 앱을 다시 실행하면 기본 배율로 돌아갑니다. macOS에서는 `⌘` 키도 사용할 수 있습니다.

## 폴더에 앱 만들기와 파일 수정

Windows 데스크톱 앱의 채팅 입력창 아래 **프로젝트 폴더**를 펼치고 **폴더 선택**을 누르세요. 선택 창에서 새 폴더를 만들거나, 선택한 폴더 안에 이름을 입력하고 **새 폴더 만들고 선택**을 누를 수 있습니다. 이후 “이 폴더에 간단한 앱을 만들어 줘”, “src/main.py를 읽고 기능을 수정해 줘”처럼 요청하면 도구를 지원하는 모델이 선택 폴더의 파일을 읽고 생성·수정합니다. 폴더 선택은 이 앱의 채팅들에 적용되며 다음 실행 때도 복원합니다. **폴더 연결 해제**로 해제할 수 있습니다.

**프로젝트 파일** 목록에서 파일을 열어 내용을 직접 고치고 **파일 저장**을 누르거나 **새 파일**로 상대 경로와 내용을 입력할 수도 있습니다. 외부에서 변경된 파일은 다시 열고 수정해야 합니다. AI 답변 아래 **프로젝트 폴더에 저장**으로 코드 파일들을 하위 폴더 구조 그대로 저장할 수 있으며, 기존 파일을 덮어쓸 때 확인합니다. 기존 ZIP·개별 다운로드도 계속 사용할 수 있습니다.

파일 작업은 선택 폴더 내부의 UTF-8 텍스트를 대상으로 하며 한 번에 최대 100개·전체 5MB를 지원합니다. 파일·폴더 목록은 합계 최대 1,000개·12단계이고 숨김 파일과 의존성·빌드 폴더는 제외합니다. 파일 실행·의존성 설치는 자동으로 수행하지 않습니다. 브라우저 버전은 기존 다운로드 방식을 사용합니다.

## 채팅 옆 Explorer와 로컬 프로젝트

업데이트했는데 상단 Explorer가 없다면 이전 `chat-save-addon/lemonade-app.exe`를 여는 바로가기인지 확인하세요. 설치와 `Start.ps1`은 `scripts/Repair-AppLaunchers.ps1`을 통해 해당 설치 폴더의 이전 앱 바로가기를 현재 `app/lemonade-app.exe`로 교정하고, 캐시된 실행 경로도 최신 앱을 열도록 이전 실행 파일을 갱신합니다. 변경 전 파일과 바로가기는 설치 폴더의 `jena-backups/launcher-repair-*`에 백업합니다. 서버·모델·대화 데이터는 이 교정의 대상이 아닙니다.

상단 **Explorer** 버튼을 누르면 채팅 왼쪽에 파일 탐색기와 편집기가 열립니다. 별도 팝업 없이 파일을 보면서 오른쪽 채팅을 계속 사용할 수 있습니다. **Explorer 접기·펼치기**, **편집기 접기·펼치기**로 필요한 부분만 표시하고 **너비** 슬라이더로 공간을 조절합니다. 폴더는 처음에는 접힌 상태이며 삼각형을 눌러 펼칩니다. **모든 폴더 접기**로 한 번에 정리할 수도 있습니다.

파일·폴더 이름, 열린 파일 탭 또는 상단 프로젝트 경로를 마우스 오른쪽 버튼으로 누르고 **파일 위치 경로 복사**를 선택하면 전체 경로가 클립보드에 복사됩니다. 저장 위치를 알 수 없는 생성 파일·브라우저로 연 파일은 **상대 경로 복사**로 표시됩니다. Esc 키 또는 메뉴 바깥 클릭으로 닫을 수 있습니다.

Explorer 안의 **프로젝트 폴더 열기**로 실제 PC의 로컬 폴더를 선택하세요. 파일을 누르면 편집 가능한 탭으로 열리고, **파일 저장 / Ctrl+S**는 같은 로컬 파일에 바로 저장합니다. 새 파일 경로와 **새 프로젝트 하위 폴더** 입력으로 파일·빈 폴더·중첩 폴더를 만들 수 있습니다. 파일을 다운로드하거나 다시 업로드할 필요가 없습니다. 마지막으로 선택한 폴더만 사용자 설정 `lemonade/project_workspace.json`에 기억하며 다음 실행 때 복원합니다. **프로젝트 연결 해제**는 이 기억과 파일 접근 연결을 해제합니다.

열린 프로젝트 파일의 **에이전트 파일 지정**을 누르면 현재 내용을 저장하고 채팅 하단에 수정 대상 파일이 표시됩니다. 요청을 전송하면 파일 도구를 지원하는 모델이 지정한 파일만 읽고 직접 수정·저장합니다. **지정 해제**로 일반 채팅으로 돌아갑니다. 파일 내용은 참고 데이터로 다루고, 외부 변경이 감지되면 덮어쓰기를 막습니다. 현재 열린 프로젝트 파일도 모델의 작업 문맥에 전달합니다. Explorer가 보이는 동안 파일 목록과 저장된 편집 탭은 약 2.5초 간격 및 AI 저장 직후 갱신됩니다. 사용자가 편집 중인 초안은 덮어쓰지 않으며, 디스크 내용이 달라진 파일은 **다시 읽기**로 확인한 뒤 수정해야 합니다.

로컬 폴더 기능은 데스크톱 앱에서 제공됩니다. 폴더를 연결하지 않은 상태에서도 열린 생성 파일들은 임시 Explorer에 폴더 구조로 표시되어 선택·편집할 수 있습니다. 이 임시 탭은 현재 앱 실행 중 유지되며 디스크 프로젝트를 대신해 영구 저장되는 공간은 아닙니다.

Explorer는 선택한 폴더의 숨김 항목, `.git`, `node_modules`, `dist`, `models` 등을 제외하지 않고 표시합니다. 하위 폴더는 펼칠 때 직접 읽으며 전체 프로젝트에 대한 1,000개·12단계 제한을 Explorer에 적용하지 않습니다. 한 폴더의 항목이 많으면 200개씩 표시하고 **더 보기 (표시 수 / 전체 수)**로 계속 불러옵니다. 현재 폴더의 전체 항목 수와 **파일 목록 새로고침**도 제공합니다. 링크·접근 권한 문제로 열 수 없는 항목은 이름을 남기고 이유를 안내합니다. 파일 이름 표시는 모든 형식을 지원하지만 내장 편집은 기존 UTF-8 텍스트 제한을 유지합니다. AI용 재귀 요약과 채팅 아래 간단 파일 목록의 제한은 별도입니다.

코드 작업실의 **코드 보기** 또는 **편집**에서 수정할 부분을 선택하고 **Ctrl+L**(macOS: **⌘L**) 또는 **선택 가져오기**를 누르세요. 오른쪽 채팅에 파일명·줄 범위와 gzip 압축 첨부가 표시됩니다. 선택이 없으면 현재 파일을 가져오며, 컨텍스트 절약을 위해 한 번에 최대 12,000자까지 지원합니다. 압축 원문은 첨부로 보관하고 **압축 파일 저장**으로 내려받을 수 있습니다. 모델에는 이번 요청의 선택 영역만 풀어서 전달하며 압축 데이터와 선택 밖 코드는 보내지 않습니다.

수정할 내용을 채팅에 입력해 전송한 뒤 답변 코드의 **선택 영역 대체**를 누르세요. 미리보기를 확인하고 **대체 적용**하면 원래 선택 영역이 편집기에서 바뀝니다. **Ctrl+S**로 저장을 마무리하세요. 가져온 뒤 원문을 편집했거나 탭을 닫고 다시 열었거나 앱을 재시작했다면 다시 가져와야 합니다. 저장된 대화에는 압축 첨부가 남지만 파일 대체 연결은 현재 열린 탭에서만 유지됩니다.

답변 아래 **문서 넣기**의 **← 커서 위치** 또는 **선택 영역 대체**로 답변 전체를 열린 문서에 넣을 수 있습니다. 편집기에서 정한 위치는 오른쪽 채팅으로 이동해도 유지됩니다. 채팅 하단 **실시간 입력**에서 **← 커서 위치** 또는 **| 가장 아래 부분 입력**을 선택하면 다음 답변을 생성하는 동안 문서에 입력합니다. 생성 중에는 대상 문서 편집이 잠기며, 완료·중지 후 **Ctrl+S**로 저장하세요. 파일 에이전트와 실시간 입력은 동시에 사용하지 않습니다. Ctrl+L은 한글 입력 상태에서도 동작하며, 채팅에 포커스가 있어도 마지막 선택 영역을 가져옵니다.

## 코드 작업실과 파일 미리보기

답변의 **파일명 열기** 또는 **모든 파일 열기**를 누르면 VS Code처럼 탐색기와 여러 파일 탭을 사용하는 **코드 작업실**이 열립니다. 채팅 아래 프로젝트 폴더의 **코드 작업실 열기**에서도 접근할 수 있습니다. `.py`, `.js`, `.html`, `.css`, `.style`, `.txt`, `.bat` 등을 코드로 읽고 편집할 수 있으며, 줄 번호와 언어별 구문 강조를 표시합니다. **내 파일 열기**로 PC의 UTF-8 문서를 가져올 수도 있습니다.

**편집** 후 `Ctrl+S`(macOS: `⌘S`)로 저장하고 `Ctrl+O`로 파일을 열며 `Ctrl+W`로 탭을 닫습니다. 선택한 프로젝트의 파일은 해당 경로에 저장하고, 생성 파일·별도로 연 로컬 파일은 저장 위치 선택 또는 다운로드로 저장합니다. **프로젝트 폴더에 저장**으로도 옮길 수 있습니다. 프로젝트 파일을 외부에서 수정했다면 **다시 읽기**로 최신 내용을 가져와야 합니다. 작업실 창을 닫아도 탭과 편집 초안은 현재 앱 실행 중 유지되지만, 저장 전 초안은 앱 종료 후 복원하지 않습니다.

HTML 탭의 **HTML 미리보기**는 HTML과 프로젝트 내부의 연결된 CSS·`.style`을 격리된 화면에서 표시합니다. 생성 파일은 **모든 파일 열기**로 관련 파일을 함께 열면 스타일 참조를 읽을 수 있습니다. 이 미리보기는 정적 문서용이며 JavaScript·Python·배치 파일 실행이나 npm 빌드를 수행하지 않습니다.

## MCP 앱과 사용자 스킬 추가

데스크톱 앱의 **Settings → MCP gateway**에서 **MCP 앱 설치·추가**를 사용합니다. **Playwright 브라우저 MCP 설치**는 Chrome을 사용하는 브라우저 도구의 설정을 채워 주며, 실행 명령·인수를 확인하고 **저장 및 연결**하면 npm 패키지를 내려받아 시작합니다. Node.js/npm과 Chrome이 설치되어 있어야 합니다. 다른 npm MCP 패키지도 이름·버전으로 추가할 수 있고, 기존 `mcpServers` 또는 `servers` JSON 설정을 파일이나 붙여넣기로 가져와 서버별로 검토·등록할 수 있습니다. HTTP MCP 주소와 직접 지정한 로컬 프로세스도 지원합니다.

외부 MCP는 이 PC의 데스크톱 앱에서 실행되며 사용자 설정 폴더의 `lemonade/mcp_servers.json`에 연결 설정을 저장합니다. 등록된 서버의 **연결·연결 해제·새로고침·삭제**를 사용할 수 있습니다. 연결 후 채팅의 **도구** 메뉴에서 해당 서버를 선택해야 모델이 그 도구를 사용할 수 있습니다. 인증 정보는 `${ENV_VARIABLE}` 참조로 지정하고 실제 값은 환경 변수로 설정한 뒤 앱을 다시 열어 주세요.

같은 화면의 **스킬 추가·관리**에서는 `SKILL.md`를 가져오거나 **브라우저 스킬 추가**, **새 스킬 작성**으로 작업 지침을 추가합니다. 스킬을 저장한 뒤 활성화하면 다음 채팅 요청부터 적용됩니다. 스킬은 이 앱에 보관하는 문서 지침이며, MCP 실행 프로그램이나 Codex·VS Code 확장을 자동 설치하는 형식은 아닙니다. 가져온 웹 문서의 도구 제한은 스킬을 활성화해도 유지됩니다.

## 개발 경로와 자동 커밋·푸시

이 PC의 개발 원본은 **`C:\CusorApps\14_PCapp\Lemonade_Jena`**입니다. `%LOCALAPPDATA%\lemonade_server`는 실행용 설치 폴더입니다. 새 개발과 업데이트는 원본 폴더에서 수행하며, 설치 폴더에서 발견한 변경도 원본에 반영한 뒤 빌드·설치합니다. 루트 `AGENTS.md`와 `.cursor/rules/development-root.mdc`에 이 규칙을 저장했습니다. 다른 프로그램의 임의 저장 경로까지 강제로 변경하는 설정은 아닙니다.

Git 원격은 `https://github.com/shoutjoy/lemonade_jena.git`, 자동 동기화 브랜치는 `main`입니다. 최초 인증은 이 PC에서 한 번 수행합니다.

```powershell
Set-Location 'C:\CusorApps\14_PCapp\Lemonade_Jena'
gh auth login --hostname github.com --git-protocol https --web
gh auth setup-git
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Enable-AutoSync.ps1
```

Windows 작업 스케줄러의 **Lemonade Jena GitHub AutoSync**가 로그인된 사용자 권한으로 2분마다 검사합니다. 처음 발견한 변경은 기다리고, 다음 검사에서도 파일이 같고 60초 이상 안정되었으면 새 파일·수정·삭제를 자동 커밋한 뒤 일반 푸시합니다. 저장 즉시 푸시하는 방식은 아니며 대개 마지막 수정 후 2~4분이 걸립니다. 로그아웃·절전·PC 종료 중에는 실행되지 않습니다. Python과 Git이 필요하고 GitHub 푸시 권한과 인증이 있어야 합니다.

개발 중에는 `.sync-pause`를 만들어 중간 결과 전송을 막고 검증 후 해제합니다. 자동 동기화는 소스 컴파일이나 테스트를 실행하지 않습니다. 앱·서버 수정 후 Windows 설치 파일도 갱신하려면 기존 빌드 스크립트를 실행해야 합니다.

```powershell
New-Item .sync-pause -ItemType File -Force
# source/ 또는 server-source/ 수정, 필요한 빌드와 검증 수행
# .\scripts\Build-App.ps1
# .\scripts\Build-Server.ps1
Remove-Item .sync-pause
python .\scripts\auto_sync.py --now  # 검증 완료 후 즉시 커밋·푸시
Get-Content .\.sync-state\sync.log -Tail 30
Get-ScheduledTaskInfo -TaskName 'Lemonade Jena GitHub AutoSync'

# 자동 동기화 해제
.\scripts\Enable-AutoSync.ps1 -Disable
```

네트워크·인증 오류 시 커밋은 로컬에 남고 다음 실행에서 푸시를 재시도합니다. 원격에 다른 변경이 있어 푸시가 거절되면 로그를 확인하고 개발자가 원격 이력을 통합해야 합니다. 강제 푸시나 자동 충돌 해결은 하지 않습니다. `main` 이외의 브랜치, 다른 원격, Git 작업 진행 중에는 중단합니다. 비밀키·개인 대화·모델은 저장소에 넣지 마세요. `.gitignore`가 모델·환경 파일·의존성·설치 백업과 로그를 제외합니다. 비정상 종료 후 잠금 파일이 남았다면 동기화 프로세스가 종료됐는지 확인한 뒤 `.sync-state/sync.lock`을 제거하세요.

## GitHub에서 운영체제별 설치

| 운영체제 | 설치 방식 | 기본 설치 위치 |
|---|---|---|
| Windows 10/11 x64 | Git clone 또는 소스 ZIP을 풀고 `Setup.cmd` 실행 | 기존 설치 또는 `%LOCALAPPDATA%\lemonade_server` |
| macOS | 수정 앱·서버를 로컬 빌드한 뒤 `install.sh` 실행 | `~/.local/share/lemonade-jena` |
| Linux 데스크톱 | 수정 앱·서버를 로컬 빌드한 뒤 `install.sh` 실행 | `~/.local/share/lemonade-jena` |

macOS·Linux는 Windows `payload/`를 실행하지 않습니다. 현재 제공하는 것은 소스 빌드 설치이며, 각 플랫폼의 실제 빌드 성공은 GitHub Actions 실행 결과에서 확인합니다. 모델과 GPU/NPU 백엔드는 설치 후 별도로 다운로드합니다. Linux 안내 명령은 Ubuntu 24.04 기준이며 다른 배포판은 패키지 이름을 조정해야 합니다.

### Windows

Git을 설치한 PowerShell에서 실행합니다. Git이 없으면 GitHub의 **Code → Download ZIP**으로 받은 파일을 모두 풀어 `Setup.cmd`를 실행하세요.

```powershell
git clone https://github.com/shoutjoy/lemonade_jena.git
Set-Location lemonade_jena
.\Setup.cmd
```

Windows 일반 설치에는 Node.js·Rust가 필요하지 않습니다. 기존 설치 업그레이드·백업·복원은 아래 Windows 상세 설명을 참조하세요.

### macOS

Xcode Command Line Tools, Homebrew, Node.js 20 이상, Rust/Cargo가 필요합니다. [Rust 설치 안내](https://rustup.rs)로 Rust를 준비하고 터미널을 다시 여세요.

```bash
xcode-select --install   # 이미 설치되어 있으면 생략
brew install cmake ninja pkg-config node rustup
rustup-init -y
source "$HOME/.cargo/env"
git clone https://github.com/shoutjoy/lemonade_jena.git
cd lemonade_jena
bash install.sh
"$HOME/.local/bin/lemonade-jena"
```

현재 Mac의 CPU 아키텍처로 빌드됩니다. macOS 앱은 로컬 빌드이며 Apple 공증 배포가 아닙니다. 시스템 보안 설정을 일괄 해제할 필요는 없습니다.

### Linux (Ubuntu 24.04)

Node.js 20 이상과 [Rust/Cargo](https://rustup.rs)를 먼저 설치합니다. Rust 설치 후 `source "$HOME/.cargo/env"`를 실행하세요.

```bash
sudo apt-get update
sudo apt-get install -y git build-essential cmake ninja-build pkg-config curl \
  libssl-dev libcurl4-openssl-dev zlib1g-dev libsystemd-dev libdrm-dev \
  libcap-dev libwebsockets-dev libwebkit2gtk-4.1-dev libsoup-3.0-dev \
  librsvg2-dev libayatana-appindicator3-dev patchelf
git clone https://github.com/shoutjoy/lemonade_jena.git
cd lemonade_jena
bash install.sh
"$HOME/.local/bin/lemonade-jena"
```

`install.sh`는 서버, 웹 리소스와 수정 데스크톱 앱을 빌드합니다. 관리자 권한으로 실행하지 마세요. 시작 명령이 로컬 서버 상태를 확인하고 필요하면 서버를 시작한 뒤 앱을 엽니다. 서버 로그는 `${XDG_STATE_HOME:-$HOME/.local/state}/lemonade-jena/server.log`에 저장됩니다. 기본 접속 주소는 `http://localhost:13305`이며 서버 인증을 설정했다면 서버를 별도로 시작하고 앱 설정에서 인증 정보를 입력하세요. macOS·Linux 로그인 자동 실행은 설정하지 않습니다.

### 업데이트와 빌드 결과 다운로드

설치한 저장소에서 `git pull --ff-only` 후 Windows는 `Setup.cmd`, macOS·Linux는 `bash install.sh`를 다시 실행합니다. 수정한 로컬 파일이 있다면 먼저 커밋하거나 별도로 보관하세요. Unix 설치는 새 버전을 `releases/`에 만들고 `current` 링크를 전환하므로 이전 버전이 남습니다. 실행 중인 작업을 마친 뒤 기존 서버와 앱을 종료하고 새 버전을 실행하세요.

GitHub **Actions → Install checks and native builds**는 `main` 푸시, PR 또는 수동 실행 시 Windows 설치·복원 테스트와 ZIP 패키징, Ubuntu·macOS 네이티브 빌드를 실행합니다. 성공한 실행의 **Artifacts**에서 운영체제와 CPU에 맞는 파일을 받습니다. Windows ZIP은 모두 풀어 `Setup.cmd`로 설치합니다. Unix tar.gz는 별도 폴더에 풀고 내부의 `linux-아키텍처/Start.sh` 또는 `macos-아키텍처/Start.sh`를 `bash`로 실행합니다. 해당 OS의 런타임 라이브러리는 필요합니다. Artifacts는 GitHub 로그인이 필요할 수 있으며 영구 Release 배포와는 다릅니다. Windows ZIP은 저장소에 포함된 검증용 payload를 사용하므로 소스 수정 후 빌드·갱신해서 커밋해야 합니다.

Unix 설치 제거는 서버와 앱을 종료한 뒤 `~/.local/bin/lemonade-jena`와 `~/.local/share/lemonade-jena`를 삭제합니다. 모델·대화·설정은 별도 사용자 프로필에 남습니다.

## 빠른 설치

1. `dist/Lemonade_Jena-1.0.0.zip`을 내려받아 **압축을 모두 풉니다**. 소스 폴더를 직접 복사해도 됩니다.
2. 실행 중인 AI 작업을 마친 다음 `Setup.cmd`를 두 번 클릭합니다.
3. 설치가 끝나면 서버와 새 앱이 실행됩니다. 모델은 앱의 모델 관리에서 설치합니다. 모델 다운로드에는 별도 인터넷 연결과 저장 공간이 필요합니다.

일반 사용자는 컴파일하거나 Node.js/Rust를 설치할 필요가 없습니다. Windows 10/11 x64와 Microsoft Edge WebView2 Runtime이 필요합니다. WebView2가 없다면 [Microsoft 공식 배포 페이지](https://developer.microsoft.com/microsoft-edge/webview2/)에서 Evergreen Runtime을 먼저 설치하세요. GPU/NPU 가속은 장치에 맞는 드라이버와 Lemonade 추론 백엔드가 필요합니다.

## 설치 동작

- `%LOCALAPPDATA%`, Program Files, 제거 프로그램 레지스트리, PATH, 실행 중인 프로세스 및 시작프로그램 바로가기로 기존 설치를 탐색합니다.
- 하나를 찾으면 그 위치를 업그레이드합니다. 여러 개라면 경로를 직접 지정하라는 메시지를 표시합니다. 없으면 `%LOCALAPPDATA%\lemonade_server`에 새로 설치합니다.
- 배포 파일의 SHA-256을 먼저 확인하고, 교체할 파일을 `설치폴더\jena-backups\날짜-ID\`에 백업합니다.
- 대상 폴더의 Lemonade 앱·서버를 종료하고 동봉 실행 파일과 서버 리소스를 교체합니다. 진행 중인 응답은 중단되므로 설치 전 마쳐 주세요.
- 사용자 설정, 모델과 대화 저장소는 삭제하지 않습니다. 앱의 기존 식별자를 유지합니다. 앱 버전 간 데이터 형식 호환성은 별도 문제이며, 저장되지 않았던 대화는 복구하지 못합니다.
- 현재 사용자의 Windows 시작프로그램 폴더에 `Lemonade Jena Server.lnk`, `Lemonade Jena App.lnk`를 만듭니다. 기존 공식 바로가기는 유지합니다. 서버의 단일 인스턴스 동작으로 중복 실행을 막습니다.
- 파일 교체·자동 실행 등록 중 실패하면 이전 파일과 두 바로가기를 복원합니다. 설치 후 실행 실패는 메시지를 확인하고 `Start.ps1`로 재시도할 수 있습니다.
- 동봉 서버는 **2026.43.3**, 수정 앱은 **26.50.0**입니다. 설치된 서버가 더 최신이면 기본적으로 중단해 의도하지 않은 다운그레이드를 막습니다. 이 배포는 동봉 버전을 설치하며 공식 최신 버전을 자동으로 받지는 않습니다.

Program Files에 설치된 기존 버전을 변경할 때만 관리자 PowerShell이 필요할 수 있습니다. 일반 사용자 설치는 관리자 권한이 필요하지 않습니다.

## PowerShell 사용법

아래 명령은 압축을 푼 폴더에서 실행합니다.

```powershell
# 탐색 결과와 설치 계획만 확인 (파일 교체/자동 실행 등록 없음)
powershell -NoProfile -ExecutionPolicy Bypass -File .\Install.ps1 -WhatIf

# 기존 설치 자동 업그레이드 또는 신규 설치 + 자동 시작 등록 + 즉시 실행
powershell -NoProfile -ExecutionPolicy Bypass -File .\Install.ps1

# 특정 위치에 설치
.\Install.ps1 -InstallDirectory 'D:\Apps\Lemonade'

# 자동 시작 등록과 즉시 실행을 생략
.\Install.ps1 -NoStartup -NoStart

# 수동 재실행
.\Start.ps1 -InstallDirectory "$env:LOCALAPPDATA\lemonade_server"

# 설치 출력에 표시된 백업으로 이전 버전과 자동 실행 상태 복원
.\Restore.ps1 -BackupDirectory 'C:\설치폴더\jena-backups\날짜-ID'
```

`-NoStartup`은 기존 등록을 제거하지 않고 이번 설치에서 등록을 생략합니다. 자동 시작을 끄려면 Windows 시작프로그램 폴더(`Win+R` → `shell:startup`)에서 두 Jena 바로가기를 삭제하세요. 기존 공식 Lemonade 자동 시작 등록도 있을 수 있습니다. 시스템 부팅 전 서비스가 아니라 **사용자 로그인 후 자동 실행**입니다.

최신 버전을 대체할 의도가 명확할 때만 `-AllowDowngrade`를 사용할 수 있습니다. `-StartupDirectory`는 테스트용 별도 바로가기 폴더를 지정하며, 기본값을 그대로 사용해야 Windows 자동 실행이 됩니다. 복원은 해당 백업 시점의 교체 파일만 되돌리며, 공식 MSI 등록·프로그램 제거 목록을 새로 만들거나 수정하지 않습니다.

## 추가한 대화 기능

- **Save chat history**: 대화 기록을 로컬에 저장하고 다음 실행 때 복원합니다. 기존 저장 설정을 따릅니다.
- **Copy conversation**: 현재 대화 전체를 역할별 Markdown으로 클립보드에 복사합니다.
- **Save Markdown**: Windows 저장 창에서 UTF-8 `.md` 파일을 내보냅니다. 한글·코드 블록·표를 보존합니다.
- **채팅으로 Markdown 파일 요청**: `학술검색 내용과 응답(이어쓰기 포함)을 모두 한 개의 .md 파일로 만들어줘` 또는 `/export md`를 입력하면 파일 저장 버튼이 있는 응답을 제공합니다. `"연구 결과.md"로 저장해줘`처럼 파일명을 지정할 수 있습니다. 모델이나 서버 연결 없이도 기존 대화에서 사용할 수 있습니다. 요청 전까지 현재 대화에 추가된 검색 참고자료(서지정보·초록·DOI·링크), 질문과 모든 이어쓰기 답변을 원문 순서대로 담습니다. 검색 창에서 보기만 하고 대화에 추가하지 않은 결과, 논문 전체 본문은 포함하지 않습니다. 생성이 끝나거나 중단된 뒤 요청하세요. 파일 저장을 취소하거나 실패하면 같은 버튼으로 재시도할 수 있으며, 대화 저장이 켜져 있으면 재실행 뒤에도 사용할 수 있습니다.
- **생성 세부 설정**: 기본 컨텍스트 8192, 출력 상한 8192, 온도 0.4, Top P 0.9, 제한 시간 580초입니다. 모델 옆 설정 창에서 값을 저장할 수 있습니다. 컨텍스트 변경은 모델을 다시 불러올 때 적용됩니다. 출력 토큰은 실제 로드된 모델의 컨텍스트와 입력 사용량을 기준으로 남은 공간 안에서 조절합니다.
- **새 질문 생성 한도 초기화**: 독립 질문은 기존 기록을 화면에 보존하고 현재 질문만 모델에 전달합니다. `생성 한도를 초기화해서 응답합니다.` 한 줄만 안내합니다. `이어서`, `방금 답변`, `더 설명해줘` 등 이전 내용을 참조하는 표현이 있으면 최근 주제의 맥락을 유지합니다. 이 구분은 저장·복원과 재시도에도 적용됩니다.
- **질문별 동작**: 질문 아래의 `질문복사`, `다시질문`, `질문편집`, `질문지우기`를 사용합니다. 다시질문은 기존 기록을 유지하고 맨 아래에 다시 전송합니다. 편집 후 전송은 해당 질문 이후를 새 답변으로 교체합니다. 지우기는 선택한 질문과 답변·이어쓰기를 제거하고 뒤의 새 질문을 보존합니다. 생성 중에는 변경 버튼을 잠급니다.
- **중단 답변 복구**: 연결 종료로 끊긴 답변의 본문을 보존합니다. 마지막 텍스트 답변의 `이어쓰기` 버튼으로 토큰 한도 표시 없이 짧게 끝난 응답도 이어쓸 수 있습니다. 원래 질문과 직전 답변 끝부분을 새 생성 요청으로 보내며 기존 기록을 유지합니다.
- **승인 후 이어쓰기**: 입력·출력·시간 제한에 도달하면 원래 요청과 직전 답변 일부를 담은 수정 가능한 이어쓰기 프롬프트를 표시합니다. `승인하고 이어쓰기`는 한 번 실행하고, `Auto`는 다음 제한에서도 자동으로 이어갑니다. `Auto 끄기`, 취소, 생성 중지로 자동 진행을 멈출 수 있습니다. 대화 기록은 보존되며 이어쓰기는 도구·추론 없이 실행합니다. 연속 두 번 답변을 생성하지 못하면 Auto를 해제합니다. Auto는 현재 실행 중인 앱의 대화별 선택이며 재시작 후에는 다시 승인해야 합니다.

대화 저장은 이 컴퓨터의 로컬 앱 프로필을 사용합니다. 첨부 미디어 원본, 내부 도구 호출 및 별도 추론 필드는 Markdown에 포함되지 않습니다. 답변 생성 중에는 완료하거나 중단한 뒤 내보내세요. 공식 Lemonade 업데이트가 수정 앱을 덮어쓰면 기능을 다시 적용해야 합니다.

## AI 파일 생성과 코드 다운로드

다운로드 파일은 확장자별 색상·아이콘·배지로 표시합니다. ZIP은 파란색, Python은 노란색, 셸 스크립트는 초록색, Markdown은 보라색이며 밝은 테마와 어두운 테마를 지원합니다. 긴 파일명은 줄바꿈하고 좁은 화면에서는 버튼을 한 줄씩 배치합니다.

채팅에서 “Python 프로그램을 파일로 만들어 줘” 또는 “프로젝트 파일들을 ZIP으로 만들어 줘”라고 요청하면 AI가 `create_download` 도구로 파일을 준비합니다. 답변 아래에서 개별 파일이나 전체 ZIP을 저장할 수 있습니다. 도구를 지원하지 않는 모델도 코드 블록을 출력하면 다운로드 버튼이 나타납니다. 파일명을 지정하려면 코드 블록 첫 줄에 `python filename=src/main.py`처럼 작성합니다.

대화 상단의 **대화·개발 코드 ZIP 다운로드**는 `conversation.md`와 답변별 코드·생성 파일을 함께 묶습니다. **Save Markdown**은 대화만 저장합니다. AI의 `export_chat_history` 도구로도 대화 Markdown을 준비할 수 있습니다. Windows 앱은 저장 위치 선택 창을, 웹 앱은 브라우저 다운로드를 사용합니다. 생성한 코드는 자동 실행하지 않습니다.

UTF-8 텍스트 파일을 한 번에 최대 100개, 합계 5MB까지 지원합니다. 대화 저장을 켜면 생성 파일 내용도 해당 로컬 대화 기록에 저장됩니다. 채팅 기록을 삭제하기 전에 필요한 파일을 다운로드하세요.

## 전체 소스와 재빌드

| 경로 | 내용 |
|---|---|
| `source/` | 공식 커밋 `6b853e9` 전체 소스 + 대화 저장·내보내기 수정 |
| `server-source/` | 동봉 서버와 같은 공식 `v2026.43.3` 전체 소스 |
| `payload/` | 바로 설치 가능한 Windows x64 실행 파일과 리소스 |
| `Install.ps1`, `Restore.ps1`, `Start.ps1` | 탐색·백업·교체·자동 실행 등록·복원·실행 |
| `scripts/` | 재빌드, 체크섬 생성, ZIP 패키징 |
| `tests/` | 격리된 경로에서 설치·업그레이드·오류 복원 테스트 |
| `manifest.json` | 배포 파일별 SHA-256 및 빌드 정보 |

앱 빌드: Node.js 20+, Rust MSVC, Visual Studio C++ Build Tools, Windows SDK와 WebView2 개발 환경이 필요합니다. 서버 빌드에는 추가로 CMake, Python 3 및 인터넷이 필요합니다. 원본 빌드 문서는 `source/AGENTS.md`, `server-source/AGENTS.md`를 참조하세요. 의존성 설치와 GPU별 백엔드·모델 다운로드는 별도입니다.

```powershell
.\scripts\Build-App.ps1
.\scripts\Build-Server.ps1 -Preset windows  # VS 2022 (VS 2026은 vs18)
.\tests\Test-Installer.ps1
.\scripts\Package.ps1
```

빌드 스크립트는 성공한 결과를 `payload/`에 복사하고 `manifest.json`을 갱신합니다. `Package.ps1`은 소스와 설치 파일을 `dist/Lemonade_Jena-1.0.0.zip`으로 묶습니다. 소스 빌드는 인터넷으로 npm/Cargo/CMake 의존성을 받으므로 오프라인 재현 빌드를 의미하지 않습니다. 기본 배포 ZIP에는 개발 의존성, 모델, 개인 설정, 대화 기록 및 설치 백업을 넣지 않습니다.

## 검증과 라이선스

`tests/Test-Installer.ps1`은 실제 사용자 시작프로그램 대신 임시 폴더를 사용하여 신규 설치, 기존 파일 복원, 시작프로그램 바로가기, 사용자 설정 보존, 실패 시 롤백, 경로 탈출 차단을 확인합니다. 실제 자동 시작은 로그아웃·로그인 후 확인할 수 있습니다.

Lemonade 원본은 MIT 라이선스입니다. 원본 저작권과 라이선스를 유지하며 상세 출처·바이너리 빌드 범위는 [NOTICE.md](NOTICE.md)를 확인하세요. 공식 프로젝트: [lemonade-sdk/lemonade](https://github.com/lemonade-sdk/lemonade).
