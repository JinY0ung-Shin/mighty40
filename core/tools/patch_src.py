#!/usr/bin/env python3
"""core/src 의 UTF-8 사본에 Linux/WASM 포팅용 최소 패치를 적용한다 (멱등).
원본(legacy/)은 건드리지 않는다. 각 패치는 '왜' 필요한지 주석으로 남긴다."""
import re, sys, pathlib
SRC = pathlib.Path(__file__).resolve().parent.parent / "src"

def rd(n): return (SRC / n).read_text(encoding="utf-8")
def wr(n, s): (SRC / n).write_text(s, encoding="utf-8")
def sub1(s, old, new, name):
    if new in s:
        return s  # 이미 적용됨 (new 가 old 를 포함해도 중복 적용하지 않도록 먼저 검사)
    if old in s:
        return s.replace(old, new, 1)
    print(f"!! 패치 대상을 찾지 못함: {name}: {old[:60]!r}", file=sys.stderr); sys.exit(1)

# --- Rule.cpp: UI/파일 의존 제거. 사용자 프리셋 저장은 서버/클라이언트가 담당.
try:
    s = rd("Rule.cpp")
    s = sub1(s, '#include "card.h"', '#include "Card.h"', "Rule card.h")
    s = sub1(s, '#include "DAddRule.h"\n#include "POptionRule.h"\n', '', "Rule ui includes")
    s = sub1(s, 'static const LPCTSTR presetFileName = L"rule.txt";\n', '', "Rule presetFileName")
    a = s.index("// 규칙을 로드한다.")
    b = s.index("// 기본 규칙 목록에 사용자 정의 규칙을 추가한다.")
    s = s[:a] + ("// [웹 포팅] 사용자 프리셋 파일 입출력은 제거했다 (프리셋 저장은 클라이언트/서버 계층이 담당).\n"
                 "void CRule::LoadPreset() {}\n"
                 "void CRule::SavePreset() {}\n") + s[b:]
    a = s.index("CString CRule::AttemptSaveRule")
    b = s.index("// 현재 룰을 스트링으로 인코드해서 리턴")
    s = s[:a] + ("// [웹 포팅] 대화상자(DAddRule/AfxMessageBox) 제거\n"
                 "CString CRule::AttemptSaveRule( CString ruleString, CString defaultName )\n"
                 "{ return RuleExists( ruleString ).IsEmpty() ? defaultName : CString(); }\n\n") + s[b:]
    wr("Rule.cpp", s)
except ValueError:
    print('건너뜀(이미 적용됨):', '# --- Rule.cpp: UI/파일 의존 제거. 사용자 프리셋 저장은 서버/클라이언트가 담당.')

# --- MFSM_Event.cpp: Win32 핸들 복제 제거
try:
    s = rd("MFSM_Event.cpp")
    if "HANDLE CMFSM::DuplicateThreadHandle() { return 0; }" in s:
        raise ValueError  # 이미 적용됨 (재실행해도 변하지 않게)
    a = s.index("HANDLE CMFSM::DuplicateThreadHandle()")
    b = s.index("// 서비스를 시작한다")
    s = s[:a] + "// [웹 포팅] Win32 스레드 핸들 복제는 사용하지 않는다\nHANDLE CMFSM::DuplicateThreadHandle() { return 0; }\n\n" + s[b:]
    wr("MFSM_Event.cpp", s)
except ValueError:
    print('건너뜀(이미 적용됨):', '# --- MFSM_Event.cpp: Win32 핸들 복제 제거')

