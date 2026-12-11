#!/usr/bin/env python3
"""legacy/Mighty.rc (CP949) 의 STRINGTABLE 도움말을 web/js/data/help.js 로 추출한다.
각 항목은 원본 대화상자 컨트롤 ID(IDC_*)를 키로 한다. 용어 통일을 위해 '프랜드'를 '프렌드'로 치환."""
import json, os, re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
src = open(os.path.join(ROOT, 'legacy', 'Mighty.rc'), encoding='cp949', errors='replace').read()
out = {}
for blk in re.findall(r'^STRINGTABLE\s*^BEGIN(.*?)^END', src, re.S | re.M):
    for m in re.finditer(r'^\s*(\w+)\s+"((?:[^"]|"")*)"\s*$', blk, re.M | re.S):
        key = m.group(1)
        if not key.startswith('IDC_') and key not in ('IDR_MAINFRAME',):
            continue
        txt = m.group(2).replace('""', '"').replace('\\n', '\n')
        out[key] = txt.replace('프랜드', '프렌드')
# 필드명 'IDC_ADDRULE' 등의 문구는 웹 환경에 맞게 보정 (rule.txt 는 브라우저 저장소로 대체됨)
out['IDC_ADDRULE'] = '기본 규칙 목록에 사용자가 지정한 규칙을 추가합니다 - 추가한 규칙은 이 브라우저에 저장됩니다'
# 이어붙은 줄 처리: 값 내 개행/공백 정리
for k, v in list(out.items()):
    out[k] = re.sub(r'[ \t]+', ' ', v).strip()
dst = os.path.join(ROOT, 'web', 'js', 'data', 'help.js')
with open(dst, 'w', encoding='utf-8') as f:
    f.write('// 자동 생성: web/tools/extract_strings.py (legacy/Mighty.rc STRINGTABLE)\n')
    f.write('// 키는 원본 컨트롤 ID. 수정하지 말고 스크립트를 다시 실행하세요.\n')
    f.write('export const HELP = ' + json.dumps(out, ensure_ascii=False, indent=1) + ';\n')
print(len(out), '항목 ->', dst)
