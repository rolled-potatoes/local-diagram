# Local Diagram 검수 결과

Apple Silicon Mac에서 로컬 도식 파일을 만들고, 같은 경로에서 외부 편집자와 순서대로 수정하고, 충돌 시 양쪽 파일을 보존하는 흐름을 확인했다. 전달용 앱은 프로젝트의 `release/Local Diagram.app`이다. 앱을 연 뒤 ⌘N으로 시작하고 ⌘S로 저장한다. ⌘O 또는 Finder의 ‘다음으로 열기’로 기존 도식을 연다.

2026-12-08에 macOS 27.0(26A5425a), arm64에서 Local Diagram 1.0.0, Electron 45.6.1, Excalidraw 0.18.1, React 18.3.1을 검증했다. 입력 파일과 작업 중 파일의 기준 폴더는 `/private/tmp/local-diagram-verified.zcJLSC/`이다. 아래 링크는 검수 커밋에 보관한 사본이다.

| 조건 | 확인한 동작 | 파일·화면 근거 |
|---|---|---|
| 1. 오프라인 작성 | 개발 서버 없이 Finder에서 빈 창을 열었다. 별도 새 프로필에서는 첫 실행 전부터 Chromium을 닫힌 로컬 프록시로 보내 연결 실패를 실측한 뒤 사각형과 한글을 저장했다. 렌더러 오프라인 모드에서도 ⌘N·⌘S와 macOS 저장 패널로 ‘기획 도식.excalidraw’를 작성했다. JSON 장면 버전은 2, 로컬 도식 글꼴 응답은 200, HTTP(S) 응답은 0건이었다. | [오프라인 새 프로필](evidence/01-cold-offline.png) · [기획 도식 저장본](evidence/01-원본.excalidraw) · [자산 응답](evidence/01-responses.json) |
| 2. 열기 경로 | 공식 편집기에서 사각형 두 개, 두 도형에 연결한 화살표, 한글 라벨, 삽입 SVG를 만들었다. 한글·공백이 있는 파일을 ⌘O의 실제 열기 패널로 선택했다. 종료 상태와 실행 중에 각각 Finder ‘다음으로 열기’와 절대 경로의 `open -a`를 실행하고 macOS 창의 문서 URL을 대조했다. | [파일을 연 화면](evidence/02-open.png) · [Finder 문서 URL](evidence/02-finder.json) |
| 3. 편집·호환 | R·A·T, ⌘Z, 도형 Delete를 실행하고 파일이 남는지 확인했다. 두벌식 키 입력으로 ‘한글’이 조합됐고 조합 중 R 키 이벤트에서도 텍스트 입력기가 유지됐다. 저장 후 앱을 재시작해 다시 열었다. 별도 Chrome에 공식 Excalidraw만 띄워 도형 ID·위치·크기, 양쪽 연결과 이미지 데이터를 비교했다. | [편집 결과](<evidence/03-편집 결과.excalidraw>) · [한글 조합 기록](evidence/03-ime.json) · [별도 공식 편집기](evidence/03-official-sdk.png) |
| 4. 같은 파일 교환 | 외부에서 최신 저장본의 라벨을 바꾸고 앱에 포커스를 주자 갱신 알림이 떴다. 사각형을 추가해 저장한 뒤 별도 편집기에서 두 변경과 기존 연결을 확인했다. 같은 경로를 다시 열 때도 변경을 읽었고 두벌식 상태에서 macOS ⌘S로 두 변경을 저장했다. | [재읽기 화면](evidence/04-reloaded.png) · [교환 결과](<evidence/04-교환 결과.excalidraw>) · [상대 편집기 화면](evidence/04-official-sdk.png) |
| 5. 충돌 | 저장 직전 원본이 바뀌었을 때 취소하면 원본 바이트와 미저장 도형이 유지됐다. 사본을 저장한 뒤 두 파일을 각각 열었다. 디스크본 열기에서는 폐기 확인을 취소한 뒤 다시 확인해 외부판을 열었다. | [충돌 선택](evidence/05-conflict.png) · [외부 원본](<evidence/05-원본 충돌 직후.excalidraw>) · [내 사본](<evidence/05-사본 저장 직후.excalidraw>) · [폐기 후 화면](evidence/05-discarded.png) |
| 6. 전환·실패 | 새 문서, 다른 문서 열기, 창 닫기, 앱 종료를 취소한 뒤 계속 편집했다. 새 문서로 전환하기 전에 저장했고, 실제 쓰기 권한이 없는 폴더에서는 창 닫기와 종료가 중단되며 기존 바이트가 유지됐다. 권한을 복구해 저장한 뒤 종료되는 것을 확인했다. 깨진 장면은 현재 문서를 보존했고, 옮긴 파일은 새 경로에 저장됐다. | [깨진 장면](evidence/06-invalid.png) · [저장 오류](evidence/06-permission.png) · [종료 중 오류](evidence/06-quit-save-error.png) · [복구 사본](<evidence/06-복구 사본.excalidraw>) |
| 7. 휴지통 | 비슷한 이름의 두 파일에서 취소 후 두 파일이 남았다. 파일 잠금을 설정한 시험에서는 대상 경로와 macOS의 접근 권한 오류가 표시됐다. 잠금을 해제하고 폐기·이동을 확인하자 대상만 사라졌다. Finder 휴지통에 반영된 뒤 원래 폴더로 복원했고, 파일 바이트와 다시 열린 도식을 확인했다. | [대상과 폐기 안내](evidence/07-trash.png) · [이동 실패 원인](evidence/07-failed.png) · [복원 후 재열기](evidence/07-restored.png) |

**검증 범위.** 호스트 전체의 네트워크는 유지했다. Finder로 첫 실행하는 시험과 앱의 네트워크를 끊고 첫 실행하는 시험을 각각 수행했다. 파일 패널 자동화에서는 임시 경로를 시작 위치로 지정하고 실제 버튼을 눌렀다. 쓰기 실패 시험 한 건에서는 패널이 반환하는 경로를 주입한 뒤 실제 파일시스템의 거부를 검증했다. 호환성 비교에는 로컬에서 실행한 공식 SDK를 사용했다.

**저장 보장.** 읽었던 바이트를 다시 확인하고 같은 폴더의 임시 파일 쓰기와 동기화를 마친 뒤 원본을 교체한다. 새 파일은 그 사이에 같은 이름의 파일이 생기면 생성을 중단한다. 기존 파일의 최종 대조와 교체 사이에 별도 프로세스가 동시에 쓰는 경우까지 직렬화하는 잠금은 없다.

**빌드와 식별.** Node.js 24.22.1과 npm으로 `npm ci`, `npm test`, `npm run build`를 실행하면 작업 트리의 `release/Local Diagram-darwin-arm64/Local Diagram.app`에 로컬 서명된 앱을 만든다. 전달본과 검증본의 `app.asar` SHA-256은 `2dab0bbdd46ea873a0cd040e71f61b4b5fa8cf55570d7e1e8888acfb0f68a246`로 일치했다. 전달본의 arm64 실행 파일과 `codesign --verify --deep --strict`도 확인했다.

카드 `0bf95f15-f59c-4d6c-a02c-d92cf53493f5`의 승인 판본은 3, 실행 판본은 4, 실행 ID는 `49f9fc2d-13c1-41cf-b398-8195f63a33be`다. 로컬 기준·대상 브랜치는 `develop`, 기준 커밋은 `606d2fb`, 작업 브랜치는 `feature/0bf95f15`다. [검증 실행 기록](evidence/checks.log)
