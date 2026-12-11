# Mighty 40 Web — 프로토콜 명세 (v1)

레거시 MFC 클라이언트(`legacy/`)를 웹 서비스로 옮기기 위한 3계층 구조의 공용 계약서입니다.
**게임 규칙·AI·진행은 전부 C++ 코어(`core/`, 원본 `CMFSM` 그대로)가 담당**하고,
나머지 두 계층은 코어를 중계/표시만 합니다. 규칙 로직을 JS에서 다시 구현하지 마세요.

```
 브라우저 (web/)  ──WebSocket JSON──  게이트웨이 (server/, Node)  ──stdio JSON-lines──  mighty_host (core/, C++)
   │                                       방 1개 = mighty_host 프로세스 1개
   └─(오프라인) 같은 host 를 WASM+Worker 로 띄워 게이트웨이 역할을 JS LocalGateway 가 대신함
```

구현 중 이 문서와 달라져야 하면 **문서 맨 아래 "변경 기록"에 추가**하세요 (임의로 어긋나지 않게).

---

## 0. 공통 약속

### 0.1 카드 번호 (정수)
| 값 | 의미 |
|---|---|
| 0 | 없음 |
| 1..52 | `(shape-1)*13 + (num-1) + 1` — shape: 1=♠스페이드 2=◆다이아 3=♥하트 4=♣클로버, num: 1=A,2..10,11=J,12=Q,13=K |
| 53 | 조커 |

예: ♠A=1, ♠2=2, ♠K=13, ◆A=14, ♥A=27, ♣A=40, ♣K=52.
마이티/조커콜 카드는 규칙(`rule.nMighty`, `rule.nJokercall`...)에 따라 달라지므로 snapshot 의 `mighty`, `jokercall` 필드를 사용하세요.

### 0.2 기루다(kiruda) 값
`0`=노기루다, `1`=♠, `2`=◆, `3`=♥, `4`=♣.

### 0.3 공약(goal) = `{kiruda, minScore, friend}`
- `minScore`: 목표 점수. 선거 입력에서 `0`=패스(포기), `-1`=딜 미스 선언.
- `friend` 값: `0`=프렌드 없음(노프렌드), `100`=초구 프렌드, `1..53`=그 카드 소유자가 프렌드, `-(n+1)`=플레이어 번호 n 이 프렌드(주공 본인 제외).

### 0.4 플레이어 식별
* **pid**: 방에서의 고정 참가 슬롯(0..6=선수 좌석, 7..=관전). 한 판이 시작할 때 `rule.bRandomSeat` 면 자리가 섞이므로 *엔진의 ID/번호와 pid 는 다를 수 있습니다.*
* **id**: 엔진 `apAllPlayers` 인덱스(그 판의 앉은 순서, 6·7마의 죽은 사람 포함).
* **num**: 엔진 `apPlayers` 인덱스(실제 플레이하는 사람 중 순서; 6·7마에서 죽은 사람이 빠진 뒤의 번호).
* snapshot 의 `players[]` 는 **id 순서**이고 각 항목에 `pid`, `num` 이 들어 있습니다. 이벤트의 `player` 필드는 별도 표기가 없으면 **id** 입니다.
* 표기: 공약/프렌드/주공/선(`master`,`friend`,`beginer`,`current`)은 모두 **id** 로 통일해서 내보냅니다 (호스트가 num→id 변환을 해서 줌).

### 0.5 인코딩
모든 JSON 은 UTF-8. 줄 단위(JSON-lines) 전송 시 한 줄에 한 메시지, 개행은 `\n`.

---

## 1. 룰(rule) JSON

원본 `CRule` 의 멤버 이름을 **그대로** 키로 씁니다 (`nPlayerNum, bHideScore, bFriend, bJokerFriend, bShowFriend, bFriendGetsBeginer, bAttScoreThrownPoints, bRandomSeat, nMinScore, bHighScore, bBeginerPass, bRaise2ForKirudaChange, bPassAgain, bNoKirudaAdvantage, bNoKirudaAlways, bInitMighty, bInitMightyEffect, bLastMighty, bLastMightyEffect, bOverrideMighty, bInitJoker, bInitJokerEffect, bLastJoker, bLastJokerEffect, bInitKiruda, bInitBeginKiruda, bInitJokercallEffect, bJokercallJokerEffect, bDM_NoPoint, bDM_OnlyOne, bDM_AllPoint, bDM_JokerIsReversePoint, bDM_OnlyMighty, bDM_Only10, bDM_OneEyedJack, bDM_Duplicate, bS_Use20, bS_Use40, bS_Call, bS_Efe, bS_MEfe, bS_Base10, bS_Base13, bS_BaseM, bSS_Efe, bSS_Tft, bS_DoubleForRun, bS_DoubleForDeclaredRun, bS_StaticRun, bS_DoubleForReverseRun, bS_DoubleForNoKiruda, bS_DoubleForNoFriend, bS_AGoalReverse, bS_A11Reverse, bS_AMReverse, nMighty, nAlterMighty, nJokercall, nAlterJokercall`).
bool 은 JSON boolean, int 는 number.

