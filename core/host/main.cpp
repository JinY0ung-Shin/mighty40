// main.cpp — mighty_host: 방 하나를 담당하는 게임 호스트 (stdin/stdout JSON-lines)
// 프로토콜은 docs/PROTOCOL.md §4 참고.
#include "hostlib.h"
#include <iostream>
#include <unistd.h>
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif

#ifndef MIGHTY_HOST_VERSION
#define MIGHTY_HOST_VERSION "1.0.0"
#endif

// 프로세스(워커) 종료. 네이티브는 즉시 종료, WASM 은 JS 가 'stopped' 를 받고 워커를 끝낸다.
static void HostQuit() {
#ifdef __EMSCRIPTEN__
	return;
#else
	fflush(stdout);
	_exit(0);
#endif
}

static std::atomic<bool> g_started{false};
static std::vector<CPlayerWeb*> g_webs;		// pid 로 찾는다 (엔진이 소멸시키므로 engineDone 이후엔 접근 금지)
static std::mutex g_webMu;
static std::thread g_timer;
static std::atomic<bool> g_quit{false};

static json AiList() {
	MAIDLL_INFO info;
	CMaiBSW::MaiGetInfo(&info);
	json opts = json::array();
	opts.push_back({{"key", "useSimulation"}, {"label", "확장 알고리즘 사용"}, {"type", "bool"}, {"default", true},
					{"help", "주의: 확장 알고리즘을 사용하면 게임 진행이 다소 느려질 수 있습니다"}});
	opts.push_back({{"key", "goalMode"}, {"label", "목표를 1 씩 올림"}, {"type", "bool"}, {"default", true}});
	opts.push_back({{"key", "prideFac"}, {"label", "주공이 되려는 경향성"}, {"type", "int"}, {"min", 0}, {"max", 10}, {"default", 5}});
	return json::array({{{"name", "BSW"}, {"title", std::string((const char*)info.sName)},
						 {"explain", std::string((const char*)info.sExplain)}, {"options", opts},
						 {"optionFormat", "goalMode useSimulation prideFac (예: \"1 1 5\")"}}});
}

// 옵션 JSON({goalMode,useSimulation,prideFac}) 또는 이미 문자열이면 그대로 → BSW 옵션 문자열 "%d %d %d"
static std::string AiOptionString(const json& j) {
	if (j.is_string()) return j.get<std::string>();
	if (j.is_object()) {
		int g = j.value("goalMode", true) ? 1 : 0, u = j.value("useSimulation", true) ? 1 : 0;
		int f = j.value("prideFac", 5);
		if (f < 0) f = 0;
		if (f > 10) f = 10;
		char buf[32];
		snprintf(buf, sizeof buf, "%d %d %d", g, u, f);
		return buf;
	}
	return "";	// 기본값
}

static json RuleSummary(const CRule& r) {
	std::string s = std::to_string(r.nPlayerNum) + "마, 최소 " + std::to_string(r.nMinScore) + "점";
	s += r.bFriend ? ", 프렌드" : ", 프렌드 없음";
	if (r.bJokerFriend) s += "(조커 프렌드 가능)";
	if (r.bHighScore) s += ", 25점까지";
	if (r.bRandomSeat) s += ", 자리 섞음";
	if (r.bNoKirudaAdvantage) s += ", 노기 1 감소";
	return s;
}

// 호출자는 G().life 를 공유 락으로 잡고 G().ending 을 확인한 상태여야 한다.
static CPlayerWeb* FindWeb(int pid) {
	std::lock_guard<std::mutex> lk(g_webMu);
	for (auto* w : g_webs) if (w->Pid() == pid) return w;
	return nullptr;
}
static void OnEngineEnd() {
	std::unique_lock<std::shared_mutex> lk(G().life);	// 진행 중인 명령이 끝날 때까지 기다린다
	G().ending = true;
	std::lock_guard<std::mutex> lk2(g_webMu);
	g_webs.clear();
}

static void Reply(const json& cmd, json r) {
	if (cmd.contains("id")) r["re"] = cmd["id"];
	Emit(r);
}

static void Fail(const json& cmd, const char* code, const std::string& msg) {
	json r = {{"ev", "error"}, {"code", code}, {"msg", msg}};
	if (cmd.contains("id")) { r["re"] = cmd["id"]; r["ok"] = false; r["error"] = msg; }
	Emit(r);
}

