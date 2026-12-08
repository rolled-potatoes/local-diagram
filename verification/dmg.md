# Local Diagram 1.0.0 설치 검증

2026-12-08, Apple Silicon Mac(macOS 27.0, 26A5425a)에서 DMG를 응용 프로그램 폴더에 설치했다. 이미지를 분리한 뒤 설치본에서 한글이 포함된 도식을 저장하고, 앱을 재시작해 두 요소의 ID·배치·크기·내용을 대조했다. 개발 서버 없이 Electron 45.6.1과 Excalidraw 0.18.1을 사용했다.

## 검수한 파일

| 대상 | SHA-256 |
|---|---|
| `Local-Diagram-1.0.0-arm64.dmg` (144,996,424바이트) | `478fde3e815bcc00f0c213912421bf93297af7964b661b1844fcf366d80e33dd` |
| 앱 번들 전체의 파일 목록·내용·권한·링크 | `ec8d81c36e9f2bf25647156ec77a3705bce1f7dcae81658afd90eb0bbe0e5972` |
| `Contents/MacOS/Local Diagram` | `4fc12ab9beae481cbb9b2ff248cbbb33080b0da8c95558ba23fa63ad946afd29` |
| `Contents/Resources/app.asar` | `2dab0bbdd46ea873a0cd040e71f61b4b5fa8cf55570d7e1e8888acfb0f68a246` |

빌드 결과는 작업 트리의 `release/Local-Diagram-1.0.0-arm64.dmg`이다. Release 업로드용 사본을 프로젝트 루트의 `/Users/goorm/Documents/repositories/excalidraw-editor/release/Local-Diagram-1.0.0-arm64.dmg`에 보관했다. 두 파일의 SHA-256이 일치했다.

앱 번들은 디렉터리이므로 macOS의 tar로 상대 경로, 유형, 권한 비트, 링크 대상, 각 파일의 SHA-256을 기록하고 정렬한 목록을 해시했다. 선행 검수 앱, 이번 빌드 앱, 설치본에서 위 값이 같았다.

```sh
tar -cf - --format mtree --options '!all,type,link,mode,sha256' \
  -C '/Applications/Local Diagram.app' . | LC_ALL=C sort | shasum -a 256
```

## 인수조건 8

1. `npm test` 1건 통과 후 `npm run build`로 압축 읽기 전용 DMG(UDZO)를 생성했다. 빌드와 업로드용 사본의 `hdiutil verify` 결과는 모두 VALID, 이미지 CRC32는 `C0FAEDC1`이었다.
2. `hdiutil attach -readonly -nobrowse`로 마운트한 `/private/tmp/local-diagram-dmg.O0oThM/volume`이 `mount`에서 `read-only`로 표시됐다. 이미지 최상위의 `Local Diagram.app`과 `Applications -> /Applications` 링크를 확인했다. 선행 검수 앱과 이미지 안 앱을 `diff -qr --no-dereference`로 비교해 차이 0건을 확인했다.
3. 같은 이름의 설치본이 없는 것을 확인하고 이미지에서 `ditto`로 `/Applications/Local Diagram.app`에 복사했다. 이미지 안 앱과 설치본도 같은 비교를 통과했다. 이미지를 분리하고 마운트가 해제된 상태에서 설치본을 실행했다.
4. PID 64611에서 사각형과 ‘설치본 재열기’를 그리고 저장했다. macOS 저장 패널의 시작 위치를 임시 폴더로 지정하고 실제 저장 버튼을 눌렀다. 저장 경로는 `/private/tmp/local-diagram-dmg.O0oThM/설치본 검증.excalidraw`이며 표준 장면 JSON의 버전은 2였다. [저장본](<evidence/dmg/설치본 검증.excalidraw>) · [저장 화면](evidence/dmg/saved.png)
5. 앱을 종료하고 다시 실행했다. PID 64691에서 `open -a '/Applications/Local Diagram.app' <저장 경로>`로 열어 창의 경로를 확인하고 실제 저장 패널로 사본을 저장했다. 양쪽 장면의 사각형과 텍스트의 ID·좌표·크기·문자열이 같았고 원본의 해시도 유지됐다. 두 PID의 실행 파일 경로는 모두 `/Applications/Local Diagram.app/Contents/MacOS/Local Diagram`이었다. [재실행 기록과 파일 해시](evidence/dmg/installed.json) · [다시 연 화면](evidence/dmg/reopened.png) · [재열기 후 사본](<evidence/dmg/다시 연 도식.excalidraw>)

## 서명과 다운로드

설치본은 Mach-O arm64이며 앱 버전은 1.0.0이다. `codesign --verify --deep --strict --verbose`는 설치본을 유효하다고 판정했다. 상세 정보는 `Signature=adhoc`, `TeamIdentifier=not set`, `CDHash=c694babc09c07853ddddd70a344d41d72e1a6312`였다.

로컬에서 만든 설치본의 번들에는 인터넷 다운로드 격리 속성이 없었다. 이 Mac에서 `spctl --assess --type execute --verbose=4 '/Applications/Local Diagram.app'` 평가는 `rejected`(종료 코드 3)였다. Release에서 내려받은 파일은 첫 실행 시 차단될 수 있다. 원격 다운로드와 해당 경고 화면의 실측은 배포 후 확인할 항목이다. [Apple의 Gatekeeper 안내](https://support.apple.com/en-us/102445)

## 선행 검증과 원격 인계

조건 1은 선행 실행 `29495eb0-2f10-4386-95bb-83e06c100fd6`의 결합 시험을 인계했다. 새 프로필에 Chromium 프록시·DNS 제한을 적용한 뒤 Finder에서 시작해 같은 PID에서 ⌘N, 사각형·한글 작성, ⌘S와 저장 파일을 확인한 기록은 프로젝트 루트의 `release/verification-29495eb0/README.md`에 있다. 조건 2–7은 앱 번들의 일치를 확인해 기존 결과를 인계했다. [파일 편집과 충돌 검증](README.md)

카드 `0bf95f15-f59c-4d6c-a02c-d92cf53493f5`, 판본 6, 실행 `f266c463-3c21-40e7-b43f-6511ab783b73`. 작업 브랜치는 `feature/0bf95f15`, 출발·반영 대상은 `develop`이다. 선행 앱 검수 커밋은 `1ec6101a7d065109d88ce1a18932f176c849c220`이다. 조건 9는 재검수 후 담당 PO가 develop 병합·push, 해당 커밋의 Release 업로드와 다운로드 해시 대조까지 추적한다.
