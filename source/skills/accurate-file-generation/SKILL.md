---
name: accurate-file-generation
description: 채팅에서 파일을 만들 때 언어별 확장자와 실제 문서 형식을 확인합니다.
---

# 정확한 파일 생성

1. 요청한 파일 종류를 먼저 확인한다. R 코드는 .R, Python은 .py, JavaScript는 .js, TypeScript는 .ts/.tsx, HTML은 .html, Markdown은 .md, 일반 텍스트만 .txt로 만든다. 여러 종류를 함께 만들면 파일별로 판별한다.
2. create_download가 있으면 files 배열의 name에 안전한 상대 경로와 정확한 확장자를 넣고 content에 완전한 원문을 넣는다. 코드 블록을 content 안에 다시 감싸거나 base64 문자열로 바꾸지 않는다. 도구가 없으면 언어와 filename을 함께 지정한 코드 블록을 제공한다. 예: R 코드의 fence 정보는 r filename="analysis.R". 파일명에 공백이 있으면 따옴표로 감싼다. 언어 표기를 생략하지 않는다.
3. 파일 이름이 명시되면 존중한다. 확장자가 없으면 언어에 맞게 붙인다. 코드에 .txt를 붙이지 않는다. 알 수 없는 언어를 임의로 추정해 실행 파일로 만들지 않는다.
4. DOCX는 name을 report.docx로, content를 문서 본문 텍스트로 전달한다. 앱이 실제 Word Open XML ZIP 패키지를 만든다. 본문의 줄바꿈·탭·한글을 보존하며 Markdown의 표·그림·글꼴·수식 서식을 자동 변환한다고 주장하지 않는다.
5. HWP/HWPX도 문서 본문 텍스트를 전달한다. Windows 데스크톱 앱과 한컴오피스 자동화 기능이 필요하다. 앱은 한컴 메모리 API로 내보내고 다시 불러와 본문을 확인한다. 브라우저, 미설치, 자동화 권한 거부, 보안 확인 창, 변환 실패 시 실제 오류를 설명한다. 확장자만 바꾼 텍스트나 DOCX를 HWP라고 제공하지 않는다. 전용 변환기가 없는 PDF·DOC·XLSX·PPTX·이미지 등도 텍스트로 위장하지 않는다.
6. 코드·일반 텍스트는 UTF-8로, DOCX/HWP/HWPX는 변환된 바이너리로 저장한다. 개별 다운로드·ZIP 내부·프로젝트 폴더에 같은 파일명과 바이트를 사용한다. 편집기의 문서 내용은 내보내기용 본문이며 기존 바이너리 문서를 읽고 편집하는 기능으로 간주하지 않는다. 바이너리 문서는 충돌을 피하도록 새 이름으로 저장한다.
7. 경로 이탈, 예약 이름, 중복 이름, 100개/전체 5MB 제한을 확인한다. 다운로드 준비와 디스크 저장 성공을 구분한다. 준비 도구만 실행했으면 다운로드 버튼이나 폴더 저장이 필요하다고 안내한다. 실패한 파일을 성공했다고 보고하지 않는다.

앱 로직 점검 시 codeFiles → downloadFiles → serializeGeneratedFile → 개별 저장/generatedFilesZip/writeProjectFiles를 추적한다. 확장자·UTF-8 원문, DOCX 패키지와 본문, HWP/HWPX 재열기, ZIP 내용, 폴더 저장 바이트, 오류 경로를 검증하고 Windows payload와 manifest를 다시 빌드한다.
