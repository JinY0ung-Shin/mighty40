// PlayerMai.cpp: implementation of the CPlayerMai class.
//
//////////////////////////////////////////////////////////////////////

#include "stdafx.h"
#include "Mighty.h"

#include "Play.h"
#include "Player.h"
#include "PlayerMai.h"
#include "MaiBSW.h"
#include "InfoBar.h"
#include "MFSM.h"

#ifdef _DEBUG
#undef THIS_FILE
static char THIS_FILE[]=__FILE__;
#define new DEBUG_NEW
#endif


// update 를 위한 CInfoBar 캡슐
void CPlayerMai::MAIDLL_UPDATE_IMPL::SetProgress( int nPercentage )
{
	m_pInfo->SetProgress( nPercentage );
}

void CPlayerMai::MAIDLL_UPDATE_IMPL::SetText( LPCTSTR sText )
{
	m_pInfo->SetText( sText );
}


/////////////////////////////////////////////////////////////////////////////
// CPlayerMai

// 정적 변수들

// dll

/////////////////////////////////////////////////////////////////////////////
// CPlayerMai 본체

CPlayerMai::CPlayerMai(
	int nID,		// 고유 번호 ( 6명의 플레이어중 순서 )
	LPCTSTR sName,	// 이름
	CWnd* pCallback,// call-back window
	LPCTSTR sDLLPath,// MAI-DLL 경로
	LPCTSTR sOption) // 옵션 스트링 (null 일 경우 초기값)
	: CPlayer( nID, sName, pCallback )
{
	m_pos = 0;

	// DLL 을 로드하고 바인드 한다
	// 패스가 공백이거나 해당 DLL 로드가 실패했으면
	// 기본 AI 를 로드한다
	if ( !sDLLPath || !*sDLLPath
			|| !LoadMaiDll( sDLLPath, sOption, &m_update ) )
		LoadDefault( sOption, &m_update );
}

CPlayerMai::~CPlayerMai()
{
	VERIFY( UnloadMaiDll() );
}

// [웹 포팅] 외부 DLL AI 는 지원하지 않는다 (내장 BSW 만 사용)
bool CPlayerMai::LoadMaiDll( LPCTSTR, LPCTSTR, MAIDLL_UPDATE* ) { return false; }
bool CPlayerMai::UnloadMaiDll()
{
	ASSERT( m_pPlay );
	CString sOption;
	m_funcs.MaiReleasePlay( m_pPlay, &sOption );
	m_pPlay = 0;
	return true;
}

// 디폴트 AI 를 로드함 ( DLL 읽기 실패시 )
void CPlayerMai::LoadDefault( LPCTSTR sOption, MAIDLL_UPDATE* pUpdate )
{
	m_funcs.MaiGetInfo = CMaiBSW::MaiGetInfo;
	m_funcs.MaiGetPlay = CMaiBSW::MaiGetPlay;
	m_funcs.MaiReleasePlay = CMaiBSW::MaiReleasePlay;

	m_pos = 0;
	m_pPlay = m_funcs.MaiGetPlay( sOption, pUpdate );
}

// CPlayer 구현

void CPlayerMai::OnSelect2MA( int* selecting, CCardList* plCard, CEvent* e )
{
	CSandClock c( Pace()->kill );

	// CPlayer::OnSelect2MA( pcShow, pcHide, e );
	// Ib()->SetProgress( 0 );	// 상태바의 진행률 표시를 리셋

	m_pMFSM->RequestCallAIThread( m_pPlay, 3, &m_eTemp, selecting, plCard );

	m_pMFSM->WaitEvent( &m_eTemp );

	Ib()->SetProgress( 0 );
	e->SetEvent();
}

void CPlayerMai::OnKillOneFromSix( CCard* pcCardToKill,
	CCardList* plcFailedCardsTillNow, CEvent* e )
{
	CSandClock c( Pace()->kill );

	// CPlayer::OnKillOneFromSix( pcCardToKill, plcFailedCardsTillNow, e );
	// Ib()->SetProgress( 0 );	// 상태바의 진행률 표시를 리셋

	m_pMFSM->RequestCallAIThread( m_pPlay, 1, &m_eTemp, pcCardToKill, plcFailedCardsTillNow );

	m_pMFSM->WaitEvent( &m_eTemp );

	Ib()->SetProgress( 0 );
	e->SetEvent();
}

void CPlayerMai::OnElection( CGoal* pNewGoal, CEvent* e )
{
	CSandClock c( Pace()->goal );

	// CPlayer::OnElection( pNewGoal, e );

	m_pMFSM->RequestCallAIThread( m_pPlay, 0, &m_eTemp, pNewGoal );

	m_pMFSM->WaitEvent( &m_eTemp );

	Ib()->SetProgress( 0 );
	e->SetEvent();
}

void CPlayerMai::OnTurn( CCard* pc, int* pe, CEvent* e )
{
	CSandClock c( Pace()->card );

	// CPlayer::OnTurn( pc, pe, e );

	m_pMFSM->RequestCallAIThread( m_pPlay, 2, &m_eTemp, pc, pe );

	m_pMFSM->WaitEvent( &m_eTemp );

	Ib()->SetProgress( 0 );
	e->SetEvent();
}
