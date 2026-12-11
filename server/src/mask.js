// §3.4 마스킹 규칙. viewer = {pid, spectator, seesAll}

/** snap 을 viewer 시점으로 마스킹한 사본 */
export function maskSnap(snap, viewer) {
  if (!snap || typeof snap !== 'object') return snap;
  const ended = snap.phase === 'end';
  const out = { ...snap };
  const players = Array.isArray(snap.players) ? snap.players : [];
  out.players = players.map((p) => {
    const mine = !viewer.spectator && p.pid === viewer.pid;
    if (ended || mine || (viewer.spectator && viewer.seesAll)) return p;
    return { ...p, hand: null };
  });
  // 프렌드 카드의 주인은 공개 전까지 본인만 안다 (플레이어 지정 프렌드는 공약에 공개되어 있으므로 제외)
  if (!ended && snap.friendRevealed === false && Number.isInteger(snap.friend) && snap.friend >= 0 && !(snap.goal && snap.goal.friend < 0)) {
    const fp = players[snap.friend]?.pid;
    const knows = viewer.spectator ? viewer.seesAll : fp === viewer.pid;
    if (!knows) out.friend = -1;
  }
  const masterPid = players[snap.master]?.pid;
  const dropVisible = ended || (!viewer.spectator && masterPid !== undefined && masterPid === viewer.pid);
  if (!dropVisible) out.drop = null;
  return out;
}

/** 이벤트 d 중 비밀 정보 가림. snap(원본)과 viewer 를 사용 */
export function maskData(ev, d, snap, viewer) {
  if (!d || typeof d !== 'object') return d;
  const players = Array.isArray(snap?.players) ? snap.players : [];
  const ended = snap?.phase === 'end';
  const pidOf = (id) => players[id]?.pid;
  const sees = (id) => ended || (viewer.spectator ? viewer.seesAll : pidOf(id) === viewer.pid);
  if (ev === 'privilege_end') {
    const masterPid = pidOf(snap?.master);
    const vis = ended || (!viewer.spectator && masterPid !== undefined && masterPid === viewer.pid);
    return vis ? d : { ...d, drop: null };
  }
  if (ev === 'select2ma') {
    // 고르는 사람(현재 차례 id)에게만 cards 공개
    const who = pidOf(snap?.currentPlayer);
    const vis = !viewer.spectator && who !== undefined && who === viewer.pid;
    return vis ? d : { ...d, cards: null };
  }
  if (ev === 'deal') {
    // 다른 사람 손으로 들어가는 카드 값은 숨김 (명세 외 보강, 변경 기록 참조)
    if (typeof d.to === 'number' && d.to >= 0 && d.card && !sees(d.to)) return { ...d, card: 0 };
    // 6·7마: 죽은 사람이 내놓는 카드(to=-1 회수)도 본인/종료 후에만 공개
    if (d.to === -1 && typeof d.from === 'number' && d.from >= 0 && d.card && !sees(d.from)) return { ...d, card: 0 };
    return d;
  }
  return d;
}
