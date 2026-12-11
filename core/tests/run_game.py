#!/usr/bin/env python3
"""mighty_host 를 띄워 AI 만으로 N 판을 두고 이벤트 흐름을 검증한다.
사용: run_game.py [--rule STR] [--games N] [--seed S] [--host PATH] [--dump FILE]"""
import argparse, json, subprocess, sys, time, collections

ap = argparse.ArgumentParser()
ap.add_argument("--rule", default="(0$1M&))2O%,C5%")
ap.add_argument("--games", type=int, default=2)
ap.add_argument("--seed", type=int, default=1234)
ap.add_argument("--host", default=__file__.rsplit("/tests/", 1)[0] + "/build/mighty_host")
ap.add_argument("--dump")
ap.add_argument("--timeout", type=int, default=240)
a = ap.parse_args()

p = subprocess.Popen([a.host], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
def send(o): p.stdin.write(json.dumps(o, ensure_ascii=False) + "\n"); p.stdin.flush()

first = json.loads(p.stdout.readline()); assert first["ev"] == "ready", first
send({"cmd": "rule_decode", "id": 1, "rule": a.rule})
rd = json.loads(p.stdout.readline()); n = rd["rule"]["nPlayerNum"]
seats = [{"pid": i, "kind": "ai", "name": f"AI{i}", "money": 100} for i in range(n)]
zero = {"deal": 0, "card": 0, "turn": 0, "think": 0, "collect": 0, "aiCard": 0, "aiGoal": 0}
send({"cmd": "start", "rule": a.rule, "seed": a.seed, "seats": seats, "pace": zero, "maxGames": a.games})

counts = collections.Counter(); ends = []; t0 = time.time(); evs = []
dump = open(a.dump, "w") if a.dump else None
while True:
    if time.time() - t0 > a.timeout: print("TIMEOUT"); p.kill(); sys.exit(2)
    line = p.stdout.readline()
    if not line: break
    e = json.loads(line)
    if dump: dump.write(line)
    counts[e.get("ev")] += 1
    if e.get("ev") == "end": ends.append(e["d"]["report"])
    if e.get("ev") == "error": print("ERROR", e)
    if e.get("ev") == "stopped": break
err = p.stderr.read()
p.wait(timeout=10)
print(f"rule={a.rule} players={n} elapsed={time.time()-t0:.1f}s rc={p.returncode}")
print("events:", dict(counts))
for i, r in enumerate(ends):
    print(f" game {i+1}: master=id{r['master']} friend={r['friend']} goal={r['goal']} defWin={r['defWin']} defPointed={r['defPointed']} money={r['money']} sum={sum(r['money'])}")
if err.strip(): print("STDERR:", err[:1500])
ok = len(ends) == a.games and p.returncode == 0 and all(sum(r["money"]) == 100*n for r in ends)
print("RESULT:", "OK" if ok else "FAIL"); sys.exit(0 if ok else 1)
