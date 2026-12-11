#!/usr/bin/env python3
"""14개 프리셋을 고정 시드로 AI 대국시켜 전체 이벤트 스트림의 해시를 golden.json 과 비교한다.
엔진/AI/shim 을 수정했을 때 동작이 달라졌는지 잡는 회귀 테스트다. 의도한 변경이면 --update.
(glibc rand() 에 의존하므로 Linux 네이티브 빌드 전용)"""
import hashlib, json, subprocess, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
host = str(root / "build/mighty_host"); gf = root / "tests/golden.json"
update = "--update" in sys.argv

def run(cmds):
    """명령을 보내고 'stopped'(게임 종료) 또는 정적 명령 응답이 끝날 때까지 stdin 을 열어 둔 채 읽는다."""
    p = subprocess.Popen([host], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    for c in cmds: p.stdin.write(json.dumps(c, ensure_ascii=False) + "\n")
    p.stdin.flush()
    static = all(c["cmd"] != "start" for c in cmds); evs = []; replies = 0
    for l in p.stdout:
        e = json.loads(l); evs.append(e)
        if e.get("re") is not None: replies += 1
        if e.get("ev") == "stopped" or (static and replies == len(cmds)): break
    p.stdin.close(); rc = p.wait(timeout=30)
    return evs, rc

evs, _ = run([{"cmd": "presets", "id": 1}])
presets = [x for x in evs if x.get("re") == 1][0]["presets"]
zero = {"deal": 0, "card": 0, "turn": 0, "think": 0, "collect": 0, "aiCard": 0, "aiGoal": 0}
result = {}
for pr in presets:
    n = pr["ruleObj"]["nPlayerNum"]
    seats = [{"pid": i, "kind": "ai", "name": f"AI{i}", "money": 100} for i in range(n)]
    evs, rc = run([{"cmd": "start", "rule": pr["rule"], "seed": 20241211, "seats": seats, "pace": zero, "maxGames": 4}])
    h = hashlib.sha256()
    for e in evs:
        e.pop("seq", None); h.update(json.dumps(e, sort_keys=True, ensure_ascii=False).encode())
    ends = sum(1 for e in evs if e.get("ev") == "end")
    result[pr["name"]] = {"hash": h.hexdigest()[:20], "ends": ends, "events": len(evs), "rc": rc}
if update:
    gf.write_text(json.dumps(result, ensure_ascii=False, indent=1)); print("golden.json 갱신:", len(result), "개"); sys.exit(0)
gold = json.loads(gf.read_text()); bad = 0
for k, v in result.items():
    ok = gold.get(k) == v and v["ends"] == 4 and v["rc"] == 0
    bad += not ok
    print(("OK  " if ok else "FAIL"), k, v["hash"], f"ends={v['ends']} events={v['events']}")
print("RESULT:", "OK" if not bad else f"FAIL({bad})"); sys.exit(1 if bad else 0)
