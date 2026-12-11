// WASM 호스트를 Node 에서 구동해 네이티브와 같은 프로토콜로 게임이 도는지 확인한다.
// 사용: node tests/wasm_node.cjs [--human]
const path = require('path');
const createMightyHost = require(path.join(__dirname, '../build/wasm/mighty_host.js'));
const human = process.argv.includes('--human');
(async () => {
  const counts = {}; const ends = []; let asks = 0;
  let mod;
  const send = (o) => mod.ccall('host_command', null, ['string'], [JSON.stringify(o)]);
  const done = new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('timeout; counts=' + JSON.stringify(counts))), 120000);
    createMightyHost({
      onHostMessage(line) {
        const e = JSON.parse(line);
        counts[e.ev || (e.re !== undefined ? 'reply' : '?')] = (counts[e.ev || 'reply'] || 0) + 1;
        if (e.ev === 'ready') {
          const rule = '(0$1M&))2O%,C5%';
          const seats = [0, 1, 2, 3, 4].map(i => ({ pid: i, kind: human && i === 0 ? 'web' : 'ai', name: 'P' + i, money: 100 }));
          send({ cmd: 'start', rule, seed: 42, seats, maxGames: 2,
                 pace: { deal: 0, card: 0, turn: 0, think: 0, collect: 0, aiCard: 0, aiGoal: 0 },
                 timeout: { turn: 0, election: 0, privilege: 0, other: 0 } });
        } else if (e.ev === 'ask') {
          asks++;
          const d = e.d;
          let a = { cmd: 'act', pid: e.to, kind: d.kind };
          if (d.kind === 'turn') Object.assign(a, { card: d.playable[0], effect: d.playable[0] === 53 && d.isLeader ? 1 : 0 });
          else if (d.kind === 'election') { const g = d.validGoals.find(x => x.kiruda === 1); Object.assign(a, { kiruda: 1, minScore: g.max }); }
          else if (d.kind === 'elected') Object.assign(a, { kiruda: d.goal.kiruda, minScore: d.goal.minScore, friend: d.friendOptions.recommended, drop: d.hand.slice(0, d.dropCount) });
          else if (d.kind === 'continue') a.cont = true;
          send(a);
        } else if (e.ev === 'end') ends.push(e.d.report);
        else if (e.ev === 'stopped') { clearTimeout(to); resolve(); }
        else if (e.ev === 'error') reject(new Error(line));
      },
    }).then(m => { mod = m; }).catch(reject);
  });
  await done;
  console.log('counts:', JSON.stringify(counts));
  for (const [i, r] of ends.entries()) console.log(`game ${i + 1}: master=${r.master} friend=${r.friend} defWin=${r.defWin} money=${JSON.stringify(r.money)} sum=${r.money.reduce((a, b) => a + b, 0)}`);
  const ok = ends.length === 2 && ends.every(r => r.money.reduce((a, b) => a + b, 0) === 500) && (!human || asks > 0);
  console.log('asks:', asks, 'RESULT:', ok ? 'OK' : 'FAIL');
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
