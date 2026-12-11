// AI 정보(DMaiInfo) + AI 설정 변경(IDD_SETTING)
import { h } from '../util/dom.js';
import { openDialog, alertBox } from './modal.js';
import { parseSetting, stringifySetting, clampSetting } from '../rule/ai-setting.js';

/** AI 스키마 목록을 확보 (net.ais 가 없으면 ai.list 요청) */
export async function loadAiList(app) {
  if (app.net.ais) return app.net.ais;
  if (app.net.status !== 'open') return [];
  try { const m = await app.net.request('ai.list'); return m.ais ?? app.net.ais ?? []; } catch { return []; }
}

/**
 * AI 정보 대화상자. 반환: Promise<settingString|null> (설정 변경 시 새 문자열)
 * @param ai {name, explain, options}  @param opts {setting:string}
 */
export function openAiInfo(app, ai, { setting = '' } = {}) {
  if (!ai) { alertBox('이 플레이어에는 AI 정보가 없습니다'); return Promise.resolve(null); }
  let result = null;
  const hasOpts = (ai.options ?? []).length > 0;
  const body = h('dl.ai-info', h('dt', '이름 :'), h('dd', ai.name), h('dt', '설명 :'), h('dd.explain', ai.explain || '(설명 없음)'));
  const dlg = openDialog({
    title: 'AI 정보', body, width: 420,
    buttons: [
      { label: '이 플레이어에 대한 설정 변경(S)...', onClick: async () => {
        if (!hasOpts) { await alertBox('이 AI 에는 설정할 옵션이 없습니다'); return false; }
        const s = await openAiSetting(app, ai, setting); if (s !== null) { result = s; setting = s; }
        return false;
      } },
      { label: '확인', primary: true },
    ],
  });
  return dlg.done.then(() => result);
}

/** 설정 변경 대화상자: 옵션 스키마로 폼 생성. 반환 Promise<string|null> */
export function openAiSetting(app, ai, settingStr) {
  const cur = parseSetting(ai, settingStr);
  const fields = (ai.options ?? []).map((op) => {
    let input;
    if (op.type === 'bool') { input = h('input', { type: 'checkbox', checked: !!cur[op.key] }); input.onchange = () => { cur[op.key] = input.checked; }; return h('label.ctl', input, ' ', op.label); }
    if (op.type === 'enum') {
      input = h('select', (op.values ?? []).map((v) => h('option', { value: String(v.value ?? v) }, v.label ?? String(v))));
      input.value = String(cur[op.key]); input.onchange = () => { cur[op.key] = input.value; };
    } else {
      const out = h('output', String(cur[op.key]));
      input = h('input', { type: 'range', min: op.min ?? 0, max: op.max ?? 10, step: 1, value: cur[op.key] ?? op.default ?? 0 });
      input.oninput = () => { cur[op.key] = Number(input.value); out.textContent = input.value; };
      return h('div.ctl', h('label', op.label, ' ', input, ' ', out));
    }
    return h('label.ctl', op.label, ' ', input);
  });
  return openDialog({
    title: '설정 변경', width: 380, body: h('div', fields, h('p.note', '주의: 확장 알고리즘을 사용하면 게임 진행이 다소 느려질 수 있습니다')),
    buttons: [{ label: '취소', value: null }, { label: '확인', primary: true, onClick: (d) => { d.close(stringifySetting(clampSetting(ai, cur))); return false; } }],
  }).done.then((v) => (typeof v === 'string' ? v : null));
}
