// snapshot.cpp — 상태/규칙/정산을 JSON 으로 변환 (docs/PROTOCOL.md §1, §2, §3.5)
#include "hostlib.h"

#define RULE_INT_FIELDS(X) X(nPlayerNum) X(nMinScore) X(nMighty) X(nAlterMighty) X(nJokercall) X(nAlterJokercall)
#define RULE_BOOL_FIELDS(X) \
	X(bHideScore) X(bFriend) X(bJokerFriend) X(bShowFriend) X(bFriendGetsBeginer) X(bAttScoreThrownPoints) \
	X(bRandomSeat) X(bHighScore) X(bBeginerPass) X(bRaise2ForKirudaChange) X(bPassAgain) X(bNoKirudaAdvantage) \
	X(bNoKirudaAlways) X(bInitMighty) X(bInitMightyEffect) X(bLastMighty) X(bLastMightyEffect) X(bOverrideMighty) \
	X(bInitJoker) X(bInitJokerEffect) X(bLastJoker) X(bLastJokerEffect) X(bInitKiruda) X(bInitBeginKiruda) \
	X(bInitJokercallEffect) X(bJokercallJokerEffect) X(bDM_NoPoint) X(bDM_OnlyOne) X(bDM_AllPoint) \
	X(bDM_JokerIsReversePoint) X(bDM_OnlyMighty) X(bDM_Only10) X(bDM_OneEyedJack) X(bDM_Duplicate) \
	X(bS_Use20) X(bS_Use40) X(bS_Call) X(bS_Efe) X(bS_MEfe) X(bS_Base10) X(bS_Base13) X(bS_BaseM) \
	X(bSS_Efe) X(bSS_Tft) X(bS_DoubleForRun) X(bS_DoubleForDeclaredRun) X(bS_StaticRun) X(bS_DoubleForReverseRun) \
	X(bS_DoubleForNoKiruda) X(bS_DoubleForNoFriend) X(bS_AGoalReverse) X(bS_A11Reverse) X(bS_AMReverse)

json RuleToJson(const CRule& r) {
	json j = json::object();
#define X(f) j[#f] = r.f;
	RULE_INT_FIELDS(X)
#undef X
#define X(f) j[#f] = (bool)r.f;
	RULE_BOOL_FIELDS(X)
#undef X
	return j;
}

bool RuleFromJson(const json& j, CRule& r) {
	if (!j.is_object()) return false;
#define X(f) { auto it = j.find(#f); if (it != j.end()) { if (!it->is_number_integer()) return false; int v = it->get<int>(); if (v < 0 || v > 63) return false; r.f = v; } }
	RULE_INT_FIELDS(X)
#undef X
#define X(f) { auto it = j.find(#f); if (it != j.end()) { if (!it->is_boolean()) return false; r.f = it->get<bool>(); } }
	RULE_BOOL_FIELDS(X)
#undef X
	return true;
}

json CardsToJson(const CCardList* l) {
	json a = json::array();
	for (POSITION pos = l->GetHeadPosition(); pos;) a.push_back((int)l->GetNext(pos));
	return a;
}

int NumToId(const CState* s, int num) {
	if (num < 0 || num >= MAX_CONNECTION || !s->apPlayers[num]) return -1;
	return s->apPlayers[num]->GetID();
}

static json RecordToJson(const GAME_RECORD& g) {
	return json{{"wm", g.wm}, {"lm", g.lm}, {"wf", g.wf}, {"lf", g.lf}, {"wa", g.wa}, {"la", g.la}};
}

static const char* PhaseName(MIGHTY_STATE s) {
	switch (s) {
	case msReady: return "ready";
	case msDeal2MA: return "deal2ma";
	case msElection: return "election";
	case msPrivilege: return "privilege";
	case msTurn: return "turn";
	case msEnd: return "end";
	}
	return "ready";
}