또한 원본은 룰을 짧은 문자열(`"(0$1M&))2O%,C5%"` 형태, `rule string`)로 주고받습니다. 이 문자열이 **저장·공유·방 생성의 표준 표현**이며, 변환은 호스트의 정적 명령(§4.1 `rule_decode`/`rule_encode`/`presets`)이 합니다. 프런트는 룰 편집 UI에서 JSON 을 고치고 `rule_encode` 로 문자열을 얻습니다 (규칙 대화상자: 원본 `DRule`, `PRule*.cpp`, `DAddRule`).

기본 프리셋 14개 + 사용자 프리셋(브라우저 localStorage / 계정별 서버 저장)을 지원해야 합니다.

---

## 2. 게임 snapshot (`snap`)

모든 게임 이벤트에 현재 상태 전체가 붙습니다. (호스트는 시점 중립: **모든 손패가 다 들어 있음**. 숨기는 일은 게이트웨이가 §3.4 규칙으로 합니다.)

```jsonc
{
  "phase": "ready|deal2ma|election|privilege|turn|end",
  "gameNum": 3,                       // 세션 내 판 번호 (1부터)
  "rule": { /* §1 */ },
  "nPlayers": 5,                      // 현재 실제 플레이어 수(6·7마는 죽은 뒤 5)
  "players": [                        // id 순서. 길이 = rule.nPlayerNum
    { "id":0, "pid":2, "num":0|-1,    // num=-1: 6·7마에서 죽은 사람
      "name":"철수", "kind":"human|ai|dummy",
      "money":1000, "prevMoney":1000,
      "hand":[1,2,3], "handCount":10, // hand: 전체 공개 (게이트웨이가 마스킹)
      "score":[13,26],                // 딴 득점 카드
      "giveup":false,                 // 선거에서 포기했는가
      "record":{"wm":0,"lm":0,"wf":0,"lf":0,"wa":0,"la":0},      // 현재 세션 전적
      "recordAll":{"wm":0,"lm":0,"wf":0,"lf":0,"wa":0,"la":0} }   // 통산(시작 시 받은 값 + 이번 세션)
  ],
  "deckCount": 3,                     // 바닥에 남은 카드 수(주공이 버릴 3장 포함 시점별)
  "drop": [5,6,7],                    // 주공이 버린 카드 (게이트웨이가 주공/종료 후에만 공개)
  "thrownPoints": 1,                  // 버린 카드 중 득점 수
  "current": [ {"player":1,"card":14}, ... ],   // 이번 트릭에 깔린 카드 (낸 순서)
  "turn": 0,                          // 0..9 (2마 0..12)
  "beginer": 0, "master": 3, "friend": 1, // 모두 id; friend: -1 없음/노프렌드, -2 초구프렌드 미확정
  "friendRevealed": false,
  "goal": {"kiruda":1,"minScore":13,"friend":27},
  "dead": [4],                        // 6·7마에서 죽은 id 들 (6마 1명, 7마 2명)
  "currentPlayer": 2,                 // 지금 차례인 id
  "jokerShape": 0, "jokercallEffect": false, "jokerUsed": false,
  "mighty": 1, "jokercall": 41,       // 이 판의 마이티/조커콜 카드(기루다 따라 변함)
  "usedCards": [0,0,0,0],             // 모양별 사용된 카드 비트마스크 (CMFSM::anUsedCards, bit=(powerNum-1))
  "lastTrick": null | {"cards":[{"player":0,"card":1},...],"winner":2}
}
```

---

## 3. 클라이언트 ⇄ 게이트웨이 (WebSocket)

경로 `/ws`. 모든 메시지는 `{ "t": "<type>", ... }`. 게이트웨이는 응답/에러를 `{ "t":"error", "code":"...", "msg":"..." }` 로 줍니다. 요청에 `rid`(숫자)를 달면 그 응답에 `rid` 를 되돌려 줍니다.

### 3.1 접속·인증
| 방향 | 메시지 |
|---|---|
| C→S | `hello {nick, token?}` — 닉네임(1~16자, 중복 불가). `token` 이 있으면 재접속 시도 |
| S→C | `welcome {uid, nick, token, serverTime, version, rooms:[RoomSummary…], presets:[{name, rule}…], roomId:n\|null }` (roomId: 토큰으로 복귀한 세션이 들어가 있는 방) |
| S→C | `rooms {rooms:[RoomSummary…]}` — 방 목록 변경 시 푸시 |
| C→S | `ping {}` / S→C `pong {}` |

