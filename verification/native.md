# 네이티브(WKWebView) 전환 검증

Electron을 Swift(AppKit)와 macOS 내장 WKWebView로 바꿨다. 편집기 화면(`src/`)과 `.excalidraw` 파일 형식은 그대로다. 같은 기능을 가진 Electron 빌드보다 앱 크기가 약 92% 작고, 시작 시간과 메모리는 비슷하다.

2026-12-18에 macOS 27.0(26A5425a), Apple M3 Pro에서 검증했다. 비교 기준은 `origin/develop` 2437824의 Electron 45.6.1 빌드다.

## 크기와 실행 측정

| 항목 | Electron (2437824) | 네이티브 | 변화 |
|---|---|---|---|
| 앱 크기 | 274MB | 22MB | -92% |
| DMG 크기 | 145.9MB | 18.9MB | -87% |
| 실행 → 편집기 준비 (7회 중앙값) | 539ms (510–588) | 537ms (506–1077) | 같음 |
| 대기 5초 후 메모리 (전체 프로세스 합) | 171MB (4개) | 169MB (4개) | 같음 |

- 편집기 준비 시점은 창 제목이 문서 이름으로 바뀐 때다. 접근성 API로 5ms 간격으로 확인했다.
- 메모리는 macOS `footprint` 기준이다. 네이티브 빌드에는 앱이 띄운 WebKit 프로세스(WebContent, GPU, Networking)를 합산했다.
- 측정은 디스크 캐시가 채워진 상태에서 했다. 재부팅 직후의 첫 실행은 측정하지 않았다.
- 크기가 줄어든 이유는 Chromium과 Node.js를 앱에 넣지 않기 때문이다. 편집기 번들(약 20MB)은 두 빌드가 같다.
- 메모리는 대부분 Excalidraw를 실행하는 WebContent 프로세스(약 115MB)가 쓴다. 실행 엔진을 바꿔도 줄지 않는 부분이다.

## 동작 검증

`npm run build:automation`으로 만든 앱에서 `tests/native.mjs`와 `tests/official.mjs`를 실행했다. 키 입력, 마우스 드래그, 파일 패널, Launch Services, Finder 휴지통은 실제 macOS 입력과 앱을 사용했다. 테스트 전용 제어 채널은 페이지 상태를 읽는 데만 썼고, 배포 빌드에는 포함되지 않는다(`-D AUTOMATION`). [실행 기록](evidence/native/checks.log)

| 기존 검증 조건 | 확인한 동작 | 화면 근거 |
|---|---|---|
| 1. 오프라인 작성 | `diagram://editor` 밖으로 나간 요청 0건, 번들 글꼴 로드, 페이지의 `https` 요청 시도 차단. R 드래그, 두벌식 키 코드로 ‘한글’ 입력, 한글 조합 중 ⌘S는 저장을 시작하지 않았다. 이미지 도구로 macOS 열기 패널에서 PNG를 삽입했고, ⌘S 저장 패널로 새 파일을 저장했다. | [새 도식](evidence/native/01-new.png) |
| 2. 열기 경로 | 종료 상태에서 `open -a`로 한글·공백 파일을 열었다. 실행 중 `open -a`는 새 탭으로 열었다. ⌘O는 Excalidraw 자체 열기가 아닌 macOS 열기 패널로 연결됐고, 패널 취소 시 변화가 없었다. 미저장 탭의 ⌘W는 먼저 물었고, 취소하면 탭이 남고 폐기하면 파일에 쓰지 않고 닫혔다. | — |
| 3. 편집·호환 | 원본(연결 화살표, 이미지 포함)에 사각형과 한글 라벨을 추가해 같은 경로에 저장했다. 기존 요소의 ID·위치·연결·이미지 데이터가 유지됐다. 별도 Chrome의 공식 Excalidraw도 저장본을 같은 값으로 읽었다. | [편집 결과](evidence/native/03-edited.png) · [공식 SDK](evidence/native/04-official-sdk.png) |
| 4. 같은 파일 교환 | 외부에서 라벨을 바꾼 뒤 앱에 포커스를 주면 갱신 알림과 함께 디스크본을 열었다. 그 위에 그린 사각형을 저장했다. | [재읽기](evidence/native/04-reloaded.png) |
| 5. 충돌 | 저장 직전 외부 변경이 있으면 선택 창이 떴다. 취소하면 외부 바이트와 미저장 캔버스가 유지됐다. ‘다른 이름으로 저장’은 별도 사본에 저장했고 외부 파일은 바이트가 같았다. | [충돌 선택](evidence/native/05-conflict.png) |
| 6. 전환·실패 | 깨진 파일은 경로와 함께 오류를 표시했고 탭이 바뀌지 않았다. 쓰기 권한이 없는 폴더에서는 저장 오류를 표시하고 디스크 바이트와 미저장 상태를 유지했다. 권한을 되돌린 뒤 저장됐다. 미저장 상태의 ⌘Q는 먼저 물었고, 취소하면 앱이 유지되고 폐기하면 종료 코드 0으로 끝났다. | [깨진 장면](evidence/native/06-invalid.png) · [권한 오류](evidence/native/06-permission.png) · [종료 확인](evidence/native/06-quit.png) |
| 7. 휴지통 | 취소하면 파일이 남았다. 확인하면 선택한 파일만 휴지통으로 이동했다. Finder로 복원한 파일의 내용이 저장본과 같았다. | — |
| PNG 복사·내보내기 | ⇧⌥C(Excalidraw PNG로 복사)가 시스템 클립보드에 PNG를 기록했다. 페이지의 다운로드 링크(라이브러리·이미지 내보내기 경로)는 macOS 저장 패널로 같은 바이트를 저장했다. | — |
| 편집기 프로세스 종료 | WebContent 프로세스를 강제 종료하면 안내를 띄우고 앱이 종료 코드 0으로 끝났다. | — |