# --- MaiBSW.cpp: 설정 대화상자(CMaiBSWSetting)와 wide 문자열 제거
try:
    s = rd("MaiBSW.cpp")
    s = sub1(s, "\tvoid SetOption( HWND hWnd );\n", "", "MaiBSW SetOption decl")
    a = s.index("// CMaiBSWSetting\n\nclass CMaiBSWSetting")
    b = s.index("/////////////////////////////////////////////////////////////////////////////\n// 4 개의 DLL")
    s = s[:a] + s[b:]
    a = s.index("// 이 객체에 대한 옵션 다이얼로그 박스를 출력하고")
    b = s.index("// CPlay 객체를 되돌려준다")
    s = s[:a] + "// [웹 포팅] 옵션 대화상자는 웹 UI 가 대신한다 (옵션 문자열 \"%d %d %d\" = 목표모드 확장알고리즘 성향)\n\n" + s[b:]
    a = s.index("// 옵션 세트\nvoid CMaiBSWWrap::SetOption")
    b = s.index("void CMaiBSWWrap::OnBegin")
    s = s[:a] + s[b:]
    a = s.index("/////////////////////////////////////////////////////////////////////////////\n// CMaiBSWSetting dialog")
    s = s[:a].rstrip() + "\n"
    s = s.replace('L"', '"')
    s = sub1(s, "swscanf_s( sOption, _T(\"%d %d %d\"),\n\t\t&m_bGoalMode, &m_bUseSimulation, &m_nPrideFac ) != 3",
             "ParseOption( sOption, &m_bGoalMode, &m_bUseSimulation, &m_nPrideFac ) != 3", "MaiBSW swscanf")
    s = sub1(s, "CMaiBSWWrap::CMaiBSWWrap( LPCTSTR sOption, MAIDLL_UPDATE* pUpdate )\n{",
             "// \"%d %d %d\" 형식의 옵션 문자열을 읽는다 (bool 필드에 int 를 직접 쓰지 않도록 중간 변수 사용)\n"
             "static int ParseOption( LPCTSTR s, bool* pGoal, bool* pSim, int* pFac )\n{\n"
             "\tint a, b, c;\n\tif ( sscanf( s, \"%d %d %d\", &a, &b, &c ) != 3 ) return 0;\n"
             "\t*pGoal = a != 0; *pSim = b != 0; *pFac = c;\n\treturn 3;\n}\n\n"
             "CMaiBSWWrap::CMaiBSWWrap( LPCTSTR sOption, MAIDLL_UPDATE* pUpdate )\n{", "MaiBSW ParseOption")
    wr("MaiBSW.cpp", s)
    s = rd("MaiBSW.h")
    s = sub1(s, "\tstatic void MaiOption( CPlay* pPlay, HWND hWnd );\n", "", "MaiBSW.h MaiOption")
    wr("MaiBSW.h", s)
except ValueError:
    print('건너뜀(이미 적용됨):', '# --- MaiBSW.cpp: 설정 대화상자(CMaiBSWSetting)와 wide 문자열 제거')

# --- PlayerMai: DLL 로딩 제거(웹에는 내장 AI 만), CSandClock 은 Pace() 로 제어
try:
    s = rd("PlayerMai.cpp")
    a = s.index("// DLL 에서 함수 포인터를 얻고 (m_funcs),\n// CPlay 객체를 얻어 옴")
    b = s.index("// 디폴트 AI 를 로드함 ( DLL 읽기 실패시 )")
    s = s[:a] + ("// [웹 포팅] 외부 DLL AI 는 지원하지 않는다 (내장 BSW 만 사용)\n"
                 "bool CPlayerMai::LoadMaiDll( LPCTSTR, LPCTSTR, MAIDLL_UPDATE* ) { return false; }\n"
                 "bool CPlayerMai::UnloadMaiDll()\n{\n\tASSERT( m_pPlay );\n\tCString sOption;\n"
                 "\tm_funcs.MaiReleasePlay( m_pPlay, &sOption );\n\tm_pPlay = 0;\n\treturn true;\n}\n\n") + s[b:]
    s = s.replace('#include "InfoBar.h"\n', '#include "InfoBar.h"\n')
    s = s.replace("CSandClock c(DELAY_KILL);", "CSandClock c( Pace()->kill );")
    s = sub1(s, "CSandClock c(DELAY_GOAL);", "CSandClock c( Pace()->goal );", "PlayerMai goal")
    s = sub1(s, "CSandClock c( Mo()->nDelayOneCard * 100 );", "CSandClock c( Pace()->card );", "PlayerMai card")
    # 원본의 정적 DLL 목록/락은 더 이상 필요 없음
    s = s.replace("CList< CPlayerMai::MAIDLL, CPlayerMai::MAIDLL& > CPlayerMai::s_lMaiDll;\nCCriticalSection CPlayerMai::s_csMaiDll;\n", "")
    s = s.replace("\tm_funcs.MaiOption = CMaiBSW::MaiOption;\n", "")
    wr("PlayerMai.cpp", s)

    s = rd("PlayerMai.h")
    s = s.replace("HMODULE hDLL;", "void* hDLL;")
    s = sub1(s, "Sleep( min( m_nMillisecToEnsure - diff, 5000 ) );", "Sleep( (DWORD)min( m_nMillisecToEnsure - diff, 5000L ) );", "PlayerMai.h min")
    wr("PlayerMai.h", s)
