# Lemonade Jena 개발 규칙

- 이 PC의 유일한 개발·배포 원본은 `C:\CusorApps\14_PCapp\Lemonade_Jena`이다. 작업 시작 시 이 경로로 이동한다.
- `%LOCALAPPDATA%\lemonade_server`는 실행용 설치 폴더다. 설치 폴더에서 발견한 수정은 원본에 반영하고 원본에서 빌드·설치한다.
- 앱 수정은 `source/`, 동봉 서버 수정은 `server-source/`에 반영한다. 사용자 모델·대화·설정·백업은 원본으로 복사하지 않는다.
- 작업 중 `.sync-pause` 파일을 만들고 검증 완료 후 삭제한다. 파일이 있으면 자동 커밋과 푸시가 중지된다. 실패하거나 미완료한 작업은 중지 상태를 유지하고 사용자에게 알린다.
- 앱/서버를 바꾸면 해당 `scripts/Build-*.ps1`로 Windows payload와 manifest를 갱신한다. 소스만 갱신한 경우 바이너리가 갱신되었다고 보고하지 않는다.
- 검증 후 `python scripts/auto_sync.py --now`로 커밋·푸시한다. 강제 푸시나 자동 충돌 해결을 하지 않는다.
- 비밀키, 토큰, 사용자 대화, 모델, 빌드 의존성을 커밋하지 않는다.
