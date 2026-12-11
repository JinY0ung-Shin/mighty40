// 룰 편집기(DRule: 일반/선거/제약 조건/딜 미스/점수계산법/특수 보상/카드) + 룰 선택기(POptionRule).
import { h } from '../util/dom.js';
import { openDialog, alertBox, confirmBox, promptBox, toast } from './modal.js';
import { HELP } from '../data/help.js';
import { decodeRule, encodeRule, defaultRule } from '../rule/codec.js';
import { BUILTIN_PRESETS, allPresets, ruleExists, addUserPreset, removeUserPreset } from '../rule/presets.js';
import { cardChoices, SCORE_NAMES, SCORE_EXPR, ATT_SCORE_NAMES, ATT_SCORE_EXPR, SCORE_FIELDS, ruleSummary, ruleDetails, PLAYER_NUM_NAMES } from '../rule/describe.js';

const hp = (k) => HELP[k] ?? '이 항목에 대한 도움말은 없습니다';   // 원본 DRule: "이 항목에 대한 도움말은 없습니다"

/** 룰 문자열 -> 객체 (서버 우선, 실패 시 로컬 codec) */
export async function ruleToObj(app, s) {
  try { return decodeRule(s); } catch { return defaultRule(); }
}
/** 룰 객체 -> 문자열. 연결돼 있으면 서버 결과를 신뢰, 아니면 로컬 codec. */
export async function ruleToString(app, rule) {
  const local = encodeRule(rule);
  if (app?.net?.status === 'open') {
    try { const s = await app.net.encodeRule(rule); if (s && s !== local) console.warn('rule.encode 결과가 로컬 codec 과 다름', s, local); return s || local; } catch { /* 폴백 */ }
  }
  return local;
}

/**
 * 룰 편집 대화상자. 반환: Promise<ruleStr|null>
 * @param {{readOnly?:boolean,title?:string}} opts
 */