`RoomSummary = {roomId, name, hostNick, players:n, maxPlayers, humans:n, ais:n, spectators:n, rule:"<rule string>", ruleSummary:"…", hasPassword, state:"lobby|playing"}`

재접속: 같은 `token` 으로 `hello` 하면 진행 중이던 방/좌석을 되찾고 `room.state` + `game.sync`(현재 snap)를 받습니다. 접속이 끊긴 사람의 차례는 방 설정의 `turnTimeout`(기본 30초)이 지나면 **그 좌석을 AI 가 대신 둡니다**(호스트 `autoplay`).

### 3.2 방(Room) — 원본 `DConnect`, `DStartUp`, `DRule`, `DAddRule`
| C→S | 설명 |
|---|---|
| `room.create {name, rule:"<rule string>", password?, turnTimeout?:30, allowSpectators?:true, solo?:false}` | 방 생성, 생성자는 방장 + 0번 좌석. `solo` 방은 목록에 안 나오고 남이 들어올 수 없음(`NO_ROOM`) |
| `room.join {roomId, password?, spectate?:false}` | 입장. 빈 선수 좌석이 있으면 앉음, 없거나 `spectate` 이면 관전 |
| `room.leave {}` | 퇴장 (진행 중이면 그 좌석은 AI 로 대체) |
| `room.setRule {rule}` | (방장, 로비 상태) 룰 변경 → 좌석 수 자동 조정 |
| `room.seat {seat, kind:"empty"\|"ai", name?, aiName?, aiSetting?}` | (방장) 좌석을 비우거나 AI 로 채움 (`name`: 표시 이름, 기본 `AI n`) |
| `room.sit {seat}` / `room.stand {}` | 사람이 빈 좌석이나 AI 좌석에 앉기/일어나(관전). 로비에서 `room.join` 하면 빈 좌석, 없으면 첫 AI 좌석을 차지 |
| `room.kick {uid}` | (방장) 강퇴 |
| `room.transfer {uid}` | (방장) 방장 위임 (방장이 나가면 자동 위임) |
| `room.settings {name?, password?, turnTimeout?, allowSpectators?, startMoney?}` | (방장) |
| `room.start {fillAi?:false}` | (방장) 모든 좌석이 차 있으면 시작(빈 좌석이 있으면 error `SEATS_NOT_FULL`; `fillAi` 면 빈 좌석을 AI 로 채우고 시작) |
| `bye {}` | 세션 종료(방에 있으면 퇴장 처리, 토큰 무효). 이름을 바꿔 다시 접속할 때 |
| `room.chat {text}` | 로비/게임 중 채팅 (≤200자) |

| S→C | 설명 |
|---|---|
| `room.state {roomId, name, hostUid, rule, settings, state:"lobby\|playing", seats:[Seat…], spectators:[{uid,nick}], you:{uid, seat\|null, spectator:bool}}` | 로비 상태가 바뀔 때마다 전체를 푸시 |
| `room.closed {reason}` | |
| `chat {from:{uid,nick}\|null, text, system?:true, ts}` | `null`/`system` 은 시스템 메시지 |

`Seat = {seat, kind:"empty|human|ai", uid?, nick?, connected?, aiName?, aiSetting?, money, record:{wm,lm,wf,lf,wa,la}}`

AI 목록과 설정 스키마는 `welcome` 이후 `ai.list {}` → `ai.list {ais:[{name, explain, options:[{key,label,type:"int|bool|enum",min,max,values,default}]}]}` 로 받습니다 (기본 AI 하나 = **MaiBSW "Black Sheep Wall"**; 원본 `CMaiBSWSetting` 대화상자 항목을 그대로 노출).

### 3.3 게임 진행 (게이트웨이 → 클라이언트는 호스트 이벤트를 거의 그대로 전달)

`g` 메시지: `{ "t":"g", "seq":123, "ev":"<event>", "d":{…}, "snap":{…masked…}, "to":<pid|absent> }`
* `seq`: 방 내 단조 증가. 재접속 시 `game.sync {snap, seq, pendingAsk?}` 로 현재 상태를 한 번에 받고 이후 `g` 를 이어 받음.
* `to` 가 있으면 그 pid 에게만 보낸 메시지(예: `ask`).
* 클라이언트는 `g` 를 **큐에 쌓아 순서대로 애니메이션**합니다. 호스트는 애니메이션 완료를 기다리지 않으며(서버가 지연을 둠, §4.4), 클라이언트는 큐가 길면 빨리 감기/건너뛰기를 해야 합니다.

**이벤트 목록** (`ev` — 원본 `CPlayer` 콜백과 1:1):

