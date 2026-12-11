// 실제 게이트웨이 + 실제 C++ 호스트 + 헤드리스 Chromium 으로 '나홀로 마이티' 한 판을 UI 로만 끝까지 둔다.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell';
const OUT = process.env.OUT || '/tmp/claude-1000/s/816437420565/scratchpad/';
const URL = process.env.URL || 'http://localhost:8099/';
const b = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu', '--disable-software-rasterizer'] });
const p = await b.newPage({ viewport: { width: 1100, height: 760 } });
const cdp = await p.context().newCDPSession(p);
const shot = async (n) => { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(OUT + n, Buffer.from(r.data, 'base64')); };
const errs = [];
p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
await p.goto(URL, { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
await p.getByText('혼자 하기').first().click({ force: true });
await p.getByRole('button', { name: '시작', exact: true }).waitFor({ timeout: 10000 });
// OFFLINE=1 이면 내 브라우저(WASM), 아니면 서버에서
await p.check(`input[name=solomode][value=${process.env.OFFLINE ? 'local' : 'online'}]`, { force: true });
await p.getByRole('button', { name: '시작', exact: true }).click({ force: true });
const seen = new Set(); let step = 0, last = Date.now(), done = false;
while (Date.now() - last < 40000 && step < 1500) {
  step++; if (step < 6) console.log("step", step, Date.now() - last);
  const txt = await p.evaluate(() => document.body.innerText);
  // 입력 패널 종류 식별 후 가장 단순한 합법 행동 수행
  const sig = await p.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.offsetParent).map(b => b.innerText.trim()).filter(Boolean).join('/') + ' || ' + (document.querySelector('.statusbar,.infobar')?.innerText ?? '').slice(0, 60));
  if (!seen.has('S:' + sig)) { seen.add('S:' + sig); console.log('UI', step, sig); }
  const act = await p.evaluate(() => {
    const vis = (e) => e && e.offsetParent !== null && !e.disabled;
    const btn = (re) => [...document.querySelectorAll('button')].find(b => vis(b) && re.test(b.innerText.trim()));
    const t = document.body.innerText;
    if (/게임 끝|정산/.test(t) && btn(/^(확인|다음|닫기)/)) { btn(/^(확인|다음|닫기)/).click(); return 'report-next'; }
    if (/계속|한 판 더/.test(t) && btn(/^(그만|종료|아니오|끝내기|은퇴)/)) { btn(/^(그만|종료|아니오|끝내기|은퇴)/).click(); return 'stop'; }
    if (/공약을 정해/.test(t) && btn(/^포기/)) { btn(/^포기/).click(); return 'pass'; }
    if (btn(/^(확인|예)$/)) { btn(/^(확인|예)$/).click(); return 'ok'; }
    return null;
  });
  if (act) { seen.add(act); last = Date.now(); }
  if (!act) {
    const card = await p.evaluate(() => { const c = document.querySelector('.card.mine.playable'); if (!c) return false; c.click(); return true; });
    if (card) { seen.add('card'); last = Date.now(); }
  }
  if (/게임이 끝|terminate|방으로 돌아/.test(txt)) { done = true; break; }
  if (step % 20 === 0) await shot('solo_' + step + '.png');
  await p.waitForTimeout(100);
}
console.log("exit", Date.now()-last, step);
await shot("solo_final.png");
console.log('TEXT', (await p.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 400));
console.log('steps', step, 'actions', [...seen], 'done', done, 'errors', errs.slice(0, 5));
await b.close();
