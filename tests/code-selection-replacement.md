# Ctrl+L 코드 선택과 응답 대체 검증

- 코드 보기와 편집에서 선택한 범위를 Ctrl+L로 가져오고 채팅 입력창에 포커스를 옮긴다.
- 선택하지 않으면 열린 파일 전체를 가져온다. 12,000자를 넘으면 더 작은 범위를 선택하도록 안내한다.
- 원문은 gzip 첨부로 저장한다. 내려받은 파일을 풀면 선택한 원문과 일치한다.
- 모델 요청에는 현재 선택 원문만 전달한다. gzip/base64와 선택 밖 코드는 요청에 포함하지 않는다.
- 응답 코드의 선택 영역 대체 버튼으로 미리보기, 취소, 적용을 지원한다.
- 가져온 이후 초안이 바뀌면 대체를 거부한다. 적용 후에는 Ctrl+S로 저장한다.
- 줄의 일부만 선택했을 때 코드 블록의 마지막 개행 때문에 나머지 줄이 갈라지지 않는다.
- 저장된 대화에서 압축 첨부가 복원된다. 앱 재시작이나 탭 닫기 후에는 기존 대체 연결을 재사용할 수 없다.
- 한글 IME의 `KeyL`과 채팅 입력창으로 이동한 뒤의 Ctrl+L도 마지막 선택 영역을 가져온다.
- 답변의 문서 넣기는 기억한 커서 위치에 삽입하거나 현재 선택 영역을 대체한다. 선택이 없으면 영역 대체를 거부한다.
- 실시간 입력은 커서/문서 끝에서 누적 응답을 중복 없이 갱신하고 나머지 문서를 보존한다. 종료된 입력 세션의 늦은 갱신은 거부한다.
- 채팅 하단 실시간 입력으로 모의 답변을 생성하면 편집기와 최종 답변이 일치한다.

자동 검증: `node source/src/app/scripts/code-selection-smoke.cjs`

테스트는 격리된 Chrome 프로필과 모의 모델 응답을 사용하며 사용자 파일을 수정하지 않는다. 증거 화면은 Git에서 제외된 `.test-work/code-selection/`에 저장한다.

Windows 실행 파일 검증: PowerShell에서 `$env:LEMONADE_SELECTION_NATIVE='1'; node source/src/app/scripts/code-selection-smoke.cjs`.

파일 지정 에이전트 검증: `node source/src/app/scripts/generated-files-native-smoke.cjs`. 격리된 WebView2 프로필·모의 파일 호스트·모의 모델로 파일 지정 전 저장, 대상 도구 제한, 실제 구조화된 읽기 → 부분 수정 → 저장 → 최종 응답 및 편집기 갱신을 확인한다. `node source/src/app/tests/generated-files.runtime.cjs`는 지정 외 파일 거부, 읽기 전 수정 거부, 원문 충돌과 연속 수정의 원문 추적도 검증한다. 실제 모델의 도구 호출 능력은 이 모의 테스트의 검증 범위에 포함되지 않는다.

네이티브 WebView2 검증: 앱이 종료된 상태에서 `$env:LEMONADE_SELECTION_NATIVE="1"; node source/src/app/scripts/code-selection-smoke.cjs`를 실행한다. 테스트는 격리된 WebView2 프로필과 모의 모델 응답을 사용하고 OS 저장 대화상자는 자동 조작하지 않는다.