| ev | d | 원본 | 비고 |
|---|---|---|---|
| `init` | `{gameNum, seatMap:[pid per id]}` | OnInit | 새 판 시작, 자리 섞임 반영 |
| `begin` | `{}` | OnBegin | 선거/2마 선택 시작 |
| `deal` | `{from, to, mode, card}` | OnDeal | from/to: id, -1=중앙 덱. mode: 0 갱신만, 1 날리기, ≥2 반드시 날림, ≥3 느리게, ≥9 카드 선택, 10 특권(주공 3장) |
| `think` | `{player, mode}` | OnBeginThink | mode 0 공약 1 특권 2 낼 카드 → "생각중" 표시 |
| `select2ma` | `{cards:[a,b]\|null, selecting}` | OnSelect2MA | 2마 카드 고르기 결과 알림 |
| `electing` | `{player, kiruda, minScore}` | OnElecting | 한 사람의 공약/패스. minScore 0 패스, -1 딜미스 |
| `elected` | `{player}` | OnElected(id) | 주공 확정 |
| `kill` | `{card, killed:bool, deadId?}` | OnKillOneFromSix | 6·7마 죽이기 시도 |
| `suffled` | `{}` | OnSuffledForDead | 죽은 사람 카드 회수 후 섞음 |
| `privilege_end` | `{goal, drop:[3]}` | OnPrivilegeEnd | 주공의 최종 공약+버린 카드 (drop 은 게이트웨이가 주공/종료 후에만 공개) |
| `election_end` | `{}` | OnElectionEnd | 본 게임 시작 |
| `turn` | `{player, card, effect, handIndex}` | OnTurn(card) | 카드 냄. effect: 조커면 선언한 무늬(1~4), 조커콜이면 0/1 |
| `friend` | `{player}` | OnFriendIsRevealed | 프렌드 공개 |
| `turn_ending` | `{winner}` | OnTurnEnding | 트릭 회수 한 장씩 (카드 수만큼 반복) |
| `turn_end` | `{winner, trick:[{player,card}]}` | OnTurnEnd | 트릭 종료 |
| `end` | `{report}` | OnEnd | 판 종료 + 정산 (§3.5). 다음 판은 §3.3 `continue` 응답이 모일 때까지 대기 |
| `terminate` | `{reason}` | OnTerminate | 세션 종료 |
| `chat` | `{player, nick, text, source:bool}` | OnChat | |
| `help` | `{card, text}` | CMFSM::GetHelpString | `to` 지정 응답 |
| `hint` | `{kind, …}` | (AI 힌트) | `to` 지정 응답. kind 별 payload 는 `ask` 의 응답 형식과 동일 |

**`ask`** (`to` 있음, 입력 요청 — 원본에서 사람 차례에 UI가 받던 입력):

```jsonc
{"ev":"ask","d":{ "kind":"election", "player":1, "deadline":1730000000000 /*ms epoch|null*/,
   "canPass":true, "canDealMiss":false,
   "goal":{"kiruda":0,"minScore":0,"friend":0},          // 현재까지의 공약
   "validGoals":[ {"kiruda":0,"min":12,"max":20}, … ]   // kiruda 0..4 별 호출 가능한 minScore 범위(IsValidNewGoal 로 계산, 불가능하면 min>max)
}}
```
| kind | 추가 필드 | 응답 `act` |
|---|---|---|
| `election` | 위 | `{kind:"election", kiruda, minScore}` (minScore 0 패스 / -1 딜미스) |
| `elected` (주공 특권) | `hand`, `validGoals`(기루다 변경 규칙 반영), `friendOptions:{allowed:bool, joker:bool, firstTrick:bool, noFriend:bool, excludedCards:[…], players:[ids]}`, `dropCount`(3, 2마 1) | `{kind:"elected", kiruda, minScore, friend, drop:[3]}` |
| `kill` (6·7마) | `failed:[cards]` | `{kind:"kill", card}` |
| `turn` | `playable:[cards]`, `jokerCanCall:bool`, `isFirstTrick`, `leadShape` | `{kind:"turn", card, effect}` effect: 조커 선 → 무늬(1~4), 조커콜 → 0/1 |
| `select2ma` | `cards:[a,b]` | `{kind:"select2ma", selecting:0|1}` |
| `continue` (판 종료 후) | — | `{kind:"continue", cont:true|false}` |

* 클라이언트는 같은 `kind` 에 대한 `act` 만 보냅니다: `{"t":"act", "kind":…, …}`. 순서/시점이 틀리면 게이트웨이가 무시하고 `error` 를 줍니다.
* 유효하지 않은 입력은 호스트(원본 엔진 로직)가 원본과 같은 방식으로 보정합니다(예: 잘못된 카드 → 낼 수 있는 아무 카드).
* 다른 보조 요청(응답 시 `g` 로 `to` 가 붙어서 옴): `{"t":"help","card":n}` → `help`, `{"t":"hint"}` → `hint` (원본 힌트/카드도움말; `bUseHintInNetwork` 처럼 방 설정 `allowHint` 가 꺼져 있으면 `error HINT_DISABLED`).
* 채팅: `{"t":"chat","text":"…"}` (방 채팅과 동일 경로).