static void DoStart(const json& cmd) {
	if (g_started) return Fail(cmd, "BAD_STATE", "이미 시작됨");
	CRule rule;
	std::string ruleStr = cmd.value("rule", "");
	if (ruleStr.empty()) ruleStr = STANDARD_RULE_STRING;
	rule.Decode(ruleStr.c_str());
	int n = rule.nPlayerNum;
	if (n < 2 || n > MAX_PLAYERS) return Fail(cmd, "BAD_RULE", "잘못된 룰(인원 수)");
	if (!cmd.contains("seats") || !cmd["seats"].is_array() || (int)cmd["seats"].size() != n)
		return Fail(cmd, "BAD_SEATS", "좌석 수가 룰의 인원 수와 다릅니다");

	if (cmd.contains("pace") && cmd["pace"].is_object()) {
		const json& p = cmd["pace"];
		HostPace& hp = G().pace;
		hp.deal = p.value("deal", hp.deal); hp.card = p.value("card", hp.card);
		hp.turn = p.value("turn", hp.turn); hp.think = p.value("think", hp.think);
		hp.collect = p.value("collect", hp.collect);
		hp.aiCard = p.value("aiCard", hp.aiCard); hp.aiGoal = p.value("aiGoal", hp.aiGoal);
	}
	if (cmd.contains("timeout") && cmd["timeout"].is_object()) {
		const json& t = cmd["timeout"];
		HostTimeouts& ht = G().timeouts;
		ht.turn = t.value("turn", ht.turn); ht.election = t.value("election", ht.election);
		ht.privilege = t.value("privilege", ht.privilege); ht.other = t.value("other", ht.other);
	}
	Pace()->card = G().pace.aiCard;
	Pace()->goal = G().pace.aiGoal;
	Pace()->kill = 0;
	if (cmd.contains("seed")) SetMightySeed((unsigned)cmd["seed"].get<long long>());
	G().maxGames = cmd.value("maxGames", 0);

	// pid 순서로 정렬해 id 0..n-1 에 배치
	std::vector<json> seats(cmd["seats"].begin(), cmd["seats"].end());
	std::sort(seats.begin(), seats.end(), [](const json& a, const json& b) { return a.value("pid", 0) < b.value("pid", 0); });
	for (int i = 0; i < n; i++)
		if (seats[i].value("pid", -1) != i) return Fail(cmd, "BAD_SEATS", "pid 는 0..n-1 이어야 합니다");

	CPlayer* aps[MAX_CONNECTION];
	std::vector<CPlayerWeb*> webs;
	for (int i = 0; i < n; i++) {
		const json& sj = seats[i];
		std::string kind = sj.value("kind", "ai");
		std::string name = sj.value("name", "플레이어" + std::to_string(i + 1));
		std::string opt = sj.contains("aiSetting") ? AiOptionString(sj["aiSetting"]) : "";
		CPlayer* p;
		if (kind == "web") {
			CPlayerWeb* w = new CPlayerWeb(i, name.c_str(), i, opt.empty() ? nullptr : opt.c_str());
			webs.push_back(w);
			p = w;
		} else {
			p = new CPlayerMai(i, name.c_str(), nullptr, "", opt.empty() ? nullptr : opt.c_str());
			SetPlayerInfo(p, i, "ai");
		}
		p->SetMoney(sj.value("money", 0));
		p->SetMoney(sj.value("money", 0));	// prevMoney 도 같은 값으로
		if (sj.contains("record") && sj["record"].is_object()) {
			const json& r = sj["record"];
			GAME_RECORD& g = p->GetAllRecord();
			g.wm = r.value("wm", 0); g.lm = r.value("lm", 0); g.wf = r.value("wf", 0);
			g.lf = r.value("lf", 0); g.wa = r.value("wa", 0); g.la = r.value("la", 0);
		}
		aps[i] = p;
	}
	for (int i = n; i < MAX_CONNECTION - 1; i++) aps[i] = new CPlayerDummy(i);
	aps[MAX_CONNECTION - 1] = new CPlayerReporter(MAX_CONNECTION - 1);

	{
		std::lock_guard<std::mutex> lk(g_webMu);
		g_webs = webs;
	}
	CMFSM* m = new CMFSM(ruleStr.c_str(), aps);
	G().mfsm = m;
	g_started = true;

	json pids = json::array();
	for (int i = 0; i < n; i++) pids.push_back(i);
	Emit({{"ev", "started"}, {"pids", pids}});
	m->Init(0);
}

