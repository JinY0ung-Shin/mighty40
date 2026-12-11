// Mighty.h — 원본 앱 헤더(CMightyApp 등 UI 부분 제거)의 코어용 대체.
// 코어가 사용하는 상수, 옵션 전역, 유틸만 남긴다.
#pragma once
#include "stdafx.h"

#define LAST_TURN_2MA 12
#define LAST_TURN 9
#define MAX_PLAYERS 7
#define MAX_CONNECTION 20
#define MAX_SCORE_2MA 13
#define MAX_SCORE 20
#define HIGHSCORE_MAXLIMIT 25
#define DECK_SIZE 53
#define MIGHTY_VERSION 40
#define BASE_MONEY 100	// 1 인당 기본 점수 단위
#define MONEY_UNIT 10	// BASE_MONEY 1 당 실제 돈

#include "State.h"
#include "Rule.h"
#include "Card.h"
#include "Msg.h"

// 코어가 읽는 옵션만 남긴 COption. 값은 원본 COption::Load 의 기본값과 같다.
// (손패 정렬은 엔진 내부 순서에만 영향을 주며, 화면 정렬은 클라이언트가 따로 한다)
struct COption {
	bool bNoSort = false;
	bool bLeftKiruda = true;
	bool bLeftAce = true;
	bool bUseTerm = false;
	bool bMoneyAsSupport = true;
	bool bShowDealing = true;
	int nDelayOneCard = 5;
	int nDelayOneTurn = 5;
};
COption* Mo();

// 진행 속도(ms). 호스트가 설정한다 (원본의 CSandClock/DELAY_* 에 해당).
struct MightyPace {
	long card = 500;		// AI 가 카드를 낼 때 최소 소요
	long goal = 500;		// AI 가 공약을 낼 때 최소 소요
	long kill = 0;			// 6·7마 죽이기
};
MightyPace* Pace();

// 0 이 아니면 서버 스레드가 이 값으로 srand 한다 (재현 가능한 테스트용)
unsigned MightySeed();
void SetMightySeed(unsigned s);

// 엔진 스레드가 끝나고 CMFSM(과 플레이어들)을 지우기 직전에 호출된다 (호스트가 다른 스레드의 접근을 막는 데 사용)
extern void (*g_engineEndHook)();

// CInfoBar 대체 (AI 진행률 표시용 — 웹에서는 무시)
class CInfoBar {
public:
	void SetProgress(int) {}
	void SetText(LPCTSTR) {}
};
CInfoBar* Ib();

inline CString FormatMoney( int nMoney, int nPlayers )
{
	CString sRet;
	if ( Mo()->bMoneyAsSupport ) sRet.Format( _T("%d.%d%%"), nMoney * 100 / BASE_MONEY / nPlayers,
					nMoney * 1000 / BASE_MONEY / nPlayers % 10 );
	else sRet.Format( _T("%d"), nMoney * MONEY_UNIT );
	return sRet;
}

template<class TYPE>
struct CAutoDelete
{
	CAutoDelete( TYPE** ptr ) : pp(ptr) {}
	~CAutoDelete() { if ( pp ) delete *pp; }
	void Attach( TYPE** t ) { delete *pp; pp = t; }
	TYPE** Detach() { TYPE** t = pp; pp = 0; return t; }
	TYPE** pp;
};
#define AUTODELETE_MSG( PTR ) CAutoDelete<CMsg> _adm##PTR( &PTR )
#define AUTODELETE_MSG_EX( PTR, VALUE ) CAutoDelete<CMsg> VALUE( &PTR )