### 3.4 게이트웨이의 마스킹 규칙 (호스트 snap → 클라이언트 snap)
1. `players[i].hand`: **본인 좌석 + 게임 `phase=="end"`** 에서만 전체 공개, 그 외에는 `hand:null` (`handCount` 는 유지). 관전자는 항상 `null`(단 방 설정 `spectatorSeesAll`이 켜진 경우 전체 공개).
2. `drop`: 주공 본인에게만(그리고 `end` 이후 모두). 그 외 `null`.
3. `ask` 와 `hint`, `help`: `to` 좌석에만 전송.
4. `phase=="deal2ma"` 중 `select2ma` 이벤트의 `cards`: 고르는 사람에게만.
5. 6·7마의 죽은 사람 카드도 규칙 1 로 숨김.

### 3.5 정산 report (`end` 이벤트)
원본 `CMFSM::GetReport` 결과 + `DReport`/`DDetailScore`/`DScoreBoard` 가 보여주던 모든 데이터:
```jsonc
{"defWin":true, "defPointed":15, "contrib":[…per num…],
 "calcMethod":["…","…"], "expr":["…per num…"],
 "money":[…per id after…], "moneyBefore":[…],
 "history":[[…],…],            // CState::aanHistory (득점/도움/…)
 "master":3, "friend":1, "goal":{…}, "nThrownPoints":1, "records":[{id, record, recordAll}] }
```

---

## 4. 게이트웨이 ⇄ 호스트 (`mighty_host`, stdin/stdout JSON-lines)

호스트는 **방(게임) 1개**를 담당하는 프로세스입니다. stderr 는 로그 전용. 호스트 종료코드 0 = 정상.
같은 인터페이스를 WASM 빌드(`mighty_host.wasm`, Web Worker)도 제공합니다: 줄 단위 입력은 `worker.postMessage(line)`, 출력은 `onmessage`.

### 4.1 정적 명령 (게임 없이 사용 가능, `id` 를 달면 응답에 `re:id` 로 돌려줌)
```jsonc
{"cmd":"hello","id":1}                       → {"re":1,"ok":true,"version":"…","ais":[{name,explain,options:[…]}]}
{"cmd":"rule_decode","id":2,"rule":"(0$1M&))2O%,C5%"} → {"re":2,"ok":true,"rule":{…}}
{"cmd":"rule_encode","id":3,"rule":{…}}      → {"re":3,"ok":true,"rule":"…"}
{"cmd":"presets","id":4}                     → {"re":4,"ok":true,"presets":[{"name":"…","rule":"…","ruleObj":{…}}]}   // 기본 14개
{"cmd":"rule_describe","id":5,"rule":"…"}    → {"re":5,"ok":true,"summary":"…"}       // 사람이 읽는 요약(원본 CRule 설명 문자열 로직이 있으면 사용)
```
실패: `{"re":id,"ok":false,"error":"…"}`.

### 4.2 게임 명령
```jsonc
{"cmd":"start","rule":"<rule string>","seed":12345?,
 "seats":[ {"pid":0,"kind":"web","name":"철수","money":0,"record":{…통산…}},
           {"pid":1,"kind":"ai","name":"AI 1","ai":"BSW","aiSetting":"<option string>?","money":0,"record":{…}} ],
 "spectators":[ {"pid":7,"name":"…"} ],            // 선택
 "pace":{"card":600,"turn":900,"deal":120,"think":400},   // §4.4, ms, 선택
 "timeout":{"turn":30000,"election":30000,"privilege":60000}  // 사람 응답 제한(ms), 0=무제한. 넘으면 호스트가 자동으로 AI 로 대신 둠
}
{"cmd":"act","pid":0,"kind":"turn","card":14,"effect":0}      // §3.3 act 와 동일 필드
{"cmd":"help","pid":0,"card":14}
{"cmd":"hint","pid":0}
{"cmd":"chat","pid":0,"text":"…"}                              // pid=-1 시스템
{"cmd":"replace","pid":2,"kind":"ai","ai":"BSW","aiSetting":"…"}   // 진행 중 좌석을 AI 로 교체 (퇴장/타임아웃) — 지금 그 좌석의 ask 가 대기 중이면 즉시 AI 가 응답
{"cmd":"rejoin","pid":2,"name":"…"}                           // (옵션) 교체된 좌석을 사람으로 되돌림, 다음 ask 부터 적용
{"cmd":"join_spectator","pid":8,"name":"…"} / {"cmd":"leave_spectator","pid":8}
{"cmd":"snapshot"}                                            // 현재 snap 요청 → {"ev":"snapshot", "snap":…, "pending":[ask…]}
{"cmd":"stop"}                                                // 게임 중단, 곧 {"ev":"stopped"} 후 종료
```

