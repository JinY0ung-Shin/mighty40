# 마이티 4.0 — 웹 포팅

레거시 MFC 클라이언트(`legacy/`)의 **게임 엔진·규칙·AI(BSW)를 원본 C++ 코드 그대로** 빌드하고, 그 위에 웹 서비스를 얹었습니다.

```
브라우저 (web/)  ⇄  WebSocket JSON  ⇄  게이트웨이 (server/, Node)  ⇄  stdio JSON-lines  ⇄  mighty_host (core/, C++)
브라우저 (web/)  ⇄  JS LocalGateway ⇄  mighty_host.wasm (같은 C++, 브라우저 안에서 실행: 오프라인 나홀로)
```

| 디렉터리 | 내용 | 문서 |
|---|---|---|
| `core/` | 원본 엔진 + MFC 호환 계층 + 헤드리스 호스트(native/WASM), 테스트 | `core/README.md` |
| `server/` | 로비·방·마스킹·재접속·AI 대체·전적 저장 | `server/README.md` |
| `web/` | UI(보드, 로비, 룰 편집기, 옵션 …), Transport 추상화 | `web/README.md`, `web/docs/FEATURES.md` |
| `e2e/` | 헤드리스 Chromium 종단 테스트 | `e2e/README.md` |
| `docs/PROTOCOL.md` | 세 계층 사이의 계약 (카드 번호, 룰 JSON, 이벤트, ask/act) | |
| `legacy/` | 원본 소스 (수정하지 않음) | |

## 실행

```sh
(cd core && make)                                   # 네이티브 호스트
(cd core && source ~/tools/emsdk/emsdk_env.sh && make -f Makefile.wasm install-web)   # 오프라인 모드용 WASM (선택)
(cd server && npm ci && npm start)                  # http://localhost:8080  (정적 웹 + /ws)
```

또는 `docker build -t mighty40 . && docker run -p 8080:8080 -v mighty-data:/data mighty40`.

오프라인 모드는 브라우저가 `SharedArrayBuffer` 를 쓸 수 있어야 해서(`COOP/COEP`) 게이트웨이가 해당 헤더를 붙여 서빙합니다. 다른 정적 서버 뒤에 둘 때는 같은 헤더를 붙여야 합니다.

## 테스트

```sh
(cd core && make test)                       # 14개 프리셋 골든 회귀, 사람 좌석 시나리오(ASSERT 빌드), 약 3분
(cd core && node tests/wasm_node.cjs)        # WASM 빌드 후
(cd server && npm test)                      # 게이트웨이 단위 + 실제 호스트 통합
(cd web && node --test test/*.test.js)       # 프런트 순수 로직 + 모의 서버
# 종단: e2e/README.md
```

## 알려진 한계 / 확인하지 못한 것

* 원본 Windows 클라이언트와 판 단위로 비교하지는 못했습니다 (엔진·AI 소스는 동일, 호환 계층만 다름).
* 방·세션 상태는 게이트웨이 메모리에만 있어 서버를 재시작하면 방이 사라집니다. 돈/전적만 파일에 저장됩니다.
* 부하/장시간 운영은 시험하지 않았습니다. 방 1개 = 호스트 프로세스 1개이므로 동시 방 수 상한은 배포 환경의 CPU/메모리를 보고 정해야 합니다 (`server/README.md` 의 환경변수 참고).
* Firefox/Safari, 실제 모바일 기기, 소리 재생, 키보드 조작은 자동 검증하지 못했습니다 (`web/docs/FEATURES.md` 의 `[~]` 항목).
* Docker 이미지는 빌드해 보지 않았습니다.