static void HandleCommand(const json& cmd) {
	std::string c = cmd.value("cmd", "");
	static const char* kNeedsEngine[] = {"act", "hint", "help", "replace", "rejoin", "snapshot"};
	std::shared_lock<std::shared_mutex> life(G().life, std::defer_lock);
	for (const char* n : kNeedsEngine) if (c == n) { life.lock(); break; }
	if (life.owns_lock() && G().ending) return Fail(cmd, "BAD_STATE", "게임이 종료되었습니다");
	if (c == "hello") {
		Reply(cmd, {{"ok", true}, {"version", MIGHTY_HOST_VERSION}, {"ais", AiList()}});
	} else if (c == "rule_decode") {
		CRule r;
		std::string s = cmd.value("rule", "");
		bool bad = s.size() < 8;
		for (unsigned char ch : s) if (ch < 35 || ch > 126) bad = true;
		if (bad) return Fail(cmd, "BAD_RULE", "룰 문자열이 올바르지 않습니다");
		r.Decode(s.c_str());
		Reply(cmd, {{"ok", true}, {"rule", RuleToJson(r)}});
	} else if (c == "rule_encode") {
		CRule r;
		if (!cmd.contains("rule") || !RuleFromJson(cmd["rule"], r)) return Fail(cmd, "BAD_RULE", "룰 JSON 이 올바르지 않습니다");
		if (r.nPlayerNum < 2 || r.nPlayerNum > MAX_PLAYERS) return Fail(cmd, "BAD_RULE", "인원 수는 2~7 입니다");
		Reply(cmd, {{"ok", true}, {"rule", std::string((const char*)r.Encode())}});
	} else if (c == "presets") {
		json arr = json::array();
		for (int i = 1; i <= BASIC_PRESETS; i++) {
			CRule r;
			LPCTSTR name = r.Preset(i);
			arr.push_back({{"name", std::string(name ? name : "")}, {"rule", std::string((const char*)r.Encode())}, {"ruleObj", RuleToJson(r)}});
		}
		Reply(cmd, {{"ok", true}, {"presets", arr}});
	} else if (c == "rule_describe") {
		CRule r;
		r.Decode(cmd.value("rule", "").c_str());
		Reply(cmd, {{"ok", true}, {"summary", RuleSummary(r)}});
	} else if (c == "start") {
		DoStart(cmd);
	} else if (c == "act") {
		CPlayerWeb* w = FindWeb(cmd.value("pid", -1));
		if (!w) return Fail(cmd, "BAD_PID", "해당 좌석이 없습니다");
		json r = w->Act(cmd);
		if (!r.value("ok", false))
			Emit({{"ev", "reject"}, {"to", w->Pid()}, {"d", {{"kind", cmd.value("kind", "")}, {"reason", r.value("reason", "")}}}});
	} else if (c == "hint") {
		CPlayerWeb* w = FindWeb(cmd.value("pid", -1));
		if (!w) return Fail(cmd, "BAD_PID", "해당 좌석이 없습니다");
		int pid = w->Pid();
		// 좌석당 동시에 하나의 힌트 계산만 허용 (연타로 스레드/AI 락이 쌓이는 것을 막음)
		static std::atomic<unsigned> hintBusy{0};
		unsigned bit = 1u << (pid & 31);
		if (hintBusy.fetch_or(bit) & bit) {
			Emit({{"ev", "reject"}, {"to", pid}, {"d", {{"kind", "hint"}, {"reason", "HINT_BUSY"}}}});
			return;
		}
		std::thread([pid, bit] {
			struct Clear { unsigned b; ~Clear() { hintBusy.fetch_and(~b); } } clear{bit};	// BSW 계산이 오래 걸릴 수 있으므로 명령 루프를 막지 않는다
			std::shared_lock<std::shared_mutex> life2(G().life);
			if (G().ending) return;
			CPlayerWeb* w2 = FindWeb(pid);
			if (!w2) return;
			json r = w2->Hint();
			if (r.value("ok", false)) Emit({{"ev", "hint"}, {"seq", ++G().seq}, {"to", pid}, {"d", r}});
			else Emit({{"ev", "reject"}, {"to", pid}, {"d", {{"kind", "hint"}, {"reason", r.value("reason", "")}}}});
		}).detach();
	} else if (c == "help") {
		int card = cmd.value("card", 0);
		if (card < 1 || card > 53) return Fail(cmd, "BAD_CARD", "카드 번호가 올바르지 않습니다");
		Emit({{"ev", "help"}, {"seq", ++G().seq}, {"to", cmd.value("pid", -1)}, {"d", {{"card", card}, {"text", HelpString(card)}}}});
	} else if (c == "chat") {
		Emit({{"ev", "chat"}, {"seq", ++G().seq}, {"d", {{"player", cmd.value("pid", -1)}, {"nick", cmd.value("nick", "")}, {"text", cmd.value("text", "")}, {"source", true}}}});
	} else if (c == "replace") {
		CPlayerWeb* w = FindWeb(cmd.value("pid", -1));
		if (!w) return Fail(cmd, "BAD_PID", "해당 좌석이 없습니다");
		w->SetAuto(true, nullptr);
	} else if (c == "rejoin") {
		CPlayerWeb* w = FindWeb(cmd.value("pid", -1));
		if (!w) return Fail(cmd, "BAD_PID", "해당 좌석이 없습니다");
		w->SetAuto(false, nullptr);
	} else if (c == "snapshot") {
		json asks = json::array();
		{
			std::lock_guard<std::mutex> lk(g_webMu);
			for (auto* w : g_webs) { json a = w->PendingAsk(); if (!a.is_null()) asks.push_back(a); }
		}
		json snap;
		{
			std::lock_guard<std::mutex> lk(G().mu);
			snap = G().lastSnap;
		}
		Emit({{"ev", "snapshot"}, {"seq", G().seq.load()}, {"snap", snap}, {"pending", asks}});
	} else if (c == "stop") {
		std::shared_lock<std::shared_mutex> lk(G().life);
		if (G().mfsm && !G().ending) G().mfsm->EventExit(cmd.value("reason", "stopped").c_str());
		else { lk.unlock(); Emit({{"ev", "stopped"}}); HostQuit(); }
	} else {
		Fail(cmd, "BAD_CMD", "알 수 없는 명령: " + c);
	}
}