export function openRuleEditor(app, ruleStr, { readOnly = false, title = '마이티 규칙' } = {}) {
  let rule; try { rule = decodeRule(ruleStr); } catch { rule = defaultRule(); }
  const helpBox = h('div.help-box', { role: 'status', 'aria-live': 'polite' }, '항목에 마우스를 올리거나 포커스를 두면 설명이 표시됩니다');
  const refreshers = [];
  const showHelp = (k) => { helpBox.textContent = hp(k); };

  // ---- 컨트롤 팩토리 ----
  function wrapHelp(el, key, label) {
    el.title = hp(key);
    el.addEventListener('mouseenter', () => showHelp(key));
    el.addEventListener('focusin', () => showHelp(key));
    el.append(h('button.q', { type: 'button', 'aria-label': `${label} 도움말`, onclick: (e) => { e.preventDefault(); showHelp(key); alertBox(hp(key), label); } }, '?'));
    return el;
  }
  function check(field, label, key, { dep } = {}) {
    const input = h('input', { type: 'checkbox', disabled: readOnly });
    const row = h('label.ctl', input, ' ', label);
    input.checked = !!rule[field];
    input.onchange = () => { rule[field] = input.checked; refresh(); };
    refreshers.push(() => { input.checked = !!rule[field]; input.disabled = readOnly || (dep ? !dep() : false); row.classList.toggle('dim', input.disabled); });
    return wrapHelp(row, key, label);
  }
  /** 한 값(getter/setter) 라디오 그룹 */
  function radios(name, items, get, set) {
    return items.map((it, i) => {
      const input = h('input', { type: 'radio', name, disabled: readOnly });
      input.onchange = () => { if (input.checked) { set(i); refresh(); } };
      const row = h('label.ctl', input, ' ', it.label, it.note ? h('span.note', ` ${it.note}`) : null);
      refreshers.push(() => { input.checked = get() === i; input.disabled = readOnly || (it.enabled ? !it.enabled() : false); });
      return wrapHelp(row, it.key, it.label);
    });
  }
  function select(label, options, get, set, key) {
    const sel = h('select', { disabled: readOnly }, options.map((o) => h('option', { value: o.value }, o.label)));
    sel.onchange = () => { set(Number(sel.value)); refresh(); };
    refreshers.push(() => { sel.value = String(get()); sel.disabled = readOnly || sel.dataset.off === '1'; });
    const row = h('label.ctl.sel', label, ' ', sel);
    return wrapHelp(row, key, label.replace(/[:：]\s*$/, ''));
  }
  const setExclusive = (fields, i) => fields.forEach((f, j) => { rule[f] = i === j; });
  const group = (title, ...kids) => h('fieldset', h('legend', title), ...kids);

  // ---- 페이지들 ----
  const nums = [2, 3, 4, 5, 6, 7];
  const numKeys = ['IDC_2MA', 'IDC_3MA', 'IDC_4MA', 'IDC_5MA', 'IDC_6MA', 'IDC_7MA'];
  const pageGeneral = () => h('div.page',
    group('플레이어 수', ...radios('pn', nums.map((n, i) => ({ label: PLAYER_NUM_NAMES[n], key: numKeys[i] })), () => rule.nPlayerNum - 2, (i) => {
      rule.nPlayerNum = i + 2;
      if (i === 0) rule.bFriend = false;            // 2마는 프렌드 없음 (PRuleGeneral)
    })),
    check('bFriend', '프렌드 제도 있음', 'IDC_FRIEND', { dep: () => rule.nPlayerNum > 2 }),
    group('프렌드 제도',
      check('bJokerFriend', '조커를 프렌드로 부를 수 있음', 'IDC_JOKERFRIEND', { dep: () => rule.bFriend }),
      check('bShowFriend', '프렌드가 득점하면 즉시 프렌드임을 밝힘', 'IDC_SHOWFRIEND', { dep: () => rule.bFriend }),
      check('bFriendGetsBeginer', '전판의 프렌드가 다음판의 딜러가 됨', 'IDC_FRIENDGETSBEGINER', { dep: () => rule.bFriend })),
    check('bRandomSeat', '각 판의 시작시 자리를 임의로 섞음', 'IDC_RANDOMSEAT'),
    check('bAttScoreThrownPoints', '주공이 버린 세 장의 카드는 야당 득점', 'IDC_ATTSCORETHROWNPOINTS'),
    check('bHideScore', '득점한 카드는 뒤집어 놓기', 'IDC_HIDESCORE'));

  const pageElection = () => h('div.page',
    select('기본 목표 점수 :', Array.from({ length: 17 }, (_, i) => ({ value: i + 4, label: String(i + 4) })), () => rule.nMinScore, (v) => { rule.nMinScore = v; }, 'IDC_MINSCORE'),
    check('bBeginerPass', '딜러가 처음에 패스할 수 있음', 'IDC_BEGINERPASS'),
    check('bHighScore', '목표 점수를 20 보다 높게 부를 수 있음', 'IDC_HIGHSCORE'),
    check('bRaise2ForKirudaChange', '기루다를 바꿀 때 목표점수를 2 올림', 'IDC_RAISE2FORKIRUDACHANGE'),
    check('bPassAgain', '포기한 사람이 다시 부를 수 있음', 'IDC_PASSAGAIN'),
    group('노기루다로 부를 때', ...radios('nk', [
      { label: '기루다가 있는 경우와 동일', key: 'IDC_NK' },
      { label: '처음 부르는 경우 혹은 노기루다로 바꿀 때 1 적게 부를 수 있음', key: 'IDC_NK1' },
      { label: '항상 1 적게 부를 수 있음', key: 'IDC_NK2' }],
    () => (rule.bNoKirudaAlways ? 2 : rule.bNoKirudaAdvantage ? 1 : 0),
    (i) => { rule.bNoKirudaAdvantage = i === 1; rule.bNoKirudaAlways = i === 2; })));

  const pageConstrain = () => h('div.page',
    check('bInitMighty', '첫 턴에 마이티 낼 수 있음', 'IDC_INITMIGHTY'),
    h('div.indent', check('bInitMightyEffect', '첫 턴에 나온 마이티 효력 있음', 'IDC_INITMIGHTYEFFECT', { dep: () => rule.bInitMighty })),
    check('bLastMighty', '마지막 턴에 마이티 낼 수 있음', 'IDC_LASTMIGHTY'),
    h('div.indent', check('bLastMightyEffect', '마지막 턴에 나온 마이티 효력 있음', 'IDC_LASTMIGHTYEFFECT', { dep: () => rule.bLastMighty })),
    check('bOverrideMighty', '조커콜에 조커 대신 마이티를 낼 수 있음', 'IDC_OVERRIDEMIGHTY'),
    check('bInitJoker', '첫 턴에 조커 낼 수 있음', 'IDC_INITJOKER'),
    h('div.indent', check('bInitJokerEffect', '첫 턴에 나온 조커 효력 있음', 'IDC_INITJOKEREFFECT', { dep: () => rule.bInitJoker })),
    check('bLastJoker', '마지막 턴에 조커 낼 수 있음', 'IDC_LASTJOKER'),
    h('div.indent', check('bLastJokerEffect', '마지막 턴에 나온 조커 효력 있음', 'IDC_LASTJOKEREFFECT', { dep: () => rule.bLastJoker })),
    check('bInitKiruda', '첫 턴에 선이 아닌 플레이어는 기루다 낼 수 있음', 'IDC_INITKIRUDA'),
    h('div.indent', check('bInitBeginKiruda', '첫턴에 선도 기루다 낼 수 있음', 'IDC_INITBEGINKIRUDA', { dep: () => rule.bInitKiruda })),
    check('bInitJokercallEffect', '첫 턴에 조커콜 효력 있음', 'IDC_INITJOKERCALLEFFECT'),
    check('bJokercallJokerEffect', '조커콜 당한 조커가 조커 효력 있음', 'IDC_JOKERCALLJOKEREFFECT'));

  const pageDealMiss = () => h('div.page',
    h('p.intro', '딜 미스란 ?\n처음에 받은 패가 지나치게 불리하여 게임을 하는 의미가 없을 때 패를 다시 돌리는 것을 말합니다: 즉, \'불리한 패\'의 조건을 정의합니다'),
    h('div.row', check('bDM_NoPoint', '점수 카드 수가 다음 이하 이면 딜 미스 :', 'IDC_DM_NOPOINT'),
      select('', [{ value: 0, label: '0' }, { value: 1, label: '1' }], () => (rule.bDM_OnlyOne ? 1 : 0), (v) => { rule.bDM_OnlyOne = v === 1; }, 'IDC_DM_NUM')),
    check('bDM_AllPoint', '모든 카드가 점수 카드면 딜 미스', 'IDC_DM_ALLPOINT'),
    check('bDM_JokerIsReversePoint', '조커가 있으면 점수 카드 하나를 제할 수 있음', 'IDC_DM_JOKERISREVERSEPOINT'),
    check('bDM_OnlyMighty', '마이티는 점수 카드로 간주하지 않음', 'IDC_DM_ONLYMIGHTY'),
    check('bDM_Only10', '점수카드가 10 한 장 뿐인 경우 딜 미스', 'IDC_DM_ONLY10'),
    check('bDM_OneEyedJack', '점수카드가 애꾸눈 잭 한 장 뿐인 경우 딜 미스', 'IDC_DM_ONEEYEDJACK'),
    h('div.indent', check('bDM_Duplicate', '위의 두 조건을 검사할 때, 마이티나 조커의 효과를 고려', 'IDC_DM_DUPLICATE')));

  const pageScore = () => h('div.page',
    group('여당이 받는 기본 점수 계산법', ...radios('sc', SCORE_NAMES.map((n, i) => ({ label: n, note: SCORE_EXPR[i], key: `IDC_S_${i}` })),
      () => SCORE_FIELDS.findIndex((f) => rule[f]), (i) => setExclusive(SCORE_FIELDS, i))),
    group('야당이 받는 기본 점수 계산법', ...radios('ss', ATT_SCORE_NAMES.map((n, i) => ({ label: n, note: ATT_SCORE_EXPR[i], key: `IDC_SS_${i}` })),
      () => (rule.bSS_Tft ? 1 : 0), (i) => setExclusive(['bSS_Efe', 'bSS_Tft'], i))));

  const RUN_FIELDS = [null, 'bS_DoubleForRun', 'bS_DoubleForDeclaredRun', 'bS_StaticRun'];
  const REV_FIELDS = ['bS_AGoalReverse', 'bS_A11Reverse', 'bS_AMReverse'];
  const pageSpecial = () => h('div.page',
    group('런(여당이 전부 따는 것)에 대한 보상', ...radios('run', [
      { label: '보상 없음', key: 'IDC_RUN' }, { label: '2 배 줌', key: 'IDC_RUN1' },
      { label: '미리 런을 선언했을 경우만 2배 줌', key: 'IDC_RUN2' }, { label: '고정액 줌 (20단위)', key: 'IDC_RUN3' }],
    () => (rule.bS_StaticRun ? 3 : rule.bS_DoubleForDeclaredRun ? 2 : rule.bS_DoubleForRun ? 1 : 0),
    (i) => { for (const f of RUN_FIELDS) if (f) rule[f] = false; if (RUN_FIELDS[i]) rule[RUN_FIELDS[i]] = true; })),
    check('bS_DoubleForNoFriend', '여당이 노프렌드로 이기면 2배', 'IDC_S_NOFRIEND'),
    check('bS_DoubleForNoKiruda', '여당이 노기루다로 이기면 2배', 'IDC_S_NOKIRUDA'),
    check('bS_DoubleForReverseRun', '야당이 백런으로 이기면 2배', 'IDC_S_REVERSERUN'),
    group('백런 판정법', ...radios('rev', [
      { label: '야당이 여당의 공약 이상을 땄을 때', key: 'IDC_REVERSERUN' }, { label: '야당이 11장 이상을 땄을 때', key: 'IDC_REVERSERUN1' },
      { label: '야당이 기본 이상을 땄을 때', key: 'IDC_REVERSERUN2' }],
    () => Math.max(0, REV_FIELDS.findIndex((f) => rule[f])), (i) => setExclusive(REV_FIELDS, i))));

  const cc = cardChoices();
  const cardSel = (label, field, key) => select(label, cc.map((c) => ({ value: c.value, label: c.label })), () => rule[field], (v) => { rule[field] = v; }, key);
  const pageCard = () => h('div.page',
    h('p.intro', '보조 카드란 ?\n마이티, 조커콜과 같은 특별 카드들의 모양이 기루다로 선택된 경우 그 게임에서만 이들 특별 카드를 다른 카드로 바꾸어서 플레이 하는데, 이 대체 카드가 보조 카드가 되는 것입니다'),
    h('div.grid2', cardSel('기본 마이티', 'nMighty', 'IDC_CARD_MIGHTY'), cardSel('보조 마이티 (빨마)', 'nAlterMighty', 'IDC_CARD_ALTMIGHTY'),
      cardSel('기본 조커콜', 'nJokercall', 'IDC_CARD_JOKERCALL'), cardSel('보조 조커콜', 'nAlterJokercall', 'IDC_CARD_ALTJOKERCALL')));

  const pages = [['일반', pageGeneral], ['선거', pageElection], ['제약 조건', pageConstrain], ['딜 미스', pageDealMiss], ['점수계산법', pageScore], ['특수 보상', pageSpecial], ['카드', pageCard]];
  const tabs = h('div.tabs', { role: 'tablist' });
  const panel = h('div.tabpanel', { role: 'tabpanel' });
  let cur = 0;
  function showPage(i) {
    cur = i; refreshers.length = 0; panel.replaceChildren(pages[i][1]());
    [...tabs.children].forEach((b, j) => { b.setAttribute('aria-selected', String(j === i)); b.tabIndex = j === i ? 0 : -1; b.classList.toggle('on', j === i); });
    refresh();
  }
  pages.forEach(([name], i) => tabs.append(h('button.tab', { type: 'button', role: 'tab', onclick: () => showPage(i),
    onkeydown: (e) => { if (e.key === 'ArrowRight') { showPage((cur + 1) % pages.length); tabs.children[cur].focus(); } else if (e.key === 'ArrowLeft') { showPage((cur + pages.length - 1) % pages.length); tabs.children[cur].focus(); } } }, name)));
  function refresh() { refreshers.forEach((f) => f()); }
  showPage(0);

  const body = h('div.rule-editor', tabs, panel, helpBox);
  return new Promise((resolve) => {
    openDialog({
      title: readOnly ? `${title} (보기)` : title, body, width: 560, className: 'rule-dlg',
      buttons: readOnly ? [{ label: '닫기', primary: true, value: null }] : [
        { label: '취소', value: null },
        { label: '확인', primary: true, onClick: async (d) => {
          if (rule.nMinScore < 4 || rule.nMinScore > 20) rule.nMinScore = 13;
          const s = await ruleToString(app, rule); d.close(s); return false;
        } }],
      onClose: (v) => resolve(typeof v === 'string' ? v : null),
    });
  });
}

