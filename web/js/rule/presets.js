// 기본 프리셋 14개 (원본 Rule.cpp asPreset) + 사용자 프리셋(localStorage).
// 서버 welcome.presets 가 오면 그것을 기본 목록으로 쓰고, 없으면 이 목록을 쓴다.
import { STANDARD_RULE_STRING } from './codec.js';

export const BUILTIN_PRESETS = [
  { name: '표준 5마', rule: STANDARD_RULE_STRING },
  { name: '표준 4마', rule: "'1$1M&%)2K%,C5%" },
  { name: '표준 3마', rule: "&/$1M&#)2K%,C5%" },
  { name: '표준 6마', rule: ')0$1M&))2K%,C5%' },
  { name: '표준 7마', rule: '*0$1M&))2K%,C5%' },
  { name: '표준 2마', rule: '%*$1M&#)2K%,C5%' },
  { name: '관악 6마', rule: ')0$1M@I7BKU&D=%' },
  { name: '신촌 5마', rule: '(1$1M&Z8B+].C]%' },
  { name: '경기 5마', rule: '(/$1M@1%bb&+C]%' },
  { name: '부산 4마', rule: "'0$1M&E7BKE.C=%" },
  { name: '대구 5마', rule: '(/$1M&I8@K%,C=%' },
  { name: '대전 6마', rule: ')0$1M&I7BKU.C=%' },
  { name: '광주 5마', rule: '(/$1M&*9P-%,C=%' },
  { name: '제주 3마', rule: '&/$1M&#%BK].C=%' },
];

const KEY = 'mighty40.userPresets';

export function loadUserPresets() {
  try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function saveUserPresets(list) { localStorage.setItem(KEY, JSON.stringify(list)); }

/** 같은 룰 문자열이 이미 있으면 그 이름, 없으면 ''. (원본 CRule::RuleExists) */
export function ruleExists(ruleStr, basePresets = BUILTIN_PRESETS) {
  const hit = [...basePresets, ...loadUserPresets()].find((p) => p.rule === ruleStr);
  return hit ? hit.name : '';
}
export function addUserPreset(name, ruleStr) {
  const l = loadUserPresets(); l.push({ name, rule: ruleStr }); saveUserPresets(l);
}
export function removeUserPreset(index) {
  const l = loadUserPresets(); if (index >= 0 && index < l.length) { l.splice(index, 1); saveUserPresets(l); }
}
/** 전체 목록 [{name, rule, user:bool, userIndex?}] */
export function allPresets(basePresets = BUILTIN_PRESETS) {
  const out = basePresets.map((p) => ({ name: p.name, rule: p.rule, user: false }));
  loadUserPresets().forEach((p, i) => out.push({ name: p.name, rule: p.rule, user: true, userIndex: i }));
  return out;
}
