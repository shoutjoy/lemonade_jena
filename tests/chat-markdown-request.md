# 채팅으로 학술검색·이어쓰기 Markdown 파일 요청

현재 대화에서 `학술검색 내용과 응답(이어쓰기 포함)을 모두 한 개의 .md 파일로 만들어줘`를 전송하면 로컬에서 파일 응답을 생성한다. `/export md`도 지원한다. 파일 버튼은 Windows 저장 창을 열며 브라우저에서는 다운로드한다. 모델 추론과 검색을 다시 실행하지 않는다.

요청 이전의 모든 메시지를 순서대로 내보낸다. 대화 본문에 추가된 검색 서지정보·초록·DOI·링크, 최초 답변, 이어쓰기 질문과 답변, 한글·표·코드 블록을 보존한다. 검색 화면에서 보기만 한 자료와 논문 전체 본문은 수집하지 않는다. 파일 응답은 메시지 수와 파일명만 기록하여 전체 대화를 중복 저장하지 않으며, 대화 기록 저장 설정을 따른다. 기존 버튼은 그 요청 이전의 메시지 범위를 사용하고, 이후 내용을 포함하려면 다시 요청한다.

## 검증 (2026-12-09)

- `npm run typecheck`: 설치 소스와 배포 소스 모두 통과.
- `node tests/markdown-request.runtime.cjs`: 요청·비요청 구분, 한글·영문 요청, 파일명 정리, 저장 참조 검사, 이어쓰기 포함과 이후 메시지 제외 통과.
- `node tests/conversation-export.runtime.cjs`: UTF-8, 한글·표·코드 블록, 미디어 정책, Windows 파일명 검사 통과.
- `PLAYWRIGHT_CHANNEL=chrome node tests/research-search.runtime.cjs`: 기존 검색 자료 가공 회귀 검사 통과.
- Playwright `conversation-export.spec.ts`, `markdown-request.spec.ts`: 기존 복사·파일 다운로드·대화 저장과 신규 채팅 요청·오프라인 내보내기·전체 원문 비교·재로드 후 재다운로드 통과. 설치된 Chrome을 사용했다.
- 최종 UI 조정 후 `markdown-request.spec.ts` 재검사 통과.

코드 경로: `source/src/app/src/features/chatHistory/markdownRequest.ts`, `source/src/app/src/components/ChatView.tsx`. 기존 전체 소스를 사용한 구현이며, 바이너리 역공학 결과를 근거로 한 변경은 아니다. 신규 Windows 저장 창 자체의 수동 조작 검사는 이번 작업에서 수행하지 않았으며 기존 `save_markdown` 명령을 재사용한다.