### 4.3 호스트 출력
```jsonc
{"ev":"ready","version":"…"}                                   // 부팅 직후
{"ev":"<이벤트명>","seq":n,"d":{…},"snap":{…},"to":<pid>?}     // §3.3 와 같은 형식 (seq 는 호스트가 부여)
{"ev":"started","pids":[…per id…]}                             // start 처리 완료
{"ev":"error","code":"BAD_CMD|BAD_STATE|…","msg":"…"}
{"ev":"stopped"}
```
`ask` 이벤트는 대기가 끝나면(act 수신/타임아웃/AI 대체) 호스트가 `{"ev":"ask_done","d":{"kind":…,"pid":…,"by":"human|timeout|ai"}}` 를 내보냅니다 (클라이언트가 입력창을 닫게).

### 4.4 속도(pace)
원본은 화면 애니메이션이 끝나야 다음으로 진행했습니다. 웹에서는 호스트가 이벤트 종류별로 sleep 을 넣어 속도를 맞춥니다 (`pace` 값은 ms; 기본값 = 원본 기본 옵션 `nDelayOneCard`, `nDelayOneTurn` 등). 사람이 차례가 아닌 이벤트들은 호스트가 즉시 자동 응답합니다 (OnDeal 등).

---

## 5. 오프라인(WASM) 모드

* 프런트는 `Transport` 인터페이스(`send(msg)`, `onmessage`, `close()`)를 둡니다.
* `WsTransport`(온라인) 와 `LocalTransport`(Web Worker 에서 `mighty_host.wasm` 실행, 방 1개·AI 대전 전용 `LocalGateway`) 두 구현. LocalGateway 는 §3 의 서버 메시지 중 `room.state`, `g`, `game.sync`, `chat` 만 흉내냅니다 (로비·계정 없음, 사람 좌석 0번 고정).

---

## 6. 원본 기능 → 웹 기능 대응표 (구멍 점검용)

| 원본(legacy) | 웹에서 |
|---|---|
| `DStartUp` (시작 대화상자: 싱글 / 접속 / 규칙·옵션) | 시작 화면: 혼자하기(오프라인/온라인 AI방), 방 목록, 옵션 |
| `DConnect` (호스트/접속/관전/채팅/자리·AI 설정/룰 선택) | 로비 `room.*` |
| `DRule`, `DAddRule`, `PRule*` | 룰 편집기 + 프리셋 관리 |
| `DOption`, `POption*` (일반/카드/배경/속도/AI/DSB/보스키/통신) | 옵션 대화상자 (클라이언트 설정, localStorage) |
| `Board*`, `Card`, `BmpMan`, `InfoBar` | 게임 보드(카드, 애니메이션, 정보바, 툴팁/카드도움말) |
| `DElection` | 공약 입력 UI (`ask election/elected`) |
| `DSB`, `DSB_Fill`, `Board_DSB` | 상태/점수 보드(DSB) |
| `DScoreBoard`, `DDetailScore`, `DReport` | 정산·점수판·상세 점수 |
| `DMaiInfo`, `MaiBSW` 설정 | AI 정보/설정 대화상자 |
| `DEtc` | 기타(도움말·정보·채팅 보기 등) — 원본 항목을 확인해 이식 |
| `MightyToolTip`, `DBackSelect` | 툴팁, 배경 선택 |
| 사운드 `res/*.wav` | `web/assets/sounds/*.wav` (파일명은 영문 슬러그로) |
| 카드 `res/*.bmp` | `web/assets/cards/*.png` |
| 보스키(`POptionBosskey`) | 가짜 화면 전환 단축키 |

---

## 변경 기록
(구현 중 달라진 점은 여기에 날짜와 함께 한 줄씩 추가)
- 2026-12-11 (web): §3.2 에 **룰 변환 요청** 추가 가정 — C→S `rule.encode {rule:{…}, rid?}` → S→C `rule.encoded {rule:"<rule string>", rid}`; C→S `rule.decode {rule:"<rule string>", rid?}` → S→C `rule.decoded {rule:{…}, rid}`. 게이트웨이가 호스트 정적 명령(§4.1 `rule_encode`/`rule_decode`)에 중계한다. 실패 시 `error {code:"BAD_RULE", rid}`. 프런트(`web/js/net.js`)가 이 메시지를 사용한다(모의 서버는 `web/js/rule/codec.js` 로 직접 응답).
- 2026-12-11 (web): 클라이언트가 추가로 가정하는 요청/응답(게이트웨이 구현 시 참고): `rooms.list {}`→`rooms {…}`(방 목록 새로고침, rid 응답), `ai.list {}`→`ai.list {ais}`. 모든 요청에 `rid` 를 달면 응답 메시지(성공 응답 또는 `error`)에 같은 `rid` 가 되돌아와야 한다(§3 서문). `room.create` 응답은 `room.state`(rid 포함)로 오는 것으로 가정한다.
- 2026-12-11 (web): `ask election` 의 `validGoals` 는 §3.3 대로 `{kiruda, min, max}`; 클라이언트는 `max<min` 이면 그 기루다를 비활성 처리한다. `end.report.records[]`/`history`/`expr` 등 §3.5 필드는 DReport 4개 페이지 구현에 모두 쓰인다.

