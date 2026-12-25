# AI 파일과 코드 ZIP 다운로드 검증

구현 범위: `create_download` / `export_chat_history` 로컬 채팅 도구, 답변 코드 블록의 개별 파일·ZIP 다운로드, 대화 전체 Markdown·코드 ZIP, 생성 파일의 로컬 대화 기록 복원, Windows 저장 위치 선택 명령.

검증:

- `node tests/generated-files.runtime.cjs`: 위험한 경로·중복 이름·크기 제한, 한글 파일명, Python 표준 ZIP 판독기의 CRC·내용 비교, 도구 결과, 기록 직렬화, 브라우저 다운로드 처리 통과.
- `node tests/chat-tool-media-persistence.runtime.cjs`, `node tests/chat-history-default.runtime.cjs`, `node tests/markdown-request.runtime.cjs`: 기존 미디어 제거·대화 저장 기본값·Markdown 요청 구분 회귀 검사 통과.
- `node scripts/generated-files-web-smoke.cjs`: 격리 Chrome에서 실제 `.py`·`.md` 다운로드, UTF-8 원문 비교, 답변 ZIP과 대화 ZIP의 파일 목록·CRC 검사, 새로고침 후 생성 파일 복원 통과.
- `scripts/Build-App.ps1`: TypeScript 검사, production webpack, Rust Windows release 빌드로 payload와 manifest 갱신.
- `node scripts/generated-files-native-smoke.cjs`: 최종 Windows 실행 파일의 격리 WebView2 프로필에서 생성 파일 복원, 개별 파일·답변 ZIP·대화 ZIP 버튼 표시 통과. 설치본과 payload의 SHA-256 일치 확인 후 앱 재실행.

Windows 저장 창이 열리는 것은 확인했으나 현재 자동화 환경에서 창의 입력 컨트롤을 찾지 못했다. 저장 창을 통한 최종 디스크 쓰기는 자동 검증 범위에 포함하지 않는다. 네이티브 화면 검사는 별도 `scripts/generated-files-native-smoke.cjs`에서 격리 WebView2 프로필을 사용한다. 테스트 산출물은 Git에서 제외된 `.test-work/`에만 저장한다.

생성 파일은 UTF-8 텍스트로 제한하며, 한 묶음 최대 100개·합계 5MB이다. `create_download`는 코드를 실행하거나 디스크에 쓰지 않는다. 별도 프로젝트 폴더 기능에서는 선택한 폴더에 `write_project_files`가 직접 저장하며, [프로젝트 폴더 검증](project-folder-editing.md)을 참고한다. 도구 호출 지원 여부와 AI가 작성한 파일 내용의 정확성은 사용 모델에 따라 달라진다.
