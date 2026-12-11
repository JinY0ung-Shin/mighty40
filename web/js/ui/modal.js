// 모달 대화상자 / 토스트. 키보드 접근성: ESC 닫기, Tab 포커스 순환, 열릴 때 첫 컨트롤 포커스.
import { h } from '../util/dom.js';

let layer;
function getLayer() {
  if (!layer) { layer = h('div#modal-layer'); document.body.append(layer); }
  return layer;
}

/**
 * openDialog({title, body, buttons:[{label, value, primary, onClick}], width, onClose, closable})
 * 반환: {el, close(value), done: Promise<value>}
 */
export function openDialog({ title, body, buttons = [], width, onClose, closable = true, className = '' } = {}) {
  const prevFocus = document.activeElement;
  let closed = false, resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const close = (value) => {
    if (closed) return; closed = true;
    backdrop.remove(); document.removeEventListener('keydown', onKey, true);
    prevFocus?.focus?.(); onClose?.(value); resolveDone(value);
  };
  const btnEls = buttons.map((b) => h('button.btn', {
    type: 'button', class: b.primary ? 'primary' : '',
    onclick: async () => { const r = await b.onClick?.(api); if (r !== false) close(b.value); },
  }, b.label));
  const titleEl = h('h2.dlg-title', { id: `dlg-t-${Math.random().toString(36).slice(2, 7)}` }, title ?? '');
  const dlg = h(`div.dialog.${className || 'plain'}`, { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleEl.id, style: width ? { width: typeof width === 'number' ? `${width}px` : width } : {} },
    title ? h('div.dlg-head', titleEl, closable ? h('button.dlg-x', { type: 'button', 'aria-label': '닫기', onclick: () => close(undefined) }, '×') : null) : null,
    h('div.dlg-body', body),
    btnEls.length ? h('div.dlg-foot', btnEls) : null);
  const backdrop = h('div.backdrop', { onmousedown: (e) => { if (e.target === backdrop && closable) close(undefined); } }, dlg);
  function onKey(e) {
    if (getLayer().lastElementChild !== backdrop) return;       // 맨 위 대화상자만
    if (e.key === 'Escape' && closable) { e.stopPropagation(); close(undefined); }
    else if (e.key === 'Tab') {
      const f = [...dlg.querySelectorAll('button,input,select,textarea,[tabindex]:not([tabindex="-1"]),a[href]')].filter((x) => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && (i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
    } else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') {
      const p = buttons.findIndex((b) => b.primary); if (p >= 0) { e.preventDefault(); btnEls[p].click(); }
    }
  }
  document.addEventListener('keydown', onKey, true);
  getLayer().append(backdrop);
  const api = { el: dlg, body: dlg.querySelector('.dlg-body'), close, done };
  queueMicrotask(() => (dlg.querySelector('[autofocus]') ?? dlg.querySelector('input,select,textarea') ?? btnEls.find((_, i) => buttons[i].primary) ?? btnEls[0] ?? dlg).focus?.());
  return api;
}

export const alertBox = (msg, title = '마이티') => openDialog({ title, body: h('p.msg', msg), buttons: [{ label: '확인', primary: true }] }).done;
export async function confirmBox(msg, title = '확인', { ok = '확인', cancel = '취소' } = {}) {
  return (await openDialog({ title, body: h('p.msg', msg), buttons: [{ label: cancel, value: false }, { label: ok, value: true, primary: true }] }).done) === true;
}
export function promptBox(msg, { title = '입력', value = '', maxLength = 40, ok = '확인' } = {}) {
  const input = h('input', { type: 'text', value, maxLength, autofocus: true, style: { width: '100%' } });
  return openDialog({ title, body: [h('p.msg', msg), input], buttons: [{ label: '취소', value: null }, { label: ok, primary: true, onClick: (d) => { d.close(input.value.trim()); return false; } }] }).done;
}

let toastBox;
export function toast(msg, ms = 3000, kind = '') {
  if (!toastBox) { toastBox = h('div#toasts', { role: 'status', 'aria-live': 'polite' }); document.body.append(toastBox); }
  const t = h(`div.toast${kind ? '.' + kind : ''}`, msg);
  toastBox.append(t);
  setTimeout(() => t.remove(), ms);
}
