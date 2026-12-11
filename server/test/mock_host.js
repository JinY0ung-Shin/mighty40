#!/usr/bin/env node
// 가짜 mighty_host: PROTOCOL.md §4 의 stdin/stdout JSON-lines 인터페이스를 흉내낸다.
// 룰 문자열: "mock:N" (N = 인원, 2~7) 또는 원본 예시 "(0$1M&))2O%,C5%" (5마).
// 환경변수: MOCK_DELAY(ms, 이벤트 사이 지연, 기본 15), MOCK_ROUNDS(한 판의 트릭 수, 기본 2)
// 특수 입력: chat 텍스트가 "!crash" 면 비정상 종료(코드 3).
import { createInterface } from 'node:readline';

const DELAY = Number(process.env.MOCK_DELAY ?? 15);
const ROUNDS = Number(process.env.MOCK_ROUNDS ?? 2);
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

const AIS = [{
  name: 'BSW', explain: 'Black Sheep Wall (mock)',
  options: [{ key: 'level', label: '강도', type: 'int', min: 1, max: 5, default: 3 }],
}];
const PRESETS = [
  { name: '5마 기본', rule: 'mock:5' }, { name: '6마', rule: 'mock:6' },
  { name: '3마', rule: 'mock:3' }, { name: '2마', rule: 'mock:2' },
];
const ORIG = '(0$1M&))2O%,C5%';

function decode(s) {
  if (s === ORIG) return { nPlayerNum: 5, bFriend: true, nMinScore: 13 };
  const m = /^mock:([2-7])$/.exec(s || '');
  if (!m) return null;
  return { nPlayerNum: Number(m[1]), bFriend: true, nMinScore: 13 };
}

let seq = 0;
let G = null; // 현재 세션

function snapshot() {
  if (!G) return { phase: 'ready', gameNum: 0, players: [], rule: {} };
  return {
    phase: G.phase, gameNum: G.gameNum, rule: G.ruleObj, nPlayers: G.n,
    players: G.players.map((p, id) => ({
      id, pid: p.pid, num: id, name: p.name, kind: p.replaced ? 'ai' : (p.kind === 'web' ? 'human' : 'ai'),
      money: p.money, prevMoney: p.money, hand: [...p.hand], handCount: p.hand.length, score: [], giveup: false,
      record: { ...p.record }, recordAll: { ...p.record },
    })),
    deckCount: 0, drop: G.drop, thrownPoints: 0, current: [...G.current], turn: G.turn,
    beginer: 0, master: 0, friend: -1, friendRevealed: false, goal: { kiruda: 1, minScore: 13, friend: 0 },
    dead: [], currentPlayer: G.cur, jokerShape: 0, jokercallEffect: false, jokerUsed: false,
    mighty: 1, jokercall: 41, usedCards: [0, 0, 0, 0], lastTrick: null,
  };
}

function ev(name, d = {}, to) {
  const m = { ev: name, seq: ++seq, d, snap: snapshot() };
  if (to !== undefined) m.to = to;
  out(m);
}

// ---------- 입력 대기 ----------
function ask(pid, kind, extra, timeoutMs) {
  return new Promise((resolve) => {
    const d = { kind, player: G.players.findIndex((p) => p.pid === pid), deadline: timeoutMs ? Date.now() + timeoutMs : null, ...extra };
    const entry = { pid, kind, d, resolve: null, timer: null };
    entry.resolve = (act, by) => {
      clearTimeout(entry.timer);
      G.pending = G.pending.filter((e) => e !== entry);
      out({ ev: 'ask_done', seq: ++seq, d: { kind, pid, by }, snap: snapshot(), to: pid });
      resolve(act);
    };
    if (timeoutMs) entry.timer = setTimeout(() => entry.resolve(null, 'timeout'), timeoutMs);
    G.pending.push(entry);
    ev('ask', d, pid);
  });
}

const isHuman = (p) => p.kind === 'web' && !p.replaced;

