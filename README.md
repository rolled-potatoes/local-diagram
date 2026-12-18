# Local Diagram

Apple Silicon Mac에서 로컬 `.excalidraw` 파일을 편집하는 앱이다. 설치 후에는 개발 서버나 인터넷 연결 없이 사용할 수 있다.

## 설치

1. 배포된 버전은 [GitHub Releases](https://github.com/rolled-potatoes/local-diagram/releases)에서 `Local-Diagram-<버전>-arm64.dmg`를 받는다. 다운로드한 DMG의 SHA-256을 `shasum -a 256 파일경로`로 구해 해당 버전의 검수값과 대조한다.
2. DMG를 열고 **Local Diagram.app**을 같은 창의 **Applications** 폴더로 드래그한다. 복사가 끝나면 Finder에서 디스크 이미지를 추출한다.
3. 응용 프로그램 폴더에서 **Local Diagram**을 연다. ⌘N으로 새 도식을 만들고 ⌘S로 저장한다. 기존 도식은 ⌘O로 여러 개 선택해 열 수 있다. 상단 탭을 눌러 도식 사이를 이동하고, 탭의 × 또는 ⌘W로 닫는다. 탭을 전환하면 편집 내용은 유지되며 실행 취소 이력은 초기화된다.

1.0.0은 ad-hoc 서명을 사용하며 Developer ID 서명과 Apple 공증이 없다. 인터넷에서 받은 앱은 Gatekeeper가 첫 실행을 차단할 수 있다. 경고가 표시되면 배포 출처와 해시를 확인하고, 이 앱을 허용할 때는 Apple의 개별 앱 승인 절차를 따른다. [Apple의 Mac 앱 열기 안내](https://support.apple.com/en-us/102445)

## 소스에서 빌드

Apple Silicon Mac에서 Node.js 24.22.1, npm, Xcode Command Line Tools(Swift 컴파일러)를 사용한다. 최초 의존성 설치에는 인터넷 연결이 필요하다.

앱은 Swift(AppKit)로 작성한 창이 macOS 내장 WKWebView에 편집기를 띄우는 구조다. 문서·탭·저장 처리는 `macos/`, 편집기 화면은 `src/`에 있다. Electron을 쓰지 않아 앱 크기가 약 22MB다. [네이티브 전환 검증](verification/native.md)

```sh
npm ci
npm test
npm run build
```

빌드는 `release/Local Diagram-darwin-arm64/Local Diagram.app`을 서명하고, 같은 앱과 응용 프로그램 폴더 바로가기를 담은 `release/Local-Diagram-1.0.0-arm64.dmg`를 만든다. DMG는 빌드마다 이미지 메타데이터가 달라질 수 있으므로 배포할 때는 검수한 파일을 그대로 사용한다. [1.0.0 설치 검증과 SHA-256](verification/dmg.md)

### 실제 앱 검증

`npm run build:automation`은 테스트 전용 제어 채널을 포함한 앱을 같은 위치에 만든다. 이 앱으로 실제 키 입력, 마우스, 파일 패널, Finder 휴지통을 사용하는 검증을 실행한다. 한글 입력 검증은 입력 소스를 두벌식으로 바꿨다가 ABC로 되돌리고, PNG 복사 검증은 클립보드 내용을 바꾼다. 실행하는 터미널에 손쉬운 사용 권한이 필요하다. 배포 전에는 `npm run build`로 다시 빌드한다.

```sh
npm run build:automation
EVIDENCE_DIR=/private/tmp/local-diagram-native node tests/native.mjs
EVIDENCE_DIR=/private/tmp/local-diagram-native node tests/official.mjs
```
