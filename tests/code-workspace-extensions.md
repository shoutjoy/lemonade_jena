# 코드 작업실·MCP·스킬 검증

코드 작업실은 기존 프로젝트 폴더 기능 위에 파일 탐색기, 다중 탭, UTF-8 로컬 문서 가져오기, 구문 강조·줄 번호, 편집·저장 단축키, 정적 HTML/CSS 미리보기를 추가한다. 미리보기는 sandbox iframe과 별도 CSP로 격리하고 스크립트·외부 문서·네트워크 참조를 실행하지 않는다. 새 파일·기존 파일 저장은 기존 프로젝트 호스트의 상대 경로·원본 내용 검증을 재사용한다.

- `node scripts/code-workspace-smoke.cjs`: 브라우저 실제 UI에서 Python·JavaScript·HTML·CSS·style·txt·bat 탭 표시와 원문, 로컬 파일 가져오기, 편집·Ctrl+S 다운로드의 UTF-8 바이트, 창을 닫았다 열었을 때 초안 유지, 연결된 CSS 미리보기 및 스크립트 제거를 검사한다.
- `node scripts/generated-files-native-smoke.cjs`: Windows payload의 격리 WebView2에서 프로젝트 탐색기의 열기·편집·저장, HTML/CSS 미리보기 CSP, Playwright 설치 프리셋, MCP JSON 설정 가져오기, 브라우저 스킬 저장·활성 전환을 검사한다. 프로젝트 폴더 선택·파일 IPC와 MCP 목록은 이 화면 검사에서 모의 처리하며 외부 패키지를 설치하지 않는다.
- `node tests/generated-files.runtime.cjs`: 기존 ZIP·다운로드·프로젝트 호출 검증에 파일 언어 매핑과 HTML 참조 경로 정규화·범위 이탈 거부를 추가한다.
- Rust의 프로젝트 테스트는 실제 디스크의 파일 생성·수정·원본 충돌을 검증한다. MCP 호스트 테스트는 별도 npm 패키지 다운로드 없이 Node.js 모의 MCP 프로세스로 초기화·도구 조회·호출을 검증한다.
- `node tests/extensions.runtime.cjs`, `node tests/mcp-runtime.runtime.cjs`: 스킬 문서·활성화·크기 제한, npm 설정·MCP JSON 파싱·비밀 값 참조, 도구 선택·호출 계약을 검사한다.
- `cargo test --lib -- --nocapture`: 18개 테스트 통과. 프로젝트 쓰기·설정 회귀와 MCP stdio 호출·출력 제한·타임아웃 종료·HTTP JSON/SSE·세션 헤더를 포함한다.

실제 모델이 앱 코드를 정확히 생성하는지, 임의의 서드파티 MCP가 제대로 설치되는지, Playwright가 사용자의 사이트를 올바르게 조작하는지는 이 검사의 범위가 아니다. 패키지 설치·브라우저 도구 연결은 사용자가 해당 설정에서 실행한다. 스킬은 문서 지침이며 도구 설치 또는 권한 부여를 대신하지 않는다.

검사 프로필·다운로드·스크린샷은 `.test-work/`에만 저장하며 저장소에서는 제외한다.
