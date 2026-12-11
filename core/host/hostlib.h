// hostlib.h — mighty_host 공용 선언 (JSON 변환, 이벤트 방출, 플레이어 클래스)
#pragma once
#include "stdafx.h"
#include "Mighty.h"
#include "Play.h"
#include "Player.h"
#include "PlayerMai.h"
#include "PlayerDummy.h"
#include "MaiBSW.h"
#include "MFSM.h"

#include <shared_mutex>
#include "../third_party/json.hpp"
using json = nlohmann::json;

// ------------------------------------------------------------------ 전역 (프로세스당 게임 1개)
struct HostPace {
	long deal = 120;		// 카드 한 장 분배 후
	long card = 600;		// 카드를 낸 뒤
	long turn = 900;		// 한 트릭이 끝난 뒤
	long think = 400;		// 공약/당선 발표 뒤
	long collect = 120;		// 트릭 카드 회수 한 장당
	long aiCard = 500;		// AI 가 카드를 내기 전 최소 소요 (CSandClock)
	long aiGoal = 500;		// AI 가 공약을 내기 전 최소 소요
};
struct HostTimeouts {
	long turn = 30000;
	long election = 30000;
	long privilege = 60000;
	long other = 30000;		// select2ma, kill, continue
};
struct HostGlobals {
	HostPace pace;
	HostTimeouts timeouts;
	std::mutex mu;				// 아래 멤버 보호
	json lastSnap;
	json lastTrick;				// 직전 트릭 {cards, winner}
	std::vector<json> pendingAsks;
	std::atomic<long> seq{0};
	std::atomic<bool> engineDone{false};
	std::shared_mutex life;		// 명령 스레드(공유) ↔ 엔진 종료 훅(배타): 소멸 중인 플레이어 접근 방지
	bool ending = false;		// life 의 배타 락 아래에서만 true 로 바뀜
	std::atomic<int> maxGames{0};
	std::atomic<int> endedGames{0};	// 테스트용: 이 판 수가 끝나면 종료 (0=무제한)
	CMFSM* mfsm = nullptr;
};
HostGlobals& G();

// stdout 에 한 줄 JSON 을 쓴다 (스레드 안전)
void Emit(const json& j);

// ------------------------------------------------------------------ 플레이어 부가 정보
struct PlayerInfo {
	int pid = -1;
	std::string kind;	// "human" | "ai" | "dummy"
};
void SetPlayerInfo(const CPlayer* p, int pid, const std::string& kind);
PlayerInfo GetPlayerInfo(const CPlayer* p);
void ErasePlayerInfo(const CPlayer* p);

// ------------------------------------------------------------------ JSON 변환
json RuleToJson(const CRule& r);
bool RuleFromJson(const json& j, CRule& r);
json CardsToJson(const CCardList* l);
json BuildSnapshot(const CState* s);
int NumToId(const CState* s, int num);		// apPlayers 인덱스 → 플레이어 id (범위 밖이면 -1)
json BuildReport(CMFSM* m);
std::string HelpString(int card);

// ------------------------------------------------------------------ 플레이어 클래스
class CPlayerReporter;
class CPlayerWeb;

