# 답변 복사

- **MD Copy**: 답변의 Markdown 원문을 그대로 복사합니다. 제목의 `###`, 굵게의 `**`, 표 구분자, 코드 펜스가 포함됩니다.
- **Render Copy**: 화면에 표시한 답변 본문을 HTML 서식과 일반 텍스트 두 형식으로 복사합니다. 제목·굵게·기울임·목록·표·코드를 서식 지원 편집기에 Ctrl+V로 붙여넣습니다. 일반 텍스트 입력 칸에는 Markdown 기호 없이 붙여넣습니다.

추론, 질문, 도구 로그, 통계, Copy·Wrap 같은 조작 버튼은 Render Copy에 포함하지 않습니다. 코드의 들여쓰기는 유지합니다. 표는 외부 편집기에서도 테두리를 표시할 수 있도록 셀 서식을 함께 복사합니다. 앱의 다크 테마 대신 문서용 밝은 배경과 검은 글자를 사용합니다.

이미지와 그림은 대체 텍스트로 처리합니다. 수식은 표시된 글자와 지원되는 서식을 복사하며 Word나 한글의 전용 수식 개체로 변환하는 기능은 아닙니다. 대상 앱이나 붙여넣기 옵션에 따라 일부 서식이 달라질 수 있습니다. 한글·Word에서는 서식을 유지하는 붙여넣기 옵션을 사용합니다.

질문 복사와 코드 블록의 Copy 동작은 그대로 유지합니다. 문서 브릿지의 문서 서식 모드는 한글·Word·지원 웹 입력 칸에 제목·강조·표를 반영합니다. Render Copy로 복사한 뒤 대상 앱에서 직접 붙여넣을 수도 있습니다.

Windows 앱에서는 기존 Tauri clipboard-manager의 writeHtml과 일반 텍스트 대체값을 사용합니다. 브라우저에서는 ClipboardItem의 text/html, text/plain을 함께 기록하고, 사용할 수 없으면 copy 이벤트로 같은 두 형식을 기록합니다. 서식 복사 실패를 원문 Markdown 복사로 바꾸어 성공으로 표시하지 않습니다.

검증: npm run typecheck, node scripts/render-copy-smoke.cjs. Markdown 원문, HTML/일반 텍스트 동시 복사, 실제 contenteditable/textarea 붙여넣기, 제목·굵게·표·목록·들여쓰기, 앱 조작 요소 제외, copy 이벤트 대체 경로, 네이티브 writeHtml 전달값을 확인합니다.

설치본 Windows 검증: 기존 앱을 종료한 뒤 node scripts/render-copy-native-smoke.cjs. 격리한 테스트 프로필의 답변으로 MD Copy와 Render Copy를 실행하고, 실제 Windows HTML Format과 일반 텍스트, UTF-8 조각 오프셋 및 한글·이모지·표를 확인합니다.
