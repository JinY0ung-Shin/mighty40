// SocketBag.h — 네트워크 클라이언트용 소켓 묶음. 웹 호스트는 항상 서버(uid 0)이고
// 소켓을 쓰지 않으므로, CMFSM 이 참조하는 최소 인터페이스만 둔다.
#pragma once
#include "Mighty.h"
class CSocketBag {
public:
	virtual ~CSocketBag() {}
	void SwapClients(int, int) {}
	void GetMsgFor(long, CMsg*&, CEvent*) {}
};
