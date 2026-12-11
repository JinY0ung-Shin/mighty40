// 여러 사람이 같은 방에서 하는 흐름을 브라우저 여러 개로 UI 만으로 검증한다.
//  1) A 가 '같이 하기' → 방 만들기 → 초대 링크 복사
//  2) B, C 가 초대 링크(?room=번호)로 접속 → '초대받은 방에 입장'
//  3) A 가 '시작 (빈자리는 컴퓨터)' → 확인
//  4) 게임 중 B 가 새로고침 → 자동으로 게임 화면에 복귀
//  5) 세 사람이 판을 끝까지 두고 정산 → 다음 판이 이어지는지 확인
//  6) 게임 중이 아닐 때 D 가 방 목록에서 컴퓨터 자리에 입장
// 사용: URL=http://localhost:8099/ node multi.mjs
import { chromium } from 'playwright-core';

const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell';
const URL = process.env.URL || 'http://localhost:8099/';
const b = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu', '--disable-software-rasterizer'] });
const errs = []; const T0 = Date.now();
const lg = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(6), ...a);
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; lg(ok ? 'OK  ' : 'FAIL', name, extra); };

const clickBtn = (p, re) => p.evaluate((src) => {
  const r = new RegExp(src);
  const e = [...document.querySelectorAll('button')].find((x) => x.offsetParent && !x.disabled && r.test(x.innerText.trim()));
  if (e) { e.click(); return true; } return false;
}, re.source);
const text = (p) => p.evaluate(() => document.body.innerText.replace(/\n+/g, ' | '));
const screen = (p) => p.evaluate(() => document.querySelector('.screen')?.className.replace('screen ', '') ?? '?');
const waitFor = async (p, fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await p.waitForTimeout(250); } return false; };