async function runSession(startCmd) {
  const { pids } = G;
  const n = G.n;
  while (!G.stopped) {
    G.gameNum++;
    G.phase = 'ready'; G.current = []; G.turn = 0; G.drop = null;
    G.players.forEach((p, id) => { p.hand = [id * 3 + 1, id * 3 + 2, id * 3 + 3]; });
    ev('init', { gameNum: G.gameNum, seatMap: pids });
    await sleep(DELAY);
    for (let id = 0; id < n; id++) { ev('deal', { from: -1, to: id, mode: 1, card: G.players[id].hand[0] }); }
    ev('begin', {});
    G.phase = 'election';
    for (let id = 0; id < n && !G.stopped; id++) {
      const p = G.players[id];
      if (isHuman(p)) {
        G.cur = id;
        const a = await ask(p.pid, 'election', { canPass: true, canDealMiss: false, goal: { kiruda: 0, minScore: 0, friend: 0 }, validGoals: [] }, G.timeout.election);
        ev('electing', { player: id, kiruda: a?.kiruda ?? 0, minScore: a?.minScore ?? 0 });
      } else ev('electing', { player: id, kiruda: 0, minScore: 0 });
      await sleep(DELAY);
    }
    if (G.stopped) return;
    G.phase = 'privilege';
    ev('elected', { player: 0 });
    G.drop = [50, 51, 52];
    ev('privilege_end', { goal: { kiruda: 1, minScore: 13, friend: 0 }, drop: [50, 51, 52] });
    ev('election_end', {});
    G.phase = 'turn';
    for (let t = 0; t < ROUNDS && !G.stopped; t++) {
      G.turn = t; G.current = [];
      for (let id = 0; id < n && !G.stopped; id++) {
        const p = G.players[id];
        G.cur = id;
        let card = p.hand[0];
        if (isHuman(p)) {
          ev('think', { player: id, mode: 2 });
          const a = await ask(p.pid, 'turn', { playable: [...p.hand], jokerCanCall: false, isFirstTrick: t === 0, leadShape: 0 }, G.timeout.turn);
          if (a && p.hand.includes(a.card)) card = a.card;
        } else await sleep(DELAY);
        p.hand = p.hand.filter((c) => c !== card);
        G.current.push({ player: id, card });
        ev('turn', { player: id, card, effect: 0, handIndex: 0 });
      }
      ev('turn_end', { winner: 0, trick: [...G.current] });
    }
    if (G.stopped) return;
    G.phase = 'end';
    G.players.forEach((p, id) => { const w = id === 0; p.money += w ? 10 : -10 / (n - 1) | 0; if (p.kind === 'web') { w ? p.record.wm++ : p.record.lm++; } });
    ev('end', {
      report: {
        defWin: true, defPointed: 15, money: G.players.map((p) => p.money), moneyBefore: G.players.map((p) => p.money),
        master: 0, friend: 1, goal: { kiruda: 1, minScore: 13, friend: 0 }, nThrownPoints: 0, history: [], contrib: [], calcMethod: [], expr: [],
        records: G.players.map((p, id) => ({ id, record: { ...p.record }, recordAll: { ...p.record } })),
      },
    });
    // 계속 여부
    const humans = G.players.filter((p) => p.kind === 'web');
    const answers = await Promise.all(humans.map((p) => (isHuman(p)
      ? ask(p.pid, 'continue', {}, G.timeout.turn).then((a) => (a ? a.cont !== false : true))
      : Promise.resolve(true))));
    if (G.stopped) return;
    if (!answers.every(Boolean)) break;
  }
  if (!G.stopped) ev('terminate', { reason: 'ended' });
}