// 이 상태는 항상 엔진 스레드(콜백 안)에서만 만든다.
json BuildSnapshot(const CState* s) {
	json j = json::object();
	const CRule* rule = s->pRule;
	j["phase"] = PhaseName(s->state);
	j["gameNum"] = s->nGameNum;
	j["rule"] = RuleToJson(*rule);
	j["nPlayers"] = s->nPlayers;

	json players = json::array();
	for (int i = 0; i < rule->nPlayerNum; i++) {
		CPlayer* p = s->apAllPlayers[i];
		PlayerInfo pi = GetPlayerInfo(p);
		json o = json::object();
		o["id"] = i;
		o["pid"] = pi.pid;
		o["num"] = p->GetPlayerNum();
		o["name"] = std::string((const char*)p->GetName());
		o["kind"] = pi.kind;
		o["money"] = p->GetMoney();
		o["prevMoney"] = p->GetPrevMoney();
		o["hand"] = CardsToJson(p->GetHand());
		o["handCount"] = p->GetHand()->GetCount();
		o["score"] = CardsToJson(p->GetScore());
		o["giveup"] = (bool)s->abGiveup[i];
		o["record"] = RecordToJson(p->GetCurRecord());
		o["recordAll"] = RecordToJson(p->GetAllRecord());
		players.push_back(o);
	}
	j["players"] = players;

	j["deckCount"] = s->lDeck.GetCount();
	j["drop"] = CardsToJson(&s->lDeck);	// 바닥/버린 카드. 게이트웨이가 마스킹(주공·종료 후에만 공개)
	j["thrownPoints"] = s->nThrownPoints;

	json cur = json::array();
	{
		int k = 0;
		for (POSITION pos = s->lCurrent.GetHeadPosition(); pos; k++) {
			CCard c = s->lCurrent.GetNext(pos);
			int num = s->nPlayers > 0 ? (s->nBeginer + k) % s->nPlayers : -1;
			cur.push_back({{"player", NumToId(s, num)}, {"card", (int)c}});
		}
	}
	j["current"] = cur;
	j["turn"] = s->nTurn;
	j["beginer"] = NumToId(s, s->nBeginer);
	j["master"] = s->nMaster >= 0 ? NumToId(s, s->nMaster) : -1;
	j["friend"] = s->nFriend >= 0 ? NumToId(s, s->nFriend) : s->nFriend;	// -1 없음, -2 초구 미확정
	j["friendRevealed"] = (bool)s->bFriendRevealed;
	j["goal"] = {{"kiruda", s->goal.nKiruda}, {"minScore", s->goal.nMinScore}, {"friend", s->goal.nFriend}};
	json dead = json::array();
	for (int i = 0; i < MAX_PLAYERS - 5; i++)
		if (s->nDeadID[i] >= 0) dead.push_back(s->nDeadID[i]);
	j["dead"] = dead;
	j["currentPlayer"] = NumToId(s, s->nCurrentPlayer);
	j["jokerShape"] = s->nJokerShape;
	j["jokercallEffect"] = (bool)s->bJokercallEffect;
	j["jokerUsed"] = (bool)s->bJokerUsed;
	j["mighty"] = (int)CCard::GetMighty();
	j["jokercall"] = (int)CCard::GetJokercall();
	j["usedCards"] = json::array({(long long)s->anUsedCards[0], (long long)s->anUsedCards[1],
								  (long long)s->anUsedCards[2], (long long)s->anUsedCards[3]});
	{
		std::lock_guard<std::mutex> lk(G().mu);
		j["lastTrick"] = G().lastTrick;
	}
	return j;
}

