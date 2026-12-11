// 여러 사람이 같은 방에서 하는 흐름을 브라우저 3개(사람 3명 + 컴퓨터 2)로 UI 만으로 검증한다.
import { chromium } from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell';
const URL = process.env.URL || 'http://localhost:8099/';
const N = +process.env.HUMANS || 3, STEPS = +process.env.STEPS || 900;
const b = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu', '--disable-software-rasterizer'] });
const errs = [], T0 = Date.now(), lg = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1), ...a);
const clickBtn = (p, re) => p.evaluate((src) => { const r = new RegExp(src); const e = [...document.querySelectorAll('button')].find(x => x.offsetParent && !x.disabled && r.test(x.innerText.trim())); if (e) { e.click(); return true; } return false; }, re.source);
const text = (p) => p.evaluate(() => document.body.innerText);
const pages = [];
for (let i = 0; i < N; i++) {
  const ctx = await b.newContext({ viewport: { width: 1100, height: 760 } });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error') errs.push(`[${i}] ${m.text()}`); });
  p.on('pageerror', e => errs.push(`[${i}] PAGEERR ${e.message}`));
  await p.goto(URL, { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
  await p.fill('input[placeholder="이름(별명)"]', `사람${i + 1}`); await p.dispatchEvent('input[placeholder="이름(별명)"]', 'change');
  await clickBtn(p, /^다함께 마이티$/); await p.waitForTimeout(300);
  await clickBtn(p, /^Mighty\.Net/); await p.waitForTimeout(1200);
  pages.push(p);
}
lg('모두 방 목록 화면:', (await text(pages[0])).includes('방 만들기'));
// 방장: 방 만들기
await clickBtn(pages[0], /^방 만들기$/); await pages[0].waitForTimeout(500);
await clickBtn(pages[0], /^만들기$/); await pages[0].waitForTimeout(1500);
lg('방장 대기실:', (await text(pages[0])).includes('퇴장'));
// 나머지: 새로고침 후 입장
for (let i = 1; i < N; i++) {
  await clickBtn(pages[i], /^새로고침$/); await pages[i].waitForTimeout(800);
  const ok = await pages[i].evaluate(() => { const e = [...document.querySelectorAll('table.rooms td.act button')].find(x => /입장|참가|들어/.test(x.innerText)) ?? document.querySelector('table.rooms td.act button'); if (e) { e.click(); return e.innerText; } return null; });
  lg(`사람${i + 1} 입장 버튼:`, ok); await pages[i].waitForTimeout(1200);
}
for (const [i, p] of pages.entries()) lg(`사람${i + 1} 화면:`, (await text(p)).replace(/\n+/g, ' | ').slice(0, 200));
// 앉기 (입장하면 관전/자리 없음일 수 있음)
for (let i = 1; i < N; i++) { if (await clickBtn(pages[i], /^앉기$/)) lg(`사람${i + 1} 앉음`); await pages[i].waitForTimeout(500); }
// 방장: 남은 좌석을 컴퓨터로
for (let k = 0; k < 8; k++) { if (!(await clickBtn(pages[0], /^컴퓨터$/))) break; await pages[0].waitForTimeout(500); }
lg('방장 화면:', (await text(pages[0])).replace(/\n+/g, ' | ').slice(0, 400));
await clickBtn(pages[0], /^(게임 )?시작/); await pages[0].waitForTimeout(3000);
lg('시작 후:', (await Promise.all(pages.map(async p => (await text(p)).includes('공약') || (await p.evaluate(() => !!document.querySelector('.board'))))))); 
// 게임 진행: 각 사람이 같은 단순 드라이버로 둔다
let reports = 0, last = Date.now();
for (let step = 0; step < STEPS && Date.now() - last < 60000; step++) {
  for (const [i, p] of pages.entries()) {
    const act = await p.evaluate(() => {
      const vis = (e) => e && e.offsetParent !== null && !e.disabled;
      const btn = (re) => [...document.querySelectorAll('button')].find(b => vis(b) && re.test(b.innerText.trim()));
      const t = document.body.innerText;
      if (btn(/^은퇴$/) && btn(/^확인$/)) { btn(/^확인$/).click(); return 'report'; }
      if (/공약을 정해/.test(t) && btn(/^포기/)) { btn(/^포기/).click(); return 'pass'; }
      if (btn(/^(확인|예)$/) && !btn(/^채팅$/)) return null;
      const c = document.querySelector('.card.mine.playable'); if (c) { c.click(); return 'card'; }
      return null;
    });
    if (act) { last = Date.now(); if (act === 'report') reports++; }
  }
  if (reports >= N) break;
  await pages[0].waitForTimeout(150);
}
lg('정산 확인 횟수:', reports);
await pages[0].waitForTimeout(6000);
for (const [i, p] of pages.entries()) lg(`사람${i + 1} 종료 후:`, (await text(p)).replace(/\n+/g, ' | ').slice(0, 140));
await clickBtn(pages[0], /^(게임 )?시작/); await pages[0].waitForTimeout(4000);
lg('2판째 시작:', (await Promise.all(pages.map(p => p.evaluate(() => !!document.querySelector('.board'))))));
for (const [i, p] of pages.entries()) lg(`사람${i + 1} 최종:`, (await text(p)).replace(/\n+/g, ' | ').slice(0, 160));
lg('오류:', errs.slice(0, 6));
await b.close();