// 모든 NOTIFY_ALL 콜백을 JSON 이벤트로 바꿔 내보내고, 이벤트 종류별 속도 조절(sleep)을 한다.
// id MAX_CONNECTION-1 슬롯(관전자 자리)에 하나만 둔다.
class CPlayerReporter : public CPlayer {
public:
	CPlayerReporter(int nID);
	~CPlayerReporter();
	void OnInit(CEvent* e) override;
	void OnBegin(const CState* pState, CEvent* e) override;
	void OnSelect2MA(int* selecting, CEvent* e) override;
	void OnDeal(int nFrom, int nTo, int nMode, int nCard, CEvent* e) override;
	void OnElecting(int nPlayerID, int nKiruda, int nMinScore, CEvent* e) override;
	void OnElected(int nPlayerID, CEvent* e) override;
	void OnKillOneFromSix(CCard cKill, bool bKilled, CEvent* e) override;
	void OnSuffledForDead(CEvent* e) override;
	void OnPrivilegeEnd(CGoal* pNewGoal, CCard acDrop[3], CEvent* e) override;
	void OnElectionEnd(CEvent* e) override;
	void OnTurn(CCard c, int eff, int nHandIndex, CEvent* e) override;
	void OnTurnEnding(int nWinner, CEvent* e) override;
	void OnFriendIsRevealed(int nPlayer, CEvent* e) override;
	void OnTurnEnd(CEvent* e) override;
	void OnEnd(bool* pbCont, CEvent* e) override;
	void OnBeginThink(int nPlayer, int nMode, CEvent* e) override;
	void OnTerminate(LPCTSTR sReason) override;
	using CPlayer::OnElected;
	using CPlayer::OnKillOneFromSix;
	using CPlayer::OnSelect2MA;
	using CPlayer::OnTurn;
private:
	void Out(const char* ev, json d);
	const CState* St() const { return m_pMFSM->GetState(); }
	int m_nTrickWinner = -1;
};

// 사람이 앉는 좌석. 사람 모드에서는 ask 이벤트를 내보내고 act 를 기다린다.
// 자동(auto) 모드(타임아웃·퇴장·AI 대행)에서는 원본 CPlayerMai 의 경로를 그대로 쓴다.
class CPlayerWeb : public CPlayerMai {
public:
	CPlayerWeb(int nID, LPCTSTR sName, int pid, LPCTSTR sAIOption);
	~CPlayerWeb();
	bool IsHuman() const override { return !m_bAuto; }
	bool IsComputer() const override { return m_bAuto; }

	void OnSelect2MA(int* selecting, CCardList* plCard, CEvent* e) override;
	void OnKillOneFromSix(CCard* pcCardToKill, CCardList* plcFailedCardsTillNow, CEvent* e) override;
	void OnElection(CGoal* pNewGoal, CEvent* e) override;
	void OnElected(CGoal* pNewGoal, CCard acDrop[3], CEvent* e) override;
	void OnTurn(CCard* pc, int* pe, CEvent* e) override;
	void OnEnd(bool* pbCont, CEvent* e) override;
	using CPlayerMai::OnSelect2MA;
	using CPlayer::OnElected;
	using CPlayer::OnKillOneFromSix;
	using CPlayer::OnTurn;

	// 명령 스레드에서 호출
	json Act(const json& cmd);			// 결과: {"ok":true} 또는 {"ok":false,"reason":"…"}
	json Hint();						// {"ok":true,"kind":…,…}
	void SetAuto(bool b, const char* aiOption);	// replace / rejoin
	void CheckDeadline(long long nowMs);	// 타이머 스레드
	int Pid() const { return m_pid; }
	bool HasPending();
	json PendingAsk();

private:
	struct Pending {
		bool active = false;
		std::string kind;
		long long deadline = 0;
		json ask;
		bool answered = false;
		json answer;
		bool timedOut = false;
	};
	Pending m_p;
	std::mutex m_mu;			// m_p 보호
	std::mutex m_aiMu;			// 힌트 계산 중 act 가 상태를 바꾸지 못하게 함
	std::atomic<bool> m_bAuto{false};
	int m_pid;

	// ask 를 내보내고 응답(또는 타임아웃/auto 전환)이 올 때까지 기다린다. true=사람이 응답함
	bool AskAndWait(const std::string& kind, json ask, long timeoutMs, json* answer);
	void FinishAsk(const char* by);
	json BaseAsk(const std::string& kind, long timeoutMs);
	void FillGoalAsk(json& d);
};

// 힌트/추천 (원본 CPlayerHuman 의 GetRecommended* 이식)
int RecommendedFriend(const CState* s, const CCardList* hand, const CCardList* deck);
int RecommendedKill(const CState* s, const CCardList* hand, const CCardList* dead);
