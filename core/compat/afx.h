// compat/afx.h — 레거시 MFC 코드(CMFSM, 규칙, AI)를 Linux/WASM 에서 컴파일하기 위한 최소 호환 계층.
// 원본 코어가 실제로 쓰는 MFC/Win32 항목만 구현한다 (CString, CList, CEvent, CMultiLock, 스레드 등).
// TCHAR 는 char(UTF-8) 이다.
#pragma once

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <list>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

// ---------------------------------------------------------------- 기본 타입
typedef int BOOL;
#ifndef TRUE
#define TRUE 1
#define FALSE 0
#endif
typedef unsigned int UINT;
typedef uint32_t DWORD;
typedef void* LPVOID;
typedef void* HANDLE;
typedef void* HWND;
typedef char TCHAR;
typedef const char* LPCTSTR;
typedef char* LPTSTR;
#define _T(x) x
#define INFINITE 0xFFFFFFFFu
#define WAIT_OBJECT_0 0
#define WAIT_TIMEOUT 258
#define WAIT_FAILED 0xFFFFFFFFu
#define THREAD_PRIORITY_IDLE (-15)
#define MIGHTY_EXPORT

// min/max 는 Windows 처럼 전역 함수로 제공 (std::min 과 충돌하지 않게 비템플릿 오버로드)
inline int min(int a, int b) { return a < b ? a : b; }
inline int max(int a, int b) { return a > b ? a : b; }
inline long min(long a, long b) { return a < b ? a : b; }
inline long max(long a, long b) { return a > b ? a : b; }
inline unsigned min(unsigned a, unsigned b) { return a < b ? a : b; }
inline unsigned max(unsigned a, unsigned b) { return a > b ? a : b; }
inline double min(double a, double b) { return a < b ? a : b; }
inline double max(double a, double b) { return a > b ? a : b; }

// ---------------------------------------------------------------- 디버그 매크로
// 원본의 Release 빌드와 같이 ASSERT 는 아무 일도 하지 않는다.
// -DMIGHTY_ASSERT_LOG 로 빌드하면 실패 시 stderr 에 위치를 남긴다 (진행은 계속).
#ifdef MIGHTY_ASSERT_LOG
void MightyAssertFailed(const char* expr, const char* file, int line);
#define ASSERT(x) ((x) ? (void)0 : MightyAssertFailed(#x, __FILE__, __LINE__))
#else
#define ASSERT(x) ((void)0)
#endif
#define VERIFY(x) ((void)(x))
#ifdef MIGHTY_TRACE
#define TRACE(...) (void)fprintf(stderr, __VA_ARGS__)
#else
#define TRACE(...) ((void)0)
#endif

// ---------------------------------------------------------------- CString
class CString;
template <class T> inline const T& FmtConv(const T& v) { return v; }
inline const char* FmtConv(const CString& s);

class CString {
public:
	CString() {}
	CString(const char* p) : s_(p ? p : "") {}
	CString(const std::string& s) : s_(s) {}
	CString(const CString& o) = default;
	CString& operator=(const CString& o) = default;
	CString& operator=(const char* p) { s_ = p ? p : ""; return *this; }

	operator const char*() const { return s_.c_str(); }
	const std::string& str() const { return s_; }

	int GetLength() const { return (int)s_.size(); }
	bool IsEmpty() const { return s_.empty(); }
	void Empty() { s_.clear(); }
	char GetAt(int i) const { return s_[i]; }
	char operator[](int i) const { return s_[i]; }

	// MFC 는 CString 을 가변 인자(%s)로 그대로 넘겨도 동작한다(내부 레이아웃이 포인터 하나라서).
	// 여기서는 인자를 const char* 로 바꿔서 같은 동작을 보장한다.
	template <class... A>
	void Format(const char* fmt, const A&... a) { FormatV(fmt, FmtConv(a)...); }

	void FormatV(const char* fmt, ...) {
		va_list ap, ap2;
		va_start(ap, fmt);
		va_copy(ap2, ap);
		int n = vsnprintf(nullptr, 0, fmt, ap);
		va_end(ap);
		if (n < 0) { s_.clear(); va_end(ap2); return; }
		std::string buf((size_t)n + 1, '\0');
		vsnprintf(&buf[0], (size_t)n + 1, fmt, ap2);
		va_end(ap2);
		buf.resize((size_t)n);
		s_ = buf;
	}