// ---------- 명령 처리 ----------
function handle(c) {
  const re = (o) => out(c.id !== undefined ? { re: c.id, ...o } : o);
  switch (c.cmd) {
    case 'hello': return re({ ok: true, version: 'mock-1', ais: AIS });
    case 'rule_decode': {
      const r = decode(c.rule);
      return r ? re({ ok: true, rule: r }) : re({ ok: false, error: 'bad rule string' });
    }
    case 'rule_encode': {
      const n = c.rule?.nPlayerNum;
      return Number.isInteger(n) && n >= 2 && n <= 7 ? re({ ok: true, rule: `mock:${n}` }) : re({ ok: false, error: 'bad rule' });
    }
    case 'presets': return re({ ok: true, presets: PRESETS.map((p) => ({ ...p, ruleObj: decode(p.rule) })) });
    case 'rule_describe': return re({ ok: true, summary: `mock rule ${c.rule}` });
    case 'start': {
      if (G) return out({ ev: 'error', code: 'BAD_STATE', msg: 'already started' });
      const ruleObj = decode(c.rule);
      if (!ruleObj) return out({ ev: 'error', code: 'BAD_CMD', msg: 'bad rule' });
      const seats = c.seats || [];
      G = {
        ruleObj, n: seats.length, gameNum: 0, phase: 'ready', current: [], turn: 0, cur: 0, drop: null, pending: [],
        timeout: { turn: 0, election: 0, privilege: 0, ...(c.timeout || {}) }, stopped: false,
        spectators: new Map((c.spectators || []).map((s) => [s.pid, s.name])),
        pids: seats.map((s) => s.pid),
        players: seats.map((s) => ({ pid: s.pid, kind: s.kind, name: s.name, money: s.money || 0, record: { wm: 0, lm: 0, wf: 0, lf: 0, wa: 0, la: 0, ...(s.record || {}) }, hand: [], replaced: false })),
      };
      out({ ev: 'started', pids: G.pids });
      runSession(c).catch((e) => { log('session error', e.stack); process.exit(2); });
      return;
    }
    case 'act': {
      const e = G?.pending.find((x) => x.pid === c.pid && x.kind === c.kind);
      if (!e) return out({ ev: 'error', code: 'BAD_STATE', msg: 'no pending ask' });
      return e.resolve(c, 'human');
    }
    case 'replace': {
      const p = G?.players.find((x) => x.pid === c.pid);
      if (!p) return out({ ev: 'error', code: 'BAD_CMD', msg: 'no such pid' });
      p.replaced = true;
      for (const e of [...G.pending]) if (e.pid === c.pid) e.resolve(null, 'ai');
      return;
    }
    case 'rejoin': {
      const p = G?.players.find((x) => x.pid === c.pid);
      if (p) p.replaced = false;
      return;
    }
    case 'join_spectator': G?.spectators.set(c.pid, c.name); return;
    case 'leave_spectator': G?.spectators.delete(c.pid); return;
    case 'chat': {
      if (c.text === '!crash') process.exit(3);
      const id = G?.players.findIndex((p) => p.pid === c.pid) ?? -1;
      return ev('chat', { player: id, nick: G?.players[id]?.name ?? '', text: c.text, source: c.pid >= 0 });
    }
    case 'help': return ev('help', { card: c.card, text: `mock help ${c.card}` }, c.pid);
    case 'hint': return ev('hint', { kind: 'turn', card: G?.players.find((p) => p.pid === c.pid)?.hand[0] ?? 0 }, c.pid);
    case 'snapshot':
      return out({ ev: 'snapshot', snap: snapshot(), pending: (G?.pending || []).map((e) => ({ ev: 'ask', d: e.d, to: e.pid })) });
    case 'stop':
      if (G) G.stopped = true;
      out({ ev: 'stopped' });
      process.exit(0);
      return;
    default:
      return out({ ev: 'error', code: 'BAD_CMD', msg: `unknown cmd ${c.cmd}` });
  }
}

out({ ev: 'ready', version: 'mock-1' });
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let c;
  try { c = JSON.parse(line); } catch { return out({ ev: 'error', code: 'BAD_CMD', msg: 'bad json' }); }
  try { handle(c); } catch (e) { log(e.stack); out({ ev: 'error', code: 'INTERNAL', msg: e.message }); }
});
rl.on('close', () => process.exit(0));
