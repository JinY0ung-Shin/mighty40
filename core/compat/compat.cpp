// compat.cpp — compat/afx.h 의 구현
#include "stdafx.h"
#include "Mighty.h"

MightySyncHub& MightySyncHub::Get() {
	static MightySyncHub hub;
	return hub;
}

BOOL CSyncObject::Lock(DWORD dwTimeout) {
	MightySyncHub& h = MightySyncHub::Get();
	std::unique_lock<std::mutex> lk(h.m);
	if (dwTimeout == INFINITE) {
		h.cv.wait(lk, [this] { return IsSignaledLocked(); });
	} else if (!h.cv.wait_for(lk, std::chrono::milliseconds(dwTimeout), [this] { return IsSignaledLocked(); })) {
		return FALSE;
	}
	OnAcquiredLocked();
	return TRUE;
}

BOOL CEvent::SetEvent() {
	MightySyncHub& h = MightySyncHub::Get();
	{ std::lock_guard<std::mutex> lk(h.m); signaled_ = true; }
	h.cv.notify_all();
	return TRUE;
}

BOOL CEvent::ResetEvent() {
	MightySyncHub& h = MightySyncHub::Get();
	std::lock_guard<std::mutex> lk(h.m);
	signaled_ = false;
	return TRUE;
}

DWORD CMultiLock::Lock(DWORD dwTimeOut, BOOL /*bWaitForAll*/) {
	MightySyncHub& h = MightySyncHub::Get();
	std::unique_lock<std::mutex> lk(h.m);
	int found = -1;
	auto pred = [&] {
		for (DWORD i = 0; i < n_; i++)
			if (objs_[i]->IsSignaledLocked()) { found = (int)i; return true; }
		return false;
	};
	if (dwTimeOut == INFINITE) h.cv.wait(lk, pred);
	else if (!h.cv.wait_for(lk, std::chrono::milliseconds(dwTimeOut), pred)) return WAIT_TIMEOUT;
	objs_[found]->OnAcquiredLocked();
	return WAIT_OBJECT_0 + (DWORD)found;
}

CWinThread* AfxBeginThread(AFX_THREADPROC pfn, LPVOID param, int /*nPriority*/) {
	CWinThread* t = new CWinThread;
	std::thread([pfn, param] { pfn(param); }).detach();
	return t;	// 프로세스당 게임 1개이므로 누수는 무시 가능
}

void Sleep(DWORD ms) { std::this_thread::sleep_for(std::chrono::milliseconds(ms)); }

DWORD GetTickCount() {
	using namespace std::chrono;
	return (DWORD)duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

#ifdef MIGHTY_ASSERT_LOG
void MightyAssertFailed(const char* expr, const char* file, int line) {
	fprintf(stderr, "[ASSERT] %s (%s:%d)\n", expr, file, line);
}
#endif

static COption g_option;
COption* Mo() { return &g_option; }
static MightyPace g_pace;
MightyPace* Pace() { return &g_pace; }
static CInfoBar g_infobar;
CInfoBar* Ib() { return &g_infobar; }

static std::atomic<unsigned> g_seed(0);
unsigned MightySeed() { return g_seed.load(); }
void SetMightySeed(unsigned s) { g_seed.store(s); }

void (*g_engineEndHook)() = nullptr;
