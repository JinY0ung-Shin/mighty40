// players.cpp — 이벤트 리포터와 웹 좌석 (docs/PROTOCOL.md §3.3, §4)
#include "hostlib.h"
#include <iostream>
#include <map>
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

// ------------------------------------------------------------------ 전역
HostGlobals& G() {
	static HostGlobals g;
	return g;
}

static std::mutex g_outMu;
void Emit(const json& j) {
	// invalid UTF-8 이 섞여도 죽지 않게 replace
	std::string line = j.dump(-1, ' ', false, json::error_handler_t::replace);
#ifdef __EMSCRIPTEN__
	// 어느 스레드에서 불려도 메인 런타임 스레드(워커)에서 JS 콜백을 비동기로 호출한다 (호출 순서 유지)
	std::lock_guard<std::mutex> lk(g_outMu);
	char* c = strdup(line.c_str());
	MAIN_THREAD_ASYNC_EM_ASM({
		const s = UTF8ToString($0); Module._free($0);
		if (Module.onHostMessage) Module.onHostMessage(s);
	}, c);
#else
	std::lock_guard<std::mutex> lk(g_outMu);
	fwrite(line.data(), 1, line.size(), stdout);
	fputc('\n', stdout);
	fflush(stdout);
#endif
}

static std::mutex g_infoMu;
static std::map<const CPlayer*, PlayerInfo> g_info;
void SetPlayerInfo(const CPlayer* p, int pid, const std::string& kind) {
	std::lock_guard<std::mutex> lk(g_infoMu);
	g_info[p] = PlayerInfo{pid, kind};
}
PlayerInfo GetPlayerInfo(const CPlayer* p) {
	std::lock_guard<std::mutex> lk(g_infoMu);
	auto it = g_info.find(p);
	return it == g_info.end() ? PlayerInfo{-1, "dummy"} : it->second;
}
void ErasePlayerInfo(const CPlayer* p) {
	std::lock_guard<std::mutex> lk(g_infoMu);
	g_info.erase(p);
}

