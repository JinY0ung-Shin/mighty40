#!/usr/bin/env python3
"""레거시 res/ 의 BMP/WAV/CUR/ICO 를 웹 에셋으로 변환한다.

사용: python3 web/tools/convert_assets.py   (저장소 루트 어디서든 실행 가능)

원본 BmpMan.cpp 의 카드 그리기 방식:
  카드 i(1..53) 는 IDB_SA+(i-1) 비트맵, 슬롯 54 가 IDB_MASK.
  dest |= mask (SRCPAINT) 후 dest &= card (SRCAND) 이므로
  mask 의 흰색(255) 영역이 카드가 보이는 부분, 검은색(0) 은 투명(모서리 둥글림) 이다.
  => 카드 PNG 의 알파 = mask 의 밝기.
"""
import os, shutil, sys
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
RES = os.path.join(ROOT, 'legacy', 'res')
OUT = os.path.join(ROOT, 'web', 'assets')

# 카드 번호(프로토콜 §0.1) -> 원본 파일명. 1..13 ♠A..K, 14..26 ◆, 27..39 ♥, 40..52 ♣, 53 조커
NUMS = ['a', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'j', 'q', 'k']
SHAPES = ['S', 'D', 'H', 'C']

# Resource.h/Mighty.rc 의 IDW_* 와 원본 파일명 -> 영문 슬러그
SOUNDS = {
    '게임시작.wav': 'begin',        # IDW_BEGIN  : OnBegin (새 판 시작)
    '공지.wav': 'notify',           # IDW_NOTIFY : 당선/선거 종료 공지
    '득점.wav': 'score',            # IDW_SCORE  : 야당이 점수 카드 획득
    '마이티.wav': 'mighty',         # IDW_MIGHTY
    '섞기.wav': 'suffle',           # IDW_SUFFLE : 카드 섞기
    '승리.wav': 'win',              # IDW_WIN
    '조커.wav': 'joker',            # IDW_JOKER
    '조커콜.wav': 'jokercall',      # IDW_JOKERCALL (6마 죽이기 선언에도 사용)
    '죽은조커.wav': 'killed_joker', # IDW_KILLEDJOKER
    '찍기.wav': 'kiruda',           # IDW_KIRUDA : 기루다 찍기(겐)
    '카드.wav': 'card',             # IDW_CARD   : 일반 카드 내기
    '카드받기.wav': 'getcard',      # IDW_GETCARD: 주공이 3장 받을 때, 특권 카드 선택
    '패배.wav': 'lose',             # IDW_LOSE
    '삑.wav': 'beep',               # IDW_BEEP   : 잘못 클릭/버튼 클릭음
    '공약.wav': 'goal',             # IDW_GOAL   : 공약 표시
    '철컥.wav': 'chulk',            # IDW_CHULK  : 시작 화면
    '포기.wav': 'giveup',           # IDW_GIVEUP : 출마 포기
    '카드셋.wav': 'cardset',        # IDW_CARDSET/IDW_CARDSETUP(원본에서 같은 용도): 판 준비, 딜 미스
}


def card_rgba(src, mask):
    im = Image.open(src).convert('RGB')
    m = mask.resize(im.size) if mask.size != im.size else mask
    im.putalpha(m)
    return im


def colorkey_white(path):
    im = Image.open(path).convert('RGBA')
    px = im.load()
    for y in range(im.size[1]):
        for x in range(im.size[0]):
            r, g, b, a = px[x, y]
            if (r, g, b) == (255, 255, 255):
                px[x, y] = (255, 255, 255, 0)
    return im


def main():
    for d in ('cards', 'ui', 'sounds', 'bg'):
        os.makedirs(os.path.join(OUT, d), exist_ok=True)
    mask = Image.open(os.path.join(RES, 'mask.bmp')).convert('L')

    # 1) 카드 앞면 01..53
    for si, s in enumerate(SHAPES):
        for ni, n in enumerate(NUMS):
            idx = si * 13 + ni + 1
            fn = os.path.join(RES, f'{s}{n}.bmp')
            card_rgba(fn, mask).save(os.path.join(OUT, 'cards', f'{idx:02d}.png'))
    card_rgba(os.path.join(RES, 'Joker.bmp'), mask).save(os.path.join(OUT, 'cards', '53.png'))

    # 2) 카드 뒷면 1..11 (원본: StretchBlt 후 둥근 테두리 선을 그림)
    for i in range(1, 12):
        im = Image.open(os.path.join(RES, f'Back{i}.bmp')).convert('RGB')
        im = im.resize((71, 96)) if im.size != (71, 96) else im
        im.putalpha(mask)
        # 테두리: 알파 경계 안쪽 1px 를 검정으로
        px = im.load()
        w, h = im.size
        for y in range(h):
            for x in range(w):
                if px[x, y][3] == 0:
                    continue
                edge = (x in (0, w - 1) or y in (0, h - 1) or
                        any(0 <= x + dx < w and 0 <= y + dy < h and px[x + dx, y + dy][3] == 0
                            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))))
                if edge:
                    px[x, y] = (0, 0, 0, 255)
        im.save(os.path.join(OUT, 'cards', f'back{i}.png'))
    # 마스크 자체 (모서리 둥글림용)
    mask.save(os.path.join(OUT, 'cards', 'mask.png'))

    # 3) UI 아이콘 (흰색 = 투명)
    for src, dst in (('Nothing', 'nokiruda'), ('Spade', 'spade'), ('Diamond', 'diamond'),
                     ('Heart', 'heart'), ('Clover', 'clover'), ('Stop', 'stop'),
                     ('mighty', 'mighty'), ('person', 'person')):
        colorkey_white(os.path.join(RES, f'{src}.bmp')).save(os.path.join(OUT, 'ui', f'{dst}.png'))

    # 4) DSB 병치 혼합 패턴(gray.bmp: 검정 점만 남김), 음영 타일(shade.bmp)
    g = Image.open(os.path.join(RES, 'gray.bmp')).convert('L')
    gp = Image.new('RGBA', g.size, (0, 0, 0, 0))
    for y in range(g.size[1]):
        for x in range(g.size[0]):
            if g.getpixel((x, y)) < 128:
                gp.putpixel((x, y), (0, 0, 0, 255))
    gp.save(os.path.join(OUT, 'ui', 'dither.png'))
    Image.open(os.path.join(RES, 'shade.bmp')).convert('RGB').save(os.path.join(OUT, 'ui', 'shade.png'))

    # 5) 커서/아이콘
    try:
        cur = Image.open(os.path.join(RES, 'Hand.cur'))
        cur.convert('RGBA').save(os.path.join(OUT, 'ui', 'hand.png'))
    except Exception as e:  # noqa
        print('Hand.cur 변환 실패:', e, file=sys.stderr)
    try:
        ico = Image.open(os.path.join(RES, 'Mighty.ico'))
        ico.convert('RGBA').save(os.path.join(OUT, 'ui', 'icon.png'))
    except Exception as e:  # noqa
        print('Mighty.ico 변환 실패:', e, file=sys.stderr)

    # 6) 배경(BACK0.BMP: 원본 rc 에는 없으나 res 에 존재 -> 기본 배경 후보로 변환)
    for f in os.listdir(RES):
        if f.lower() == 'back0.bmp':
            Image.open(os.path.join(RES, f)).convert('RGB').save(os.path.join(OUT, 'bg', 'back0.png'))

    # 7) 소리
    for src, slug in SOUNDS.items():
        shutil.copyfile(os.path.join(RES, src), os.path.join(OUT, 'sounds', slug + '.wav'))
    print('완료:', OUT)


if __name__ == '__main__':
    main()