except ValueError:
    print('건너뜀(이미 적용됨):', '# --- PlayerMai: DLL 로딩 제거(웹에는 내장 AI 만), CSandClock 은 Pace() 로 제어')

# --- MFSM_Event.cpp: 재현 가능한 난수 시드
try:
    s = rd("MFSM_Event.cpp")
    s = sub1(s, "srand((long)time(0));", "srand( MightySeed() ? MightySeed() : (unsigned)time(0) );  // [웹 포팅] 시드 지정 가능", "seed")
    wr("MFSM_Event.cpp", s)
except ValueError:
    print('건너뜀(시드)')

# --- MFSM_Server.cpp: abCont 오버런 수정
try:
    s = rd("MFSM_Server.cpp")
    s = sub1(s, "bool abCont[MAX_PLAYERS];", "bool abCont[MAX_CONNECTION];  // [웹 포팅] 원본은 MAX_PLAYERS(7)인데 NOTIFY_ALL 이 id 0..19 로 &abCont[id] 에 쓰는 스택 오버런이었음", "abCont")
    s = sub1(s, "for ( i = 0; i < pRule->nPlayerNum; i++ ) abCont[i] = true;", "for ( i = 0; i < MAX_CONNECTION; i++ ) abCont[i] = true;", "abCont init")
    wr("MFSM_Server.cpp", s)
except ValueError:
    print('건너뜀(abCont)')

# --- MFSM.h: 스레드 간 신호용 volatile 플래그 → atomic (TSan 으로 확인된 데이터 레이스)
try:
    s = rd("MFSM.h")
    n0 = s.count("volatile bool") + s.count("volatile int")
    if n0 == 0: raise ValueError
    s = s.replace("volatile bool", "std::atomic<bool>").replace("volatile int", "std::atomic<int>")
    wr("MFSM.h", s)
except ValueError:
    print('건너뜀(atomic)')

# --- MFSM_Event.cpp: 엔진 종료 훅
try:
    s = rd("MFSM_Event.cpp")
    s = sub1(s, "UINT ret = pThis->Server();", "UINT ret = pThis->Server();\n\tif ( g_engineEndHook ) g_engineEndHook();  // [웹 포팅] 객체 소멸 직전 통지", "endhook")
    wr("MFSM_Event.cpp", s)
except ValueError:
    print('건너뜀(훅)')

# --- MFSM_Event.cpp: CMsg 가변 인자에 CString 직접 전달 금지 (clang 오류 / 원본은 MFC 레이아웃에 의존)
try:
    s = rd("MFSM_Event.cpp")
    s = sub1(s, '_T("System"), msg ), false );', '_T("System"), (LPCTSTR)msg ), false );', "cmsg varargs")
    wr("MFSM_Event.cpp", s)
except ValueError:
    print('건너뜀(cmsg)')

print("패치 완료")
