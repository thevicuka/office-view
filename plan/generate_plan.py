"""Virtual office floor plan v4 — 3/4 angled (oblique) view.
Every horizontal wall shows its south face; furniture is extruded (top + front face).
Coordinates: floor footprint in px, origin top-left, canvas 2632x1378.
"""
import math, random
import os
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, 'generate_base.py')).read()
exec(src[:src.index('# ---------------------------------------------------------------- helpers')])  # defs + floor patterns
random.seed(11)
out_defs = out[:]            # defs from plan.py
out = []
def add(s): out.append(s)
add('''<defs><filter id="blur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="4"/></filter>
<linearGradient id="faceWarm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#efe9df"/><stop offset="1" stop-color="#ddd5c8"/></linearGradient>
<linearGradient id="faceCool" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8ecef"/><stop offset="1" stop-color="#d3d9de"/></linearGradient>
<linearGradient id="faceDark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4e5a69"/><stop offset="1" stop-color="#3b4553"/></linearGradient>
<linearGradient id="faceOak" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9a678"/><stop offset="1" stop-color="#a98457"/></linearGradient>
<linearGradient id="faceExt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9d4cb"/><stop offset="1" stop-color="#bfb8ad"/></linearGradient>
<linearGradient id="win" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#bfe3f5"/><stop offset=".45" stop-color="#e9f7fd"/><stop offset=".5" stop-color="#cdeaf7"/><stop offset="1" stop-color="#a9d3ea"/></linearGradient>
<linearGradient id="glassFace" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfe9f5" stop-opacity=".75"/><stop offset="1" stop-color="#b6d9ea" stop-opacity=".55"/></linearGradient>
<linearGradient id="screenFace" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d6fa8"/><stop offset=".6" stop-color="#22436b"/><stop offset="1" stop-color="#152a45"/></linearGradient>
</defs>''')

def R(x, y, w, h, fill, rx=0, extra=''):
    return f'<rect x="{x:.1f}" y="{y:.1f}" width="{max(w,0):.1f}" height="{max(h,0):.1f}" rx="{rx}" fill="{fill}" {extra}/>'
def shade(hexc, f):
    hexc = hexc.lstrip('#'); r, g_, b = (int(hexc[i:i+2], 16) for i in (0, 2, 4))
    return '#%02x%02x%02x' % tuple(max(0, min(255, int(c * f))) for c in (r, g_, b))

SH, OBJ = [], []            # shadow layer, sortable objects
def shadow(x, y, w, d, z, rx=4):
    SH.append(R(x + 3 + z * .25, y + 4, w + z * .2, d, '#1a1e23', rx, 'opacity=".22"'))

def box(x, y, w, d, z, top, front=None, z0=0, rx=3, stroke=None, top_extra='', front_extra='', cast=True):
    """axis-aligned block: footprint (x,y,w,d), height z, raised by z0"""
    front = front or shade(top, .78) if top.startswith('#') else (front or '#888')
    if cast and z0 == 0: shadow(x, y, w, d, z, rx)
    st = f'stroke="{stroke}" stroke-width="1"' if stroke else ''
    s = R(x, y + d - z0 - z, w, z, front, rx, st)                 # front face
    s += R(x, y - z0 - z, w, d, top, rx, st)                      # top
    s += top_extra.format(x=x, y=y - z0 - z, w=w, d=d)
    s += front_extra.format(x=x, y=y + d - z0 - z, w=w, z=z)
    return s

def cyl(cx, cy, r, z, top, side, z0=0, cast=True, ry=None):
    ry = ry or r
    if cast and z0 == 0: SH.append(f'<ellipse cx="{cx+4+z*.25:.1f}" cy="{cy+4:.1f}" rx="{r+2}" ry="{ry}" fill="#1a1e23" opacity=".22"/>')
    return (f'<ellipse cx="{cx}" cy="{cy - z0:.1f}" rx="{r}" ry="{ry}" fill="{side}"/>' + R(cx - r, cy - z0 - z, 2 * r, z, side)
            + f'<ellipse cx="{cx}" cy="{cy - z0 - z:.1f}" rx="{r}" ry="{ry}" fill="{top}"/>')

def put(key, svg): OBJ.append((key, svg))

# ---------------- furniture ----------------
CH = {'char': ('#6a737d', '#454c55'), 'leather': ('#4d5258', '#2c3035'), 'teal': ('#4f9196', '#2f6266'),
      'blue': ('#6d84a6', '#3e5272'), 'mustard': ('#e3ad5f', '#b07b33'), 'navy': ('#6f84a6', '#4a5d7d'),
      'terra': ('#d98a64', '#a85d3c')}
def chair(cx, cy, facing='up', c='char'):
    top, dark = CH[c]
    seat = box(cx - 14, cy - 11, 28, 22, 12, top, shade(top, .78), rx=7)
    bt, bf = shade(dark, 1.3), dark
    if facing == 'up':
        s = seat + box(cx - 14, cy + 6, 28, 6, 24, bt, bf, rx=3, cast=False); key = cy + 12
    elif facing == 'down':
        s = box(cx - 14, cy - 12, 28, 6, 24, bt, bf, rx=3, cast=False) + seat; key = cy + 11
    elif facing == 'right':
        s = box(cx - 16, cy - 11, 6, 22, 22, bt, bf, rx=3, cast=False) + seat; key = cy + 11
    else:
        s = seat + box(cx + 10, cy - 11, 6, 22, 22, bt, bf, rx=3, cast=False); key = cy + 11
    put(key, s)

