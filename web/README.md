# 마이티 4.0 웹 클라이언트 (web/)

빌드 단계가 없는 순수 ES 모듈 프런트엔드입니다 (의존성 0). `index.html` 이 진입점입니다.

## 실행

```sh
node web/dev/mock-server.js            # 모의 서버: http://localhost:8080 (정적 파일 + ws://localhost:8080/ws)
# 실제 게이트웨이를 쓸 때는 web/ 를 정적 서버로 서빙하고, 주소 뒤에 ?ws=ws://호스트:포트/ws 를 붙이거나 시작 화면의 '다함께 마이티'에서 서버 주소를 입력합니다.
```

브라우저에서 `http://localhost:8080` 을 열고 '나홀로 마이티' → 시작.

## 테스트

```sh
node --test web/test/*.test.js
```

순수 로직(규칙 코덱, 카드/용어/정렬/레이아웃/이벤트 큐, 옵션, 프리셋, AI 설정, 로비 diff)과 모의 서버 통합 테스트입니다.
화면은 Playwright(CDP 스크린샷)로 모의 서버에 붙여 수동 확인했습니다 (자동 회귀 테스트는 아님).

## 구성

- `js/net.js`, `js/transport/*` : 세션과 전송 계층(WsTransport / LocalTransport 스텁)
- `js/screens/*` : start, rooms, lobby, game
- `js/game/*` : cards(용어), sort, layout, queue, scene(DOM 렌더러), board(이벤트 컨트롤러), inputs(공약/프렌드/죽이기/카드 입력), dsb(알림), report(정산)
- `js/ui/*`, `js/rule/*` : 대화상자, 룰 편집기, 옵션, 점수판
- `tools/convert_assets.py` : res/*.bmp, wav 변환 (재현 가능), `tools/extract_strings.py` : 도움말 문자열 추출
- `docs/FEATURES.md` : 기능 체크리스트

## 모의 서버 실행 (`web/dev/`)

게이트웨이(`server/`)와 C++ 코어 없이 프런트를 시험하기 위한 의존성 0 서버입니다 (Node 22).

```sh
node web/dev/mock-server.js            # http://localhost:8080 (정적 서빙 + ws://localhost:8080/ws)
node web/dev/mock-server.js --port 9000
node web/dev/mock-server.js --fast     # pace/타임아웃을 크게 줄임(자동 테스트용)
node --test web/test/mock-server.test.js
```

- 구성: `ws.js`(RFC6455 최소 구현), `mock-server.js`(게이트웨이 흉내: hello/재접속/방/좌석/룰 변환/AI 목록/채팅), `sim.js`(작은 게임 시뮬레이터).
- 지원 메시지: `hello`(token 재접속, 닉 중복 `NICK_TAKEN`), `ping`, `rooms.list`, `ai.list`, `rule.encode/decode`(실패 시 `BAD_RULE`), `room.create/join/leave/setRule/seat/sit/stand/kick/transfer/settings/start/chat`, `chat`, `act`, `help`, `hint`. `rid` 를 단 요청은 `room.state`/`rooms`/`ai.list`/`rule.*`/`room.left` 중 해당 응답, 그 외에는 `{t:"ok",rid}` 로 응답합니다.
- 에러코드: `NICK_TAKEN BAD_NICK NO_HELLO BAD_RULE ALREADY_IN_ROOM ROOM_NOT_FOUND BAD_PASSWORD ROOM_FULL SPECTATE_DISABLED NOT_IN_ROOM NOT_HOST BAD_STATE BAD_SEAT SEAT_TAKEN SEATS_NOT_FULL BAD_USER HINT_DISABLED BAD_CMD`.
- 게임: 사람 좌석이 `ask` 에 응답하지 않으면 `turnTimeout`(초; `--fast` 에서는 120ms 상한) 뒤 AI 가 대행하고 `ask_done{by:"timeout"}` 을 보냅니다. 판이 끝나면 `ask continue` → `act {kind:"continue", cont:false}` 로 `terminate`, 방은 `lobby` 로 돌아갑니다.
- 마스킹(§3.4): 본인 좌석/`end` 에서만 `hand` 공개, `drop` 은 주공/`end` 만. `deal` 이벤트의 `d.card` 는 남의 카드면 0(주공 3장 mode 10 제외).
- 게임 중 채팅은 `{t:"chat"}` 와 `g ev:"chat"{player,nick,text,source:true}` 를 **둘 다** 보냅니다(프런트에서 중복 표시 주의).
- `game.sync{snap,seq,pendingAsk}`: 같은 token 으로 `hello` 하면 `welcome` → `room.state` → `game.sync` 순서.

### 시뮬레이터가 실제 룰과 다른 점
룰 판정은 C++ 코어의 몫이며 여기서는 단순화했습니다: AI 는 휴리스틱(강도 추정)으로 공약/카드를 고르고, 마이티/조커/조커콜/기루다/무늬 따르기/첫·막턴 제약/딜 미스(점수 카드 개수 기준)/노프렌드·초구 프렌드/점수 계산(여당 8종·야당 2종·런·백런·노기루다 배수)을 근사 구현했습니다. 6·7마 죽이기→재분배, 2마 13라운드 카드 고르기도 흉내냅니다. `usedCards` 비트는 `(powerNum-1)`, powerNum: 2..K=2..13, A=14 로 가정. 사람 좌석의 프렌드 카드 소유 여부는 공개 전까지 `friend=-1`(초구 미확정은 -2). `turn_ending`/`turn_end` 동안 `snap.current` 는 트릭 전체를 유지하고 다음 트릭 시작 시 비웁니다.
