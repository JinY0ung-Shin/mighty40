import { chromium } from 'playwright-core';
import fs from 'node:fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell';
const OUT = '/tmp/claude-1000/s/816437420565/scratchpad/';
const b = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu', '--disable-software-rasterizer'] });
for (const [w, h, tag] of [[1100, 760, 'd'], [1920, 1080, 'xl'], [390, 780, 'm']]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  const cdp = await p.context().newCDPSession(p);
  await p.goto('http://localhost:8180/', { waitUntil: 'networkidle' }); await p.waitForTimeout(1500);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.innerText.trim() === '나홀로 마이티').click());
  await p.waitForTimeout(600);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.innerText.trim() === '시작').click());
  await p.waitForTimeout(9000);
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(OUT + `bl_${tag}.png`, Buffer.from(r.data, 'base64'));
  // 왼쪽 아래 영역에 겹치는 요소 목록
  console.log(tag, JSON.stringify(await p.evaluate(() => {
    const W = innerWidth, H = innerHeight, out = [];
    for (const e of document.querySelectorAll('body *')) {
      const r = e.getBoundingClientRect(); if (r.width < 20 || r.height < 20) continue;
      if (r.left < W * 0.45 && r.bottom > H * 0.6 && r.top > H * 0.45) { const cs = getComputedStyle(e); if (cs.position !== 'static' || cs.backgroundColor !== 'rgba(0, 0, 0, 0)') out.push([e.tagName + '.' + (e.className?.baseVal ?? e.className), Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), cs.backgroundColor, cs.pointerEvents]); }
    }
    return out.slice(0, 14);
  })));
  await p.close();
}
await b.close();