	int Find(char c, int start = 0) const {
		size_t p = s_.find(c, (size_t)start);
		return p == std::string::npos ? -1 : (int)p;
	}
	int Find(const char* sub, int start = 0) const {
		size_t p = s_.find(sub, (size_t)start);
		return p == std::string::npos ? -1 : (int)p;
	}
	int Compare(const char* o) const { return strcmp(s_.c_str(), o); }
	int CompareNoCase(const char* o) const {
		const char* a = s_.c_str();
		while (*a && *o) {
			int ca = tolower((unsigned char)*a++), cb = tolower((unsigned char)*o++);
			if (ca != cb) return ca < cb ? -1 : 1;
		}
		return (int)(unsigned char)*a - (int)(unsigned char)*o;
	}
	CString Mid(int first, int count = -1) const {
		if (first < 0) first = 0;
		if ((size_t)first > s_.size()) return CString();
		return CString(count < 0 ? s_.substr((size_t)first) : s_.substr((size_t)first, (size_t)count));
	}
	CString Left(int n) const { return CString(s_.substr(0, (size_t)(n < 0 ? 0 : n))); }
	CString Right(int n) const {
		if (n >= (int)s_.size()) return *this;
		return CString(s_.substr(s_.size() - (size_t)(n < 0 ? 0 : n)));
	}
	// MFC: GetBuffer(n) 은 n 문자(+NUL)를 쓸 수 있는 버퍼를 돌려준다
	char* GetBuffer(int n = 0) {
		if (n < (int)s_.size()) n = (int)s_.size();
		s_.resize((size_t)n + 1, '\0');
		return &s_[0];
	}
	void ReleaseBuffer(int n = -1) {
		if (n < 0) n = (int)strlen(s_.c_str());
		s_.resize((size_t)n);
	}

	CString& operator+=(const char* p) { if (p) s_ += p; return *this; }
	CString& operator+=(char c) { s_ += c; return *this; }
	CString& operator+=(const CString& o) { s_ += o.s_; return *this; }

	friend CString operator+(const CString& a, const CString& b) { return CString(a.s_ + b.s_); }
	friend CString operator+(const CString& a, const char* b) { return CString(a.s_ + (b ? b : "")); }
	friend CString operator+(const char* a, const CString& b) { return CString(std::string(a ? a : "") + b.s_); }
	friend CString operator+(const CString& a, char b) { return CString(a.s_ + b); }
	friend bool operator==(const CString& a, const CString& b) { return a.s_ == b.s_; }
	friend bool operator==(const CString& a, const char* b) { return a.s_ == (b ? b : ""); }
	friend bool operator==(const char* a, const CString& b) { return b.s_ == (a ? a : ""); }
	friend bool operator!=(const CString& a, const CString& b) { return a.s_ != b.s_; }
	friend bool operator!=(const CString& a, const char* b) { return a.s_ != (b ? b : ""); }
	friend bool operator!=(const char* a, const CString& b) { return b.s_ != (a ? a : ""); }
	friend bool operator<(const CString& a, const CString& b) { return a.s_ < b.s_; }

private:
	std::string s_;
};

inline const char* FmtConv(const CString& s) { return (const char*)s; }

// ---------------------------------------------------------------- CList (이중 연결 리스트, POSITION = 노드 포인터)
typedef void* POSITION;

template <class TYPE, class ARG_TYPE = const TYPE&>
class CList {
	struct Node { Node* prev; Node* next; TYPE v; };
public:
	CList(int /*blockSize*/ = 10) : head_(nullptr), tail_(nullptr), count_(0) {}
	virtual ~CList() { RemoveAll(); }
	CList(const CList&) = delete;
	CList& operator=(const CList&) = delete;

	int GetCount() const { return count_; }
	bool IsEmpty() const { return count_ == 0; }

	TYPE& GetHead() { return head_->v; }
	const TYPE& GetHead() const { return head_->v; }
	TYPE& GetTail() { return tail_->v; }
	const TYPE& GetTail() const { return tail_->v; }

	POSITION GetHeadPosition() const { return head_; }
	POSITION GetTailPosition() const { return tail_; }

	TYPE& GetNext(POSITION& pos) { Node* n = (Node*)pos; pos = n->next; return n->v; }
	const TYPE& GetNext(POSITION& pos) const { Node* n = (Node*)pos; pos = n->next; return n->v; }
	TYPE& GetPrev(POSITION& pos) { Node* n = (Node*)pos; pos = n->prev; return n->v; }
	const TYPE& GetPrev(POSITION& pos) const { Node* n = (Node*)pos; pos = n->prev; return n->v; }
	TYPE& GetAt(POSITION pos) { return ((Node*)pos)->v; }
	const TYPE& GetAt(POSITION pos) const { return ((Node*)pos)->v; }
	void SetAt(POSITION pos, ARG_TYPE v) { ((Node*)pos)->v = v; }

