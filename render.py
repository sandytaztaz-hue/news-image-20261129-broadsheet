#!/usr/bin/env python3
"""Sum 29 broadsheet renderer — BUILD TIME ONLY.
Draws the whole 1024x1024 page with PIL ImageDraw + real TrueType fonts
(DejaVu Serif/Sans, Liberation Serif Italic) and writes entry.png.
Runtime entrypoint (main.py) is stdlib-only and just copies entry.png.
"""
import os
from PIL import Image, ImageDraw, ImageFont

W, H = 1024, 1024
M = 12                      # outer margin
CW = W - 2 * M              # content width = 1000

PAPER = (247, 242, 231)
INK = (26, 26, 26)
NAVY = (22, 38, 74)
NAVY2 = (30, 52, 96)
RED = (192, 57, 43)
RED_D = (178, 44, 32)
GOLD = (212, 175, 55)
GREY = (90, 90, 90)
LIGHT_LINE = (60, 60, 60)

SERIF_B = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"
SERIF = "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"
SANS_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
ITALIC = "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf"

_cache = {}
def font(path, size):
    key = (path, size)
    if key not in _cache:
        _cache[key] = ImageFont.truetype(path, size)
    return _cache[key]

def SB(size): return font(SERIF_B, size)
def SR(size): return font(SERIF, size)
def SNB(size): return font(SANS_B, size)
def IT(size): return font(ITALIC, size)

img = Image.new("RGB", (W, H), PAPER)
d = ImageDraw.Draw(img)
WARN = []

def text(x, y, s, f, fill=INK, anchor="la"):
    d.text((x, y), s, font=f, fill=fill, anchor=anchor)

def tw(f, s):
    return f.getlength(s)

def fit_size(path, s, max_w, start):
    size = start
    while size > 8 and font(path, size).getlength(s) > max_w:
        size -= 1
    return size

def wrap(f, s, max_w):
    """Greedy word wrap returning list of lines that fit max_w."""
    words = s.split(" ")
    lines, cur = [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if f.getlength(trial) <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines

def wrap_n(f, s, max_w, max_lines):
    lines = wrap(f, s, max_w)
    if len(lines) > max_lines:
        WARN.append("TRUNC lines %d>%d: %s" % (len(lines), max_lines, s[:40]))
        lines = lines[:max_lines]
    return lines

def rect(x, y, w, h, fill, outline=None, width=1):
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=fill, outline=outline, width=width)

def hline(y, x0=M, x1=W - M, fill=INK, width=1):
    d.line([(x0, y), (x1, y)], fill=fill, width=width)

def circle(cx, cy, r, fill, outline=None, width=1):
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill, outline=outline, width=width)

def status_tag(x, y, label):
    """Small status tag; returns width used."""
    f = SNB(9)
    w = int(f.getlength(label)) + 10
    col = {"CONFIRMED": (41, 98, 168), "OFFICIAL": (39, 140, 70),
           "REPORTED": (110, 110, 110)}[label]
    rect(x, y, w, 13, col)
    text(x + 5, y + 2, label, f, fill=(255, 255, 255))
    return w

REGION_COLOURS = {
    "EUROPE": (31, 78, 160), "N. AMERICA": (192, 57, 43),
    "SE ASIA": (190, 60, 130), "AFRICA": (39, 140, 70),
    "GLOBAL": (110, 110, 110), "MID. EAST": (0, 128, 128),
    "LATIN AM.": (230, 126, 34), "S. ASIA": (168, 140, 40),
    "E. ASIA": (90, 160, 210), "OCEANIA": (130, 80, 180),
}