/**
 * 룰 선택기 (원본 POptionRule): 기본 규칙 콤보 + 자세히 + 문자열 + 규칙 저장/삭제.
 * @returns {{el:HTMLElement, get():string, set(s:string):void}}
 */
export function createRuleChooser(app, { value, readOnly = false, onChange, allowEdit = true } = {}) {
  let cur = value || BUILTIN_PRESETS[0].rule;
  const base = () => (app?.net?.presets?.length ? app.net.presets.map((p) => ({ name: p.name, rule: p.rule })) : BUILTIN_PRESETS);
  const sel = h('select', { 'aria-label': '기본 규칙', disabled: readOnly });
  const strIn = h('input', { type: 'text', readOnly: true, class: 'rule-str', 'aria-label': '규칙 문자열', size: 18, onfocus: (e) => e.target.select() });
  const sum = h('div.rule-sum');
  const delBtn = h('button.btn', { type: 'button', onclick: onDelete, title: hp('IDC_REMOVERULE') }, '규칙 삭제');
  const saveBtn = h('button.btn', { type: 'button', onclick: onSave, title: hp('IDC_ADDRULE') }, '규칙 저장');
  const detBtn = h('button.btn', { type: 'button', title: hp('IDC_SHOWRULE'), onclick: async () => {
    const r = await openRuleEditor(app, cur, { readOnly: readOnly || !allowEdit }); if (r) set(r, true);
  } }, readOnly || !allowEdit ? '자세히 보기' : '자세히(D)...');
  function render() {
    const list = allPresets(base());
    const idx = list.findIndex((p) => p.rule === cur);
    sel.replaceChildren(...list.map((p, i) => h('option', { value: String(i) }, p.user ? `${p.name} (사용자)` : p.name)), ...(idx < 0 ? [h('option', { value: '-1' }, '사용자정의')] : []));
    sel.value = String(idx);
    strIn.value = cur; sel.title = hp('IDC_RULEPRESET'); strIn.title = hp('IDC_RULESTRING');
    delBtn.disabled = readOnly || !(idx >= 0 && list[idx].user);
    saveBtn.disabled = readOnly;
    try { sum.textContent = ruleSummary(decodeRule(cur)); } catch { sum.textContent = '(잘못된 규칙 문자열)'; }
    sum.title = (() => { try { return ruleDetails(decodeRule(cur)).join('\n'); } catch { return ''; } })();
  }
  function set(s, notify) { cur = s; render(); if (notify) onChange?.(s); }
  sel.onchange = () => { const list = allPresets(base()); const p = list[Number(sel.value)]; if (p) set(p.rule, true); };
  async function onSave() {
    const exists = ruleExists(cur, base());
    if (exists) { alertBox(`규칙이 이미 다음과 같은 이름으로 존재합니다: ${exists}`); return; }
    const name = await promptBox('추가할 규칙의 이름을 정하세요', { title: '규칙 저장', value: '내 규칙', maxLength: 20 });
    if (!name) return;
    addUserPreset(name, cur); render(); toast(`규칙 '${name}' 을(를) 저장했습니다`);
  }
  async function onDelete() {
    const list = allPresets(base()); const p = list[Number(sel.value)];
    if (!p?.user) { alertBox('마이티 네트워크 프로그램에서 기본적으로 제공되는 규칙은 제거할 수 없습니다'); return; }
    if (await confirmBox(`규칙 '${p.name}' 을(를) 삭제할까요?`)) { removeUserPreset(p.userIndex); render(); }
  }
  render();
  const el = h('div.rule-chooser', h('div.row', sel, detBtn), h('div.row', h('span', '압축 문자열 :'), strIn), sum, h('div.row', saveBtn, delBtn));
  return { el, get: () => cur, set: (s) => set(s, false), render };
}