def monitor_on(x, y, w, z0, facing_viewer=True):
    face = 'url(#screenFace)' if facing_viewer else '#2a3038'
    return box(x, y, w, 4, 22, '#1d2228', face, z0=z0, rx=1, cast=False) + R(x + w / 2 - 4, y + 4 - z0 - 2, 8, 4, '#59616b')

def keyboard_on(x, y, z0, mouse_dx=38): return R(x, y - z0, 30, 8, '#eef0f2', 2, 'stroke="#c5cad0" stroke-width=".8"') + f'<ellipse cx="{x+mouse_dx}" cy="{y-z0+4}" rx="3" ry="4" fill="#eef0f2" stroke="#c5cad0" stroke-width=".8"/>'

def owner_desk_items(cx, y, d, w, z0=24):
    """desk kit for an owner who sits behind the desk facing the viewer (desk top y..y+d): keyboard and mouse on the
    owner's edge, mouse on their right (the viewer's left), monitor nearer the visitors with its back to them"""
    my = y + d - 16; top = my - z0 - 22
    s = f'<ellipse cx="{cx}" cy="{top-3:.1f}" rx="{w/2-4:.1f}" ry="4" fill="#9cc3ff" opacity=".22"/>'  # screen light falling toward the owner
    s += keyboard_on(cx - 15, y + 8, z0, -8)
    s += monitor_on(cx - w / 2, my, w, z0, False)
    s += R(cx - 7, top + 10, 14, 9, '#353c45', 2)  # mount plate on the monitor's back
    return s

def desk(x, y, w=92, d=46, chair_side='south', top='#f6f6f4', front='#d9dde1', ch='char', items=True):
    z = 24
    s = box(x, y, w, d, z, top, front, rx=3, stroke='#cfd4d9')
    # one monitor per seat, facing that seat: back-to-back across a pod, the far one clear of the near one
    if chair_side == 'south':
        s += monitor_on(x + w / 2 - 22, y + 18, 44, z, True) + keyboard_on(x + w / 2 - 19, y + 26, z)
    else:  # seat on the far side facing the viewer: keyboard and mouse on their edge, the monitor's back toward us
        cx, my = x + w / 2, y + d - 8; top = my - z - 22
        s += f'<ellipse cx="{cx}" cy="{top-3:.1f}" rx="18" ry="4" fill="#9cc3ff" opacity=".22"/>'  # screen light toward the seat
        s += keyboard_on(cx - 15, y + 4, z, -8) + monitor_on(cx - 22, my, 44, z, False)
        s += R(cx - 7, top + 10, 14, 9, '#353c45', 2)  # mount plate on the monitor's back
    if items and random.random() < .5:
        s += f'<circle cx="{x+w-12}" cy="{y+14-z}" r="4" fill="#fff" stroke="#b9bfc5"/><circle cx="{x+w-12}" cy="{y+14-z}" r="2.4" fill="#6b4a33"/>'
    if items and random.random() < .35:
        s += cyl(x + 10, y + 12, 5, 8, '#e8e2d8', '#cfc6b8', z0=z, cast=False) + f'<circle cx="{x+10}" cy="{y+12-z-14}" r="8" fill="url(#leaf2)"/>'
    put(y + d, s)
    if chair_side == 'south': chair(x + w / 2, y + d + 16, 'up', ch)
    else: chair(x + w / 2, y - 16, 'down', ch)

def table(x, y, w, d, top='#8a5a38', front='#5f3a23', rx=10, z=24, key=None):
    s = box(x, y, w, d, z, top, front, rx=rx)
    for k in range(4):
        gy = y - z + d * (k + 1) / 5
        s += f'<path d="M{x+14} {gy:.1f} q{w/3:.0f} {random.uniform(-3,3):.1f} {w-28} {random.uniform(-2,2):.1f}" stroke="#000" stroke-opacity=".07" fill="none"/>'
    put(key or y + d, s)
    return y - z

def round_table(cx, cy, r=26, top='#dcc19a', side='#b08d62', chairs=4, c='mustard'):
    if chairs >= 1: chair(cx, cy - r - 16, 'down', c)
    if chairs >= 3: chair(cx - r - 18, cy, 'right', c); chair(cx + r + 18, cy, 'left', c)
    put(cy + r, cyl(cx, cy, r, 24, top, side))
    if chairs in (2, 4): chair(cx, cy + r + 16, 'up', c)

def plant(cx, cy, size=1.0, pot='#e9e3da', potside='#cfc6b8'):
    r = 11 * size
    s = cyl(cx, cy, r, 16 * size, shade(pot, .9), potside)
    fy = cy - 16 * size - 10 * size
    for k in range(9):
        a = k * 2 * math.pi / 9 + random.uniform(-.25, .25)
        lx, ly = cx + math.cos(a) * 12 * size, fy + math.sin(a) * 8 * size
        s += f'<ellipse cx="{lx:.1f}" cy="{ly:.1f}" rx="{11*size:.1f}" ry="{5.5*size:.1f}" transform="rotate({math.degrees(a):.0f} {lx:.1f} {ly:.1f})" fill="url(#{"leaf" if k%2 else "leaf2"})"/>'
    for k in range(5):
        a = random.uniform(0, 2 * math.pi)
        lx, ly = cx + math.cos(a) * 6 * size, fy - 8 * size + math.sin(a) * 4 * size
        s += f'<ellipse cx="{lx:.1f}" cy="{ly:.1f}" rx="{9*size:.1f}" ry="{4.5*size:.1f}" transform="rotate({math.degrees(a):.0f} {lx:.1f} {ly:.1f})" fill="url(#leaf2)"/>'
    put(cy + r, s)