- 2026-12-11 (server): 게이트웨이 구현 시 추가/구체화한 점 — (1) `rid` 를 단 요청은 항상 응답이 옴: 전용 응답이 없는 요청은 `{t:"ok", of:"<type>", rid}`. `room.create`/`room.join` 의 응답은 요청자에게 가는 `room.state`(rid 포함). `rooms.list`/`room.list` → `rooms`. (2) `rule.decode`/`rule.encode` 응답에는 `summary`(rule_describe) 가 함께 옴 (web 변경 기록과 호환). (3) `welcome` 에 `hostVersion`, `presets[].ruleObj` 추가, `room.state` 에 `ruleObj`, `ruleSummary`, `settings.allowHint`, `settings.spectatorSeesAll` 추가. (4) `room.settings` 에 `allowHint`(기본 true, 꺼지면 `hint` → `HINT_DISABLED`), `spectatorSeesAll`(기본 false) 추가. `startMoney` 는 로비에서만 변경 가능(신규 닉네임의 초기 돈).
- 2026-12-11 (server): 마스킹 보강 — `deal` 이벤트의 `d.card` 는 다른 사람 손으로 들어가는 경우(`to` 가 자기 id 가 아님, 종료 후·spectatorSeesAll 제외) 0 으로 가림. `privilege_end.d.drop` 도 `snap.drop` 과 같은 규칙(주공/종료 후만). `select2ma.d.cards` 는 `snap.currentPlayer` 의 pid 에게만. `ask_done` 은 해당 `pid` 에게만(`to`) 전달.
- 2026-12-11 (server): 연결 끊김 처리 — 끊김 후 `disconnectAiMs`(기본 30초, env `MIGHTY_DISCONNECT_AI_MS`) 뒤 해당 좌석에 호스트 `replace`(room.state 의 seat 에 `aiControlled:true`), 같은 `token` 으로 돌아오면 `rejoin` + `game.sync`. 세션은 게임 중 10분 / 그 외 60초 뒤 만료되어 방에서 제거(진행 중이면 좌석은 AI 로 영구 전환). 호스트 `snapshot` 응답은 id 없이 FIFO 로 매칭하며, `game.sync.seq` 는 응답 직전까지 게이트웨이가 본 마지막 seq. `game.sync` 에는 `pendingAsk`(해당 pid 의 첫 대기 ask 의 `d`), 둘 이상이면 `pendingAsks` 도 포함.
- 2026-12-11 (server): 게임 중에는 `room.sit`/`room.stand`/`room.setRule`/`room.seat` 불가(`BAD_STATE`), 늦게 온 사람은 항상 관전. 호스트 프로세스는 `room.start` 때 생성되어 `terminate`(세션 종료) 시 정리되고 방은 로비로 복귀, 비정상 종료 시 `room.closed {reason:"HOST_CRASHED"}`. 룰 검증·AI 목록·프리셋용 정적 호스트가 게이트웨이당 1개 상시 실행됨. 호스트가 `seq` 를 안 주면 게이트웨이가 부여.

