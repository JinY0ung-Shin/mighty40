#!/usr/bin/env python3
"""TSan 로그에서 서로 다른 레이스를 접근 위치 쌍으로 요약한다. 사용: tsan_report.py < stderr"""
import re, sys
err = sys.stdin.read(); seen = {}
for b in err.split("=================="):
    if "data race" not in b: continue
    fr = [re.sub(r" \(.*", "", l.strip()) for l in b.splitlines() if re.match(r"\s+#[0-2] ", l)]
    sec = b.split("Previous ", 1)
    key = (tuple(fr[:1]), tuple(re.sub(r" \(.*", "", l.strip()) for l in (sec[1].splitlines() if len(sec) > 1 else []) if re.match(r"\s+#0 ", l)))
    seen.setdefault(key, b)
for k, b in seen.items():
    print("RACE:", k[0], "<->", k[1])
print("distinct:", len(seen))