// 판 종료 정산 (원본 CMFSM::GetReport + 점수판에 쓰이는 값들)
json BuildReport(CMFSM* m) {
	const CState* s = m->GetState();
	bool bDefWin = false;
	int nDefPointed = 0;
	int anContrib[MAX_PLAYERS] = {0};
	CString asCalc[2];
	CString asExpr[MAX_PLAYERS];
	int anMoney[MAX_PLAYERS] = {0};
	int anBefore[MAX_PLAYERS] = {0};
	for (int i = 0; i < s->nPlayers; i++) anMoney[i] = anBefore[i] = s->apPlayers[i]->GetPrevMoney();
	m->GetReport(bDefWin, &nDefPointed, anContrib, asCalc, asExpr, anMoney);

	int n = s->pRule->nPlayerNum;
	json contrib = json::array(), expr = json::array(), money = json::array(), before = json::array(), records = json::array();
	for (int id = 0; id < n; id++) {
		int num = s->apAllPlayers[id]->GetPlayerNum();
		if (num >= 0 && num < s->nPlayers) {
			contrib.push_back(anContrib[num]);
			expr.push_back(std::string((const char*)asExpr[num]));
			money.push_back(s->apAllPlayers[id]->GetMoney());
			before.push_back(anBefore[num]);
		} else {
			contrib.push_back(nullptr); expr.push_back(nullptr);
			money.push_back(s->apAllPlayers[id]->GetMoney()); before.push_back(s->apAllPlayers[id]->GetPrevMoney());
		}
		records.push_back({{"id", id}, {"pid", GetPlayerInfo(s->apAllPlayers[id]).pid},
						   {"record", RecordToJson(s->apAllPlayers[id]->GetCurRecord())},
						   {"recordAll", RecordToJson(s->apAllPlayers[id]->GetAllRecord())}});
	}
	json history = json::array();
	for (int a = 0; a < 4; a++) {
		json row = json::array();
		for (int i = 0; i < MAX_PLAYERS; i++) row.push_back(s->aanHistory[a][i]);
		history.push_back(row);
	}
	json r = json::object();
	r["defWin"] = bDefWin;
	r["defPointed"] = nDefPointed;
	r["contrib"] = contrib;
	r["calcMethod"] = json::array({std::string((const char*)asCalc[0]), std::string((const char*)asCalc[1])});
	r["expr"] = expr;
	r["money"] = money;
	r["moneyBefore"] = before;
	r["history"] = history;
	r["master"] = NumToId(s, s->nMaster);
	r["friend"] = s->nFriend >= 0 ? NumToId(s, s->nFriend) : -1;
	r["goal"] = {{"kiruda", s->goal.nKiruda}, {"minScore", s->goal.nMinScore}, {"friend", s->goal.nFriend}};
	r["nThrownPoints"] = s->nThrownPoints;
	r["records"] = records;
	return r;
}

std::string HelpString(int card) {
	CMFSM* m = G().mfsm;
	if (!m) return "";
	return std::string((const char*)m->GetHelpString(CCard(card)));
}

// 프랜드 카드 추천 (원본 CPlayerHuman::GetRecommendedFriend)
static bool find_both(const CCardList* p1, const CCardList* p2, CCard c) { return p1->Find(c) || p2->Find(c); }

int RecommendedFriend(const CState* s, const CCardList* plHand, const CCardList* plDeck) {
	CCard c = CCard::GetMighty();
	if (!find_both(plHand, plDeck, c)) return c;
	c = CCard::GetJoker();
	if (s->pRule->bJokerFriend && !find_both(plHand, plDeck, c)) return c;
	c = CCard(CCard::GetKiruda(), ACE);
	if (!find_both(plHand, plDeck, c)) return c;
	c = CCard(CCard::GetKiruda(), KING);
	if (!find_both(plHand, plDeck, c)) return c;
	for (int i = SPADE; i <= CLOVER; i++) {
		c = CCard(i, ACE);
		if (!find_both(plHand, plDeck, c)) return c;
	}
	c = CCard(CCard::GetKiruda(), QUEEN);
	if (!find_both(plHand, plDeck, c)) return c;
	return 1;	// 초구
}

// 죽일 카드 추천 (원본 CPlayerHuman::GetRecommendedKillCard)
int RecommendedKill(const CState* s, const CCardList* hand, const CCardList* plDead) {
	int nKiruda = s->goal.nKiruda;
	int nFrom, nTo;
	if (!nKiruda) nFrom = SPADE, nTo = CLOVER;
	else nFrom = nKiruda, nTo = nKiruda;
	for (int sh = nFrom; sh <= nTo; sh++)
		if (!hand->Find(CCard(sh, ACE)) && !plDead->Find(CCard(sh, ACE))) return (int)CCard(sh, ACE);
		else for (int i = KING; i >= 2; i--)
			if (!hand->Find(CCard(sh, i)) && !plDead->Find(CCard(sh, i))) return (int)CCard(sh, i);
	for (int sh = SPADE; sh <= CLOVER; sh++)
		if (!hand->Find(CCard(sh, ACE)) && !plDead->Find(CCard(sh, ACE))) return (int)CCard(sh, ACE);
		else for (int i = KING; i >= 2; i--)
			if (!hand->Find(CCard(sh, i)) && !plDead->Find(CCard(sh, i))) return (int)CCard(sh, i);
	return (int)CCard(nKiruda, 2);
}
