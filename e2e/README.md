# e2e — 실제 서버 + 실제 호스트 + 헤드리스 Chromium 종단 테스트

```sh
(cd core && make) && (cd server && npm ci)
MIGHTY_HOST_BIN=core/build/mighty_host PORT=8099 \
  MIGHTY_PACE='{"deal":20,"card":50,"turn":100,"think":50,"collect":50,"aiCard":50,"aiGoal":50}' node server/src/index.js &
cd e2e && npm ci
URL=http://localhost:8099/ node solo.mjs               # 온라인(서버의 C++ 호스트) 나홀로: 여러 판 진행
OFFLINE=1 URL=http://localhost:8099/ node solo.mjs     # 오프라인(브라우저 WASM) 나홀로
```

* `STEPS` 로 최대 반복 수를 바꿉니다. 로그의 `UI n …` 줄은 새 화면 상태(버튼 구성)가 나타난 시점입니다.
* WSL 에서는 Chromium GPU 프로세스 초기화가 90초 지연될 수 있어 `--disable-gpu --disable-software-rasterizer` 를 줍니다.
* 브라우저는 playwright 가 받아 둔 `chrome-headless-shell`(`~/.cache/ms-playwright`)을 씁니다.
