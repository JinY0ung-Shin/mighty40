#!/usr/bin/env python3
"""웹(사람) 좌석 경로 검증: mighty_host 의 ask/act/hint/help/reject/timeout/replace 를 실제로 돌려 본다.
사용: play_web.py --rule STR [--games N] [--mode random|hint|timeout|replace|illegal] [--host PATH]"""
import argparse, json, random, subprocess, sys, time, collections, threading, queue

ap = argparse.ArgumentParser()
ap.add_argument("--rule", default="(0$1M&))2O%,C5%")
ap.add_argument("--games", type=int, default=2)
ap.add_argument("--mode", default="random")
ap.add_argument("--seed", type=int, default=5)
ap.add_argument("--host", default=__file__.rsplit("/tests/", 1)[0] + "/build/mighty_host")
ap.add_argument("--greedy", action="store_true", help="사람이 항상 최대 공약을 불러 주공이 됨")
ap.add_argument("--humans", type=int, default=1, help="앞쪽 몇 좌석을 사람으로 둘지")
a = ap.parse_args()
rnd = random.Random(a.seed)

p = subprocess.Popen([a.host], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
def send(o): p.stdin.write(json.dumps(o, ensure_ascii=False) + "\n"); p.stdin.flush()
q = queue.Queue()
threading.Thread(target=lambda: [q.put(l) for l in p.stdout] or q.put(None), daemon=True).start()
def recv(timeout=60):
    l = q.get(timeout=timeout)
    return None if l is None else json.loads(l)

assert recv()["ev"] == "ready"
send({"cmd": "rule_decode", "id": 1, "rule": a.rule}); n = recv()["rule"]["nPlayerNum"]
seats = [{"pid": i, "kind": "web" if i < a.humans else "ai", "name": f"사람{i}" if i < a.humans else f"AI{i}", "money": 100} for i in range(n)]
zero = {"deal": 0, "card": 0, "turn": 0, "think": 0, "collect": 0, "aiCard": 0, "aiGoal": 0}
timeouts = {"turn": 400, "election": 400, "privilege": 400, "other": 400} if a.mode == "timeout" else {"turn": 0, "election": 0, "privilege": 0, "other": 0}
send({"cmd": "start", "rule": a.rule, "seed": a.seed, "seats": seats, "pace": zero, "timeout": timeouts, "maxGames": a.games})

stats = collections.Counter(); asks = collections.Counter(); rejects = []; ends = 0
help_ok = hint_ok = 0
pending_hint = None
illegal_sent = False
t0 = time.time()
replaced = False

def act_for(d, hint=None):
    k = d["kind"]
    if k == "turn":
        if hint and hint.get("card") in d["playable"]:
            return {"card": hint["card"], "effect": hint.get("effect", 0)}
        c = rnd.choice(d["playable"])
        eff = 0
        if c == 53 and d["isLeader"]: eff = rnd.randint(1, 4)
        elif d["isLeader"] and d["jokercallAvailable"]: eff = rnd.randint(0, 1)
        return {"card": c, "effect": eff}
    if k == "election":
        if a.greedy:
            g = next(x for x in d["validGoals"] if x["kiruda"] == 1)
            if g["max"] >= g["min"]: return {"kiruda": 1, "minScore": g["max"]}
        if hint: return {"kiruda": hint["kiruda"], "minScore": hint["minScore"]}
        return {"kiruda": 0, "minScore": 0} if d["canPass"] else {"kiruda": 1, "minScore": next(g["min"] for g in d["validGoals"] if g["kiruda"] == 1)}
    if k == "elected":
        if hint: return {"kiruda": hint["kiruda"], "minScore": hint["minScore"], "friend": hint["friend"], "drop": hint["drop"]}
        g = d["goal"]; hand = d["hand"]; opts = d["friendOptions"]
        fr = opts["recommended"] if opts["allowed"] else 0
        return {"kiruda": g["kiruda"], "minScore": g["minScore"], "friend": fr, "drop": hand[:d["dropCount"]]}
    if k == "kill": return {"card": d["recommended"]}
    if k == "select2ma": return {"selecting": rnd.randint(0, 1)}
    if k == "continue": return {"cont": True}
    raise Exception("unknown ask " + k)

while True:
    if time.time() - t0 > 300: print("TIMEOUT"); p.kill(); sys.exit(2)
    try: e = recv(30)
    except queue.Empty: print("STALL: no events 30s", dict(stats), "rejects=", rejects, "lastask=", d if "d" in dir() else None); p.kill(); sys.exit(3)
    if e is None: break
    ev = e.get("ev"); stats[ev] += 1
    if ev == "error": print("ERROR", e); sys.exit(4)
    if ev == "reject": rejects.append(e["d"]); continue
    if ev == "end": ends += 1
    if ev == "help": help_ok += 1 if e["d"]["text"] else 0
    if ev == "hint": hint_ok += 1; pending_hint = e["d"]; continue
    if ev == "stopped": break
    if ev == "ask":
        d = e["d"]; asks[d["kind"]] += 1; pid = e["to"]
        if a.mode == "timeout" and asks[d["kind"]] % 2 == 1:
            continue                      # 응답하지 않음 → 호스트가 AI 로 대신 둔다
        if a.mode == "replace" and not replaced and asks["turn"] >= 3:
            send({"cmd": "replace", "pid": pid}); replaced = True; continue
        if a.mode == "illegal" and not illegal_sent and d["kind"] == "turn":
            bad = next(c for c in range(1, 53) if c not in d["playable"] and c in d["hand"]) if len(d["playable"]) < len(d["hand"]) else None
            if bad:
                send({"cmd": "act", "pid": pid, "kind": "turn", "card": bad, "effect": 0}); illegal_sent = True
            send({"cmd": "act", "pid": pid, "kind": "election", "minScore": 15, "kiruda": 1})   # 종류 불일치
        if d["kind"] == "turn": send({"cmd": "help", "pid": pid, "card": d["playable"][0]})
        hint = None
        if a.mode == "hint" and d["kind"] != "continue":
            pending_hint = None
            send({"cmd": "hint", "pid": pid})
            t1 = time.time()
            while pending_hint is None and time.time() - t1 < 60:
                try: m = recv(60)
                except queue.Empty: break
                if m is None: break
                stats[m.get("ev")] += 1
                if m.get("ev") == "hint": hint_ok += 1; pending_hint = m["d"]
                elif m.get("ev") == "reject": rejects.append(m["d"]); print("HINT-REJECT", m["d"], d["kind"]); break
            hint = pending_hint
        a_ = act_for(d, hint); a_.update({"cmd": "act", "pid": pid, "kind": d["kind"]})
        send(a_)

err = p.stderr.read(); p.wait(timeout=10)
print(f"rule={a.rule} n={n} mode={a.mode} humans={a.humans} ends={ends} rc={p.returncode} elapsed={time.time()-t0:.1f}s")
print("asks:", dict(asks)); print("rejects:", rejects[:6]); print("help_ok:", help_ok, "hint_ok:", hint_ok)
bad_assert = [l for l in err.splitlines() if "ASSERT" in l]
if err.strip(): print("STDERR:", err[:800])
ok = ends >= 1 and p.returncode == 0 and not bad_assert
if a.greedy: ok = ok and asks.get("elected", 0) >= 1
if a.mode == "illegal": ok = ok and len(rejects) >= 1
if a.mode in ("timeout",): ok = ok and stats.get("ask_done", 0) > 0
print("RESULT:", "OK" if ok else "FAIL"); sys.exit(0 if ok else 1)
