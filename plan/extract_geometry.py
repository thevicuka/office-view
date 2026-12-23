# Reads generate_plan.py (floor plan v4, angled view) and writes:
#   geometry.json  every seat (with the spot you sit at and the depth you sit at), desk and solid footprint
#   objects.json   every raised piece of furniture as its own SVG with its depth key, for the sprite sheet
# gen-map.js turns geometry.json into map.json; tools/render-sprites.mjs turns objects.json into public/plan/sprites.*
# Run: python3 plan/extract_geometry.py (Python 3.12 or later)
import json, os, io
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, 'generate_plan.py')).read()
G = {'seats': [], 'desks': [], 'solids': []}
hook = '''
_put, _chair, _armchair, _sofa, _desk, _table, _plant, _tall_plant, _shelf, _credenza, _cyl = put, chair, armchair, sofa, desk, table, plant, tall_plant, shelf, credenza, cyl
def put(key, svg): _put(key, svg)
FACE_DIR = {'up': 'u', 'down': 'd', 'right': 'r', 'left': 'l'}
def _seat(x, y, face, kind, k_after, fx=None, fy=None):  # fx, fy: the open floor you walk up to before sitting
    G['seats'].append({'x': round(x, 1), 'y': round(y, 1), 'face': face, 'kind': kind, 'k': OBJ[-1][0] + (0.5 if k_after else -0.5), 'fx': round(x if fx is None else fx, 1), 'fy': round(fy, 1)})
def chair(cx, cy, facing='up', c='char'):
    _chair(cx, cy, facing, c); _seat(cx, cy - 18, FACE_DIR[facing], 'chair', facing != 'up', cx + {'right': -14, 'left': 14}.get(facing, 0), cy + {'up': 10, 'down': -12}.get(facing, 0))  # hips on the seat (raised 12), backrest on the viewer's side only when facing up
def armchair(cx, cy, facing='up', col='#d0904f', cush='#e3a865'):
    _armchair(cx, cy, facing, col, cush); _seat(cx, cy - 22, FACE_DIR[facing], 'armchair', facing != 'up', cx, cy + 26)
def sofa(x, y, w, d, back='north', col='#5f7086', cush='#7a8ca3'):
    _sofa(x, y, w, d, back, col, cush); G['solids'].append([x, y, w, d, 'sofa'])
    if back in ('north', 'south'):
        n = max(2, int(w // 46)); cw = (w - 20) / n
        for k in range(n): _seat(x + 10 + k * cw + cw / 2, y - 3 + (d - 18) / 2 - 6, 'd' if back == 'north' else 'u', 'sofa', back == 'north', None, y + d + 14 if back == 'north' else y - 14)
    else:
        n = max(2, int(d // 46)); ch_ = (d - 20) / n
        for k in range(n): _seat(x + (14 if back == 'west' else 4) + (w - 18) / 2, y - 5 + k * ch_ + ch_ / 2 - 6, 'r' if back == 'west' else 'l', 'sofa', True, x + w + 14 if back == 'west' else x - 14, y + 10 + k * ch_ + ch_ / 2)
def desk(x, y, w=92, d=46, chair_side='south', *a, **k):
    n0 = len(G['seats']); _desk(x, y, w, d, chair_side, *a, **k); G['solids'].append([x, y, w, d, 'desk'])
    G['desks'].append({'x': x, 'y': y, 'w': w, 'h': d, 'seat': n0})
def table(x, y, w, d, *a, **k): G['solids'].append([x, y, w, d, 'table']); return _table(x, y, w, d, *a, **k)
def cyl(cx, cy, r, z, top, side, z0=0, cast=True, ry=None):
    if z0 == 0 and r >= 8: G['solids'].append([cx - r, cy - (ry or r), 2 * r, 2 * (ry or r), 'round'])
    return _cyl(cx, cy, r, z, top, side, z0, cast, ry)
def plant(cx, cy, size=1.0, *a, **k): return _plant(cx, cy, size, *a, **k)  # the pot is a cyl, already solid
def shelf(x, y, w, d=16, z=78): G['solids'].append([x, y, w, d, 'shelf']); return _shelf(x, y, w, d, z)
def credenza(x, y, w, d=20, z=30): G['solids'].append([x, y, w, d, 'credenza']); return _credenza(x, y, w, d, z)
'''
mark = '# ---------------- geometry ----------------'
assert src.count(mark) == 1
src = src.replace(mark, hook + mark)
src = src.replace("open(os.path.join(HERE, 'floor-plan.svg'), 'w').write(svg)", "pass")  # leave floor-plan.svg as it is
cwd = os.getcwd(); os.chdir(HERE)
ns = {'G': G, '__file__': os.path.join(HERE, 'generate_plan.py')}
exec(compile(src, 'generate_plan.py', 'exec'), ns)
os.chdir(cwd)
# stools at the café island (drawn with put + cyl, no helper)
for k in range(4): G['seats'].append({'x': 1272 + k * 48, 'y': 948 - 30, 'face': 'u', 'kind': 'stool', 'k': 960.5, 'fx': 1272 + k * 48, 'fy': 966})
# solid boxes drawn straight with put(box(...)) in generate_plan.py, same numbers
G['solids'] += [[148, 546, 168, 36, 'reception'], [1180, 732, 260, 40, 'counter'], [1112, 730, 60, 46, 'fridge'],
                [1240, 862, 210, 62, 'island'], [1390, 1150, 196, 106, 'pingpong'], [1030, 1214, 40, 34, 'printer'],
                [2270, 750, 30, 24, 'lectern']]
for (x, y) in [(150, 804), (520, 804), (150, 1066), (520, 1066)]: G['solids'].append([x - 2, y + 44, 3 * 92 + 2, 4, 'divider'])
G['solids'] = [s for s in G['solids'] if not (s[4] == 'round' and 1272 <= s[0] + 11 <= 1416 and s[1] + 11 == 948)]  # stools are seats, not obstacles
LOW = {(176, 380), (973, 852), (415, 632)}  # the Office 1, team-lounge and corridor coffee tables are knee high: you can step past them to the sofa
G['solids'] = [s for s in G['solids'] if not (s[4] == 'round' and (round(s[0] + s[2] / 2), round(s[1] + s[3] / 2)) in LOW)]
json.dump(G, open(os.path.join(HERE, 'geometry.json'), 'w'), indent=1)
# sprites: every raised object except the low stage (people stand on it)
defs = ''.join(o for o in ns['out_defs'] if o) + ns['out'][0]
objs = [{'k': k, 'svg': s} for k, s in ns['OBJ'] if not (k == 800 and 'oakDark' in s)]
json.dump({'w': 2632, 'h': 1378, 'defs': defs, 'objects': objs}, open(os.path.join(HERE, 'objects.json'), 'w'))
print(len(G['seats']), 'seats,', len(G['desks']), 'desks,', len(G['solids']), 'solids,', len(objs), 'sprites (of', len(ns['OBJ']), 'objects)')