# ---------------------------------------------------------------- illustrations
def illo_madrid(x, y, w, h):
    rect(x, y, w, h, (168, 205, 225))                 # pale blue sky
    rect(x, y + h - 22, w, 22, (222, 196, 150))      # sandy ground
    # Spanish flag top-left
    rect(x + 6, y + 5, 26, 14, (198, 12, 48))
    rect(x + 6, y + 9, 26, 6, (255, 200, 0))
    # ballot box
    bx, by, bw, bh = x + w // 2 - 34, y + 18, 68, 34
    rect(bx, by, bw, bh, (255, 255, 255), outline=INK, width=2)
    rect(bx + 8, by - 5, bw - 16, 6, (255, 255, 255), outline=INK, width=1)
    d.line([(bx + 22, by - 2), (bx + bw - 22, by - 2)], fill=INK, width=3)
    circle(bx + bw // 2, by + bh // 2 + 2, 9, RED)
    # small voters
    for i, vx in enumerate((x + 14, x + 34, x + w - 46, x + w - 26)):
        circle(vx, y + h - 30, 4, (40, 60, 90) if i % 2 == 0 else (120, 40, 40))
        rect(vx - 3, y + h - 26, 6, 12, (40, 60, 90) if i % 2 == 0 else (120, 40, 40))

def illo_lusail(x, y, w, h):
    rect(x, y, w, h, (16, 24, 54))                    # night sky
    for sx in range(x + 10, x + w - 8, 26):
        circle(sx, y + 8 + (sx % 3) * 4, 1, (255, 255, 255))
    # floodlight towers
    for tx in (x + 16, x + w - 20):
        d.line([(tx, y + 6), (tx, y + h - 18)], fill=(200, 200, 200), width=2)
        circle(tx, y + 6, 4, (255, 240, 170))
    # track
    rect(x, y + h - 20, w, 20, (70, 70, 78))
    d.line([(x, y + h - 10), (x + w, y + h - 10)], fill=(255, 255, 255), width=1)
    # two F1 cars
    for cx, col in ((x + 40, (40, 110, 220)), (x + 140, (220, 50, 40))):
        rect(cx, y + h - 30, 52, 8, col)
        rect(cx + 12, y + h - 36, 22, 7, col)
        circle(cx + 10, y + h - 20, 5, (20, 20, 20))
        circle(cx + 42, y + h - 20, 5, (20, 20, 20))

def illo_canaveral(x, y, w, h):
    rect(x, y, w, h, (12, 20, 48))                    # night sky
    for i, sx in enumerate(range(x + 12, x + w - 10, 30)):
        circle(sx, y + 6 + (i % 4) * 5, 1, (255, 255, 255))
    # launch tower
    rect(x + 14, y + 8, 12, h - 8, (120, 120, 125))
    d.line([(x + 26, y + 14), (x + 44, y + 20)], fill=(150, 150, 150), width=2)
    # rocket
    rx = x + w // 2 - 4
    d.polygon([(rx, y + 6), (rx + 8, y + 6), (rx + 4, y - 2)], fill=RED)
    rect(rx, y + 6, 8, 34, (245, 245, 245))
    rect(rx, y + 18, 8, 4, RED)
    d.polygon([(rx - 5, y + 40), (rx, y + 32), (rx, y + 40)], fill=RED)
    d.polygon([(rx + 13, y + 40), (rx + 8, y + 32), (rx + 8, y + 40)], fill=RED)
    d.polygon([(rx + 1, y + 40), (rx + 7, y + 40), (rx + 4, y + 52)], fill=(255, 180, 60))
    # Earth curve — pieslice box kept flush with the illustration edges so no
    # blue fill can bleed below the art into the red stat bar or the gaps
    # between hero cards (the old box stuck out 60px on every side).
    d.pieslice([x, y + h - 26, x + w, y + h + 26], 180, 360, fill=(60, 120, 200))

def illo_strip(kind, x, y, w, h):
    """Small illustrated header strip for medium cards (h ~19)."""
    if kind == "bike":      # red race bike on track
        rect(x, y, w, h, (60, 60, 66))
        rect(x + w // 2 - 26, y + 7, 52, 6, (220, 50, 40))
        circle(x + w // 2 - 20, y + 14, 4, (20, 20, 20))
        circle(x + w // 2 + 20, y + 14, 4, (20, 20, 20))
    elif kind == "pitch":   # green pitch with ball
        rect(x, y, w, h, (46, 140, 70))
        d.line([(x, y + h // 2), (x + w, y + h // 2)], fill=(255, 255, 255), width=1)
        circle(x + w // 2, y + h // 2, 5, (255, 255, 255), outline=INK, width=1)
    elif kind == "nfl":     # football field with ball
        rect(x, y, w, h, (34, 110, 60))
        for i in range(5):
            d.line([(x + 12 + i * (w - 24) // 4, y + 3),
                    (x + 12 + i * (w - 24) // 4, y + h - 3)], fill=(255, 255, 255), width=1)
        d.ellipse([x + w // 2 - 12, y + 5, x + w // 2 + 12, y + h - 5], fill=(150, 90, 40))
    elif kind == "rocket":  # rocket on pad at night
        rect(x, y, w, h, (14, 22, 50))
        rect(x + w // 2 - 3, y + 2, 6, 12, (245, 245, 245))
        d.polygon([(x + w // 2 - 3, y + 2), (x + w // 2 + 3, y + 2),
                   (x + w // 2, y - 1)], fill=RED)
        rect(x, y + h - 4, w, 4, (120, 120, 125))
    elif kind == "pump":    # black oil pump jack
        rect(x, y, w, h, (210, 205, 190))
        d.line([(x + 14, y + h - 3), (x + w // 2, y + 3)], fill=(30, 30, 30), width=3)
        d.line([(x + w // 2, y + 3), (x + w - 14, y + 8)], fill=(30, 30, 30), width=3)
        rect(x + w // 2 - 2, y + 3, 4, h - 6, (30, 30, 30))
    elif kind == "mount":   # grey mountains
        rect(x, y, w, h, (180, 190, 200))
        d.polygon([(x, y + h), (x + w // 3, y + 3), (x + 2 * w // 3, y + h)], fill=(110, 115, 120))
        d.polygon([(x + w // 3, y + h), (x + 2 * w // 3, y + 2), (x + w, y + h)], fill=(90, 95, 100))
    elif kind == "chart":   # rising chart arrow
        rect(x, y, w, h, (255, 240, 200))
        d.line([(x + 10, y + h - 5), (x + w // 2, y + 6), (x + w - 12, y + 3)],
               fill=(220, 50, 40), width=3)
        d.polygon([(x + w - 12, y + 3), (x + w - 22, y + 2), (x + w - 12, y + 10)], fill=(220, 50, 40))
        text(x + w - 30, y + h - 12, "%", SNB(10), fill=RED)
    elif kind == "medal":   # gold medal
        rect(x, y, w, h, (30, 40, 80))
        circle(x + w // 2, y + h // 2 + 1, 7, GOLD, outline=(255, 220, 120), width=1)
        text(x + w // 2, y + h // 2 - 4, "1", SNB(9), fill=(120, 90, 0), anchor="ma")
    elif kind == "gov":     # brown government building with sun
        rect(x, y, w, h, (220, 210, 180))
        circle(x + w - 18, y + 5, 5, (255, 200, 60))
        rect(x + w // 2 - 22, y + 7, 44, 10, (140, 100, 60))
        for i in range(3):
            rect(x + w // 2 - 18 + i * 13, y + 9, 6, 6, (255, 240, 200))
    elif kind == "fee":     # red and white licence card
        rect(x, y, w, h, (255, 255, 255))
        rect(x + 8, y + 4, w - 16, h - 8, RED)
        d.line([(x + 14, y + 7), (x + w - 14, y + 7)], fill=(255, 255, 255), width=2)
        d.line([(x + 14, y + 12), (x + w - 30, y + 12)], fill=(255, 255, 255), width=1)

# ---------------------------------------------------------------- top block
def top_block():
    y = 8
    text(M, y, "THE WORLD IN ONE DAY", SNB(11))
    text(W - M, y, "44 DATED STORIES \u00b7 10 REGIONS \u00b7 17 FIELDS", SNB(11), anchor="ra")
    hline(24)
    # masthead — title case heavy serif, autofit to full width
    mast = "Sunday 29 November 2026"
    size = fit_size(SERIF_B, mast, CW - 4, 64)
    f = SB(size)
    d.text((W // 2, 30), mast, font=f, fill=INK, anchor="ma")
    mh = f.getbbox(mast)[3]
    y = 30 + mh + 6
    hline(y)
    hline(y + 3)
    y += 8
    # red italic subhead — "+" must read OPEC+
    sub = "SPAIN VOTES \u00b7 RUSSELL ON POLE \u00b7 CYGNUS FLIES \u00b7 OPEC+ SETS 2027 QUOTAS"
    sf = IT(20)
    if sf.getlength(sub) > CW:
        sf = IT(19)
    d.text((W // 2, y), sub, font=sf, fill=RED, anchor="ma")
    y += 27
    # region chips row, centred
    chips = [("EUROPE", 7), ("N. AMERICA", 11), ("SE ASIA", 11), ("AFRICA", 4),
             ("GLOBAL", 3), ("MID. EAST", 2), ("LATIN AM.", 2), ("S. ASIA", 2),
             ("E. ASIA", 1), ("OCEANIA", 1)]
    cf = SNB(10)
    widths = [int(cf.getlength("%s %d" % (n, c))) + 16 for n, c in chips]
    gap = 5
    total = sum(widths) + gap * (len(chips) - 1)
    x = M + (CW - total) // 2
    for (name, cnt), w in zip(chips, widths):
        rect(x, y, w, 19, REGION_COLOURS[name])
        d.text((x + w // 2, y + 4), "%s %d" % (name, cnt), font=cf,
               fill=(255, 255, 255), anchor="ma")
        x += w + gap
    y += 24
    # UTC strip — navy bar, gold times, white labels
    rect(M, y, CW, 24, NAVY)
    segs = [("THE DAY IN UTC", None), ("04:38", "USSF-389"), ("09:00", "SPAIN VOTES"),
            ("13:00", "OPEC+ MEETS"), ("14:00", "DAVIS CUP"), ("15:47", "CYGNUS"),
            ("16:00", "QATAR GP"), ("16:30", "ARSENAL V MAN CITY")]
    uf = SNB(11)
    parts = []
    for t, lab in segs:
        parts.append((t, GOLD if lab is not None else (255, 255, 255)))
        if lab:
            parts.append((" " + lab + "   ", (255, 255, 255)))
        else:
            parts.append(("   ", (255, 255, 255)))
    total_w = sum(uf.getlength(s) for s, _ in parts)
    if total_w > CW - 16:
        uf = SNB(10)
        total_w = sum(uf.getlength(s) for s, _ in parts)
    x = M + (CW - total_w) // 2
    for s, col in parts:
        d.text((x, y + 5), s, font=uf, fill=col)
        x += uf.getlength(s)
    return y + 24

# ---------------------------------------------------------------- heroes
HEROES = [
    dict(num=1, loc="MADRID", stat="38.6M VOTERS", region="EUROPE \u00b7 ELECTION",
         status="CONFIRMED", illo="madrid",
         head="Spain votes in a snap election",
         deck="Polls open 09:00 UTC. 38.6M choose 350 seats; the People's Party leads.",
         why="Decides if the far right governs.", source="Source: Reuters."),
    dict(num=2, loc="LUSAIL", stat="57 LAPS", region="MID. EAST \u00b7 SPORT",
         status="CONFIRMED", illo="lusail",
         head="Russell on pole in Qatar",
         deck="Russell on pole for the 57-lap race at 16:00 UTC. Antonelli P2, Norris P3, Verstappen P6.",
         why="Verstappen can seal second.", source="Source: Formula 1."),
    dict(num=3, loc="CAPE CANAVERAL", stat="5,000 KG", region="N. AMERICA \u00b7 SPACE",
         status="OFFICIAL", illo="canaveral",
         head="Cygnus flies to the station",
         deck="A Falcon 9 lifts the Cygnus XL freighter at 15:47 UTC with 5,000 kg of cargo.",
         why="Crew gets fresh supplies Tuesday.", source="Source: NASA."),
]

NUMBERS = [
    ("38.6M", "VOTERS CALLED IN SPAIN"), ("$6.4BN", "CYBER SUNDAY FORECAST"),
    ("57", "LAPS AT LUSAIL"), ("5,000 KG", "CARGO ABOARD CYGNUS"),
    ("10", "NFL GAMES ON SUNDAY"), ("30,000", "EXPECTED AT MANILA RALLY"),
]

def hero_card(hx, hy, hw, hh, h):
    rect(hx, hy, hw, hh, PAPER, outline=INK, width=1)
    illo = {"madrid": illo_madrid, "lusail": illo_lusail, "canaveral": illo_canaveral}[h["illo"]]
    illo(hx + 1, hy + 1, hw - 2, 58)
    # numbered badge top-left
    circle(hx + 14, hy + 14, 11, NAVY, outline=(255, 255, 255), width=1)
    d.text((hx + 14, hy + 6), str(h["num"]), font=SNB(12), fill=(255, 255, 255), anchor="ma")
    # location label top-right on navy
    lf = SNB(10)
    lw = int(lf.getlength(h["loc"])) + 12
    rect(hx + hw - 1 - lw, hy + 1, lw, 16, NAVY)
    d.text((hx + hw - 1 - lw // 2, hy + 3), h["loc"], font=lf, fill=(255, 255, 255), anchor="ma")
    # red stat bar
    rect(hx + 1, hy + 59, hw - 2, 17, RED)
    d.text((hx + hw // 2, hy + 62), h["stat"], font=SNB(11), fill=(255, 255, 255), anchor="ma")
    # region + status
    ry = hy + 80
    text(hx + 6, ry, h["region"], SNB(10))
    _tw = int(SNB(9).getlength(h["status"])) + 10
    status_tag(hx + hw - 6 - _tw, ry - 1, h["status"])
    # headline — bold serif 26px, up to 3 lines
    hf = SB(26)
    lines = wrap_n(hf, h["head"], hw - 12, 3)
    yy = ry + 17
    for ln in lines:
        text(hx + 6, yy, ln, hf)
        yy += 27
    # deck — regular serif 14px
    df = SR(14)
    dlines = wrap_n(df, h["deck"], hw - 12, 3)
    yy += 2
    for ln in dlines:
        text(hx + 6, yy, ln, df)
        yy += 16.5
    # WHY IT MATTERS
    yy += 3
    text(hx + 6, yy, "WHY IT MATTERS", SNB(10), fill=RED)
    yy += 13
    wf = SR(13)
    wlines = wrap_n(wf, h["why"], hw - 12, 2)
    for ln in wlines:
        text(hx + 6, yy, ln, wf)
        yy += 16
    # source line — pinned to the bottom with clear space below
    text(hx + 6, hy + hh - 13, h["source"], SR(11), fill=(60, 60, 60))
    return yy

def numbers_panel(px, py, pw, ph):
    rect(px, py, pw, ph, NAVY)
    text(px + 10, py + 6, "THE DAY IN NUMBERS", SNB(11), fill=GOLD)
    y = py + 26
    for fig, lab in NUMBERS:
        ff = SB(22)
        text(px + 10, y, fig, ff, fill=GOLD)
        y += 24
        text(px + 10, y, lab, SNB(9), fill=(255, 255, 255))
        y += 12
    return y

# ---------------------------------------------------------------- map band
def map_band(y, h):
    mx, mw = M, 640
    lx, lw = M + 648, 352
    # sea + land
    rect(mx, y, mw, h, (206, 220, 228))
    land = (196, 216, 178)
    d.polygon([(mx + 30, y + 18), (mx + 90, y + 8), (mx + 150, y + 14),
               (mx + 170, y + 40), (mx + 130, y + 62), (mx + 70, y + 66),
               (mx + 28, y + 44)], fill=land)                       # N America
    d.polygon([(mx + 100, y + 66), (mx + 130, y + 62), (mx + 150, y + 74),
               (mx + 120, y + 78)], fill=land)                       # C America
    d.polygon([(mx + 150, y + 30), (mx + 190, y + 22), (mx + 230, y + 30),
               (mx + 250, y + 52), (mx + 210, y + 70), (mx + 170, y + 56)],
              fill=land)                                             # S America
    d.polygon([(mx + 300, y + 10), (mx + 340, y + 6), (mx + 380, y + 14),
               (mx + 400, y + 34), (mx + 360, y + 44), (mx + 320, y + 34)],
              fill=land)                                             # Europe
    d.polygon([(mx + 310, y + 44), (mx + 360, y + 42), (mx + 400, y + 52),
               (mx + 380, y + 72), (mx + 330, y + 74), (mx + 305, y + 60)],
              fill=land)                                             # Africa
    d.polygon([(mx + 400, y + 8), (mx + 480, y + 4), (mx + 580, y + 12),
               (mx + 610, y + 30), (mx + 560, y + 52), (mx + 470, y + 48),
               (mx + 410, y + 30)], fill=land)                       # Asia
    d.polygon([(mx + 560, y + 58), (mx + 600, y + 56), (mx + 615, y + 68),
               (mx + 580, y + 74), (mx + 558, y + 68)], fill=land)   # Australia
    rect(mx, y, mw, h, None, outline=INK, width=1)
    text(mx + 4, y + 2, "WHERE IT HAPPENED", SNB(11))
    # pins: (num, region, x, y) — fanned so none overlap; leader line to true spot
    pins = [
        (1, "EUROPE", 342, 30, 318, 16), (2, "MID. EAST", 408, 34, 396, 30),
        (3, "N. AMERICA", 128, 44, 128, 44), (4, "N. AMERICA", 52, 36, 52, 36),
        (5, "EUROPE", 322, 34, 316, 30), (6, "EUROPE", 362, 32, 344, 22),
        (7, "EUROPE", 368, 16, 360, 14), (8, "LATIN AM.", 168, 56, 168, 56),
        (9, "OCEANIA", 592, 66, 592, 66), (10, "SE ASIA", 540, 46, 532, 42),
        (11, "S. ASIA", 490, 38, 482, 34), (12, "AFRICA", 348, 58, 348, 58),
        (13, "EUROPE", 326, 10, 322, 12),
    ]
    nf = SNB(8)
    for num, reg, px, py, tx, ty in pins:
        if (px, py) != (tx, ty):
            d.line([(mx + tx, y + ty), (mx + px, y + py)], fill=INK, width=1)
        circle(mx + px, y + py, 8, REGION_COLOURS[reg], outline=(255, 255, 255), width=1)
        d.text((mx + px, y + py - 5), str(num), font=nf, fill=(255, 255, 255), anchor="ma")
    # legend box
    rect(lx, y, lw, h, PAPER, outline=INK, width=1)
    ly = y + 4
    text(lx + 6, ly, "PINS ARE NUMBERED STORIES \u2014 COLOURS ARE REGIONS", SNB(9))
    ly += 11
    pinlist = ("1 MADRID \u00b7 2 LUSAIL \u00b7 3 CAPE CANAVERAL \u00b7 4 VANDENBERG \u00b7 "
               "5 VALENCIA \u00b7 6 BOLOGNA \u00b7 7 VIENNA \u00b7 8 QUITO \u00b7 9 SYDNEY \u00b7 "
               "10 MANILA \u00b7 11 DHAKA \u00b7 12 NAIROBI \u00b7 13 LONDON")
    for ln in wrap(SR(10), pinlist, lw - 12):
        text(lx + 6, ly, ln, SR(10))
        ly += 11
    ly += 1
    sw = SNB(8)
    names = list(REGION_COLOURS.keys())
    # legend rows tightened (was 14) so the second row clears the box bottom
    # edge instead of being sliced by it
    for row in range(2):
        sx = lx + 6
        for name in names[row * 5:(row + 1) * 5]:
            rect(sx, ly, 10, 10, REGION_COLOURS[name])
            text(sx + 13, ly + 1, name, sw)
            sx += 13 + int(sw.getlength(name)) + 10
        ly += 13
    return y + h

# ---------------------------------------------------------------- mediums
MEDIUMS = [
    dict(num=4, loc="VALENCIA", stat="1:27.844", region="EUROPE \u00b7 SPORT",
         status="CONFIRMED", illo="bike", head="Marquez says goodbye at Valencia",
         deck="Bezzecchi on pole. Marquez's last race.",
         source="MotoGP"),
    dict(num=5, loc="BOLOGNA", stat="15:00 CET", region="EUROPE \u00b7 SPORT",
         status="CONFIRMED", illo="pitch", head="Italy v Spain",
         deck="Italy chase a fourth straight title.", source="Davis Cup"),
    dict(num=6, loc="USA", stat="10 GAMES", region="N. AMERICA \u00b7 SPORT",
         status="CONFIRMED", illo="nfl", head="Ten games on Sunday",
         deck="Six kick off 18:00 UTC. Raiders close.",
         source="NFL"),
    dict(num=7, loc="VANDENBERG", stat="27TH FLIGHT", region="N. AMERICA \u00b7 SPACE",
         status="OFFICIAL", illo="rocket", head="A secret ride for the Space Force",
         deck="Falcon 9 lifts USSF-389. 27th flight.",
         source="SpaceX"),
    dict(num=8, loc="VIENNA", stat="13:00 GMT", region="GLOBAL \u00b7 ENERGY",
         status="CONFIRMED", illo="pump", head="OPEC+ sets the 2027 oil map",
         deck="Ministers meet at 13:00 GMT. Brent near $62.", source="Reuters"),
    dict(num=9, loc="QUITO", stat="5 PROVINCES", region="LATIN AM. \u00b7 ELECTION",
         status="CONFIRMED", illo="mount", head="Ecuador votes amid the floods",
         deck="Elections go ahead despite floods.",
         source="Euronews"),
    dict(num=10, loc="NEW YORK", stat="$6.4BN", region="N. AMERICA \u00b7 MARKETS",
         status="REPORTED", illo="chart", head="Cyber Sunday: $6.4bn forecast",
         deck="Online spending $6.4bn, up 7.5%.",
         source="Adobe Analytics"),
    dict(num=11, loc="SYDNEY", stat="CROSS OF VALOUR", region="OCEANIA \u00b7 AWARDS",
         status="CONFIRMED", illo="medal", head="Bondi hero takes top honour",
         deck="Al-Ahmed gets the Cross of Valour.", source="Reuters"),
    dict(num=12, loc="MANILA", stat="2027 BUDGET", region="SE ASIA \u00b7 POLITICS",
         status="REPORTED", illo="gov", head="Senate wraps up budget fight",
         deck="Budget debates end in a 'bloodbath' row.", source="Phil. Star"),
    dict(num=13, loc="LONDON", stat="LICENCE FEE", region="EUROPE \u00b7 MEDIA",
         status="REPORTED", illo="fee", head="Netflix to pay the BBC fee",
         deck="Viewers to pay the BBC licence fee.", source="Sunday Times"),
]

def medium_card(cx, cy, cw, ch, m):
    rect(cx, cy, cw, ch, PAPER, outline=INK, width=1)
    # header strip: illustration behind, location navy chip left, stat red chip right
    illo_strip(m["illo"], cx + 1, cy + 1, cw - 2, 19)
    lf = SNB(10)
    lw = int(lf.getlength(m["loc"])) + 10
    rect(cx + 1, cy + 1, lw, 19, NAVY)
    text(cx + 6, cy + 4, m["loc"], lf, fill=(255, 255, 255))
    sf = SNB(10)
    sw = int(sf.getlength(m["stat"])) + 10
    rect(cx + cw - 1 - sw, cy + 1, sw, 19, RED)
    text(cx + cw - 6 - sw // 2 + 5, cy + 4, m["stat"], sf,
         fill=(255, 255, 255), anchor="ma")
    # region + status
    ry = cy + 23
    text(cx + 5, ry, m["region"], SNB(9))
    _tw = int(SNB(8).getlength(m["status"])) + 8
    rect(cx + cw - 5 - _tw, ry - 1, _tw, 12,
         {"CONFIRMED": (41, 98, 168), "OFFICIAL": (39, 140, 70),
          "REPORTED": (110, 110, 110)}[m["status"]])
    d.text((cx + cw - 5 - _tw // 2, ry + 1), m["status"], font=SNB(8),
           fill=(255, 255, 255), anchor="ma")
    # headline — bold serif, autofit 18/17/16px so it stays on 2 lines
    hf = SB(18)
    lines = wrap(hf, m["head"], cw - 10)
    if len(lines) > 2:
        hf = SB(17)
        lines = wrap(hf, m["head"], cw - 10)
    if len(lines) > 2:
        hf = SB(16)
        lines = wrap(hf, m["head"], cw - 10)
    if len(lines) > 2:
        WARN.append("TRUNC head 3>2: %s" % m["head"][:40])
        lines = lines[:2]
    yy = ry + 13
    for ln in lines:
        text(cx + 5, yy, ln, hf)
        yy += 18.5
    # deck + source — regular serif 12px, up to 2 lines
    df = SR(12)
    full = m["deck"] + " \u2014 " + m["source"]
    dlines = wrap_n(df, full, cw - 10, 2)
    for ln in dlines:
        text(cx + 5, yy, ln, df)
        yy += 13
    return yy

# ---------------------------------------------------------------- ALSO list
ALSO = [
    (14, "ARSENAL HOST MAN CITY", "Leaders host the champions.", "Premier League"),
    (15, "SEAHAWKS AT 49ERS", "NFC West rivals meet at 21:25 UTC.", "NFL"),
    (16, "PATRIOTS AT CHARGERS", "New England visit SoFi at 21:05 UTC.", "NFL"),
    (17, "RAIDERS AT BROWNS", "Primetime closes Sunday at 01:20 UTC.", "NBC"),
    (18, "SAINTS AT BENGALS", "Early window opens at 18:00 UTC.", "NFL"),
    (19, "TITANS AT JAGUARS", "Jacksonville heavily favoured at home.", "NFL"),
    (20, "JETS AT DOLPHINS", "Miami host New York at 18:00 UTC.", "NFL"),
    (21, "LAI MAKES HISTORY", "First Malaysian world champion.", "New Sunday Times"),
    (22, "ADVENT SUNDAY", "First Sunday of Advent.", "National Catholic Reporter"),
    (23, "NETANYAHU MEETS EISENKOT", "Rivals talk unity Sunday morning.", "CNN"),
    (24, "MANILA RALLY DRAWS 30,000", "Anti-corruption march.", "Philippine Star"),
    (25, "SARA WON'T CAMPAIGN", "Duterte backs no senatorial bet.", "Philippine Star"),
    (26, "P66M DRUG HAUL AT NAIA", "Shabu seized at Manila airport.", "United News"),
    (27, "INFLATION SEEN AT 7.2\u20138.2%", "Central bank forecast.", "United News"),
    (28, "ROMUALDEZ CLEARED", "Court drops plunder case.", "United News"),
    (29, "P1,200 WAGE DEMAND", "Labour presses ahead of Bonifacio.", "United News"),
    (30, "ANWAR KEEPS LOKE", "PM keeps transport minister.", "New Sunday Times"),
    (31, "GPS SWEEPS 29 SEATS", "Sarawak clean sweep.", "New Sunday Times"),
    (32, "TARIQUE: SCHOOLS CLEAN", "Teachers: shun politics.", "Daily Morning Voice"),
    (33, "MEASLES DEATHS IN DHAKA", "Outbreak claims lives.", "Daily Morning Voice"),
    (34, "RUTO AND TSHISEKEDI THAW", "Chess over Kabila.", "Sunday Nation"),
    (35, "GACHAGUA TAKES ON JUBILEE", "Rival party vs Kenyatta.", "Taifa Jimapili"),
    (36, "SH8.4BN STATE HOUSE ROW", "Bill called wasteful.", "Sunday Standard"),
    (37, "HARRY MEETS KING", "Prince meets his father.", "Sun on Sunday"),
    (38, "TRIPLE LOCK WARNING", "Scrapping costs £1,600 a year.", "Sunday Express"),
    (39, "UGANDA TRIALS EBOLA VACCINE", "mRNA jab in testing.", "United News"),
    (40, "677 TARANTULAS SEIZED", "Live spiders held in Peru.", "United News"),
    (41, "TETRA PAK FINED", "Monopoly abuse draws a penalty.", "United News"),
    (42, "NEW JERSEY FLOODS", "Coastal flooding hits the shore.", "United News"),
    (43, "HONG KONG ALIGNS LAWS", "Closer to the mainland.", "United News"),
    (44, "LURED TO RUSSIA", "Filipinos lured with cleaning jobs.", "United News"),
]

def also_item(x, y, col_w, num, head, deck, source):
    """One ALSO line; autofit font down to 10px so it stays on one line."""
    size = 11.5
    while size >= 9.0:
        nf, hf, df, sf = SNB(size), SB(size), SR(size), SNB(9)
        w = (nf.getlength("%d. " % num) + hf.getlength(head)
             + df.getlength(" \u2014 " + deck) + sf.getlength(" \u2014 " + source))
        if w <= col_w:
            break
        size -= 0.5
    if size < 9.0:
        WARN.append("ALSO %d still wide at 9.0px" % num)
    xx = x
    d.text((xx, y), "%d. " % num, font=nf, fill=RED)
    xx += nf.getlength("%d. " % num)
    d.text((xx, y), head, font=hf, fill=INK)
    xx += hf.getlength(head)
    d.text((xx, y), " \u2014 " + deck, font=df, fill=INK)
    xx += df.getlength(" \u2014 " + deck)
    d.text((xx, y), " \u2014 " + source, font=sf, fill=GREY)

def also_block(y):
    text(M, y, "ALSO ON SUNDAY \u2014 31 MORE DATED STORIES", SB(15))
    y += 15
    col_w = (CW - 16) // 2
    row_h = 11.8
    for i, item in enumerate(ALSO):
        col = 0 if i < 16 else 1
        row = i if i < 16 else i - 16
        x = M + col * (col_w + 16)
        also_item(x, y + row * row_h, col_w, *item)
    return y + 16 * row_h

# ---------------------------------------------------------------- footer
def footer(y):
    f = SR(11)
    bf = SB(11)
    paras = [
        ("DATE CHECK \u2014 ", "Every story on this page happened, or was first reported, "
         "on Sunday 29 November 2026 in any time zone. Stories from earlier days were left "
         "out on purpose, even when the news was still in the news."),
        ("HOW SURE \u2014 ", "OFFICIAL: the authority's own record. CONFIRMED: two or more "
         "independent outlets. REPORTED: one outlet's account, attributed. Sources: Reuters, "
         "Formula 1, NASA, SpaceX, MotoGP, Davis Cup, NFL, Adobe Analytics, Philippine Star, "
         "The Sunday Times, United News, New Sunday Times, Daily Morning Voice, Sunday Nation, "
         "The Sunday Age."),
    ]
    for lead, body in paras:
        # wrap body allowing for the lead-in width on the first line
        lead_w = bf.getlength(lead)
        first = wrap(f, body, CW - lead_w)
        lines = [lead + first[0]] + first[1:] if first else [lead]
        for ln in lines:
            if ln.startswith(lead):
                d.text((M, y), lead, font=bf, fill=INK)
                d.text((M + lead_w, y), ln[len(lead):], font=f, fill=INK)
            else:
                d.text((M, y), ln, font=f, fill=INK)
            y += 12.5
        y += 1
    return y

# ---------------------------------------------------------------- main
def main():
    y = top_block()
    y += 4
    hy = y
    hh = 246
    hw = 246
    gap = 8
    for i, h in enumerate(HEROES):
        hero_card(M + i * (hw + gap), hy, hw, hh, h)
    px = M + 3 * (hw + gap)
    pw = W - M - px
    numbers_panel(px, hy, pw, hh)
    y = hy + hh + 3
    y = map_band(y, 78)
    y += 2
    mw, mh, mgap = 196, 102, 5
    for row in range(2):
        for col in range(5):
            medium_card(M + col * (mw + mgap), y + row * (mh + 6),
                        mw, mh, MEDIUMS[row * 5 + col])
    y += 2 * mh + 6 + 2
    y = also_block(y)
    # separator box above DATE CHECK — a ruled box with breathing space on
    # both sides so the footer reads as its own block, not a continuation
    # of the ALSO list (gaps above/below were tightened elsewhere to pay
    # for it, so the page bottom stays where it was)
    y += 3
    rect(M, y, CW, 6, PAPER, outline=INK, width=1)
    y += 6 + 3
    y = footer(y)
    print("final y =", y, "bottom margin =", H - y)
    for w in WARN:
        print("WARN:", w)
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "entry.png")
    img.save(out, optimize=True)
    print("saved", out, os.path.getsize(out), "bytes")

if __name__ == "__main__":
    main()