const SUF = String(Date.now() % 1000);
async function newPlayer(base, url = URL) {
  const name = base + SUF;
  const ctx = await b.newContext({ viewport: { width: 1100, height: 760 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') errs.push(`[${name}] ${m.text()}`); });
  p.on('pageerror', (e) => errs.push(`[${name}] PAGEERR ${e.message}`));
  await p.goto(url, { waitUntil: 'networkidle' });
  await waitFor(p, async () => (await screen(p)) === 'start');
  await p.fill('input[aria-label="이름"]', name);
  await p.dispatchEvent('input[aria-label="이름"]', 'change');
  p.playerName = name;
  return p;
}

// 1) 방장
const A = await newPlayer('철수');
await clickBtn(A, /^같이 하기/);
check('A 방 목록 화면', await waitFor(A, async () => (await screen(A)) === 'rooms'));
await clickBtn(A, /^방 만들기$/); await A.waitForTimeout(500);
await clickBtn(A, /^만들기$/);
check('A 대기실 입장', await waitFor(A, async () => (await screen(A)) === 'lobby'));
await clickBtn(A, /^초대 링크 복사$/); await A.waitForTimeout(500);
const invite = await A.evaluate(() => navigator.clipboard.readText().catch(() => ''));
check('초대 링크 생성', /\?room=\d+$/.test(invite), invite);

// 2) 초대 링크로 입장
const others = [];
for (const name of ['영희', '민수']) {
  const p = await newPlayer(name, invite);
  check(`${name} 초대 안내 표시`, (await text(p)).includes('초대받았습니다'));
  await clickBtn(p, /^초대받은 방에 입장$/);
  check(`${name} 대기실 입장`, await waitFor(p, async () => (await screen(p)) === 'lobby'));
  check(`${name} 주소창에서 ?room 제거`, !(await p.evaluate(() => location.search.includes('room='))));
  others.push(p);
}
const [B, C] = others;
const players = [A, B, C];
await A.waitForTimeout(800);
const lobbyA = await text(A);
check('A 화면에 세 사람이 앉음', ['철수', '영희', '민수'].every((n) => lobbyA.includes(n + SUF)), lobbyA.slice(0, 200));

// 3) 빈자리 컴퓨터로 채우고 시작
await clickBtn(A, /^시작/); await A.waitForTimeout(400);
await clickBtn(A, /^시작$/);   // 확인 대화상자
check('세 사람 모두 게임 화면', await waitFor(A, async () => (await Promise.all(players.map(screen))).every((s) => s === 'game'), 20000));

// 게임 진행 드라이버 (각자 가장 단순한 합법 수)
const drive = (p) => p.evaluate(() => {
  const vis = (e) => e && e.offsetParent !== null && !e.disabled;
  const btn = (re) => [...document.querySelectorAll('button')].find((x) => vis(x) && re.test(x.innerText.trim()));
  const t = document.body.innerText;
  if (btn(/^은퇴$/) && btn(/^확인$/)) { btn(/^확인$/).click(); return 'report'; }
  if (/공약을 정해/.test(t) && btn(/^포기/)) { btn(/^포기/).click(); return 'pass'; }
  const c = document.querySelector('.card.mine.playable'); if (c) { c.click(); return 'card'; }
  return null;
});

// 4) 게임 중 새로고침 → 자동 복귀
await B.waitForTimeout(4000);
await B.reload({ waitUntil: 'networkidle' });
check('B 새로고침 후 게임 화면으로 자동 복귀', await waitFor(B, async () => (await screen(B)) === 'game', 15000), await screen(B));

// 5) 판 끝까지 + 다음 판
let reports = 0, last = Date.now(), secondGame = false;
const seenReport = new Set();
while (Date.now() - last < 60000 && Date.now() - T0 < 240000) {
  for (const p of players) { const a = await drive(p); if (a) { last = Date.now(); if (a === 'report') { reports++; seenReport.add(p.playerName); } } }
  if (seenReport.size === 3) {
    // 모두 정산을 확인했으면 다음 판의 공약 단계가 오는지 본다
    lg('정산 확인 직후 경과', ((Date.now() - last) / 1000).toFixed(1));
    for (let k = 0; k < 8 && !secondGame; k++) {
      await A.waitForTimeout(2500);
      const ts = await Promise.all(players.map(text));
      lg('  화면', ts.map((x) => x.slice(-150)).join('  ||  '));
      secondGame = ts.some((x) => /공약/.test(x));
    }
    break;
  }
  await A.waitForTimeout(120);
}
check('세 사람 모두 정산 확인', seenReport.size === 3, [...seenReport].join(','));
check('다음 판 이어짐', secondGame);

// 6) 대기실로 돌아가 D 가 컴퓨터 자리에 입장: A 가 방 나가기 대신 게임을 끝내는 방법이 없으므로,
//    두 번째 방(D 혼자 접속)으로 '컴퓨터 자리 양보' 를 확인한다.
const D = await newPlayer('지훈');
await clickBtn(D, /^같이 하기/);
await waitFor(D, async () => (await screen(D)) === 'rooms');
await D.waitForTimeout(800);
const roomsText = await text(D);
check('D 방 목록에 진행 중인 방 표시', new RegExp(`철수${SUF}의 방[^|]*게임 중`).test(roomsText), roomsText.slice(0, 260));
const E = await newPlayer('수진');
await clickBtn(E, /^같이 하기/); await waitFor(E, async () => (await screen(E)) === 'rooms');
await clickBtn(E, /^방 만들기$/); await E.waitForTimeout(400); await clickBtn(E, /^만들기$/);
await waitFor(E, async () => (await screen(E)) === 'lobby');
for (let k = 0; k < 4; k++) { await clickBtn(E, /^컴퓨터$/); await E.waitForTimeout(300); }
await D.waitForTimeout(1000);
const roomsText2 = await text(D);
check('D 목록에 컴퓨터로 가득 찬 방도 입장 가능', new RegExp(`수진${SUF}의 방[^|]*사람 1 · 컴퓨터 4`).test(roomsText2), roomsText2.slice(0, 300));
await D.evaluate((suf) => { const row = [...document.querySelectorAll('table.rooms tr')].find((r) => r.innerText.includes('수진' + suf)); [...row.querySelectorAll('button')].find((x) => x.innerText === '입장').click(); }, SUF);
check('D 컴퓨터 자리에 앉음', await waitFor(D, async () => (await screen(D)) === 'lobby' && (await text(D)).includes(`지훈${SUF} (나)`)));

lg('오류:', errs.slice(0, 8));
lg(fails ? `RESULT: FAIL(${fails})` : 'RESULT: OK');
await b.close();
process.exit(fails ? 1 : 0);
