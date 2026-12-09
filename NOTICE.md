# Third-party notices

Lemonade Jena의 설치·업그레이드 스크립트 및 배포 문서 작성자: 박중희 (연세대 심리학과 겸임교수).
강의파트: 생성형인공지능.

Lemonade 원본 저작권과 MIT 라이선스는 LICENSE, source/LICENSE 및 server-source/LICENSE에 보존되어 있습니다. 원본 프로젝트: https://github.com/lemonade-sdk/lemonade

- source/: 공식 커밋 6b853e9fa43551a87af361ff109789c82dfbc6cd의 전체 소스에 기존 로컬 대화 저장·Markdown 내보내기 수정 적용. 아카이브 재빌드 버전은 2026.50.0입니다.
- server-source/: 공식 v2026.43.3 태그의 전체 소스. payload/bin의 서버 실행 파일은 기존 설치에서 가져온 2026.43.3.0입니다. 이 작업에서는 서버 실행 파일을 재컴파일하지 않았습니다.
- payload/app/lemonade-app.exe: 기존에 빌드·검증한 로컬 수정판 앱 (26.50.0). 서명 여부와 별개로 manifest.json의 SHA-256으로 배포 후 변경을 탐지합니다. 해시 파일은 배포자 인증을 대신하지 않습니다.
- npm/Cargo/CMake 의존성은 각각의 원본 라이선스를 따릅니다. 개발용 의존성과 모델 가중치는 배포 ZIP에 포함하지 않으며 빌드/모델 설치 시 별도로 다운로드합니다.
