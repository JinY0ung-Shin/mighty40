# 마이티 4.0 게이트웨이 서버

브라우저(WebSocket `/ws`) ⇄ 이 서버(Node) ⇄ 방당 `mighty_host` 프로세스 1개(stdin/stdout JSON-lines).
계약서는 `../docs/PROTOCOL.md`. 게임 규칙은 전부 호스트(C++)가 처리하고 이 서버는 중계·마스킹·로비만 담당합니다.

## 실행

```sh
cd server
npm install
MIGHTY_HOST_BIN=../core/build/mighty_host npm start     # 기본 포트 8080
```

| 환경변수 | 기본값 | 설명 |
|---|---|---|
| `PORT` / `BIND_HOST` | 8080 / 0.0.0.0 | 수신 주소 |
| `MIGHTY_HOST_BIN` | `../core/build/mighty_host` | 호스트 실행 파일 (`.js` 면 node 로 실행; 테스트는 `test/mock_host.js`) |
| `MIGHTY_WEB_DIR` | `../web` | 정적 파일 (SPA 폴백: 확장자 없는 경로 → `index.html`) |
| `MIGHTY_DATA_FILE` | `server/data/players.json` | 닉네임별 전적/돈 저장 |
| `ALLOWED_ORIGINS` | (없음) | 쉼표 구분. 지정 시 WebSocket Origin 검사 |
| `MAX_CONN_PER_IP` | 20 | IP 당 동시 WebSocket 수 |
| `MIGHTY_PACE` | (호스트 기본) | 호스트 `start.pace` JSON, 예: `{"card":5,"turn":5}` |
| `MIGHTY_HOST_LOG` | (없음) | 설정하면 호스트 stderr 를 서버 stderr 로 출력 |

`/healthz` → `{ok, rooms, users}`. 시작 시 호스트의 `hello`/`presets` 를 호출하므로 호스트 실행 파일이 없으면 시작에 실패합니다.
(`disconnectAiMs`, `sessionTtlMs`, `idleTtlMs` 는 `startServer(opts)` 옵션; 기본 30초/10분/60초, 앞의 것만 env `MIGHTY_DISCONNECT_AI_MS`.)

## 구현한 기능
- 접속(`hello`, 닉네임 1~16자·대소문자 무시 중복 검사·제어문자 제거, 토큰 재접속), `welcome`(프리셋 포함), `ping`
- 방 목록 푸시(`rooms`), `room.create/join/leave/setRule/seat/sit/stand/kick/transfer/settings/start/chat`, 비밀번호, 관전, 방장 자동 위임, 강퇴 후 재입장 차단
- 룰 검증·좌석 수 계산(호스트 `rule_decode`), `rule.decode/encode`(룰 편집기용), `ai.list`
- 게임 중계: 호스트 이벤트 → `g` (seq 보존, §3.4 마스킹, `ask`/`help`/`hint`/`ask_done` 는 `to` 좌석에만), `act` 검증(대기 중 ask 와 kind 일치·필드 타입), `help`/`hint`(`allowHint`), 채팅
- 재접속 `game.sync`(호스트 `snapshot`), 끊김 시 `replace` 로 AI 대체 / 복귀 시 `rejoin`, 퇴장·강퇴 시 AI 대체, 호스트 크래시 시 `room.closed`
- 전적/돈: 닉네임 단위 메모리 + JSON 파일, `start` 시 호스트에 전달, `end.report.records` 로 갱신
- 보안: 메시지 16KB 제한, 스키마 검증, 연결당 토큰버킷 레이트 리밋(일반 20/s, 채팅 1/s), hello 10초 제한, IP 당 연결 수, Origin 검사(옵션), 경로 탈출 방지, 하트비트

## 테스트
```sh
npm test      # node --test "test/*.test.js"  (test/mock_host.js 를 호스트로 사용)
```
`test/mock_host.js` 는 §4 의 정적 명령·`start/act/replace/rejoin/snapshot/...`·`ask`/`ask_done` 을 흉내내는 가짜 호스트입니다
(룰 문자열은 `mock:N` 또는 원본 예시 `(0$1M&))2O%,C5%`=5마). 실제 호스트로 교체하려면 `MIGHTY_HOST_BIN` 만 바꾸면 됩니다.

## 알려진 한계
- 실제 호스트 통합 테스트(`test/real_host.test.js`)는 5마 한 판 완주 위주입니다. 2·6·7마, 딜 미스 반복, 장시간 운영은 검증하지 않았습니다.
- 방/세션 상태는 메모리에만 있어 서버 재시작 시 방은 사라집니다 (전적/돈만 파일에 저장).
- 게임 중에는 빈 자리를 새로 차지할 수 없고(관전만), 인증은 닉네임+토큰 수준입니다(계정 없음).
