"""Builds public/fonts/SegVueSans-Variable.woff2 from Pretendard Variable.

Keeps Latin, punctuation and the 2,350 common Hangul syllables (KS X 1001),
so the extension stays small. Characters outside the subset fall back to the
system font. Pretendard is under the SIL Open Font License 1.1 with the
Reserved Font Name "Pretendard", so this modified (subset) copy is renamed
"SegVue Sans". The licence is in public/fonts/Pretendard-OFL.txt.

Usage: python3 -I scripts/subset-font.py PretendardVariable.woff2 public/fonts/SegVueSans-Variable.woff2
"""
import sys
from fontTools import subset
src, dst = sys.argv[1], sys.argv[2]
chars = set()
for lo, hi in [(0x20, 0x7E), (0xA0, 0xFF), (0x2010, 0x2027), (0x2030, 0x203A), (0x2190, 0x2199), (0x2212, 0x2212), (0x00D7, 0x00D7), (0x2026, 0x2026), (0x3000, 0x3003), (0x3131, 0x318E)]:
    chars.update(range(lo, hi + 1))
# KS X 1001 Hangul syllables (2,350 common ones).
for b1 in range(0xB0, 0xC9):
    for b2 in range(0xA1, 0xFF):
        try:
            chars.add(ord(bytes([b1, b2]).decode('euc-kr')))
        except UnicodeDecodeError:
            pass
opts = subset.Options()
opts.flavor = 'woff2'
opts.layout_features = ['*']
opts.name_IDs = ['*']
opts.notdef_outline = True
font = subset.load_font(src, opts)
s = subset.Subsetter(opts)
s.populate(unicodes=sorted(chars))
s.subset(font)
# Rename: the OFL reserves the name "Pretendard" for unmodified copies.
for rec in font['name'].names:
    if rec.nameID in (1, 3, 4, 6, 16, 17, 18, 21, 22, 25):
        text = rec.toUnicode()
        renamed = text.replace('Pretendard', 'SegVueSans' if rec.nameID in (6, 25) else 'SegVue Sans')
        if renamed != text:
            rec.string = renamed
subset.save_font(font, dst, opts)
print(len(chars))