	POSITION AddHead(ARG_TYPE v) {
		Node* n = new Node{nullptr, head_, v};
		if (head_) head_->prev = n; else tail_ = n;
		head_ = n; ++count_;
		return n;
	}
	POSITION AddTail(ARG_TYPE v) {
		Node* n = new Node{tail_, nullptr, v};
		if (tail_) tail_->next = n; else head_ = n;
		tail_ = n; ++count_;
		return n;
	}
	// 다른 리스트 전체를 뒤에 붙인다 (MFC 의 AddTail(CList*))
	void AddTail(const CList* other) {
		if (other == this) return;
		for (Node* n = other->head_; n; n = n->next) AddTail(n->v);
	}
	void AddHead(const CList* other) {
		if (other == this) return;
		for (Node* n = other->tail_; n; n = n->prev) AddHead(n->v);
	}
	TYPE RemoveHead() {
		Node* n = head_; TYPE v = n->v;
		head_ = n->next; if (head_) head_->prev = nullptr; else tail_ = nullptr;
		delete n; --count_;
		return v;
	}
	TYPE RemoveTail() {
		Node* n = tail_; TYPE v = n->v;
		tail_ = n->prev; if (tail_) tail_->next = nullptr; else head_ = nullptr;
		delete n; --count_;
		return v;
	}
	void RemoveAt(POSITION pos) {
		Node* n = (Node*)pos;
		if (n->prev) n->prev->next = n->next; else head_ = n->next;
		if (n->next) n->next->prev = n->prev; else tail_ = n->prev;
		delete n; --count_;
	}
	void RemoveAll() {
		Node* n = head_;
		while (n) { Node* nx = n->next; delete n; n = nx; }
		head_ = tail_ = nullptr; count_ = 0;
	}
	POSITION InsertBefore(POSITION pos, ARG_TYPE v) {
		if (!pos) return AddHead(v);
		Node* at = (Node*)pos;
		Node* n = new Node{at->prev, at, v};
		if (at->prev) at->prev->next = n; else head_ = n;
		at->prev = n; ++count_;
		return n;
	}
	POSITION InsertAfter(POSITION pos, ARG_TYPE v) {
		if (!pos) return AddTail(v);
		Node* at = (Node*)pos;
		Node* n = new Node{at, at->next, v};
		if (at->next) at->next->prev = n; else tail_ = n;
		at->next = n; ++count_;
		return n;
	}
	POSITION FindIndex(int idx) const {
		if (idx < 0 || idx >= count_) return nullptr;
		Node* n = head_;
		while (idx--) n = n->next;
		return n;
	}

private:
	Node* head_;
	Node* tail_;
	int count_;
};

// ---------------------------------------------------------------- 동기화 객체
// 모든 Event/MultiLock 이 하나의 전역 mutex+condvar 를 공유한다 (단순하고 wait-any 가 정확함).
struct MightySyncHub {
	std::mutex m;
	std::condition_variable cv;
	static MightySyncHub& Get();
};

class CSyncObject {
public:
	virtual ~CSyncObject() {}
	// 허브 mutex 를 잡은 상태에서 호출: 신호 상태인가?
	virtual bool IsSignaledLocked() const = 0;
	// 허브 mutex 를 잡은 상태에서 호출: 대기가 성공했을 때의 부작용(auto-reset 은 리셋)
	virtual void OnAcquiredLocked() = 0;
	BOOL Lock(DWORD dwTimeout = INFINITE);
	BOOL Unlock() { return TRUE; }
};

class CEvent : public CSyncObject {
public:
	CEvent(BOOL bInitiallyOwn = FALSE, BOOL bManualReset = FALSE) : signaled_(bInitiallyOwn ? true : false), manual_(bManualReset ? true : false) {}
	BOOL SetEvent();
	BOOL ResetEvent();
	bool IsSignaledLocked() const override { return signaled_; }
	void OnAcquiredLocked() override { if (!manual_) signaled_ = false; }
private:
	bool signaled_;
	bool manual_;
};

class CMultiLock {
public:
	CMultiLock(CSyncObject** ppObjects, DWORD dwCount, BOOL /*bInitialLock*/ = FALSE) : objs_(ppObjects), n_(dwCount) {}
	// bWaitForAll=FALSE 만 지원 (원본이 그렇게만 사용). 가장 낮은 인덱스의 신호 객체를 돌려준다.
	DWORD Lock(DWORD dwTimeOut = INFINITE, BOOL bWaitForAll = TRUE);
private:
	CSyncObject** objs_;
	DWORD n_;
};

// Win32 CRITICAL_SECTION 처럼 재진입 가능
class CCriticalSection {
public:
	BOOL Lock() { m_.lock(); return TRUE; }
	BOOL Unlock() { m_.unlock(); return TRUE; }
private:
	std::recursive_mutex m_;
};

// ---------------------------------------------------------------- 스레드/시간
class CWinThread {
public:
	CWinThread() : m_hThread(nullptr) {}
	HANDLE m_hThread;
};
typedef UINT (*AFX_THREADPROC)(LPVOID);
CWinThread* AfxBeginThread(AFX_THREADPROC pfn, LPVOID param, int nPriority = 0);

void Sleep(DWORD ms);
DWORD GetTickCount();

// 원본이 쓰는 UI 클래스는 코어에서 포인터로만 전달되므로 전방 선언이면 충분
class CWnd;
class CDialog;
