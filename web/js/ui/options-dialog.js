// 옵션 대화상자 (DOption + POption* 페이지). 변경은 즉시 반영되고, 취소하면 열 때의 값으로 되돌린다.
import { h } from '../util/dom.js';
import { openDialog, alertBox, confirmBox, toast } from './modal.js';
import { HELP } from '../data/help.js';
import { createRuleChooser } from './rule-editor.js';
import { loadAiList, openAiInfo } from './ai-info.js';
import { openDetailScore } from './scoreboard.js';

const hp = (k) => HELP[k] ?? '';

/** 이미지 파일 -> 축소된 data URL */
export function fileToDataUrl(file, { maxW, maxH, type = 'image/jpeg', quality = 0.85, exact = false }) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('파일을 읽을 수 없습니다'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('그림 파일을 읽을 수 없습니다'));
      img.onload = () => {
        let w = exact ? maxW : img.width, ht = exact ? maxH : img.height;
        if (!exact) { const r = Math.min(1, maxW / w, maxH / ht); w = Math.round(w * r); ht = Math.round(ht * r); }
        const c = document.createElement('canvas'); c.width = w; c.height = ht;
        c.getContext('2d').drawImage(img, 0, 0, w, ht);
        resolve(c.toDataURL(type, quality));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
function pickFile() {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept: 'image/*' });
    i.onchange = () => resolve(i.files[0] ?? null); i.oncancel = () => resolve(null); i.click();
  });
}