## 바뀐 구조

| 역할 | Electron | 네이티브 |
|---|---|---|
| 문서·탭·저장 순서 | `desktop/main.cjs` | `macos/Documents.swift` (같은 흐름을 옮김) |
| 원자적 파일 쓰기 | `desktop/files.cjs` | `macos/FileStore.swift`, 단위 시험 `tests/native/main.swift` |
| 편집기 연결 | preload의 `window.desktop`과 IPC | 같은 `window.desktop`을 WKUserScript로 주입하고 `callAsyncJavaScript`로 요청 |
| 자산 제공 | `diagram://` 프로토콜 | `diagram://` WKURLSchemeHandler, 번들 `dist` 밖 경로는 403 |
| 외부 연결 차단 | `webRequest`로 HTTP(S)·WS 차단 | 페이지 CSP와 WKContentRuleList로 HTTP(S)·WS·FTP 차단 |
| 문서 단축키 | `before-input-event` | 웹뷰보다 먼저 받는 `performKeyEquivalent`, 한글 조합 중에는 넘김 |
| 파일 선택·다운로드 | Chromium 파일 선택 API | `runOpenPanelWith`와 WKDownload를 macOS 패널로 처리 |
| 디스크 입출력 | libuv 스레드 | 백그라운드 작업으로 실행해 느린 볼륨에서도 창이 멈추지 않게 함 |
| 백그라운드 실행 | `backgroundThrottling: false` | macOS 14 이상은 `inactiveSchedulingPolicy = .none`, 편집기의 프레임 대기는 100ms 타이머와 경쟁 |

## 한계

- Electron 빌드는 Chromium을 함께 배포했다. 네이티브 빌드는 사용자의 macOS에 포함된 WebKit을 쓴다. 이번 검증은 macOS 27.0 한 버전에서만 했다. 최소 지원 버전은 macOS 13.0으로 지정했지만 그 버전에서 실행해 보지 않았다.
- 편집기 프로세스(WebContent)가 비정상 종료되면 저장하지 않은 편집은 복구할 수 없다는 안내를 띄우고 앱을 끝낸다. Electron 빌드에도 렌더러 복구 기능은 없었다.
- 탭을 바꾸면 실행 취소 이력이 초기화되는 기존 동작은 그대로다.
- Excalidraw가 브라우저 저장소에 두는 설정과 라이브러리는 Electron 프로필에서 옮겨 오지 않는다. 문서 파일에는 영향이 없다.
- 창을 최소화한 채 텍스트를 입력하던 중 종료하는 경우는 실행으로 확인하지 않았다. 대비 코드만 넣었다.
- `tests/native.mjs`는 화면과 손쉬운 사용 권한이 필요해 CI에서 실행하지 않는다. CI는 `npm test`(FileStore 단위 시험 포함)와 DMG 검증을 실행한다.
- 첫 전체 실행에서 시나리오 2의 첫 드래그가 한 번 실패했다. 대기 없이 다시 실행했을 때는 통과했다. 앱 활성화 직후의 입력 때문으로 보고 대기를 추가했고, 추가 후 전체 실행 1회가 통과했다.
