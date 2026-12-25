# Ctrl+L 원문 수정 에이전트 검증

Ctrl+L로 가져온 선택 영역을 에이전트가 같은 원본 편집 탭에 직접 수정한다. 새 파일·ZIP 또는 답변의 코드 블록 일부를 원문 대신 생성하지 않는다. Ctrl+S는 기존 파일 저장이며 에이전트 응답은 적용 사실과 되돌리기를 제공한다.

검증 항목:

- gzip 복원과 선택 범위만 모델에 전달하는 동작
- 실제 `replace_selected_text` 도구 호출과 성공 결과를 사용하는 후속 모델 요청
- Markdown 제목·본문·내부 코드 펜스 전체 보존, 선택 밖 원문 보존
- 생성 파일과 다운로드 버튼 미표시, 파일 탭 추가 없음
- 요청 후 다른 탭을 선택해도 Ctrl+L로 지정한 원래 탭만 수정
- 수정된 영역을 이어서 수정, 요청별 되돌리기, 취소된 응답 미적용
- 도구 미지원 시 수정 지시를 보존한 텍스트 요청과 엄격한 구조화 결과 적용
- 일반 설명·임의 코드 블록·변경된 원문에 대한 적용 거부
- 한 줄 일부 대체, CRLF 위치와 줄바꿈 보존, 12,000자 제한
- 적용 결과 저장·복원과 앱 재시작 후 만료된 되돌리기 거부

브라우저 검증: `node source/src/app/scripts/code-selection-smoke.cjs`

네이티브 검증: 앱을 종료한 후 `$env:LEMONADE_SELECTION_NATIVE="1"; node source/src/app/scripts/code-selection-smoke.cjs`

테스트는 격리된 프로필과 모의 모델을 사용한다. 실제 사용자 파일이나 OS 저장 대화상자를 자동 조작하지 않는다. 증거 화면은 Git에서 제외된 `.test-work/code-selection/`에 저장한다.

실제 로드된 모델로 검증하려면 `$env:LEMONADE_SELECTION_REAL_MODEL="Qwen3.5-4B-GGUF"; node source/src/app/scripts/code-selection-smoke.cjs`를 사용한다. 이 모드는 서버의 로드된 모델을 유지하고 격리된 테스트 문서에서 실제 모델의 원문 수정 도구 호출과 선택 밖 보존을 확인한다.
