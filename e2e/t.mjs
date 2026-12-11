import { chromium } from 'playwright-core';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell';
const b = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu', '--disable-software-rasterizer'] });
const p = await b.newPage();
p.on('pageerror', e => console.log('pageerr', e.message, (e.stack||'').slice(0,500)));
await p.goto('http://localhost:8099/wasm/t.html'); await p.waitForTimeout(4000);
console.log(await p.evaluate(() => window.log));
await b.close();
