import random, math
random.seed(7)
W, H = 2632, 1378
out = []
def add(s): out.append(s)

# ---------------------------------------------------------------- defs
defs = '''
<defs>
 <filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="2" dy="4" stdDeviation="3.2" flood-color="#1b1f24" flood-opacity="0.28"/></filter>
 <filter id="shs" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="1" dy="2" stdDeviation="1.6" flood-color="#1b1f24" flood-opacity="0.30"/></filter>
 <filter id="shl" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="3" dy="6" stdDeviation="6" flood-color="#1b1f24" flood-opacity="0.22"/></filter>
 <filter id="grain" x="0" y="0" width="100%" height="100%">
   <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="n"/>
   <feColorMatrix type="saturate" values="0" in="n" result="g"/>
   <feComponentTransfer in="g" result="g2"><feFuncA type="table" tableValues="0 0.10"/></feComponentTransfer>
   <feComposite in="g2" in2="SourceGraphic" operator="in" result="g3"/>
   <feBlend in="SourceGraphic" in2="g3" mode="multiply"/>
 </filter>
 <filter id="grass"><feTurbulence type="fractalNoise" baseFrequency="0.035 0.05" numOctaves="4" seed="9"/>
   <feColorMatrix values="0 0 0 0 0.33  0 0 0 0 0.55  0 0 0 0 0.30  0 0 0 0.9 -0.15"/></filter>
 <linearGradient id="walnut" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a5a38"/><stop offset="1" stop-color="#5f3a23"/></linearGradient>
 <linearGradient id="oakTop" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e7cfa6"/><stop offset="1" stop-color="#cfae80"/></linearGradient>
 <linearGradient id="white" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#eceef0"/></linearGradient>
 <linearGradient id="steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e3e7ea"/><stop offset=".5" stop-color="#b9c0c6"/><stop offset="1" stop-color="#dde2e6"/></linearGradient>
 <linearGradient id="screen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b3e57"/><stop offset="1" stop-color="#111821"/></linearGradient>
 <linearGradient id="glass" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#d6eef8"/><stop offset=".5" stop-color="#f4fbff"/><stop offset="1" stop-color="#cde7f3"/></linearGradient>
 <radialGradient id="leaf" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#8cc66d"/><stop offset=".6" stop-color="#4f9147"/><stop offset="1" stop-color="#2f6630"/></radialGradient>
 <radialGradient id="leaf2" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#a5d17d"/><stop offset=".7" stop-color="#5fa34f"/><stop offset="1" stop-color="#3a7436"/></radialGradient>
 <radialGradient id="seat" cx=".45" cy=".4" r=".75"><stop offset="0" stop-color="#5d656e"/><stop offset="1" stop-color="#363c43"/></radialGradient>
 <radialGradient id="seatLeather" cx=".45" cy=".4" r=".75"><stop offset="0" stop-color="#4a4e54"/><stop offset="1" stop-color="#1f2226"/></radialGradient>
 <radialGradient id="seatMustard" cx=".45" cy=".4" r=".75"><stop offset="0" stop-color="#f0c27a"/><stop offset="1" stop-color="#c98c3b"/></radialGradient>
 <radialGradient id="seatTeal" cx=".45" cy=".4" r=".75"><stop offset="0" stop-color="#5f9ea0"/><stop offset="1" stop-color="#2f6b70"/></radialGradient>
 <radialGradient id="seatBlue" cx=".45" cy=".4" r=".75"><stop offset="0" stop-color="#6f86a8"/><stop offset="1" stop-color="#3c5170"/></radialGradient>
'''
# floor patterns ---------------------------------------------------
def oak_pattern(pid, tones, seam, pw=168, ph=18, rows=8):
    s = f'<pattern id="{pid}" width="{pw*2}" height="{ph*rows}" patternUnits="userSpaceOnUse">'
    for r in range(rows):
        off = random.choice([0, pw//2, pw//3, 2*pw//3])
        x = -off
        while x < pw*2:
            L = random.choice([pw, pw, int(pw*0.75), int(pw*1.25)])
            c = random.choice(tones)
            s += f'<rect x="{x}" y="{r*ph}" width="{L}" height="{ph}" fill="{c}"/>'
            s += f'<rect x="{x}" y="{r*ph}" width="1.2" height="{ph}" fill="{seam}" opacity=".7"/>'
            for g in range(2):
                gy = r*ph + random.uniform(4, ph-4)
                s += f'<path d="M{x+6} {gy:.1f} q{L/3:.0f} {random.uniform(-2,2):.1f} {L-12} {random.uniform(-1.5,1.5):.1f}" stroke="{seam}" stroke-width=".6" fill="none" opacity=".35"/>'
            x += L
        s += f'<rect x="0" y="{r*ph}" width="{pw*2}" height="1" fill="{seam}" opacity=".55"/>'
    return s + '</pattern>'
defs += oak_pattern('oak', ['#dcbf93', '#d6b789', '#e2c69c', '#cfae80', '#d9bb8e'], '#a9875d')
defs += oak_pattern('oakDark', ['#b08158', '#a77a52', '#b8895f', '#9f7149'], '#7c5636', pw=150, ph=16)
def carpet_tiles(pid, a, b, size=40):
    return (f'<pattern id="{pid}" width="{size*2}" height="{size*2}" patternUnits="userSpaceOnUse">'
            f'<rect width="{size*2}" height="{size*2}" fill="{a}"/>'
            f'<rect width="{size}" height="{size}" fill="{b}"/><rect x="{size}" y="{size}" width="{size}" height="{size}" fill="{b}"/>'
            + ''.join(f'<line x1="{0}" y1="{i}" x2="{size}" y2="{i}" stroke="#000" stroke-opacity=".035"/>' for i in range(3, size, 4))
            + ''.join(f'<line x1="{size+i}" y1="{size}" x2="{size+i}" y2="{size*2}" stroke="#000" stroke-opacity=".035"/>' for i in range(3, size, 4))
            + ''.join(f'<line x1="{size+i}" y1="0" x2="{size+i}" y2="{size}" stroke="#000" stroke-opacity=".03"/>' for i in range(3, size, 4))
            + ''.join(f'<line x1="0" y1="{size+i}" x2="{size}" y2="{size+i}" stroke="#000" stroke-opacity=".03"/>' for i in range(3, size, 4))
            + '</pattern>')
defs += carpet_tiles('carpetWork', '#cbd0d6', '#c6cbd2')
defs += carpet_tiles('carpetMeet', '#d3d8df', '#ced4dc', 36)
defs += carpet_tiles('carpetHall', '#46566b', '#425166', 44)
# terrazzo
t = '<pattern id="terrazzo" width="160" height="160" patternUnits="userSpaceOnUse"><rect width="160" height="160" fill="#f0ece6"/>'
for _ in range(70):
    x, y = random.uniform(0, 160), random.uniform(0, 160); r = random.uniform(1.2, 3.6)
    c = random.choice(['#d9cfc3', '#c9b8a6', '#e3d9cc', '#bfc6c9', '#d8a98a', '#a9b3b8'])
    pts = ' '.join(f'{x+r*math.cos(a)*random.uniform(.6,1.2):.1f},{y+r*math.sin(a)*random.uniform(.6,1.2):.1f}' for a in [k*math.pi/3 for k in range(6)])
    t += f'<polygon points="{pts}" fill="{c}"/>'
defs += t + '</pattern>'
defs += ('<pattern id="concrete" width="240" height="120" patternUnits="userSpaceOnUse"><rect width="240" height="120" fill="#ebe8e3"/>'
         '<rect x="0" y="0" width="240" height="1" fill="#d8d3cb"/><rect x="0" y="0" width="1" height="120" fill="#d8d3cb"/></pattern>')
defs += '</defs>'
add(defs)

# ---------------------------------------------------------------- helpers
def rect(x, y, w, h, fill, rx=0, extra=''):
    return f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" fill="{fill}" {extra}/>'
def g(content, x=0, y=0, rot=0, extra=''):
    return f'<g transform="translate({x:.1f} {y:.1f}) rotate({rot})" {extra}>{content}</g>'

def chair(x, y, rot=0, seat='seat', back='#2a2f35', size=1.0):
    # facing "down" at rot=0 (backrest on top)
    s = size
    c = (f'<rect x="{-15*s}" y="{-14*s}" width="{30*s}" height="{8*s}" rx="{4*s}" fill="{back}"/>'
         f'<rect x="{-13*s}" y="{-9*s}" width="{26*s}" height="{24*s}" rx="{8*s}" fill="url(#{seat})"/>'
         f'<rect x="{-16.5*s}" y="{-6*s}" width="{4*s}" height="{17*s}" rx="{2*s}" fill="{back}"/>'
         f'<rect x="{12.5*s}" y="{-6*s}" width="{4*s}" height="{17*s}" rx="{2*s}" fill="{back}"/>')
    return g(c, x, y, rot, 'filter="url(#shs)"')

def stool(x, y, fill='url(#seatMustard)'):
    return f'<g filter="url(#shs)"><circle cx="{x}" cy="{y}" r="12" fill="#2b2f34"/><circle cx="{x}" cy="{y}" r="10" fill="{fill}"/></g>'

def plant(x, y, r=20, kind=0):
    s = f'<g filter="url(#sh)"><circle cx="{x}" cy="{y}" r="{r*0.72:.1f}" fill="#d9d2c7" stroke="#b9afa1" stroke-width="1.5"/>'
    n = 9
    for k in range(n):
        a = k * 2 * math.pi / n + random.uniform(-.2, .2)
        lx, ly = x + math.cos(a) * r * 0.55, y + math.sin(a) * r * 0.55
        s += f'<ellipse cx="{lx:.1f}" cy="{ly:.1f}" rx="{r*0.5:.1f}" ry="{r*0.26:.1f}" transform="rotate({math.degrees(a):.0f} {lx:.1f} {ly:.1f})" fill="url(#{"leaf" if k%2 else "leaf2"})"/>'
    s += f'<circle cx="{x}" cy="{y}" r="{r*0.35:.1f}" fill="url(#leaf2)"/></g>'
    return s

def monitor(x, y, w=44, rot=0):
    c = (rect(-w/2, -3, w, 5, '#1c2128', 2) + rect(-w/2 + 2, -2, w - 4, 2, '#3b4756', 1)
         + rect(-5, 2, 10, 5, '#6b737c', 1))
    return g(c, x, y, rot)

def keyboard(x, y, rot=0):
    c = rect(-15, -4, 30, 8, '#eef0f2', 2, 'stroke="#c9cdd2" stroke-width=".8"') + ''.join(
        rect(-13 + i * 3.4, -2.5, 2.4, 1.6, '#c9ced4') + rect(-13 + i * 3.4, .5, 2.4, 1.6, '#c9ced4') for i in range(8))
    c += f'<ellipse cx="22" cy="0" rx="3" ry="4.5" fill="#eef0f2" stroke="#c9cdd2" stroke-width=".8"/>'
    return g(c, x, y, rot)

def mug(x, y): return f'<circle cx="{x}" cy="{y}" r="3.6" fill="#fff" stroke="#b9bfc5" stroke-width="1"/><circle cx="{x}" cy="{y}" r="2.2" fill="#6b4a33"/>'

def workdesk(x, y, rot=0, w=96, d=52, top='url(#white)'):
    # desk with user side at +y (chair below at rot=0), monitor at far edge
    c = rect(-w/2, -d/2, w, d, top, 3, 'stroke="#cfd3d8" stroke-width="1"')
    c += monitor(0, -d/2 + 8, 46)
    c += keyboard(-4, 8)
    c += mug(w/2 - 12, -6) if random.random() < .6 else ''
    if random.random() < .35:
        c += f'<circle cx="{-w/2+12}" cy="{-d/2+12}" r="6" fill="url(#leaf2)"/>'
    c = f'<g filter="url(#shs)">{c}</g>' + chair(0, d/2 + 16, 180)
    return g(c, x, y, rot)

def table_rect(x, y, w, h, fill='url(#walnut)', rx=10, edge='#4b2e1c'):
    s = f'<g filter="url(#sh)">' + rect(x, y, w, h, fill, rx, f'stroke="{edge}" stroke-width="1.5"')
    for k in range(5):
        gy = y + h * (k + 1) / 6
        s += f'<path d="M{x+12} {gy:.1f} q{w/3:.0f} {random.uniform(-3,3):.1f} {w-24} {random.uniform(-2,2):.1f}" stroke="#000" stroke-opacity=".08" fill="none"/>'
    return s + '</g>'

def table_round(x, y, r, fill='url(#oakTop)', edge='#a98458'):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{edge}" stroke-width="1.5" filter="url(#sh)"/>'

def tv_wall(x, y, w, vertical=False):
    if vertical:
        return f'<g filter="url(#shs)">{rect(x, y, 7, w, "url(#screen)", 2)}{rect(x+1.5, y+4, 2, w-8, "#5a7699", 1, "opacity=\".5\"")}</g>'
    return f'<g filter="url(#shs)">{rect(x, y, w, 7, "url(#screen)", 2)}{rect(x+4, y+1.5, w-8, 2, "#5a7699", 1, "opacity=\".5\"")}</g>'

def rug(x, y, w, h, base='#e8e1d6', border='#cbbfae', inner=None, rx=4):
    s = rect(x, y, w, h, base, rx, f'stroke="{border}" stroke-width="5"')
    s += rect(x + 12, y + 12, w - 24, h - 24, 'none', 2, f'stroke="{inner or border}" stroke-width="1.5" opacity=".8"')
    return s

def sofa(x, y, w, d=48, rot=0, color='#5c6c7e', light='#73859a', seats=2):
    c = rect(-w/2, -d/2, w, d, color, 8)
    c += rect(-w/2, -d/2, w, 13, color, 7, 'filter="url(#shs)"')
    c += rect(-w/2, -d/2, 11, d, color, 6) + rect(w/2 - 11, -d/2, 11, d, color, 6)
    cw = (w - 26) / seats
    for k in range(seats):
        c += rect(-w/2 + 13 + k * cw + 1, -d/2 + 14, cw - 2, d - 18, light, 5)
        c += rect(-w/2 + 13 + k * cw + 4, -d/2 + 16, cw - 8, 4, '#ffffff', 2, 'opacity=".12"')
    return g(c, x, y, rot, 'filter="url(#sh)"')

def armchair(x, y, rot=0, color='#c9894a', light='#dca066'):
    c = rect(-20, -20, 40, 40, color, 9) + rect(-14, -8, 28, 24, light, 6)
    return g(c, x, y, rot, 'filter="url(#sh)"')

def bookshelf(x, y, w, d=22, vertical=False):
    cols = ['#c0533f', '#3f6e9e', '#e2b04a', '#5f8f5a', '#8a6db1', '#d9d4c8', '#2f3e4f', '#b86e3d']
    s = rect(x, y, w if not vertical else d, d if not vertical else w, '#8a6a4b', 2, 'filter="url(#shs)"')
    pos = 3
    while pos < w - 6:
        bw = random.uniform(4, 9); c = random.choice(cols)
        if vertical: s += rect(x + 3, y + pos, d - 6, bw - 1, c, 1)
        else: s += rect(x + pos, y + 3, bw - 1, d - 6, c, 1)
        pos += bw + (random.random() < .1) * 6
    return s

def credenza(x, y, w, h):
    s = rect(x, y, w, h, 'url(#walnut)', 3, 'filter="url(#shs)" stroke="#4b2e1c" stroke-width="1"')
    return s

def lamp(x, y): return f'<circle cx="{x}" cy="{y}" r="7" fill="#f5efe2" stroke="#cfc4ad" stroke-width="1.2" filter="url(#shs)"/><circle cx="{x}" cy="{y}" r="2" fill="#c8b98f"/>'

# ---------------------------------------------------------------- site
add(f'<rect width="{W}" height="{H}" fill="#93c286"/>')
add(f'<rect width="{W}" height="{H}" filter="url(#grass)" opacity=".55"/>')
# entrance paths
add(rect(0, 520, 64, 56, '#d9d3c7') + rect(2556, 520, 76, 56, '#d9d3c7'))
for (tx, ty, tr) in [(22, 300, 26), (30, 900, 30), (2600, 260, 28), (2598, 1100, 26), (900, 30, 22), (1700, 1352, 24)]:
    add(plant(tx, ty, tr))

BX0, BY0, BX1, BY1 = 60, 70, 2556, 1320
IX0, IY0, IX1, IY1 = 84, 94, 2532, 1296
CW0, CW1 = 430, 442      # corridor top wall
CB0, CB1 = 654, 666      # corridor bottom wall

# ---------------------------------------------------------------- floors
def floor(x0, x1, y0, y1, fill, grain=True):
    add(rect(x0, y0, x1 - x0, y1 - y0, fill, 0, 'filter="url(#grain)"' if grain else ''))
TOP = [('OFFICE1', 84, 384, 'url(#oak)'), ('OFFICE2', 396, 676, 'url(#oak)'), ('OFFICE', 688, 948, 'url(#oak)'),
       ('CONF', 960, 1520, 'url(#oakDark)'), ('M1', 1532, 1832, 'url(#carpetMeet)'),
       ('M2', 1844, 2144, 'url(#carpetMeet)'), ('M3', 2156, 2532, 'url(#carpetMeet)')]
for _, a, b, f in TOP: floor(a, b, IY0, CW0, f)
floor(IX0, IX1, CW0, CB1, 'url(#concrete)')
BOT = [('WORK', 84, 1084, 'url(#carpetWork)'), ('CAFE', 1096, 1696, 'url(#terrazzo)'), ('HALL', 1708, 2532, 'url(#carpetHall)')]
for _, a, b, f in BOT: floor(a, b, CB1, IY1, f)

# ambient occlusion along walls
def ao(x, y, w, h, d):
    gid = f'ao{len(out)}'
    vec = {'down': ('0', '0', '0', '1'), 'up': ('0', '1', '0', '0'), 'right': ('0', '0', '1', '0'), 'left': ('1', '0', '0', '0')}[d]
    add(f'<linearGradient id="{gid}" x1="{vec[0]}" y1="{vec[1]}" x2="{vec[2]}" y2="{vec[3]}"><stop offset="0" stop-color="#000" stop-opacity=".16"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>')
    add(rect(x, y, w, h, f'url(#{gid})'))
ao(IX0, IY0, IX1 - IX0, 18, 'down'); ao(IX0, CW1, IX1 - IX0, 14, 'down'); ao(IX0, CB1, IX1 - IX0, 16, 'down')
ao(IX0, IY0, 14, IY1 - IY0, 'right')

# ---------------------------------------------------------------- furniture: top row
# Office 1 --------------------------------------------------------------
a, b = 84, 384
add(rug(118, 150, 236, 170, '#e9e3d8', '#c8bba6'))
add(credenza(100, 104, 150, 26)); add(lamp(118, 117)); add(f'<g filter="url(#shs)">{rect(196, 108, 34, 18, "#f2efe8", 2)}</g>')
add(plant(358, 122, 22))
add(chair(234, 150, 0, 'seatLeather', '#1c1f22', 1.15))
add(table_rect(164, 166, 140, 62, 'url(#walnut)', 6))
add(monitor(234, 174, 56)); add(keyboard(232, 200)); add(mug(290, 186)); add(lamp(180, 182))
add(chair(205, 252, 180, 'seatTeal', '#24474b')); add(chair(263, 252, 180, 'seatTeal', '#24474b'))
add(sofa(112, 362, 110, 46, 270, '#7d6a58', '#977f6a'))
add(f'<g filter="url(#sh)"><rect x="150" y="340" width="44" height="44" rx="22" fill="url(#oakTop)" stroke="#a98458"/></g>')
add(plant(108, 408, 16))
# Office 2 ---------------------------------------------------------------
a, b = 396, 676
add(rug(426, 150, 220, 150, '#e6e9ec', '#c3c9cf'))
add(bookshelf(412, 102, 130)); add(plant(650, 122, 20))
add(chair(536, 148, 0, 'seatLeather', '#1c1f22', 1.1))
add(table_rect(472, 164, 128, 58, 'url(#walnut)', 6))
add(monitor(536, 172, 52)); add(keyboard(534, 196)); add(mug(586, 182))
add(chair(510, 244, 180, 'seatBlue', '#2b3a52')); add(chair(562, 244, 180, 'seatBlue', '#2b3a52'))
add(table_round(470, 362, 26)); add(chair(470, 323, 0, 'seatMustard', '#8a5d24'))
add(chair(431, 362, 270, 'seatMustard', '#8a5d24')); add(chair(509, 362, 90, 'seatMustard', '#8a5d24'))
# Office 3 ----------------------------------------------------------------
a, b = 688, 948
add(rug(712, 150, 200, 140, '#ece6dc', '#cbbfae'))
add(bookshelf(924, 120, 150, 20, vertical=True)); add(plant(712, 122, 18))
add(chair(812, 146, 0, 'seatLeather', '#1c1f22', 1.05))
add(table_rect(752, 162, 120, 56, 'url(#oakTop)', 6, '#a98458'))
add(monitor(812, 170, 50)); add(keyboard(810, 194)); add(lamp(762, 172))
add(chair(788, 238, 180)); add(chair(836, 238, 180))
add(plant(712, 404, 16))
# Conference room ---------------------------------------------------------
a, b = 960, 1520
cx, cy = (a + b) / 2 + 10, 262
add(rug(cx - 230, cy - 112, 460, 224, '#3e4651', '#2d343d', '#59626e'))
for k in range(7):
    px = cx - 132 + k * 44
    add(chair(px, cy - 66, 0, 'seatLeather', '#1a1d20'))
    add(chair(px, cy + 66, 180, 'seatLeather', '#1a1d20'))
add(table_rect(cx - 170, cy - 46, 340, 92, 'url(#walnut)', 46))
for k in range(7):
    px = cx - 132 + k * 44
    add(rect(px - 9, cy - 38, 18, 12, '#f4f1ea', 1, 'opacity=".9"'))
    add(rect(px - 9, cy + 26, 18, 12, '#f4f1ea', 1, 'opacity=".9"'))
add(f'<g filter="url(#shs)"><rect x="{cx-20}" y="{cy-9}" width="40" height="18" rx="9" fill="#2b2f34"/><circle cx="{cx}" cy="{cy}" r="5" fill="#8a929b"/></g>')
add(tv_wall(966, cy - 70, 140, vertical=True))
add(credenza(1486, cy - 80, 26, 160)); add(plant(1499, 128, 18)); add(plant(988, 128, 18)); add(plant(988, 400, 18))
# Meeting rooms 1 & 2 (6 seats) -------------------------------------------
for (a, b) in [(1532, 1832), (1844, 2144)]:
    cx = (a + b) / 2 + 12
    for k in range(3):
        px = cx - 52 + k * 52
        add(chair(px, cy - 58, 0)); add(chair(px, cy + 58, 180))
    add(table_rect(cx - 92, cy - 38, 184, 76, 'url(#white)', 10, '#cfd3d8'))
    add(f'<g filter="url(#shs)"><circle cx="{cx}" cy="{cy}" r="9" fill="#2b2f34"/><circle cx="{cx}" cy="{cy}" r="4" fill="#8a929b"/></g>')
    add(tv_wall(a + 6, cy - 55, 110, vertical=True))
    add(plant(b - 26, 124, 18)); add(plant(a + 32, 402, 16))
# Meeting room 3 (8 seats) --------------------------------------------------
a, b = 2156, 2532
cx = (a + b) / 2 + 14
for k in range(4):
    px = cx - 81 + k * 54
    add(chair(px, cy - 60, 0)); add(chair(px, cy + 60, 180))
add(table_rect(cx - 122, cy - 40, 244, 80, 'url(#white)', 10, '#cfd3d8'))
add(f'<g filter="url(#shs)"><circle cx="{cx}" cy="{cy}" r="9" fill="#2b2f34"/><circle cx="{cx}" cy="{cy}" r="4" fill="#8a929b"/></g>')
add(tv_wall(a + 6, cy - 65, 130, vertical=True))
add(plant(b - 26, 124, 20)); add(plant(a + 32, 402, 18)); add(bookshelf(2230, 102, 150))

# ---------------------------------------------------------------- corridor
# reception
add(rug(96, 494, 36, 104, '#5a6470', '#465059', '#6b7681', 3))
add(rect(168, 498, 214, 38, '#e3ded5', 4)); add(rect(172, 502, 206, 30, 'none', 3, 'stroke="#cfc8bc" stroke-width="1.2"'))
add('<text x="275" y="523" text-anchor="middle" font-family="Inter Display" font-weight="800" font-size="17" letter-spacing="5" fill="#8d8476">OFFICE VIEW</text>')
add(f'<path d="M160 582 h130 a12 12 0 0 1 12 12 v10 a8 8 0 0 1 -8 8 h-134 a8 8 0 0 1 -8 -8 v-14 a8 8 0 0 1 8 -8 z" fill="url(#white)" stroke="#cfd3d8" stroke-width="1.5" filter="url(#sh)"/>')
add(rect(156, 582, 146, 6, 'url(#oakTop)', 3))
add(monitor(226, 594, 40)); add(chair(226, 630, 180, 'seatLeather', '#1c1f22')); add(plant(282, 598, 9))
add(armchair(120, 470, 0, '#c9894a', '#dca066')); add(armchair(168, 470, 0, '#c9894a', '#dca066'))
add(plant(370, 470, 18))
# planters & benches along the corridor
for px in [700, 1180, 1660, 2140]:
    add(plant(px, 640, 15))
add(plant(2512, 470, 18)); add(plant(2512, 636, 18))

# ---------------------------------------------------------------- bottom row
# Team workspace -----------------------------------------------------------
def cluster(x, y, n=3, dw=96, dd=52):
    s = ''
    add(rect(x - 4, y + dd - 3, n * dw + 8, 6, '#8e9aa6', 2, 'filter="url(#shs)"'))  # acoustic divider
    for k in range(n):
        add(workdesk(x + dw / 2 + k * dw, y + dd / 2 + 0.5, 180, dw - 4, dd))
        add(workdesk(x + dw / 2 + k * dw, y + dd + 3 + dd / 2, 0, dw - 4, dd))
for (x, y) in [(132, 748), (512, 748), (132, 1040), (512, 1040)]:
    cluster(x, y)
# neighbourhood signs on the floor (subtle)
# phone pods
def pod(x, y, w=110, h=110):
    s = rect(x, y, w, h, '#3f4a55', 10, 'filter="url(#sh)"')
    s += rect(x + 6, y + 6, w - 12, h - 12, '#e9e4da', 6)
    s += rect(x + 6, y + h - 9, w - 12, 5, 'url(#glass)', 2, 'stroke="#9fc3d3" stroke-width="1"')
    s += rect(x + 14, y + 14, w - 28, 22, 'url(#oakTop)', 3)
    s += monitor(x + w / 2, y + 22, 36)
    s += chair(x + w / 2, y + 62, 180, 'seatTeal', '#24474b')
    return s
add(pod(900, 700)); add(pod(900, 830))
add(f'<text x="955" y="824" text-anchor="middle" font-family="Inter" font-weight="600" font-size="10" fill="#4b5560" letter-spacing="1">PHONE BOOTHS</text>')
# collab table
add(table_round(960, 1080, 40, 'url(#white)', '#cfd3d8'))
for ang in range(0, 360, 72):
    r = 62; add(chair(960 + r * math.sin(math.radians(ang)), 1080 - r * math.cos(math.radians(ang)), ang, 'seatMustard', '#8a5d24'))
add(rect(1040, 1180, 34, 90, '#eceef0', 4, 'filter="url(#shs)" stroke="#c9cdd2"'))  # printer / storage
add(rect(1046, 1190, 22, 14, '#3b4148', 2))
add(bookshelf(100, 1270, 300, 18)); add(bookshelf(500, 1270, 300, 18))
for (px, py) in [(108, 700), (468, 960), (468, 700), (108, 1240), (848, 1240)]:
    add(plant(px, py, 18))

# Café ----------------------------------------------------------------------
add(rect(1100, 740, 52, 380, '#f7f6f3', 4, 'filter="url(#sh)" stroke="#d5d2cc"'))   # counter (quartz)
for k in range(6): add(f'<path d="M{1104+k*7} 744 q8 {80+k*20} -2 {370}" stroke="#d9d5ce" stroke-width=".8" fill="none"/>')
add(rect(1108, 800, 36, 52, 'url(#steel)', 8, 'stroke="#9aa3ab"')); add(f'<circle cx="1140" cy="826" r="3" fill="#7d868f"/>')  # sink
for yy in (900, 960):
    add(rect(1108, yy, 34, 40, '#2c3137', 4, 'filter="url(#shs)"')); add(rect(1112, yy + 4, 26, 10, '#454c55', 2)); add(f'<circle cx="1131" cy="{yy+28}" r="3" fill="#e05a47"/>')
add(rect(1100, 1130, 56, 64, 'url(#steel)', 4, 'filter="url(#sh)" stroke="#9aa3ab"')); add(rect(1150, 1140, 3, 44, '#8a939b', 1))  # fridge
add(rect(1112, 760, 28, 22, '#e6dccd', 3)); [add(f'<circle cx="{1118+i*8}" cy="771" r="3.5" fill="{c}"/>') for i, c in enumerate(['#e05a47', '#f2b84b', '#7cb35a'])]
# island + stools
add(rect(1236, 800, 200, 64, '#f7f6f3', 6, 'filter="url(#sh)" stroke="#d5d2cc"'))
add(rect(1236, 800, 200, 10, 'url(#oakTop)', 4))
for k in range(4): add(stool(1266 + k * 46, 888))
# cafe tables
for (tx, ty) in [(1590, 760), (1590, 920), (1300, 990)]:
    add(table_round(tx, ty, 30))
    for ang in (0, 90, 180, 270):
        add(chair(tx + 48 * math.sin(math.radians(ang)), ty - 48 * math.cos(math.radians(ang)), ang, 'seatMustard', '#8a5d24', .9))
# ping-pong
pp = '<g filter="url(#sh)">' + rect(1420, 1110, 190, 106, '#1f6f8b', 3) + rect(1424, 1114, 182, 98, 'none', 2, 'stroke="#fff" stroke-width="2"')
pp += rect(1514, 1108, 3, 110, '#e9ecef') + rect(1424, 1162, 182, 1.5, '#fff') + '</g>'
add(pp); add(f'<circle cx="1452" cy="1236" r="5" fill="#d9573d"/><circle cx="1580" cy="1092" r="5" fill="#d9573d"/>')
add(plant(1120, 1260, 18)); add(plant(1672, 1262, 18)); add(plant(1672, 690, 16))

# Town hall -------------------------------------------------------------------
a, b = 1708, 2532
hx = (a + b) / 2
add(rect(hx - 230, 1200, 460, 84, 'url(#oakDark)', 6, 'filter="url(#sh)"'))
add(tv_wall(hx - 170, 1285, 340))
add(f'<g filter="url(#sh)">{rect(hx - 120, 1222, 36, 26, "#3b2a1e", 4)}</g>')
for side in (-1, 1):
    bx = hx + side * 40 + (0 if side > 0 else -264)
    for r_ in range(6):
        for c_ in range(6):
            add(chair(bx + 22 + c_ * 44, 740 + r_ * 66, 0, 'seatBlue', '#24344c', .95))
add(plant(a + 26, 800, 18)); add(plant(b - 26, 800, 18)); add(plant(a + 26, 1260, 20)); add(plant(b - 26, 1260, 20))
for sx in (a + 30, b - 70):
    add(sofa(sx + 20, 1130, 92, 44, 270 if sx < hx else 90, '#5c6c7e', '#73859a'))

# ---------------------------------------------------------------- walls
WALL = '#353b42'
def wall(x, y, w, h): add(rect(x, y, w, h, WALL))
# exterior
add(f'<rect x="{BX0}" y="{BY0}" width="{BX1-BX0}" height="{BY1-BY0}" fill="none" stroke="#262b30" stroke-width="24" transform="translate(0 0)" />'.replace('fill="none"', 'fill="none"'))
add(f'<rect x="{BX0+12}" y="{BY0+12}" width="{BX1-BX0-24}" height="{BY1-BY0-24}" fill="none" stroke="#262b30" stroke-width="0"/>')
# draw exterior as 4 bands so the stroke sits fully outside the interior
for (x, y, w, h) in [(BX0, BY0, BX1 - BX0, 24), (BX0, BY1 - 24, BX1 - BX0, 24), (BX0, BY0, 24, BY1 - BY0), (BX1 - 24, BY0, 24, BY1 - BY0)]:
    add(rect(x, y, w, h, '#2a2f35'))
# windows (glazing in the exterior wall)
def win_h(x0, x1, y):
    add(rect(x0, y + 8, x1 - x0, 8, 'url(#glass)', 1, 'stroke="#8fb5c7" stroke-width="1"'))
    for mx in range(int(x0), int(x1), 60): add(rect(mx, y + 7, 2, 10, '#2a2f35'))
def win_v(x, y0, y1):
    add(rect(x + 8, y0, 8, y1 - y0, 'url(#glass)', 1, 'stroke="#8fb5c7" stroke-width="1"'))
    for my in range(int(y0), int(y1), 60): add(rect(x + 7, my, 10, 2, '#2a2f35'))
for _, a, b, _f in TOP: win_h(a + 24, b - 24, BY0)
for _, a, b, _f in BOT: win_h(a + 24, b - 24, BY1 - 24)
win_v(BX0, 130, 400); win_v(BX0, 700, 1260); win_v(BX1 - 24, 130, 400); win_v(BX1 - 24, 700, 1260)
# entrances (glass double doors) on both ends
for ex in (BX0, BX1 - 24):
    add(rect(ex, 506, 24, 84, '#ebe8e3'))
    add(rect(ex + 9, 508, 6, 38, 'url(#glass)', 1, 'stroke="#8fb5c7"')); add(rect(ex + 9, 550, 6, 38, 'url(#glass)', 1, 'stroke="#8fb5c7"'))
# interior walls
for x in [384, 676, 948, 1520, 1832, 2144]: wall(x, IY0, 12, CW0 - IY0)
for x in [1084, 1696]: wall(x, CB1, 12, IY1 - CB1)
# corridor walls with door openings / glass fronts
def hwall_with_openings(y, openings, glass_spans=()):
    xs = [IX0] + [v for o in sorted(openings) for v in o] + [IX1]
    for i in range(0, len(xs), 2):
        x0, x1 = xs[i], xs[i + 1]
        if x1 <= x0: continue
        # split each solid segment into wall vs glass
        cur = x0
        for g0, g1 in glass_spans:
            if g1 <= cur or g0 >= x1: continue
            if g0 > cur: wall(cur, y, g0 - cur, 12)
            s0, s1 = max(g0, cur), min(g1, x1)
            add(rect(s0, y + 2, s1 - s0, 8, 'url(#glass)', 1, 'stroke="#8fb5c7" stroke-width="1"'))
            for mx in range(int(s0), int(s1), 70): add(rect(mx, y, 3, 12, '#2a2f35'))
            add(rect(s1 - 3, y, 3, 12, '#2a2f35'))
            cur = s1
        if cur < x1: wall(cur, y, x1 - cur, 12)
DOORS_TOP = [(300, 364), (592, 656), (864, 928), (1440, 1504), (1752, 1816), (2064, 2128), (2448, 2512)]
hwall_with_openings(CW0, DOORS_TOP, glass_spans=[(960, 1520), (1532, 1832), (1844, 2144), (2156, 2532)])
OPEN_BOT = [(400, 520), (700, 820), (1300, 1460), (1730, 1826), (2430, 2526)]
hwall_with_openings(CB0, OPEN_BOT)
# door leaves + swings
def door(x0, x1, y, inward_down):
    w = x1 - x0
    if inward_down:
        add(f'<path d="M{x0} {y+12} L{x0} {y+12+w} A{w} {w} 0 0 0 {x1} {y+12}" fill="#ffffff" fill-opacity=".18" stroke="#6c757d" stroke-width="1" stroke-dasharray="3 3"/>')
        add(rect(x0, y + 12, 4, w, '#7a5537'))
    else:
        add(f'<path d="M{x0} {y} L{x0} {y-w} A{w} {w} 0 0 1 {x1} {y}" fill="#ffffff" fill-opacity=".18" stroke="#6c757d" stroke-width="1" stroke-dasharray="3 3"/>')
        add(rect(x0, y - w, 4, w, '#7a5537'))
for d0, d1 in DOORS_TOP: door(d0, d1, CW0, False)
door(1730, 1826, CB0, True); door(2430, 2526, CB0, True)

# ---------------------------------------------------------------- signage
def plaque(x, y, title, sub=None, align='middle'):
    fw = 7.6
    w = max(len(title) * fw + 40, (len(sub) * 6.2 + 40) if sub else 0)
    h = 34 if sub else 24
    add(f'<g filter="url(#shs)"><rect x="{x - w/2:.1f}" y="{y - h/2:.1f}" width="{w:.1f}" height="{h}" rx="5" fill="#1f2429"/>'
        f'<rect x="{x - w/2 + 6:.1f}" y="{y - h/2 + 6:.1f}" width="3" height="{h-12}" rx="1.5" fill="#e8b04b"/></g>')
    ty = y + (-3 if sub else 4.5)
    add(f'<text x="{x+5:.1f}" y="{ty:.1f}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="12.5" letter-spacing="1.4" fill="#ffffff">{title}</text>')
    if sub: add(f'<text x="{x+5:.1f}" y="{y+11:.1f}" text-anchor="middle" font-family="Inter" font-weight="500" font-size="10" letter-spacing=".6" fill="#b9c2cb">{sub}</text>')
# top-row plaques: on the corridor face of the wall, beside each door
signs_top = [('OFFICE 1', 'Private'), ('OFFICE 2', 'Private'), ('OFFICE', None), ('CONFERENCE', '14 seats'),
             ('MEETING 1', '6 seats'), ('MEETING 2', '6 seats'), ('MEETING 3', '8 seats')]
for (d0, d1), (t_, s_) in zip(DOORS_TOP, signs_top):
    add(plaque(d0 - 70 if t_ not in ('MEETING 3',) else d0 - 72, CW1 + 22, t_, s_))
for (x, t_, s_) in [(345, 'TEAM SPACE', '24 desks'), (1380, 'CAFÉ', 'Kitchen &amp; games'), (2120, 'TOWN HALL', '72 seats')]:
    add(plaque(x, CB0 - 22, t_, s_))
svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">' + ''.join(o for o in out if o) + '</svg>'
open('base.svg', 'w').write(svg)
print(len(svg))