// 한 줄(JSON 명령)을 처리한다. 네이티브는 stdin 루프, WASM 은 host_command() 에서 호출한다.
static void HostHandleLine(const std::string& line) {
	if (line.empty()) return;
	json cmd = json::parse(line, nullptr, false);
	if (cmd.is_discarded() || !cmd.is_object()) {
		Emit({{"ev", "error"}, {"code", "BAD_JSON"}, {"msg", "JSON 을 해석할 수 없습니다"}});
		return;
	}
	try {
		HandleCommand(cmd);
	} catch (const std::exception& ex) {
		Emit({{"ev", "error"}, {"code", "EXCEPTION"}, {"msg", std::string(ex.what())}});
	}
}

// 보조 스레드(타이머, 엔진 종료 감시)를 띄우고 ready 를 알린다.
static void HostInit() {
	// 타이머 스레드: 사람 응답 제한시간 감시
	g_timer = std::thread([] {
		while (!g_quit) {
			Sleep(200);
			if (!g_started) continue;
			std::shared_lock<std::shared_mutex> life(G().life);
			if (G().ending) continue;
			long long now = std::chrono::duration_cast<std::chrono::milliseconds>(
								std::chrono::system_clock::now().time_since_epoch()).count();
			std::lock_guard<std::mutex> lk(g_webMu);
			for (auto* w : g_webs) w->CheckDeadline(now);
		}
	});
	g_timer.detach();

	// 엔진 종료 감시: 엔진 스레드가 끝나면 stopped 를 알리고 종료
	std::thread([] {
		while (!G().engineDone) Sleep(50);
		Sleep(100);
		Emit({{"ev", "stopped"}});
		HostQuit();
	}).detach();

	g_engineEndHook = OnEngineEnd;
	Emit({{"ev", "ready"}, {"version", MIGHTY_HOST_VERSION}});
}

#ifndef __EMSCRIPTEN__
int main(int argc, char** argv) {
	for (int i = 1; i < argc; i++) {
		if (!strcmp(argv[i], "--version")) { printf("mighty_host %s\n", MIGHTY_HOST_VERSION); return 0; }
	}
	setvbuf(stdout, nullptr, _IOFBF, 1 << 16);
	HostInit();

	std::string line;
	while (std::getline(std::cin, line)) HostHandleLine(line);

	// stdin 이 닫힘 = 게이트웨이가 사라짐 → 종료
	bool running;
	{ std::shared_lock<std::shared_mutex> lk(G().life); running = G().mfsm && !G().ending; if (running) G().mfsm->EventExit("gateway closed"); }
	if (running) {
		for (int i = 0; i < 100 && !G().engineDone; i++) Sleep(50);
	}
	HostQuit();
	return 0;
}
#else
// ---- WASM: JS(Web Worker)가 명령 줄을 넘기고, 출력은 Module.onHostMessage(line) 콜백으로 나간다.
// 명령은 전용 스레드에서 순서대로 처리한다 (메인 런타임 스레드를 막지 않기 위해).
static std::mutex g_qMu;
static std::condition_variable g_qCv;
static std::list<std::string> g_queue;

extern "C" {
EMSCRIPTEN_KEEPALIVE void host_command(const char* line) {
	{ std::lock_guard<std::mutex> lk(g_qMu); g_queue.push_back(line ? line : ""); }
	g_qCv.notify_one();
}
}

int main() {
	HostInit();
	std::thread([] {
		for (;;) {
			std::string line;
			{
				std::unique_lock<std::mutex> lk(g_qMu);
				g_qCv.wait(lk, [] { return !g_queue.empty(); });
				line = g_queue.front(); g_queue.pop_front();
			}
			HostHandleLine(line);
		}
	}).detach();
	emscripten_exit_with_live_runtime();
	return 0;
}
#endif