static long long NowMs() {
	using namespace std::chrono;
	return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

// ================================================================== CPlayerReporter
CPlayerReporter::CPlayerReporter(int nID) : CPlayer(nID, _T("System"), nullptr) {
	SetPlayerInfo(this, -1, "dummy");
}

CPlayerReporter::~CPlayerReporter() {
	ErasePlayerInfo(this);
	// 이 객체는 CMFSM 소멸자에서 지워지는 마지막 정리 단계의 일부 — 엔진 종료를 알린다
	G().engineDone = true;
}

void CPlayerReporter::Out(const char* ev, json d) {
	json snap = BuildSnapshot(St());
	json msg = json::object();
	msg["ev"] = ev;
	msg["seq"] = ++G().seq;
	msg["d"] = d;
	msg["snap"] = snap;
	{
		std::lock_guard<std::mutex> lk(G().mu);
		G().lastSnap = snap;
	}
	Emit(msg);
}

void CPlayerReporter::OnInit(CEvent* e) {
	const CState* s = St();
	json seatMap = json::array();
	for (int i = 0; i < s->pRule->nPlayerNum; i++) seatMap.push_back(GetPlayerInfo(s->apAllPlayers[i]).pid);
	{
		std::lock_guard<std::mutex> lk(G().mu);
		G().lastTrick = nullptr;
	}
	Out("init", {{"gameNum", s->nGameNum}, {"seatMap", seatMap}});
	Sleep(300);
	e->SetEvent();
}

void CPlayerReporter::OnBegin(const CState*, CEvent* e) {
	Out("begin", json::object());
	Sleep((DWORD)G().pace.think);
	e->SetEvent();
}

void CPlayerReporter::OnSelect2MA(int* selecting, CEvent* e) {
	Out("select2ma", {{"selecting", *selecting}});
	e->SetEvent();
}

void CPlayerReporter::OnDeal(int nFrom, int nTo, int nMode, int nCard, CEvent* e) {
	const CState* s = St();
	// from 은 (죽은 플레이어 회수 시) id, to 는 num 으로 오므로 모두 id 로 정규화한다
	int from = nFrom;
	int to = nTo >= 0 ? NumToId(s, nTo) : -1;
	Out("deal", {{"from", from}, {"to", to}, {"mode", nMode}, {"card", nCard}});
	long ms = 0;
	if (nMode == 1) ms = G().pace.deal;
	else if (nMode >= 9) ms = G().pace.deal * 3;
	else if (nMode >= 3) ms = G().pace.deal * 2;
	else if (nMode >= 2) ms = G().pace.deal;
	if (ms > 0) Sleep((DWORD)ms);
	e->SetEvent();
}

void CPlayerReporter::OnElecting(int nPlayerID, int nKiruda, int nMinScore, CEvent* e) {
	Out("electing", {{"player", NumToId(St(), nPlayerID)}, {"kiruda", nKiruda}, {"minScore", nMinScore}});
	Sleep((DWORD)G().pace.think);
	e->SetEvent();
}

void CPlayerReporter::OnElected(int nPlayerID, CEvent* e) {
	Out("elected", {{"player", NumToId(St(), nPlayerID)}});
	Sleep((DWORD)G().pace.think * 2);
	e->SetEvent();
}

void CPlayerReporter::OnKillOneFromSix(CCard cKill, bool bKilled, CEvent* e) {
	const CState* s = St();
	int dead = -1;
	if (bKilled)
		for (int i = 0; i < MAX_PLAYERS - 5; i++)
			if (s->nDeadID[i] >= 0) dead = s->nDeadID[i];
	Out("kill", {{"card", (int)cKill}, {"killed", bKilled}, {"deadId", dead}});
	Sleep((DWORD)G().pace.think * 2);
	e->SetEvent();
}

void CPlayerReporter::OnSuffledForDead(CEvent* e) {
	Out("suffled", json::object());
	Sleep((DWORD)G().pace.think);
	e->SetEvent();
}

void CPlayerReporter::OnPrivilegeEnd(CGoal* g, CCard acDrop[3], CEvent* e) {
	const CState* s = St();
	json drop = json::array();
	for (int i = 0; i < (s->nPlayers == 2 ? 1 : 3); i++) drop.push_back((int)acDrop[i]);
	Out("privilege_end", {{"goal", {{"kiruda", g->nKiruda}, {"minScore", g->nMinScore}, {"friend", g->nFriend}}}, {"drop", drop}});
	Sleep((DWORD)G().pace.think);
	e->SetEvent();
}

void CPlayerReporter::OnElectionEnd(CEvent* e) {
	Out("election_end", json::object());
	Sleep((DWORD)G().pace.think * 2);
	e->SetEvent();
}

void CPlayerReporter::OnTurn(CCard c, int eff, int nHandIndex, CEvent* e) {
	const CState* s = St();
	Out("turn", {{"player", NumToId(s, s->nCurrentPlayer)}, {"card", (int)c}, {"effect", eff}, {"handIndex", nHandIndex}});
	Sleep((DWORD)G().pace.card);
	e->SetEvent();
}

void CPlayerReporter::OnTurnEnding(int nWinner, CEvent* e) {
	const CState* s = St();
	Out("turn_ending", {{"winner", NumToId(s, nWinner)}, {"card", s->cCurrentCard}});
	Sleep((DWORD)G().pace.collect);
	e->SetEvent();
}

void CPlayerReporter::OnFriendIsRevealed(int nPlayer, CEvent* e) {
	Out("friend", {{"player", NumToId(St(), nPlayer)}});
	Sleep((DWORD)G().pace.think * 2);
	e->SetEvent();
}

void CPlayerReporter::OnTurnEnd(CEvent* e) {
	const CState* s = St();
	json trick = json::array();
	int k = 0;
	for (POSITION pos = s->lCurrent.GetHeadPosition(); pos; k++) {
		CCard c = s->lCurrent.GetNext(pos);
		trick.push_back({{"player", NumToId(s, (s->nBeginer + k) % s->nPlayers)}, {"card", (int)c}});
	}
	int winner = NumToId(s, s->nCurrentPlayer);
	{
		std::lock_guard<std::mutex> lk(G().mu);
		G().lastTrick = {{"cards", trick}, {"winner", winner}};
	}
	Out("turn_end", {{"winner", winner}, {"trick", trick}});
	Sleep((DWORD)G().pace.turn);
	e->SetEvent();
}

void CPlayerReporter::OnEnd(bool* pbCont, CEvent* e) {
	json report = BuildReport(m_pMFSM);
	*pbCont = true;
	Out("end", {{"report", report}});
	// 테스트용 판 수 제한: reporter 는 abCont 검사 대상 밖이므로 종료 요청을 직접 건다
	if (++G().endedGames, G().maxGames > 0 && G().endedGames >= G().maxGames) m_pMFSM->EventExit("maxGames");
	e->SetEvent();
}

void CPlayerReporter::OnBeginThink(int nPlayer, int nMode, CEvent* e) {
	Out("think", {{"player", NumToId(St(), nPlayer)}, {"mode", nMode}});
	e->SetEvent();
}

void CPlayerReporter::OnTerminate(LPCTSTR sReason) {
	Out("terminate", {{"reason", std::string(sReason ? (const char*)sReason : "")}});
}

// ================================================================== CPlayerWeb
CPlayerWeb::CPlayerWeb(int nID, LPCTSTR sName, int pid, LPCTSTR sAIOption)
	: CPlayerMai(nID, sName, nullptr, "", sAIOption), m_pid(pid) {
	SetPlayerInfo(this, pid, "human");
}

CPlayerWeb::~CPlayerWeb() { ErasePlayerInfo(this); }

void CPlayerWeb::SetAuto(bool b, const char*) {
	m_bAuto = b;
	{
		std::lock_guard<std::mutex> lk(m_mu);
		SetPlayerInfo(this, m_pid, b ? "ai" : "human");
	}
	m_eTemp.SetEvent();	// 대기 중이면 깨워서 AI 가 대신 응답하게 한다
}

bool CPlayerWeb::HasPending() {
	std::lock_guard<std::mutex> lk(m_mu);
	return m_p.active;
}

json CPlayerWeb::PendingAsk() {
	std::lock_guard<std::mutex> lk(m_mu);
	return m_p.active ? m_p.ask : json(nullptr);
}

void CPlayerWeb::CheckDeadline(long long nowMs) {
	std::lock_guard<std::mutex> lk(m_mu);
	if (m_p.active && !m_p.answered && !m_p.timedOut && m_p.deadline > 0 && nowMs >= m_p.deadline) {
		m_p.timedOut = true;
		m_eTemp.SetEvent();
	}
}

json CPlayerWeb::BaseAsk(const std::string& kind, long timeoutMs) {
	json d = json::object();
	d["kind"] = kind;
	d["player"] = GetID();
	d["pid"] = m_pid;
	d["deadline"] = timeoutMs > 0 ? json(NowMs() + timeoutMs) : json(nullptr);
	return d;
}

// 현재 공약 상태에서 기루다별로 부를 수 있는 점수 범위를 계산 (원본 CState::IsValidNewGoal 사용)
void CPlayerWeb::FillGoalAsk(json& d) {
	const CState* s = m_pMFSM->GetState();
	json vg = json::array();
	for (int k = 0; k <= 4; k++) {
		int lo = -1, hi = -1;
		for (int sc = 1; sc <= 30; sc++)
			if (s->IsValidNewGoal(k, sc)) { if (lo < 0) lo = sc; hi = sc; }
		vg.push_back({{"kiruda", k}, {"min", lo < 0 ? 1 : lo}, {"max", lo < 0 ? 0 : hi}});
	}
	d["validGoals"] = vg;
	d["goal"] = {{"kiruda", s->goal.nKiruda}, {"minScore", s->goal.nMinScore}, {"friend", s->goal.nFriend}};
}

bool CPlayerWeb::AskAndWait(const std::string& kind, json d, long timeoutMs, json* answer) {
	d["deadline"] = timeoutMs > 0 ? json(NowMs() + timeoutMs) : json(nullptr);
	json snap = BuildSnapshot(m_pMFSM->GetState());
	json msg = {{"ev", "ask"}, {"seq", ++G().seq}, {"to", m_pid}, {"d", d}, {"snap", snap}};
	m_eTemp.ResetEvent();	// active 가 되기 전에 리셋해야 그 사이에 도착한 act 의 시그널을 잃지 않는다
	{
		std::lock_guard<std::mutex> lk(m_mu);
		m_p = Pending();
		m_p.active = true;
		m_p.kind = kind;
		m_p.ask = msg;
		m_p.deadline = d["deadline"].is_null() ? 0 : d["deadline"].get<long long>();
	}
	{
		std::lock_guard<std::mutex> lk(G().mu);
		G().lastSnap = snap;
	}
	Emit(msg);

	m_pMFSM->WaitEvent(&m_eTemp);	// 종료 시 CMFSM 이 throw 된다

	bool human;
	std::string by;
	{
		std::lock_guard<std::mutex> lk(m_mu);
		human = m_p.answered && !m_bAuto;
		if (human) { *answer = m_p.answer; by = "human"; }
		else by = m_p.timedOut ? "timeout" : "ai";
		m_p.active = false;
	}
	Emit({{"ev", "ask_done"}, {"seq", ++G().seq}, {"to", m_pid}, {"d", {{"kind", kind}, {"pid", m_pid}, {"by", by}}}});
	return human;
}

static long TimeoutFor(const char* kind) {
	HostTimeouts& t = G().timeouts;
	std::string k = kind;
	if (k == "turn") return t.turn;
	if (k == "election") return t.election;
	if (k == "elected") return t.privilege;
	return t.other;
}

void CPlayerWeb::OnSelect2MA(int* selecting, CCardList* plCard, CEvent* e) {
	if (!m_bAuto) {
		json d = BaseAsk("select2ma", 0);
		d["cards"] = CardsToJson(plCard);
		json ans;
		if (AskAndWait("select2ma", d, TimeoutFor("select2ma"), &ans)) {
			*selecting = ans.value("selecting", 0) ? 1 : 0;
			e->SetEvent();
			return;
		}
	}
	CPlayerMai::OnSelect2MA(selecting, plCard, e);
}

void CPlayerWeb::OnKillOneFromSix(CCard* pcCardToKill, CCardList* plcFailed, CEvent* e) {
	if (!m_bAuto) {
		json d = BaseAsk("kill", 0);
		d["failed"] = CardsToJson(plcFailed);
		d["hand"] = CardsToJson(GetHand());
		d["recommended"] = RecommendedKill(m_pMFSM->GetState(), GetHand(), plcFailed);
		json ans;
		if (AskAndWait("kill", d, TimeoutFor("kill"), &ans)) {
			*pcCardToKill = CCard(ans.value("card", 0));
			e->SetEvent();
			return;
		}
	}
	CPlayerMai::OnKillOneFromSix(pcCardToKill, plcFailed, e);
}

void CPlayerWeb::OnElection(CGoal* pNewGoal, CEvent* e) {
	if (!m_bAuto) {
		const CState* s = m_pMFSM->GetState();
		json d = BaseAsk("election", 0);
		FillGoalAsk(d);
		d["canPass"] = s->IsValidNewGoal(0, 0);
		d["canDealMiss"] = s->IsValidNewGoal(0, -1);
		json ans;
		if (AskAndWait("election", d, TimeoutFor("election"), &ans)) {
			pNewGoal->nKiruda = ans.value("kiruda", 0);
			pNewGoal->nMinScore = ans.value("minScore", 0);
			e->SetEvent();
			return;
		}
	}
	CPlayerMai::OnElection(pNewGoal, e);
}

void CPlayerWeb::OnElected(CGoal* pNewGoal, CCard acDrop[3], CEvent* e) {
	if (!m_bAuto) {
		const CState* s = m_pMFSM->GetState();
		json d = BaseAsk("elected", 0);
		FillGoalAsk(d);
		d["hand"] = CardsToJson(GetHand());
		d["dropCount"] = s->nPlayers == 2 ? 1 : 3;
		json excluded = json::array();
		for (int c = 1; c <= 53; c++)
			if (s->GetValidFriend(c) == 0) excluded.push_back(c);
		json players = json::array();
		for (int n = 0; n < s->nPlayers; n++)
			if (n != s->nMaster)
				players.push_back({{"num", n}, {"id", NumToId(s, n)}, {"name", std::string((const char*)s->apPlayers[n]->GetName())}});
		d["friendOptions"] = {{"allowed", (bool)s->pRule->bFriend}, {"joker", (bool)s->pRule->bJokerFriend},
							  {"firstTrick", true}, {"noFriend", true}, {"excludedCards", excluded}, {"players", players},
							  {"recommended", RecommendedFriend(s, GetHand(), &s->lDeck)}};
		json ans;
		if (AskAndWait("elected", d, TimeoutFor("elected"), &ans)) {
			pNewGoal->nKiruda = ans.value("kiruda", s->goal.nKiruda);
			pNewGoal->nMinScore = ans.value("minScore", s->goal.nMinScore);
			pNewGoal->nFriend = ans.value("friend", 0);
			json drop = ans.value("drop", json::array());
			for (int i = 0; i < 3; i++) acDrop[i] = CCard(i < (int)drop.size() ? drop[i].get<int>() : 0);
			e->SetEvent();
			return;
		}
	}
	CPlayer::OnElected(pNewGoal, acDrop, e);
}

void CPlayerWeb::OnTurn(CCard* pc, int* pe, CEvent* e) {
	if (!m_bAuto) {
		const CState* s = m_pMFSM->GetState();
		json d = BaseAsk("turn", 0);
		CCardList clAv;
		GetHand()->GetAvList(&clAv, &s->lCurrent, s->nTurn, s->nJokerShape, s->bJokercallEffect);
		bool leader = s->nCurrentPlayer == s->nBeginer;
		d["hand"] = CardsToJson(GetHand());
		d["playable"] = CardsToJson(&clAv);
		d["isLeader"] = leader;
		d["isFirstTrick"] = s->nTurn == 0;
		d["jokercallAvailable"] = leader && !s->bJokerUsed && (s->pRule->bInitJokercallEffect || s->nTurn != 0);
		d["jokerCanCall"] = d["jokercallAvailable"];	// 명세(§3.3)의 이름
		int lead = 0;
		if (!s->lCurrent.IsEmpty()) {
			CCard h = s->lCurrent.GetHead();
			lead = h.IsJoker() ? s->nJokerShape : h.GetShape();
		}
		d["leadShape"] = lead;
		json ans;
		if (AskAndWait("turn", d, TimeoutFor("turn"), &ans)) {
			*pc = CCard(ans.value("card", 0));
			*pe = ans.value("effect", 0);
			e->SetEvent();
			return;
		}
	}
	CPlayerMai::OnTurn(pc, pe, e);
}

void CPlayerWeb::OnEnd(bool* pbCont, CEvent* e) {
	*pbCont = true;
	if (!m_bAuto) {
		json d = BaseAsk("continue", 0);
		json ans;
		if (AskAndWait("continue", d, TimeoutFor("continue"), &ans)) *pbCont = ans.value("cont", true);
	}
	e->SetEvent();
}

// ------------------------------------------------------------------ 명령 스레드 쪽
static bool InList(const json& arr, int v) {
	if (!arr.is_array()) return false;
	for (auto& x : arr) if (x.is_number_integer() && x.get<int>() == v) return true;
	return false;
}

json CPlayerWeb::Act(const json& cmd) {
	std::lock_guard<std::mutex> ai(m_aiMu);	// 힌트 계산이 끝난 뒤에만 상태가 진행되게
	std::lock_guard<std::mutex> lk(m_mu);
	if (!m_p.active || m_p.answered) return {{"ok", false}, {"reason", "NO_PENDING"}};
	std::string kind = cmd.value("kind", "");
	if (kind != m_p.kind) return {{"ok", false}, {"reason", "KIND_MISMATCH"}};
	const json& ask = m_p.ask["d"];
	json ans = json::object();

	auto isInt = [&](const char* k) { return cmd.contains(k) && cmd[k].is_number_integer(); };
	const CState* s = m_pMFSM->GetState();

	if (kind == "turn") {
		if (!isInt("card")) return {{"ok", false}, {"reason", "BAD_CARD"}};
		int card = cmd["card"].get<int>();
		if (!InList(ask["playable"], card)) return {{"ok", false}, {"reason", "ILLEGAL_CARD"}};
		int eff = cmd.value("effect", 0);
		CCard c(card);
		if (ask["isLeader"].get<bool>() && c.IsJoker()) {
			if (eff == 0) eff = s->goal.nKiruda;	// "기루다" 선택
			if (eff < SPADE || eff > CLOVER) return {{"ok", false}, {"reason", "BAD_JOKER_SHAPE"}};
		} else if (ask["isLeader"].get<bool>() && c.IsJokercall() && ask["jokercallAvailable"].get<bool>()) {
			eff = eff ? 1 : 0;
		} else eff = 0;
		ans = {{"card", card}, {"effect", eff}};
	} else if (kind == "election") {
		if (!isInt("minScore")) return {{"ok", false}, {"reason", "BAD_SCORE"}};
		int ms = cmd["minScore"].get<int>();
		int k = cmd.value("kiruda", 0);
		if (ms == 0) { if (!ask["canPass"].get<bool>()) return {{"ok", false}, {"reason", "CANNOT_PASS"}}; }
		else if (ms == -1) { if (!ask["canDealMiss"].get<bool>()) return {{"ok", false}, {"reason", "CANNOT_DEALMISS"}}; }
		else {
			if (k < 0 || k > 4 || !s->IsValidNewGoal(k, ms)) return {{"ok", false}, {"reason", "ILLEGAL_GOAL"}};
		}
		ans = {{"kiruda", k}, {"minScore", ms}};
	} else if (kind == "elected") {
		if (!isInt("minScore") || !isInt("kiruda")) return {{"ok", false}, {"reason", "BAD_GOAL"}};
		int ms = cmd["minScore"].get<int>(), k = cmd["kiruda"].get<int>();
		if (k < 0 || k > 4 || !s->IsValidNewGoal(k, ms)) return {{"ok", false}, {"reason", "ILLEGAL_GOAL"}};
		int need = ask["dropCount"].get<int>();
		json drop = cmd.value("drop", json::array());
		if (!drop.is_array() || (int)drop.size() != need) return {{"ok", false}, {"reason", "BAD_DROP"}};
		for (size_t i = 0; i < drop.size(); i++) {
			if (!drop[i].is_number_integer() || !InList(ask["hand"], drop[i].get<int>())) return {{"ok", false}, {"reason", "BAD_DROP"}};
			for (size_t j = 0; j < i; j++) if (drop[j] == drop[i]) return {{"ok", false}, {"reason", "BAD_DROP"}};
		}
		int fr = cmd.value("friend", 0);
		if (s->pRule->bFriend) {
			// 버릴 카드를 뺀 뒤에 프랜드 카드로 지정할 수 있는지 (자기 손/버린 카드는 불가) — 엔진도 한 번 더 걸러 준다
			if (fr != 0 && fr != 100) {
				if (fr < 0) { int n = -fr - 1; if (n < 0 || n >= s->nPlayers || n == s->nMaster) return {{"ok", false}, {"reason", "BAD_FRIEND"}}; }
				else if (fr > 53 || InList(ask["friendOptions"]["excludedCards"], fr)) return {{"ok", false}, {"reason", "BAD_FRIEND"}};
			}
		} else fr = 0;
		ans = {{"kiruda", k}, {"minScore", ms}, {"friend", fr}, {"drop", drop}};
	} else if (kind == "kill") {
		if (!isInt("card")) return {{"ok", false}, {"reason", "BAD_CARD"}};
		int card = cmd["card"].get<int>();
		if (card < 1 || card > 53 || InList(ask["failed"], card) || InList(ask["hand"], card)) return {{"ok", false}, {"reason", "ILLEGAL_CARD"}};
		ans = {{"card", card}};
	} else if (kind == "select2ma") {
		int sel = cmd.value("selecting", 0);
		if (sel != 0 && sel != 1) return {{"ok", false}, {"reason", "BAD_SELECTING"}};
		ans = {{"selecting", sel}};
	} else if (kind == "continue") {
		ans = {{"cont", cmd.value("cont", true)}};
	} else return {{"ok", false}, {"reason", "BAD_KIND"}};

	m_p.answer = ans;
	m_p.answered = true;
	m_eTemp.SetEvent();
	return {{"ok", true}};
}

// AI(원본 BSW)에게 이 좌석의 현재 입력 요청에 대한 추천 응답을 계산시킨다 (원본의 힌트/추천 기능)
json CPlayerWeb::Hint() {
	std::lock_guard<std::mutex> ai(m_aiMu);
	std::string kind;
	json ask;
	{
		std::lock_guard<std::mutex> lk(m_mu);
		if (!m_p.active || m_p.answered) return {{"ok", false}, {"reason", "NO_PENDING"}};
		kind = m_p.kind;
		ask = m_p.ask["d"];
	}
	const CState* s = m_pMFSM->GetState();
	if (!m_pPlay) return {{"ok", false}, {"reason", "NO_AI"}};
	if (kind == "turn") {
		CCard c(0); int eff = 0;
		m_pPlay->OnTurn(&c, &eff);
		// 엔진과 같은 보정: 낼 수 없는 카드면 낼 수 있는 첫 카드
		if (!InList(ask["playable"], (int)c) && !ask["playable"].empty()) { c = CCard(ask["playable"][0].get<int>()); eff = 0; }
		return {{"ok", true}, {"kind", "turn"}, {"card", (int)c}, {"effect", eff}};
	} else if (kind == "election") {
		CGoal g = s->goal;
		m_pPlay->OnElection(&g);
		// 엔진(MFSM_Server)과 같은 보정: 불가능한 공약 → 패스, 패스도 불가능하면 기본 공약
		if (!s->IsValidNewGoal(g.nKiruda, g.nMinScore)) {
			g.nMinScore = 0;
			if (!s->IsValidNewGoal(g.nKiruda, g.nMinScore)) { g.nKiruda = 0; g.nMinScore = s->pRule->nMinScore; }
		}
		return {{"ok", true}, {"kind", "election"}, {"kiruda", g.nKiruda}, {"minScore", g.nMinScore}};
	} else if (kind == "elected") {
		CGoal g = s->goal; CCard drop[3];
		m_pPlay->OnElected(&g, drop);
		// 엔진과 같은 보정: 불가능한 공약은 이전 공약, 프랜드는 GetValidFriend
		if (!s->IsValidNewGoal(g.nKiruda, g.nMinScore)) { g.nKiruda = s->goal.nKiruda; g.nMinScore = s->goal.nMinScore; }
		g.nFriend = s->GetValidFriend(g.nFriend);
		json dj = json::array();
		for (int i = 0; i < ask["dropCount"].get<int>(); i++) dj.push_back((int)drop[i]);
		return {{"ok", true}, {"kind", "elected"}, {"kiruda", g.nKiruda}, {"minScore", g.nMinScore}, {"friend", g.nFriend}, {"drop", dj}};
	} else if (kind == "kill") {
		CCardList failed;
		for (auto& x : ask["failed"]) failed.AddTail(CCard(x.get<int>()));
		CCard c(0);
		m_pPlay->OnKillOneFromSix(&c, &failed);
		return {{"ok", true}, {"kind", "kill"}, {"card", (int)c}};
	} else if (kind == "select2ma") {
		CCardList l; int sel = 0;
		for (auto& x : ask["cards"]) l.AddTail(CCard(x.get<int>()));
		m_pPlay->OnSelect2MA(&sel, &l);
		return {{"ok", true}, {"kind", "select2ma"}, {"selecting", sel}};
	}
	return {{"ok", false}, {"reason", "NO_HINT"}};
}
