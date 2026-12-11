// Transport 인터페이스 (PROTOCOL §5). 상위 UI 는 종류를 모른다.
//
//   class Transport {
//     send(msg)            // JSON 직렬화 가능한 객체 {t:...}
//     onmessage = (msg)=>{}// 서버 -> 클라 (파싱된 객체)
//     onopen    = ()=>{}
//     onclose   = (info)=>{}   // info: {code, reason, willRetry?}
//     close()
//     get kind()           // 'ws' | 'local'
//   }
export class Transport {
  constructor() { this.onmessage = null; this.onopen = null; this.onclose = null; }
  get kind() { return 'abstract'; }
  send(_msg) { throw new Error('not implemented'); }
  close() {}
  /** 연결을 시작한다 (생성자에서 자동 연결하지 않음) */
  connect() { throw new Error('not implemented'); }
}