- 2026-12-11 (core): **실제 `mighty_host` 구현에 따른 확정 사항** (빌드: `core/build/mighty_host`, 테스트: `core/tests/*.py`)
  1. **시작 금액**: 원본은 한 판 시작 시 모든 좌석에 `BASE_MONEY=100` 을 줌(`DStartUp`). 게이트웨이 `startMoney` 기본값은 **100**(0 이면 정산에서 음수 보정이 걸려 결과가 달라짐). 표시 단위는 원본 `FormatMoney`: 옵션 `bMoneyAsSupport`(기본 true)면 `money*100/100/nPlayers` %, 아니면 `money*10`.
  2. snapshot: 버린/바닥 카드는 필드 **`drop`**(= 엔진 `lDeck` 전체; 선거 중에는 바닥 3장, 특권 이후엔 버린 카드). 마스킹은 §3.4 와 같음(주공 본인 + `phase=="end"`). `players[].giveup` 는 id 인덱스. 6·7마의 `dead` 는 id 목록, 죽은 사람의 `num` 은 -1.
  3. **친구(프렌드)가 플레이어일 때 값은 `-(num+1)`** (`num` = 그 시점의 `players[].num`, id 아님). `ask elected` 의 `friendOptions.players` 가 `[{num,id,name}]` 로 후보를 줌. snapshot `friend`/`master`/`beginer`/`currentPlayer` 는 id.
  4. `ask` 페이로드 필드(실제): 모든 ask 에 `kind, player(id), pid, deadline(ms epoch|null)`. `election`: `canPass, canDealMiss, goal, validGoals[{kiruda,min,max}]` (max<min = 불가). `elected`: `hand, dropCount, goal, validGoals, friendOptions{allowed,joker,firstTrick,noFriend,excludedCards[],players[],recommended}`. `kill`: `failed[], hand[], recommended`. `turn`: `hand, playable[], isLeader, isFirstTrick, jokercallAvailable(=jokerCanCall), leadShape`. `select2ma`: `cards[2]`. `continue`: 없음.
  5. `act` 검증은 호스트가 함(`IsValidNewGoal`, `GetAvList` 등 원본 함수). 실패하면 **`{"ev":"reject","to":pid,"d":{"kind","reason"}}`** (reason: `NO_PENDING, KIND_MISMATCH, ILLEGAL_CARD, BAD_CARD, BAD_JOKER_SHAPE, BAD_SCORE, CANNOT_PASS, CANNOT_DEALMISS, ILLEGAL_GOAL, BAD_GOAL, BAD_DROP, BAD_FRIEND, BAD_SELECTING, BAD_KIND`)를 보내고 ask 는 계속 대기. 조커 선: `effect` 1~4 (0 이면 기루다, 노기루다면 BAD_JOKER_SHAPE). 조커콜: `effect` 1=조커콜 0=아님.
  6. 이벤트 d 보완: `select2ma` = `{selecting}`(카드는 안 줌), `kill` = `{card,killed,deadId}`, `turn_ending` = `{winner,card}`, `deal` 의 `from/to` 는 id(-1 중앙), `end` = `{report}`(§3.5), `hint` 의 d = `{ok:true,kind,…}`(kind 별 act 와 같은 필드; 호스트가 원본 엔진과 같은 보정을 적용해 항상 유효한 값), `help` = `{card,text}`, `ask_done` 에도 `to` 있음.
  7. 호스트 `start`: `seats[].kind` 는 `"web"`(사람, ask 발행) / `"ai"`. `aiSetting` 은 문자열 `"<goalMode> <useSimulation> <prideFac>"`(예: `"1 1 5"`) 또는 객체 `{goalMode,useSimulation,prideFac}`. `maxGames`(테스트용, 끝난 판 수), `seed`. `pace` 키: `deal,card,turn,think,collect,aiCard,aiGoal`. `timeout` 키: `turn,election,privilege,other`(ms, 0=무제한).
  8. 호스트가 처리하지 않는 것: 관전자(`join_spectator` 등)와 채팅 릴레이는 **게이트웨이 책임**(호스트는 모든 이벤트를 방송하므로 게이트웨이가 관전자에게 마스킹해서 전달; `chat` 명령은 `chat` 이벤트로 그대로 되돌려 줌). `replace`/`rejoin` 은 좌석을 AI/사람 모드로 전환(AI 옵션은 `start` 때의 `aiSetting` 유지).
  9. 정적 명령 응답은 `{"re":id,"ok":true,…}`(`ev` 필드 없음). `snapshot` 응답 `{"ev":"snapshot","seq","snap","pending":[ask 이벤트 전체(봉투 포함)]}`.
  10. 딜 미스(모두 패스)는 `end` 이벤트 없이 곧바로 새 판(`init`)이 시작됨(원본 동일). 게임이 끝나면 호스트가 `terminate` → `stopped` 를 내보내고 종료.
- 2026-12-11 (server): 실제 호스트 반영 — `startMoney` 기본 100. 호스트 `reject` 는 게이트웨이가 해당 클라이언트에게 `error {code:"ACT_REJECTED", kind, reason}` 로 전달(ask 는 계속 대기). 관전자는 호스트에 알리지 않고(`join_spectator` 미사용) 게이트웨이가 마스킹해 전달. env `MIGHTY_PACE`(JSON)로 호스트 `start.pace` 지정 가능. `snapshot` 응답의 `seq` 사용. 통합 테스트: `server/test/real_host.test.js`.
- 2026-12-11 (web multi): 웹 멀티플레이 편의 — `welcome.roomId`, `RoomSummary.humans/ais`, `room.create.solo`, `room.seat.name`, `room.start.fillAi`, `bye`. 로비 입장 시 AI 좌석 양보, `room.sit` 으로 AI 좌석에 앉기 허용. 클라이언트는 세션 토큰을 탭별(sessionStorage)로 보관한다.