def tall_plant(cx, cy):
    s = cyl(cx, cy, 13, 22, '#3a3f45', '#2b2f34')
    for lvl in range(4):
        fy = cy - 24 - lvl * 14
        for k in range(6):
            a = k * math.pi / 3 + lvl * .5
            lx, ly = cx + math.cos(a) * 10, fy + math.sin(a) * 5
            s += f'<ellipse cx="{lx:.1f}" cy="{ly:.1f}" rx="13" ry="5" transform="rotate({math.degrees(a):.0f} {lx:.1f} {ly:.1f})" fill="url(#{"leaf" if (k+lvl)%2 else "leaf2"})"/>'
    put(cy + 13, s)

def sofa(x, y, w, d, back='north', col='#5f7086', cush='#7a8ca3'):
    s = ''
    if back == 'north': s += box(x, y, w, 12, 32, shade(col, .95), shade(col, .75), rx=5)
    if back == 'west': s += box(x, y, 12, d, 30, shade(col, .95), shade(col, .75), rx=5)
    if back == 'east': s += box(x + w - 12, y, 12, d, 30, shade(col, .95), shade(col, .75), rx=5)
    s += box(x, y, w, d, 15, col, shade(col, .72), rx=6)
    # cushions
    if back in ('north', 'south'):
        n = max(2, int(w // 46)); cw = (w - 20) / n
        for k in range(n): s += R(x + 10 + k * cw + 1, y + (12 if back == 'north' else 4) - 15, cw - 2, d - 18, cush, 5)
        s += box(x, y, 10, d, 22, shade(col, .9), shade(col, .7), rx=4, cast=False) + box(x + w - 10, y, 10, d, 22, shade(col, .9), shade(col, .7), rx=4, cast=False)
    else:
        n = max(2, int(d // 46)); ch_ = (d - 20) / n
        for k in range(n): s += R(x + (14 if back == 'west' else 4), y + 10 + k * ch_ + 1 - 15, w - 18, ch_ - 2, cush, 5)
        s += box(x, y, w, 10, 22, shade(col, .9), shade(col, .7), rx=4, cast=False)
        s += box(x, y + d - 10, w, 10, 22, shade(col, .9), shade(col, .7), rx=4, cast=False)
    if back == 'south': s += box(x, y + d - 12, w, 12, 32, shade(col, .95), shade(col, .75), rx=5, cast=False)
    put(y + d, s)

def armchair(cx, cy, facing='up', col='#d0904f', cush='#e3a865'):
    s = box(cx - 20, cy - 18, 40, 36, 15, col, shade(col, .72), rx=8) + R(cx - 13, cy - 26, 26, 20, cush, 5)
    if facing == 'up': s += box(cx - 20, cy + 8, 40, 10, 30, shade(col, .95), shade(col, .75), rx=5, cast=False)
    else: s = box(cx - 20, cy - 18, 40, 10, 30, shade(col, .95), shade(col, .75), rx=5) + s
    put(cy + 18, s)

def shelf(x, y, w, d=16, z=78):
    cols = ['#c0533f', '#3f6e9e', '#e2b04a', '#5f8f5a', '#8a6db1', '#e8e2d6', '#2f3e4f', '#b86e3d']
    s = box(x, y, w, d, z, '#9a7a5a', '#7a5c40', rx=2)
    fy = y + d - z
    for row in range(3):
        ry = fy + 6 + row * (z - 10) / 3; rh = (z - 10) / 3 - 5
        s += R(x + 4, ry, w - 8, rh, '#4f3a28', 1)
        p = x + 6
        while p < x + w - 10:
            bw = random.uniform(3.5, 7); bh = rh * random.uniform(.7, .98)
            s += R(p, ry + rh - bh, bw - .8, bh, random.choice(cols), .5); p += bw + (random.random() < .08) * 8
    put(y + d, s)

def credenza(x, y, w, d=20, z=30):
    s = box(x, y, w, d, z, '#8a5a38', '#6a4329', rx=2)
    for k in range(1, 4): s += R(x + w * k / 4 - .5, y + d - z + 3, 1, z - 6, '#4b2e1c')
    put(y + d, s); return y - z

def lamp(cx, cy, z0):
    return (R(cx - 1, cy - z0 - 22, 2, 22, '#8a8f96') + f'<ellipse cx="{cx}" cy="{cy-z0-24}" rx="9" ry="6" fill="#f6efdd" stroke="#d6c9a8"/>')

def floor_label(cx, cy, text):
    w = min(len(text) * 7.1 + 24, 268)  # a pod is 276 px wide: long team names stay inside it
    add(f'<rect x="{cx-w/2:.1f}" y="{cy-10}" width="{w:.1f}" height="20" rx="10" fill="#ffffff" fill-opacity=".72"/>'
        f'<text x="{cx}" y="{cy+4.2}" text-anchor="middle" font-family="Inter" font-weight="600" font-size="12" fill="#5b6570">{text.replace("&", "&amp;")}</text>')

# ---------------- geometry ----------------
FACE = 60
IX0, IY0, IX1, IY1 = 84, 94, 2532, 1296
CW0, CW1, CB0, CB1 = 430, 442, 654, 666
TOP = [('OFFICE1', 84, 384, 'url(#oak)'), ('OFFICE2', 396, 676, 'url(#oak)'), ('OFFICE', 688, 948, 'url(#oak)'),
       ('CONF', 960, 1520, 'url(#oakDark)'), ('M1', 1532, 1832, 'url(#carpetMeet)'),
       ('M2', 1844, 2144, 'url(#carpetMeet)'), ('M3', 2156, 2532, 'url(#carpetMeet)')]
BOT = [('TEAM', 84, 1084, 'url(#carpetWork)'), ('CAFE', 1096, 1696, 'url(#terrazzo)'), ('HALL', 1708, 2532, 'url(#carpetHall)')]
DOORS_TOP = [(300, 364), (592, 656), (864, 928), (1440, 1504), (1600, 1664), (1900, 1964), (2220, 2284)]
OPEN_BOT = [(400, 520), (700, 820), (1590, 1690), (1730, 1826), (2430, 2526)]
VW_TOP = [384, 676, 948, 1520, 1832, 2144]; VW_BOT = [1084, 1696]

# ---------------- ground + floors ----------------
add(f'<rect width="2632" height="1378" fill="#93c286"/><rect width="2632" height="1378" filter="url(#grass)" opacity=".55"/>')
add(R(0, 520, 64, 60, '#d6cfc2') + R(2556, 520, 76, 60, '#d6cfc2'))
def floor(x0, x1, y0, y1, fill): add(R(x0, y0, x1 - x0, y1 - y0, fill, 0, 'filter="url(#grain)"'))
for _, a, b, f in TOP: floor(a, b, IY0, CW1, f)
floor(IX0, IX1, CW1, CB1, 'url(#concrete)')
for _, a, b, f in BOT: floor(a, b, CB1, IY1, f)

# rugs (flat)
def rug(x, y, w, h, base, border, inner=None):
    add(R(x, y, w, h, base, 4, f'stroke="{border}" stroke-width="5"') + R(x + 12, y + 12, w - 24, h - 24, 'none', 2, f'stroke="{inner or border}" stroke-width="1.5" opacity=".8"'))
rug(118, 206, 238, 150, '#e9e3d8', '#c8bba6'); rug(428, 206, 214, 130, '#e6e9ec', '#c3c9cf'); rug(722, 206, 196, 124, '#ece6dc', '#cbbfae')
rug(1018, 214, 464, 182, '#3e4651', '#2d343d', '#59626e')
rug(880, 760, 186, 150, '#e7dccb', '#cdbb9f')

# ---------------- wall faces (south faces, seen from the front) ----------------
def face(x0, x1, y, fill='url(#faceWarm)', skirting='#b9ae9e'):
    add(R(x0, y, x1 - x0, FACE, fill) + R(x0, y + FACE - 5, x1 - x0, 5, skirting) + R(x0, y, x1 - x0, 3, '#000', 0, 'opacity=".12"'))
def window(x, y, w, h=38):
    s = R(x - 3, y - 3, w + 6, h + 6, '#e9eef1', 3, 'stroke="#aeb7bf" stroke-width="1"') + R(x, y, w, h, 'url(#win)', 1)
    n = max(1, int(w // 48))
    for k in range(1, n + 1): s += R(x + w * k / (n + 1) - 1.5, y, 3, h, '#e9eef1')
    s += R(x - 4, y + h + 3, w + 8, 4, '#cfd5da', 1)
    add(s)
def art(x, y, w, h, kind=0):
    pal = [['#e8b04b', '#3f6e9e', '#e9e3d8'], ['#c0533f', '#2f3e4f', '#f1ece3'], ['#5f8f5a', '#e2b04a', '#efe9df']][kind % 3]
    s = R(x - 3, y - 3, w + 6, h + 6, '#3b2a1e', 2) + R(x, y, w, h, pal[2])
    s += f'<circle cx="{x+w*.38:.1f}" cy="{y+h*.45:.1f}" r="{min(w,h)*.24:.1f}" fill="{pal[0]}"/>' + R(x + w * .5, y + h * .35, w * .32, h * .45, pal[1], 2)
    add(s)
def tv(x, y, w, h=34):
    add(R(x - 2, y - 2, w + 4, h + 4, '#15191e', 3) + R(x, y, w, h, 'url(#screenFace)', 1)
        + R(x + 6, y + 6, w * .45, 4, '#ffffff', 2, 'opacity=".25"') + R(x + 6, y + 13, w * .3, 3, '#ffffff', 2, 'opacity=".18"'))
def whiteboard(x, y, w, h=34):
    s = R(x - 2, y - 2, w + 4, h + 4, '#aab2ba', 2) + R(x, y, w, h, '#fbfcfd', 1)
    for k in range(4): s += f'<path d="M{x+8} {y+8+k*6} q{w*.2:.0f} {random.uniform(-3,3):.1f} {w*random.uniform(.3,.6):.0f} {random.uniform(-2,2):.1f}" stroke="{random.choice(["#3f6e9e","#c0533f","#5f8f5a"])}" stroke-width="1.4" fill="none"/>'
    add(s + R(x + 4, y + h + 1, w - 8, 3, '#8f979f', 1))
def clock(cx, cy): add(f'<circle cx="{cx}" cy="{cy}" r="10" fill="#fff" stroke="#3b4148" stroke-width="2"/><path d="M{cx} {cy} v-6 M{cx} {cy} h5" stroke="#3b4148" stroke-width="1.6"/>')

# exterior north wall faces inside the top rooms (with big windows)
for name, a, b, f in TOP:
    face(a, b, IY0, 'url(#faceWarm)' if name in ('OFFICE1', 'OFFICE2', 'OFFICE') else ('url(#faceOak)' if name == 'CONF' else 'url(#faceCool)'))
for (a, b) in [(110, 250), (420, 560), (706, 800)]: window(a, IY0 + 10, b - a)
art(290, IY0 + 12, 50, 32, 0); art(590, IY0 + 12, 52, 32, 1); art(840, IY0 + 12, 70, 34, 2)
tv(1150, IY0 + 10, 220, 40); window(990, IY0 + 10, 120); window(1410, IY0 + 10, 90)
for (a, b) in [(1532, 1832), (1844, 2144)]:
    tv(a + 92, IY0 + 12, 126, 34); window(a + 20, IY0 + 10, 56); window(b - 64, IY0 + 10, 44)
tv(2156 + 118, IY0 + 12, 150, 36); window(2176, IY0 + 10, 80); window(2450, IY0 + 10, 62)

# corridor back face (south face of the corridor's north wall) with doors, glazing, logo
face(IX0, IX1, CW1, 'url(#faceWarm)')
# glass fronts for conference + meeting rooms
for (a, b) in [(960, 1520), (1532, 1832), (1844, 2144), (2156, 2532)]:
    add(R(a, CW1 + 4, b - a, FACE - 9, 'url(#glassFace)'))
    for mx in range(a, b, 70): add(R(mx, CW1, 3, FACE - 5, '#7b8a96'))
    add(R(b - 3, CW1, 3, FACE - 5, '#7b8a96'))
    add(R(a, CW1 + 22, b - a, 2, '#ffffff', 0, 'opacity=".5"'))
# doors (open doorways framed, showing the room floor behind)
ROOMFLOOR = {}
for (name, a, b, f), (d0, d1) in zip(TOP, DOORS_TOP):
    add(R(d0, CW1, d1 - d0, FACE - 2, f) + R(d0, CW1, d1 - d0, FACE - 2, '#000', 0, 'opacity=".18"'))
    add(R(d0 - 4, CW1, 4, FACE, '#6d5139') + R(d1, CW1, 4, FACE, '#6d5139') + R(d0 - 4, CW1, d1 - d0 + 8, 4, '#6d5139'))
    add(R(d1 - 6, CW1 + 4, 6, FACE - 6, '#8a6a4b', 1))   # open door leaf
clock(1180, CW1 + 28)

# bottom rooms' back faces (south face of corridor's south wall) with openings
for name, a, b, f in BOT:
    face(a, b, CB1, {'TEAM': 'url(#faceCool)', 'CAFE': 'url(#faceWarm)', 'HALL': 'url(#faceDark)'}[name],
         '#8e98a3' if name != 'HALL' else '#2b333e')
for (o0, o1) in OPEN_BOT:
    add(R(o0, CB1, o1 - o0, FACE, 'url(#concrete)') + R(o0, CB1, o1 - o0, FACE, '#000', 0, 'opacity=".12"'))
    add(R(o0 - 4, CB1, 4, FACE, '#4a525a') + R(o1, CB1, 4, FACE, '#4a525a') + R(o0 - 4, CB1, o1 - o0 + 8, 4, '#4a525a'))
whiteboard(130, CB1 + 12, 150); whiteboard(250 + 0, CB1 + 200, 0) if False else None; art(860, CB1 + 12, 60, 34, 2); clock(1040, CB1 + 28)
add(R(1180, CB1 + 6, 260, 26, '#f1ede6', 2, 'stroke="#d3cdc3"'))   # upper cabinets
for k in range(1, 5): add(R(1180 + k * 52, CB1 + 6, 1, 26, '#cfc8bc'))
tv(2000, CB1 + 8, 240, 42)

# ---------------- top row furniture ----------------
# Office 1
z = credenza(110, 158, 150); add_ = None
put(178.1, lamp(126, 166, 30) + R(196, 160 - 30, 34, 14, '#f2efe8', 2))
plant(360, 186, 1.1)
chair(234, 214, 'down', 'leather')
table(164, 232, 140, 60, '#8a5a38', '#5f3a23', 6)
put(292.1, owner_desk_items(234, 232, 60, 56) + lamp(180, 250, 24))
chair(206, 318, 'up', 'teal'); chair(262, 318, 'up', 'teal')
sofa(96, 330, 48, 96, 'west', '#7d6a58', '#977f6a')
put(392, cyl(176, 380, 18, 20, '#dcc19a', '#b08d62'))
plant(116, 412, .8)
# Office 2
shelf(414, 156, 130)
plant(650, 188, 1.0)
chair(536, 214, 'down', 'leather')
table(472, 232, 128, 56, '#8a5a38', '#5f3a23', 6)
put(288.1, owner_desk_items(536, 232, 56, 50))
chair(510, 312, 'up', 'blue'); chair(562, 312, 'up', 'blue')
round_table(470, 386, 22, chairs=3)
# Brainstorm room (moderators only): a rolling whiteboard, and two executive armchairs at a low round table
# facing it, in the team lounge's style
shelf(704, 156, 100)
plant(924, 188, .95)
def rolling_whiteboard(x, y, w, h=58, lift=14):
    s = ''.join(R(lx, y - lift, 4, lift + 4, '#8f979f', 1) for lx in (x + 10, x + w - 14))  # legs
    s += ''.join(R(lx - 7, y + 2, 18, 4, '#6b737b', 2) + f'<circle cx="{lx-4}" cy="{y+7}" r="2.4" fill="#3b4148"/><circle cx="{lx+8}" cy="{y+7}" r="2.4" fill="#3b4148"/>' for lx in (x + 10, x + w - 14))  # feet, castors
    s += box(x, y - 4, w, 4, h, '#aab2ba', '#aab2ba', z0=lift, rx=2, cast=False)  # frame
    bx, by = x + 4, y - lift - h + 4  # writing surface on the frame's front
    s += R(bx, by, w - 8, h - 10, '#fbfcfd', 1)
    for k, (c, wf) in enumerate([('#3f6e9e', .62), ('#c0533f', .45), ('#5f8f5a', .55), ('#3f6e9e', .35)]):
        s += f'<path d="M{bx+8} {by+9+k*9} q{(w-24)*wf/2:.0f} {(-1)**k*3} {(w-24)*wf:.0f} {(-1)**(k+1)*1.5}" stroke="{c}" stroke-width="1.6" fill="none" stroke-linecap="round"/>'
    s += f'<rect x="{bx+w-44}" y="{by+8}" width="26" height="18" rx="2" fill="none" stroke="#c0533f" stroke-width="1.4"/><path d="M{bx+w-48} {by+34} h18 m-5 -4 l5 4 l-5 4" stroke="#3b4148" stroke-width="1.4" fill="none"/>'
    s += R(x + 6, y - lift - 4, w - 12, 4, '#8f979f', 1) + R(x + 20, y - lift - 6, 10, 2.5, '#c0533f', 1) + R(x + 34, y - lift - 6, 10, 2.5, '#3f6e9e', 1)  # tray with markers
    shadow(x + 4, y + 2, w - 8, 6, 8, 3)
    put(y + 4, s)
rolling_whiteboard(758, 236, 120)
put(300, cyl(818, 290, 18, 18, '#dcc19a', '#b08d62'))  # low round table, knee high
armchair(784, 344, 'up', '#4f9196', '#69aab0'); armchair(852, 344, 'up', '#4f9196', '#69aab0')
for _ in range(8): random.uniform(0, 1)  # the desk this replaced drew its wood grain with 8 random numbers: keep every later random piece as it was
plant(712, 410, .8)
# Conference room (14)
cx, cy = 1250, 306
for k in range(7): chair(cx - 132 + k * 44, cy - 66, 'down', 'leather')
table(cx - 170, cy - 44, 340, 88, '#8a5a38', '#5f3a23', 44)
put(cy + 44.1, f'<rect x="{cx-18}" y="{cy-33}" width="36" height="14" rx="7" fill="#2b2f34"/>' +
    ''.join(R(cx - 140 + k * 44, cy - 60, 16, 11, '#f4f1ea', 1, 'opacity=".9"') + R(cx - 140 + k * 44, cy - 8, 16, 11, '#f4f1ea', 1, 'opacity=".9"') for k in range(7)))
for k in range(7): chair(cx - 132 + k * 44, cy + 62, 'up', 'leather')
plant(990, 188, 1.0); plant(1494, 188, 1.0); plant(990, 410, .9); tall_plant(1494, 408)
# Meeting 1 & 2 (6)
for (a, b) in [(1532, 1832), (1844, 2144)]:
    mx = (a + b) / 2
    for k in range(3): chair(mx - 52 + k * 52, cy - 56, 'down', 'navy')
    table(mx - 92, cy - 36, 184, 72, '#fafafa', '#d6dade', 10)
    put(cy + 36.1, f'<circle cx="{mx}" cy="{cy-24}" r="7" fill="#2b2f34"/>')
    for k in range(3): chair(mx - 52 + k * 52, cy + 54, 'up', 'navy')
    plant(b - 26, 192, .95); plant(a + 28, 410, .85)
# Meeting 3 (8)
mx = (2156 + 2532) / 2
for k in range(4): chair(mx - 81 + k * 54, cy - 58, 'down', 'navy')
table(mx - 122, cy - 38, 244, 76, '#fafafa', '#d6dade', 10)
put(cy + 38.1, f'<circle cx="{mx}" cy="{cy-26}" r="7" fill="#2b2f34"/>')
for k in range(4): chair(mx - 81 + k * 54, cy + 56, 'up', 'navy')
plant(2506, 192, 1.0); plant(2506, 410, .9)

# ---------------- corridor ----------------
add(R(90, 512, 30, 72, '#9aa3ad', 3, 'stroke="#7d8791" stroke-width="2"'))
chair(232, 528, 'down', 'leather')
s = box(148, 546, 168, 36, 32, '#f6f6f4', '#e9e6e0', rx=6, stroke='#cfd4d9')
s += R(148, 546 - 32, 168, 7, '#d8b98d', 3)
s += monitor_on(212, 548, 40, 32, False)
# Brand plate on the reception desk front (front face y 550..582): dark plate, thin amber frame
s += R(172, 555, 120, 22, '#1f2429', 4) + R(175, 558, 114, 16, 'none', 2.5, 'stroke="#e8b04b" stroke-width="1"')
s += '<text x="232" y="571" text-anchor="middle" font-family="Inter Display" font-weight="800" font-size="12" letter-spacing="1.6" fill="#f3eee6">OFFICE VIEW</text>'
put(582, s)
plant(340, 560, .9)
armchair(390, 622, 'up'); armchair(440, 622, 'up')
put(640, cyl(415, 632, 10, 18, '#dcc19a', '#b08d62'))
for px in [760, 1240, 1720, 2200]: plant(px, 636, .85)
tall_plant(2508, 630)

# ---------------- team space ----------------
def cluster(x, y, n=3, w=92, d=46):
    for k in range(n): desk(x + k * w, y, w - 2, d, 'north')
    put(y + d + .5, box(x - 2, y + d - 2, n * w + 2, 4, 10, '#8e9aa6', '#6f7b87', rx=1, cast=False))
    for k in range(n): desk(x + k * w, y + d + 2, w - 2, d, 'south')
for (x, y) in [(150, 804), (520, 804), (150, 1066), (520, 1066)]: cluster(x, y)
# just above the heads of people sitting in the far row (the back pods' labels sit just below the wall face)
LABELS = [(288, 735, 'Team 1'), (658, 735, 'Team 2'), (288, 990, 'Team 3'), (658, 990, 'Team 4')]
# team lounge (replaces phone booths)
sofa(890, 766, 166, 44, 'north', '#5f7086', '#7a8ca3')
put(866, cyl(973, 852, 26, 18, '#dcc19a', '#b08d62'))
armchair(930, 900, 'up', '#4f9196', '#69aab0'); armchair(1016, 900, 'up', '#4f9196', '#69aab0')
round_table(974, 1080, 34, '#f4f4f2', '#d6dade', 4, 'mustard')
put(1262, box(1030, 1214, 40, 34, 34, '#eceef0', '#c9cdd2', rx=3) + R(1036, 1214 - 34 + 4, 26, 8, '#3b4148', 2))
shelf(104, 1250, 260, 16, 40); shelf(400, 1250, 260, 16, 40)
plant(112, 780, 1.0); plant(470, 940, .9); plant(470, 1210, .9); plant(860, 1250, 1.0)

# ---------------- café ----------------
s = box(1180, 732, 260, 40, 32, '#f7f6f3', '#e7e3dc', rx=3, stroke='#d5d2cc')
for k in range(1, 5): s += R(1180 + k * 52, 772 - 32 + 4, 1, 26, '#cfc8bc')
s += R(1196, 732 - 32 + 6, 46, 26, 'url(#steel)', 6, 'stroke="#9aa3ab"')
put(772, s)
put(772.2, box(1262, 738, 34, 26, 28, '#2c3137', '#3b424a', z0=32, rx=3, cast=False) + box(1306, 738, 34, 26, 28, '#2c3137', '#3b424a', z0=32, rx=3, cast=False)
    + f'<circle cx="1279" cy="{764-32-10}" r="2.5" fill="#e05a47"/><circle cx="1323" cy="{764-32-10}" r="2.5" fill="#e05a47"/>'
    + R(1340, 740 - 32, 40, 18, '#e6dccd', 3) + ''.join(f'<circle cx="{1348+i*12}" cy="{749-32}" r="4" fill="{c}"/>' for i, c in enumerate(['#e05a47', '#f2b84b', '#7cb35a'])))
put(776, box(1112, 730, 60, 46, 84, '#d7dde2', 'url(#steel)', rx=3) + R(1160, 776 - 84 + 10, 3, 60, '#8a939b', 1))
s = box(1240, 862, 210, 62, 32, '#f7f6f3', '#e2ddd5', rx=5, stroke='#d5d2cc') + R(1240, 862 - 32, 210, 8, '#d8b98d', 3)
put(924, s)
for k in range(4): put(960, cyl(1272 + k * 48, 948, 11, 24, '#e3ad5f', '#b07b33'))
round_table(1600, 860, 26); round_table(1600, 1030, 26); round_table(1300, 1060, 26)
put(1262, box(1390, 1150, 196, 106, 26, '#1f6f8b', '#174f63', rx=3)
    + R(1394, 1150 - 26 + 4, 188, 98, 'none', 2, 'stroke="#fff" stroke-width="2"') + R(1394, 1150 - 26 + 52, 188, 1.5, '#fff')
    + box(1486, 1150, 4, 106, 8, '#f2f4f6', '#cfd5da', z0=26, rx=1, cast=False))
plant(1122, 1262, 1.0); plant(1668, 1262, 1.0); tall_plant(1120, 1100)

# ---------------- town hall ----------------
put(800, box(1890, 734, 460, 70, 12, '#b08158', '#8a6040', rx=4) + R(1890, 734 - 12, 460, 70, 'url(#oakDark)', 4, 'opacity=".55"'))
put(781, box(2270, 750, 30, 24, 40, '#3b2a1e', '#2a1d14', z0=12, rx=3))
for side in (0, 1):
    bx = 1846 if side == 0 else 2174
    for r_ in range(6):
        for c_ in range(6):
            chair(bx + c_ * 44, 860 + r_ * 62, 'up', 'navy')
sofa(1720, 1060, 46, 120, 'west', '#5f7086', '#7a8ca3'); sofa(2474, 1060, 46, 120, 'east', '#5f7086', '#7a8ca3')
plant(1740, 760, 1.0); plant(2500, 760, 1.0); plant(1740, 1262, 1.0); plant(2500, 1262, 1.0)

# ---------------- render objects ----------------
add(f'<g filter="url(#blur)">{"".join(SH)}</g>')
for k, s in sorted(OBJ, key=lambda t: t[0]): add(s)

for (x, y, t) in LABELS: floor_label(x, y, t)
# ---------------- wall caps (tops of walls) ----------------
CAP = '#3a4048'; CAPHI = '#4d555e'
def cap(x, y, w, h): add(R(x, y, w, h, CAP) + R(x, y, w, 2, CAPHI))
for x in VW_TOP: cap(x, IY0, 12, CW0 - IY0)
for x in VW_BOT: cap(x, CB1, 12, IY1 - CB1)
cap(IX0, CW0, IX1 - IX0, 12)
xs = [IX0] + [v for o in OPEN_BOT for v in o] + [IX1]
for i in range(0, len(xs), 2): cap(xs[i], CB0, xs[i + 1] - xs[i], 12)
# door openings in the corridor's north wall cap
for d0, d1 in DOORS_TOP: add(R(d0, CW0, d1 - d0, 12, '#c9b79c'))
# exterior walls: caps + the outside south face
EXT = '#2b3036'
add(R(60, 70, 2496, 24, EXT) + R(60, 70, 2496, 3, '#4a525a'))
add(R(60, 70, 24, 1250, EXT) + R(2532, 70, 24, 1250, EXT))
add(R(60, 1296, 2496, 24, EXT))
add(R(60, 1320, 2496, 50, 'url(#faceExt)') + R(60, 1365, 2496, 5, '#9d968b'))
for (a, b) in [(140, 380), (560, 820), (1180, 1420), (1800, 2080), (2240, 2480)]: window(a, 1326, b - a, 30)
for ex in (60, 2532):
    add(R(ex, 506, 24, 84, '#ebe8e3') + R(ex + 9, 508, 6, 38, 'url(#glass)', 1, 'stroke="#8fb5c7"') + R(ex + 9, 552, 6, 36, 'url(#glass)', 1, 'stroke="#8fb5c7"'))

# ---------------- signage on the corridor wall face ----------------
def plaque(x, y, title, sub=None, left=False):
    w = max(len(title) * 7.6 + 40, (len(sub) * 6.2 + 40) if sub else 0); h = 34 if sub else 24
    if left: x = x + w / 2
    add(f'<g filter="url(#shs)"><rect x="{x-w/2:.1f}" y="{y-h/2:.1f}" width="{w:.1f}" height="{h}" rx="5" fill="#1f2429"/>'
        f'<rect x="{x-w/2+6:.1f}" y="{y-h/2+6:.1f}" width="3" height="{h-12}" rx="1.5" fill="#e8b04b"/></g>')
    add(f'<text x="{x+5:.1f}" y="{y+(-3 if sub else 4.5):.1f}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="12.5" letter-spacing="1.4" fill="#fff">{title}</text>')
    if sub: add(f'<text x="{x+5:.1f}" y="{y+11:.1f}" text-anchor="middle" font-family="Inter" font-weight="500" font-size="10" letter-spacing=".6" fill="#b9c2cb">{sub}</text>')
# top-row signs sit on their own room's corridor wall beside the door (not over it), SIGN_GAP clear of the door frame:
# left of the door for the offices and the conference room, right of it for the meeting rooms (their doors are near
# the left wall). Same height for all, 4 px above the bottom row's so the reception monitor stays clear of the Office 1 sign.
SIGN_GAP = 14
def plaque_w(title, sub=None): return max(len(title) * 7.6 + 40, (len(sub) * 6.2 + 40) if sub else 0)
for (d0, d1), (t_, s_, side) in zip(DOORS_TOP, [('OFFICE 1', 'Private', 'l'), ('OFFICE 2', 'Private', 'l'), ('BRAINSTORM', 'Moderators only', 'l'),
                                               ('CONFERENCE', '14 seats', 'l'), ('GENESIS', '6 seats', 'r'),
                                               ('SUNRISE', '6 seats', 'r'), ('SPARK', '8 seats', 'r')]):
    w_ = plaque_w(t_, s_)
    plaque(d0 - 4 - SIGN_GAP - w_ / 2 if side == 'l' else d1 + 4 + SIGN_GAP + w_ / 2, CW1 + 26, t_, s_)
plaque(610, CB1 + 30, 'TEAM SPACE', '24 desks'); plaque(1515, CB1 + 30, 'CAFÉ', 'Kitchen &amp; games'); plaque(1900, CB1 + 30, 'TOWN HALL', '72 seats')

svg = ('<svg xmlns="http://www.w3.org/2000/svg" width="2632" height="1378" viewBox="0 0 2632 1378">'
       + ''.join(o for o in out_defs if o) + ''.join(o for o in out if o) + '</svg>')
open(os.path.join(HERE, 'floor-plan.svg'), 'w').write(svg)
print(len(svg), len(OBJ))