export function openOptionsDialog(app, page = 0) {
  const o = app.options;
  const snapshot = structuredClone(o.v);
  const helpBox = h('div.help-box', { role: 'status', 'aria-live': 'polite' }, '항목에 마우스를 올리거나 포커스를 두면 설명이 표시됩니다');
  const withHelp = (el, key) => { if (key && hp(key)) { el.title = hp(key); const s = () => { helpBox.textContent = hp(key); }; el.addEventListener('mouseenter', s); el.addEventListener('focusin', s); } return el; };

  const chk = (label, key, hkey) => { const i = h('input', { type: 'checkbox', checked: !!o.get(key) }); i.onchange = () => o.set(key, i.checked); return withHelp(h('label.ctl', i, ' ', label), hkey); };
  const radio = (name, label, checked, onSel, hkey) => { const i = h('input', { type: 'radio', name, checked }); i.onchange = () => i.checked && onSel(); return withHelp(h('label.ctl', i, ' ', label), hkey); };
  const color = (label, key, hkey) => { const i = h('input', { type: 'color', value: o.get(key) }); i.oninput = () => o.set(key, i.value); return withHelp(h('label.ctl', label, ' ', i), hkey); };
  const slider = (key, min, max, left, right, hkey) => {
    const i = h('input', { type: 'range', min, max, step: 1, value: o.get(key), 'aria-label': hp(hkey).slice(0, 30) });
    i.oninput = () => o.set(key, Number(i.value));
    return withHelp(h('div.slider', h('span.l', left), i, h('span.r', right)), hkey);
  };

  // ---------- 페이지 ----------
  const general = () => {
    const name = h('input', { type: 'text', value: o.get('playerName'), maxLength: 16, 'aria-label': '플레이어의 이름' });
    name.oninput = () => o.set('playerName', name.value.trim().slice(0, 16));
    const modes = ['정렬 없음(N)', '기루다 왼쪽, A 왼쪽(1)', '기루다 왼쪽, A 오른쪽(2)', '기루다 오른쪽, A 왼쪽(3)', '기루다 오른쪽, A 오른쪽(4)'];
    const keys = ['IDC_SORTMODE', 'IDC_SORTMODE1', 'IDC_SORTMODE2', 'IDC_SORTMODE3', 'IDC_SORTMODE4'];
    return h('div.page',
      h('p.copy', 'Mighty Network 4.0\n마이티 네트워크 4.0\nCopyright (C) 1999 장문성\n(sw6ueyz@hitel.net)\n2006 - 2011'),
      withHelp(h('label.ctl', '플레이어의 이름 ', name), 'IDC_HUMANNAME'),
      h('div.cols',
        h('div', chk('시계 방향으로 진행(C)', 'clockwise', 'IDC_CLOCKWISE'), chk('소리 사용(S)', 'useSound', 'IDC_USESOUND'),
          withHelp(h('label.ctl', '음량 ', (() => { const r = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: o.get('volume') }); r.oninput = () => o.set('volume', Number(r.value)); return r; })()), 'IDC_USESOUND'),
          chk('마이티 용어 사용(T)', 'useTerm', 'IDC_USETERM'), chk('점수를 지지율로 표시(U)', 'moneyAsSupport', 'IDC_MONEYASSUPPORT')),
        h('fieldset', h('legend', '카드 정렬'), modes.map((m, i) => radio('sort', m, o.sortMode === i, () => { o.sortMode = i; }, keys[i])))));
  };

  const backImg = (i) => (i === -1 ? o.get('backPictureData') : `assets/cards/back${i + 1}.png`);
  const card = () => {
    const sample = h('img.card-sample', { src: backImg(o.get('backPicture')), alt: '현재 선택된 뒷면 그림', width: 71, height: 96 });
    o.on('change', (k) => { if (k.includes('backPicture') || k.includes('backPictureData')) sample.src = backImg(o.get('backPicture')); });
    return h('div.page',
      h('div.cols',
        h('div', chk('카드 확대/축소 기능 사용(Z)', 'zoomCard', 'IDC_ZOOMCARD'), chk('카드 도움말 사용(H)', 'cardHelp', 'IDC_CARDHELP'), chk('카드 툴팁 사용(T)', 'cardTip', 'IDC_CARDTIP')),
        h('div.sample', h('div', '현재 선택된 뒷면 그림'), withHelp(sample, 'IDC_SAMPLEBACK'),
          withHelp(h('button.btn', { type: 'button', onclick: () => openBackSelect(app) }, '뒷면 그림 선택(P)...'), 'IDC_BACKSELECT'))));
  };

  const background = () => {
    const prev = h('div.bg-preview', { 'aria-label': '배경 미리보기' });
    const drawPrev = () => {
      const s = prev.style; s.backgroundColor = o.get('backColor');
      const use = o.get('useBackground') && o.get('backgroundData');
      s.backgroundImage = use ? `url(${o.get('backgroundData')})` : 'none';
      s.backgroundRepeat = o.get('tile') ? 'repeat' : 'no-repeat';
      s.backgroundSize = !o.get('tile') && o.get('expand') ? '100% 100%' : 'auto';
      s.backgroundPosition = 'center';
      prev.replaceChildren(h('span', { style: { color: o.get('defColor') } }, '여당'), ' ', h('span', { style: { color: o.get('attColor') } }, '야당'));
    };
    o.on('change', drawPrev); drawPrev();
    const mode = o.get('tile') ? 1 : o.get('expand') ? 2 : 0;
    return h('div.page',
      h('div.cols', prev, h('div',
        color('배경 색상(B)', 'backColor', 'IDC_BACKGROUNDCOLSELECT'), chk('배경 그림 사용(G)', 'useBackground', 'IDC_USEBACKGROUND'),
        h('fieldset', h('legend', '배경 그림'),
          radio('bgalign', '가운데(C)', mode === 0, () => o.set({ tile: false, expand: false }), 'IDC_BACKALIGN'),
          radio('bgalign', '타일(T)', mode === 1, () => o.set({ tile: true }), 'IDC_BACKALIGN1'),
          radio('bgalign', '화면에 맞춤(F)', mode === 2, () => o.set({ tile: false, expand: true }), 'IDC_BACKALIGN2')),
        withHelp(h('button.btn', { type: 'button', onclick: async () => {
          const f = await pickFile(); if (!f) return;
          try { const d = await fileToDataUrl(f, { maxW: 1280, maxH: 1280 }); o.set({ backgroundData: d, useBackground: true }); if (!o.save()) { o.set({ backgroundData: '', useBackground: false }); alertBox('그림이 너무 커서 저장할 수 없습니다'); } }
          catch (e) { alertBox(e.message); }
        } }, '찾아보기(W)...'), 'IDC_BACKGROUNDBROWSE'))),
      h('div.row', color('여당 색상(D)', 'defColor', 'IDC_DEFCOLSELECT'), color('야당 색상(A)', 'attColor', 'IDC_ATTCOLSELECT')));
  };

  const dsb = () => {
    const sample = h('div.dsb.dsb-sample', h('p', '표준 글자'), h('p.strong1', '강조 1'), h('p.strong2', '강조 2'), h('p.gray', '흐린 글자'));
    const draw = () => {
      sample.classList.remove('mode-opaque', 'mode-dither', 'text-opaque');
      const m = o.get('dsbShadeMode'); if (m === 1) sample.classList.add('mode-opaque'); else if (m === 0) sample.classList.add('mode-dither');
      if (o.get('dsbOpaque')) sample.classList.add('text-opaque');
      sample.style.color = o.get('dsbText');
      sample.querySelector('.strong1').style.color = o.get('dsbStrong1'); sample.querySelector('.strong2').style.color = o.get('dsbStrong2'); sample.querySelector('.gray').style.color = o.get('dsbGray');
    };
    o.on('change', draw); draw();
    const m = o.get('dsbShadeMode');
    return h('div.page',
      h('div.cols', h('div.dsb-wrap', sample), h('div', h('p.note', '음영 상자는 Windows의\n대화 상자와 같은 것입니다'), chk('글자 부분만 불투명하게(T)', 'dsbOpaque', 'IDC_DSBOPAQUE'),
        h('fieldset', h('legend', '음영 처리 방법'),
          radio('shade', '병치 혼합(P)', m === 0, () => o.set('dsbShadeMode', 0), 'IDC_DSBSHADEMODE'),
          radio('shade', '불투명(O)', m === 1, () => o.set('dsbShadeMode', 1), 'IDC_DSBSHADEMODE1'),
          radio('shade', '어둡게(A)', m === 2, () => o.set('dsbShadeMode', 2), 'IDC_DSBSHADEMODE2')),
        h('p.note', '"어둡게" 옵션을 선택하였을 때 원격이나 가상머신 혹은 저사양 등의 이유로 반투명 효과가 안되는 경우 자동으로 음영을 "병치 혼합"로 처리합니다.'))),
      h('div.row', color('표준(S)', 'dsbText', 'IDC_DSBSAMPLE'), color('흐림(D)', 'dsbGray', 'IDC_DSBSAMPLE'), color('강조1', 'dsbStrong1', 'IDC_DSBSAMPLE'), color('강조2', 'dsbStrong2', 'IDC_DSBSAMPLE')));
  };

  const speed = () => h('div.page',
    chk('카드를 섞고 나눠주는 애니메이션을 보임', 'showDealing', 'IDC_SHOWDEALING'),
    chk('카드를 부드럽게 이동시킴', 'slowMachine', 'IDC_SLOWMACHINE'),
    h('div.cols',
      h('fieldset', h('legend', '카드 속도'), slider('cardSpeed', 0, 10, '느리게', '빠르게', 'IDC_CARDSPEED')),
      h('fieldset', h('legend', '카드 한장에 대한 대기 시간'), slider('delayOneCard', 0, 10, '짧게', '길게', 'IDC_DELAYONECARD'))),
    h('div.cols',
      h('fieldset', h('legend', '그려지는 프레임 수'), slider('cardMotion', 0, 10, '부드럽게', '거칠게', 'IDC_CARDMOTION')),
      h('fieldset', h('legend', '기타 여러가지 대기 시간'), slider('delayOneTurn', 0, 10, '짧게', '길게', 'IDC_DELAYONETURN'))));

  const rulePage = () => {
    const ch = createRuleChooser(app, { value: o.get('lastRule'), onChange: (s) => o.set('lastRule', s) });
    return h('div.page', h('p.copy', '마이티의 경기 규칙은 지방마다 학교마다 다양합니다\n이 게임에서는 지역별로 널리 알려진 표준 규칙을 제공하지만, 각자 자신에게 익숙한 규칙을 새로 정하거나, 새롭고 실험적인 규칙을 만들어 볼 수 있습니다'), h('label', '현재 선택된 기본 규칙'), ch.el);
  };

  const aiPage = () => {
    const list = h('div.ai-list');
    let ais = app.net.ais ?? [];
    const draw = () => {
      list.replaceChildren(h('div.ai-row.head', h('span', ''), h('span', '이름'), h('span', '인공지능'), h('span', '')),
        ...Array.from({ length: 6 }, (_, i) => {
          const name = h('input', { type: 'text', value: o.get('aiNames')[i] ?? '', maxLength: 16, 'aria-label': `컴퓨터 ${i + 1} 이름` });
          name.oninput = () => { const a = [...o.get('aiNames')]; a[i] = name.value; o.set('aiNames', a); };
          const ai = ais[0];
          return h('div.ai-row', h('span', `${i + 1} :`), name, h('span.aipath', ai ? ai.name : '<기본 AI>'),
            h('button.btn', { type: 'button', onclick: async () => {
              if (!ais.length) { ais = await loadAiList(app); draw(); }
              if (!ais[0]) { alertBox('서버에서 AI 목록을 받지 못했습니다. 서버에 접속한 뒤 다시 시도하세요'); return; }
              const s = await openAiInfo(app, ais[0], { setting: o.get('aiSettings')[i] });
              if (s !== null) { const a = [...o.get('aiSettings')]; a[i] = s; o.set('aiSettings', a); }
            } }, '설정...'));
        }));
    };
    draw();
    if (!ais.length) loadAiList(app).then((a) => { ais = a; draw(); });
    return h('div.page', h('div.row', withHelp(h('button.btn', { type: 'button', onclick: () => { o.set('aiSettings', ['', '', '', '', '', '']); toast('AI 설정을 초기화했습니다'); } }, 'DLL 경로 초기화'), 'IDC_RESETPATH')), list,
      h('p.note', '웹 버전에서는 AI DLL 대신 서버가 제공하는 AI 를 사용합니다. 이 이름과 설정은 혼자하기 / 방장이 AI 좌석을 채울 때 쓰입니다.'));
  };

  const bossPage = () => {
    const t = o.get('bossType');
    const names = ['임의(R)', '현재폴더가 가장 상위폴더입니다 (1)', '지울수 없습니다:엑세스가 거부되었습니다 (2)', '사이트를 찾을 수 없습니다 (3)', '다운로드 완료 (4)'];
    return h('div.page', h('p.copy', '보스키란 ?\n게임을 하는 모습을 다른 사람이 보는 것을 원하지 않을 때\n순간적으로 게임 화면을 감추는 방법을 말합니다\n이 게임은 \'Pause\' 키(또는 Ctrl+Alt+B)가 보스키입니다'),
      h('fieldset', h('legend', '보스키가 작동중일 때 화면에 보일 가짜 모습'), names.map((n, i) => radio('boss', n, t === i, () => o.set('bossType', i)))),
      h('button.btn', { type: 'button', onclick: () => app.toggleBoss() }, '미리 보기'));
  };

  const commPage = () => {
    const bs = h('input', { type: 'number', min: 1, max: 100, value: o.get('chatBufferSize'), 'aria-label': '채팅 입력 기록 개수' });
    bs.onchange = () => o.set('chatBufferSize', Math.max(1, Math.min(100, Number(bs.value) || 16)));
    return h('div.page',
      chk('관전 허용', 'observer', 'IDC_OBSERVER'),
      h('fieldset', h('legend', '채팅 메시지 대기 시간'), slider('chatDSBTimeOut', 0, 10, '짧게', '길게', 'IDC_CHATDSBTIMEOUT')),
      h('label.ctl', '채팅 입력 기록 개수 ', bs),
      h('p.note', '포트 번호와 바인드할 서버 주소는 서버 쪽 설정이라 웹에서는 표시하지 않습니다.'),
      withHelp(h('button.btn', { type: 'button', onclick: () => openDetailScore(app) }, '전적 보기...'), 'IDC_DETAILSCORE'));
  };

  const pages = [['일반', general], ['카드', card], ['배경', background], ['음영 상자', dsb], ['진행 속도', speed], ['게임 규칙', rulePage], ['인공지능', aiPage], ['통신', commPage], ['보스키', bossPage]];
  const tabs = h('div.tabs', { role: 'tablist' }); const panel = h('div.tabpanel', { role: 'tabpanel' });
  let cur = 0;
  const show = (i) => { cur = i; panel.replaceChildren(pages[i][1]()); [...tabs.children].forEach((b, j) => { b.classList.toggle('on', j === i); b.setAttribute('aria-selected', String(j === i)); b.tabIndex = j === i ? 0 : -1; }); helpBox.textContent = '항목에 마우스를 올리거나 포커스를 두면 설명이 표시됩니다'; };
  pages.forEach(([n], i) => tabs.append(h('button.tab', { type: 'button', role: 'tab', onclick: () => show(i),
    onkeydown: (e) => { if (e.key === 'ArrowRight') { show((cur + 1) % pages.length); tabs.children[cur].focus(); } else if (e.key === 'ArrowLeft') { show((cur + pages.length - 1) % pages.length); tabs.children[cur].focus(); } } }, n)));
  show(Math.min(page, pages.length - 1));

  const dlg = openDialog({
    title: '옵션', width: 600, className: 'options-dlg', body: h('div.options', tabs, panel, helpBox),
    buttons: [
      { label: '초기화', onClick: async () => { if (await confirmBox('모든 옵션을 기본값으로 되돌릴까요?')) { o.reset(); show(cur); } return false; } },
      { label: '취소', value: 'cancel' }, { label: '확인', primary: true, value: 'ok' }],
    onClose: (v) => { if (v !== 'ok') { o.set(snapshot); } else o.save(); },
  });
  return dlg.done;
}

/** 카드 뒷면 그림 선택 (DBackSelect, 11개 + 사용자 파일) */
export function openBackSelect(app) {
  const o = app.options;
  const grid = h('div.back-grid', Array.from({ length: 11 }, (_, i) => h('button.back-pick', {
    type: 'button', 'aria-label': `뒷면 그림 ${i + 1}`, class: o.get('backPicture') === i ? 'cur' : '',
    onclick: () => { o.set('backPicture', i); dlg.close(i); },
  }, h('img', { src: `assets/cards/back${i + 1}.png`, width: 41, height: 64, alt: '' }))));
  const dlg = openDialog({
    title: '카드 뒷면 그림 선택', body: grid, width: 340,
    buttons: [
      { label: '찾아보기...', onClick: async () => {
        const f = await pickFile(); if (!f) return false;
        try {
          const d = await fileToDataUrl(f, { maxW: 142, maxH: 192, type: 'image/png', exact: true });
          o.set({ backPictureData: d, backPicture: -1 }); if (!o.save()) { alertBox('그림을 저장할 수 없습니다'); return false; }
          dlg.close(-1); return false;
        } catch (e) { alertBox(e.message); return false; }
      } }, { label: '취소', value: null }],
  });
  return dlg.done;
}
