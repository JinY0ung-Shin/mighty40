// 엔트리: HTTP(정적 파일, /healthz) + WebSocket(/ws)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Gateway } from './gateway.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2', '.map': 'application/json',
};

/** 서버를 띄우고 {server, gateway, port, close()} 반환 (테스트에서도 사용) */
export async function startServer(opts = {}) {
  const cfg = {
    port: Number(process.env.PORT ?? 8080),
    bindHost: process.env.BIND_HOST ?? '0.0.0.0',
    webDir: path.resolve(process.env.MIGHTY_WEB_DIR ?? path.join(root, '../web')),
    hostBin: path.resolve(process.env.MIGHTY_HOST_BIN ?? path.join(root, '../core/build/mighty_host')),
    dataFile: process.env.MIGHTY_DATA_FILE ?? path.join(root, 'data/players.json'),
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    ...(process.env.MIGHTY_DISCONNECT_AI_MS ? { disconnectAiMs: Number(process.env.MIGHTY_DISCONNECT_AI_MS) } : {}),
    ...(process.env.MIGHTY_PACE ? { pace: JSON.parse(process.env.MIGHTY_PACE) } : {}),
    maxConnPerIp: Number(process.env.MAX_CONN_PER_IP ?? 20),
    ...opts,
  };
  const gw = new Gateway(cfg);
  await gw.init();

  const server = http.createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    // 오프라인(WASM pthread, SharedArrayBuffer) 모드용 cross-origin isolation
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end('bad request'); return; }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: gw.rooms.size, users: gw.users.size }));
      return;
    }
    if (pathname.includes('\0')) { res.writeHead(400).end(); return; }
    const rel = pathname.replace(/^\/+/, '');
    let file = path.resolve(cfg.webDir, rel);
    if (file !== cfg.webDir && !file.startsWith(cfg.webDir + path.sep)) { res.writeHead(403).end('forbidden'); return; }
    const serve = (f, cache) => {
      const ext = path.extname(f).toLowerCase();
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache };
      if (req.method === 'HEAD') { res.writeHead(200, headers).end(); return; }
      res.writeHead(200, headers);
      fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
    };
    fs.stat(file, (err, st) => {
      if (!err && st.isDirectory()) { file = path.join(file, 'index.html'); return fs.stat(file, (e2, s2) => (e2 || !s2.isFile() ? spa() : serve(file, 'no-cache'))); }
      if (!err && st.isFile()) return serve(file, file.endsWith('.html') ? 'no-cache' : 'public, max-age=3600');
      spa();
    });
    function spa() {
      // 확장자 없는 경로만 SPA 폴백
      const idx = path.join(cfg.webDir, 'index.html');
      if (path.extname(pathname)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found'); return; }
      fs.stat(idx, (e, s) => {
        if (e || !s.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('web/index.html 이 없습니다'); return; }
        serve(idx, 'no-cache');
      });
    }
  });

  const perIp = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url, 'http://x').pathname; } catch {}
    if (pathname !== '/ws') { socket.destroy(); return; }
    const origin = req.headers.origin;
    if (cfg.allowedOrigins.length && origin && !cfg.allowedOrigins.includes(origin)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    const ip = req.socket.remoteAddress || '';
    if ((perIp.get(ip) || 0) >= cfg.maxConnPerIp) { socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      perIp.set(ip, (perIp.get(ip) || 0) + 1);
      ws.on('close', () => { const n = (perIp.get(ip) || 1) - 1; if (n <= 0) perIp.delete(ip); else perIp.set(ip, n); });
      gw.attach(ws, ip);
    });
  });
  const hb = setInterval(() => gw.heartbeat(), 30_000);
  hb.unref();

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(cfg.port, cfg.bindHost, resolve); });
  const port = server.address().port;
  return {
    server, gateway: gw, port,
    close: () => new Promise((resolve) => {
      clearInterval(hb);
      gw.shutdown();
      wss.close();
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer().then((s) => {
    console.log(`[mighty40] 게이트웨이 시작: http://localhost:${s.port}  (host: ${s.gateway.cfg.hostBin})`);
    const bye = () => { s.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
    process.on('SIGINT', bye); process.on('SIGTERM', bye);
  }).catch((e) => { console.error('[mighty40] 시작 실패:', e.message); process.exit(1); });
}
