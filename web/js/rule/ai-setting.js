// AI 설정 문자열 헬퍼. ai.list 의 options 스키마 [{key,label,type:int|bool|enum,min,max,values,default}] 와
// 설정 문자열(JSON {key:value}; 비어 있으면 기본값) 사이를 변환한다.
// (원본: CMaiBSWSetting 의 IDD_SETTING — 확장 알고리즘/목표 1씩 올림/주공 경향성)

export function defaultSetting(ai) {
  const o = {};
  for (const op of ai?.options ?? []) if (op.default !== undefined) o[op.key] = op.default;
  return o;
}
export function parseSetting(ai, str) {
  const o = defaultSetting(ai);
  if (str) { try { const j = JSON.parse(str); if (j && typeof j === 'object') Object.assign(o, j); } catch { /* 호스트 고유 문자열이면 무시 */ } }
  return o;
}
export function stringifySetting(obj) { return JSON.stringify(obj); }
/** 옵션 값 범위 보정 */
export function clampSetting(ai, obj) {
  const o = { ...obj };
  for (const op of ai?.options ?? []) {
    if (op.type === 'int') { let v = Number(o[op.key]); if (!Number.isFinite(v)) v = op.default ?? 0; o[op.key] = Math.min(op.max ?? v, Math.max(op.min ?? v, Math.round(v))); }
    else if (op.type === 'bool') o[op.key] = !!o[op.key];
  }
  return o;
}
