# 채팅 답변의 문서 실시간 입력

1. 채팅 하단 **새 문서**를 누르거나 **문서 열기**로 Explorer의 문서를 연다.
2. 편집기에서 입력할 커서 위치를 정한다.
3. **새 문서**를 만들면 실시간 입력이 자동으로 켜진다. 기존 문서를 열었을 때는 **문서 실시간 입력 켜기** 버튼을 누른다. 입력 위치를 선택한다.
4. 채팅 요청을 전송한다. 답변이 끝나기 전부터 문서에 입력되고, 생성 중에는 편집이 잠겨야 한다.
5. **중지**를 누르면 입력된 내용은 유지되고 편집이 가능해진다. 완료·중지 후 Ctrl+S로 저장한다.
6. 켜진 버튼을 다시 누르면 문서 입력이 꺼진다. 파일 에이전트나 Ctrl+L 원문 수정을 선택해도 꺼진다.

자동 검증:

- `node source/src/app/tests/document-stream.runtime.cjs`: 커서·문서 끝 입력, 누적 스트림 중복 방지, 주변 원문과 CRLF 보존, 종료 후 내용 유지, 동시 입력·대상 탭 닫기·외부 변경 보호.
- `node source/src/app/scripts/document-stream-smoke.cjs`: 격리된 Chrome과 모의 SSE 서버로 새 문서 자동 켜짐, 답변 완료 전 부분 입력, 버튼 상태, 커서 위치, 문서 끝 입력, 중지 후 늦은 토큰 미적용, 껐다가 두 번째 새 문서를 만들 때 재활성화를 검증한다. 프로덕션 renderer를 먼저 빌드한다.

답변별 문서 삽입 검증:

- 채팅 하단 **새 문서**는 빈 Markdown 탭을 만들며 기존 문서를 보존한다. **문서 열기**에서 기존 UTF-8 파일을 연다.
- 답변 아래 **문서 넣기**에서 커서 위치, 선택 영역 대체, 한 줄 아래, 문서 맨 아래를 선택한다. 한 줄 아래 삽입은 기존 다음 줄과 답변 사이의 줄바꿈을 유지한다.
- PowerShell: `$env:LEMONADE_DOCUMENT_ONLY='1'; node source/src/app/scripts/code-selection-smoke.cjs`. Windows payload 검증은 추가로 `$env:LEMONADE_SELECTION_NATIVE='1'`을 지정한다. 격리된 프로필에서 새 문서, 네 가지 삽입 위치, 포커스 이동 후 위치 유지, 기존 문서 탭 보존을 확인한다.
- 일반 선택 수정 에이전트 검증 시에는 위 환경 변수를 제거한다.

브라우저 검증 화면은 Git에서 제외된 `.test-work/document-stream/`에 저장한다. 실제 모델 응답과 사용자 파일 저장은 이 테스트의 검증 범위에 포함하지 않는다.

Windows payload의 동일한 스트리밍 검증은 PowerShell에서 `$env:LEMONADE_DOCUMENT_NATIVE='1'; node source/src/app/scripts/document-stream-smoke.cjs`로 실행한다. 별도 WebView2 프로필을 사용한다.
