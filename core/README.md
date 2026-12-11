# core — 마이티 4.0 엔진 (원본 C++ 그대로) + 헤드리스 호스트

레거시 MFC 클라이언트(`../legacy/`)에서 **게임 엔진(`CMFSM`), 규칙(`CRule`), AI(BSW, "검은 양떼 벽")** 를
UI 없이 떼어내 Linux/WASM 에서 빌드합니다. 게임 규칙과 AI 코드는 원본 소스를 그대로 쓰고,
Win32/MFC 의존만 얇은 호환 계층(`compat/`)과 최소 패치로 대체했습니다.

```
core/
  src/        원본 코어 소스의 UTF-8 사본 (+ tools/patch_src.py 의 최소 패치)
  compat/     MFC 호환 계층: CString, CList, CEvent/CMultiLock, 스레드, ASSERT … (afx.h, Mighty.h, compat.cpp)
  host/       mighty_host — stdin/stdout JSON-lines 로 게임 1개를 구동 (main.cpp, players.cpp, snapshot.cpp)
  tests/      헤드리스 대국, 사람 좌석 시나리오, 골든 회귀, WASM(Node) 테스트
  tools/      patch_src.py (원본 사본 → 포팅용 패치, 멱등)
  third_party/json.hpp   nlohmann/json 3.11.3 (단일 헤더, MIT)
```

프로토콜은 `../docs/PROTOCOL.md` §4 (게이트웨이 ⇄ 호스트)를 참고하세요.

## 빌드

```sh
make                 # build/mighty_host (Linux, g++ ≥ 9, C++17, pthread)
make asserts         # ASSERT 를 stderr 에 기록하는 디버그 빌드 (원본 Debug 검사 재현)
make tsan            # ThreadSanitizer 빌드 (WSL 에서는 build/tsan_run.sh 로 실행: ASLR 해제)
make test            # 골든 회귀 + 사람 좌석 시나리오 전체

source ~/tools/emsdk/emsdk_env.sh      # Emscripten ≥ 3.1.58 (검증: 7.0.4)
make -f Makefile.wasm                  # build/wasm/mighty_host.{js,wasm}
make -f Makefile.wasm install-web      # → ../web/wasm/ (웹 클라이언트 오프라인 모드가 사용)
node tests/wasm_node.cjs [--human]     # WASM 을 Node 에서 구동해 검증
```

WASM 은 pthread(`PROXY_TO_PTHREAD`)를 쓰므로 브라우저에서 `SharedArrayBuffer` 가 필요합니다 (페이지가 `<script>` 로 `mighty_host.js` 를 직접 불러 쓰며 엔진은 별도 스레드라 UI 를 막지 않습니다. Worker 안에서 `importScripts` 하면 pthread 하위 워커가 어댑터를 다시 로드해 실패합니다) → 페이지를
`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp` 로 서빙하세요.

## 원본 대비 변경점 (모두 `tools/patch_src.py` 에 이유와 함께 기록)

| 파일 | 변경 | 이유 |
|---|---|---|
| Rule.cpp | 사용자 프리셋 파일 입출력·대화상자 제거 | 저장은 클라이언트/서버가 담당 |
| MFSM_Event.cpp | `DuplicateThreadHandle` 제거, 시드 지정, 엔진 종료 훅, `CMsg` 가변 인자 `(LPCTSTR)` | Win32 핸들 / 재현성 / 소멸 중 접근 방지 / clang 오류 |
| MFSM.h | `volatile bool/int` → `std::atomic` | ThreadSanitizer 가 찾은 데이터 레이스 |
| MFSM_Server.cpp | `abCont[MAX_PLAYERS]` → `[MAX_CONNECTION]` | **원본 버그**: `NOTIFY_ALL` 이 id 0..19 로 `&abCont[id]` 에 써서 7칸 배열 스택 오버런 |
| MaiBSW.cpp/.h | 설정 대화상자 제거, `swscanf_s` → `sscanf` | UI/wide 문자열 |
| PlayerMai.cpp/.h | DLL 로딩 제거(내장 BSW 만), `CSandClock` 을 `Pace()` 로 | 외부 AI DLL 은 웹에서 불가, 속도는 호스트가 제어 |

`legacy/` 는 수정하지 않았습니다.

## 호스트 설계 요약

* **`CPlayerReporter`** (id 19, 관전자 슬롯): 모든 `NOTIFY_ALL` 콜백을 JSON 이벤트(+전체 snapshot)로 내보내고 이벤트별 `sleep` 으로 속도를 조절합니다.
* **`CPlayerWeb`**: `CPlayerMai`(원본 AI 플레이어)를 상속. 사람 모드에서는 `ask` 를 내보내고 `act` 를 기다리며(`CMFSM::WaitEvent` 사용 → 종료 시 원본과 같은 방식으로 정리), 타임아웃·`replace` 시 **원본 `CPlayerMai` 경로 그대로** AI 가 대신 둡니다. `hint` 는 같은 BSW 에 물어보고 엔진과 같은 보정(`IsValidNewGoal`/`GetValidFriend`/`GetAvList`)을 거칩니다.
* 방 1개 = 프로세스 1개 (원본 코어가 `CCard::s_pState`, 옵션 등 프로세스 전역 상태를 씀).
* `act` 입력은 원본의 검증 함수로 호스트가 검사해 거부(`reject`)하고, 엔진 자체의 방어(잘못된 입력 보정)도 그대로 남아 있습니다.

## 검증 현황

* 14개 기본 프리셋(2~7마)을 AI 만으로 4판씩 → 정산 합계 보존, ASSERT 위반 0 (`tests/golden.py`, `run_game.py`)
* 사람 좌석 모드: 공약/특권/카드내기/6·7마 죽이기/2마 카드선택/계속 + 힌트/도움말/잘못된 입력 거부/타임아웃 자동응답/좌석 교체 (`tests/play_web.py`)
* 다인원(사람 5·7명), 자리 섞기 규칙
* ThreadSanitizer: 사람 좌석 5개 모드 모두 경고 0
* 고정 시드에서 이벤트 스트림 완전 동일 (골든 해시)
* WASM(Node)에서 AI 전용/사람 좌석 대국 정상

* 헤드리스 Chromium(COOP/COEP 서빙)에서 오프라인 모드로 여러 판 완주 (`../e2e/solo.mjs`, `OFFLINE=1`)

**검증하지 못한 것**: 원본 Windows 바이너리와의 판별 비교(원본을 이 환경에서 실행할 수 없음 — 엔진/AI 소스는 동일하며 shim 만 다름), Safari/Firefox 에서의 WASM 구동.
