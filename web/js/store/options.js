// 클라이언트 옵션 (원본 COption 의 클라이언트 쪽 항목 전부). localStorage 에 저장.
// 서버에 속하는 항목(포트/바인드 주소/AI DLL 경로/규칙)은 웹에서는 방 설정·AI 목록이 대신한다.
// 원본 대응: Option.h / Option.cpp 의 Load() 기본값을 그대로 사용.
import { Emitter } from '../util/emitter.js';

export const DEFAULT_OPTIONS = {
  // 일반 (POptionGeneral)
  playerName: '',            // IDC_HUMANNAME (비어 있으면 접속 시 '아무개'+번호)
  clockwise: true,           // IDC_CLOCKWISE 시계 방향 진행(배치)
  useSound: true,            // IDC_USESOUND
  noSort: false,             // IDC_SORTMODE  정렬 없음
  leftKiruda: true,          // IDC_SORTMODE1~4  기루다 왼쪽
  leftAce: true,             //                 A 왼쪽
  useTerm: false,            // IDC_USETERM 마이티 용어(곱트, 기아…)
  moneyAsSupport: true,      // IDC_MONEYASSUPPORT 점수를 지지율로 표시
  // 보스키 (POptionBosskey)
  bossType: 0,               // 0 임의, 1..4
  // 그림 (POptionCard / POptionBackground / POptionDSB)
  backPicture: 0,            // 0..10 = Back1..Back11, -1 사용자 정의
  backPictureData: '',       // 사용자 정의 뒷면(data URL)
  backColor: '#008000',
  attColor: '#ffffff',       // 야당 이름 색
  defColor: '#00ffff',       // 여당 이름 색
  dsbText: '#ffffff',
  dsbStrong1: '#00ffff',
  dsbStrong2: '#ffff00',
  dsbGray: '#808080',
  dsbOpaque: false,          // 글자 부분만 불투명하게
  dsbShadeMode: 2,           // 0 병치 혼합, 1 불투명, 2 어둡게
  useBackground: false,
  backgroundData: '',        // 배경 그림(data URL)
  tile: true,                // 배경 채우기: 타일
  expand: true,              // 배경 채우기: 화면에 맞춤 (tile=false 일 때 expand=true 면 맞춤, false 면 가운데)
  zoomCard: true,            // 카드 확대/축소
  cardHelp: true,            // 마이티/조커콜 카드에 이름 쓰기
  cardTip: true,             // 카드 툴팁
  // 진행 속도 (POptionSpeed)
  cardSpeed: 5, cardMotion: 5, delayOneCard: 5, delayOneTurn: 5,
  showDealing: true,
  slowMachine: true,         // IDC_SLOWMACHINE "카드를 부드럽게 이동시킴" (원본 기본 false; 웹은 CSS 전환이라 켬)
  // 통신 (POptionComm)
  observer: true,            // 관전 허용 (방 만들 때 기본값)
  chatDSBTimeOut: 5,         // x2초
  chatBufferSize: 16,
  useHintInNetwork: false,
  // 윈도우 상태
  showScoreboard: false,
  // 웹 전용
  volume: 0.8,
  lastRule: '(0$1M&))2O%,C5%', // 마지막으로 쓴 룰 문자열(혼자하기/방 만들기 기본값)
  aiNames: ['무현', '대중', '영삼', '태우', '두환', '정희'], // 원본 s_sPlayerName
  aiSettings: ['', '', '', '', '', ''],
};

const KEY = 'mighty40.options';

export class Options extends Emitter {
  constructor(storage = globalThis.localStorage) {
    super();
    this.storage = storage;
    this.v = structuredClone(DEFAULT_OPTIONS);
    this.load();
  }
  load() {
    try {
      const raw = this.storage?.getItem(KEY);
      if (raw) Object.assign(this.v, JSON.parse(raw));
    } catch (e) { console.warn('옵션 로드 실패', e); }
    return this;
  }
  save() {
    try { this.storage?.setItem(KEY, JSON.stringify(this.v)); }
    catch (e) { console.warn('옵션 저장 실패(용량?)', e); return false; }
    return true;
  }
  get(k) { return this.v[k]; }
  /** set({key: value,...}) 또는 set(key, value). 변경 시 'change' 이벤트(키 배열) */
  set(k, val) {
    const patch = typeof k === 'object' ? k : { [k]: val };
    const changed = [];
    for (const [key, value] of Object.entries(patch)) {
      if (JSON.stringify(this.v[key]) !== JSON.stringify(value)) { this.v[key] = value; changed.push(key); }
    }
    if (changed.length) { this.save(); this.emit('change', changed); }
    return changed;
  }
  reset() { this.v = structuredClone(DEFAULT_OPTIONS); this.save(); this.emit('change', Object.keys(this.v)); }

  /** 정렬 모드 <-> 라디오(0 정렬없음, 1 기왼A왼, 2 기왼A오, 3 기오A왼, 4 기오A오) */
  get sortMode() { const { noSort, leftKiruda, leftAce } = this.v; return noSort ? 0 : 1 + (leftKiruda ? 0 : 2) + (leftAce ? 0 : 1); }
  set sortMode(m) {
    if (m === 0) this.set({ noSort: true });
    else this.set({ noSort: false, leftKiruda: m <= 2, leftAce: m === 1 || m === 3 });
  }
  /** CSS 변수/색상 적용용 */
  get playerNameOrDefault() { return this.v.playerName || ''; }
}
