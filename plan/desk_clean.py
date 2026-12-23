# Writes plan/desk-clean.json for tools/render-desk-clean.mjs: the floor plan with every desk taken out (its top,
# front and the things on it; chairs, dividers and shadows stay), plus each desk's own drawings, keyed by desk id.
# The page draws a desk's clean patch under a desk a moderator has customized, then draws the new desk over it, so
# nothing of the old monitor or plant shows around the edges.
# Run: python3 plan/desk_clean.py (Python 3.12 or later), then node tools/render-desk-clean.mjs
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, 'generate_plan.py')).read()
OFFICE_TABLES = {(164, 232): 'f1', (472, 232): 'f2'}
OWNER_ITEMS = {292.1: 'f1', 288.1: 'f2'}
hook = '''
_desk, _table = desk, table
def desk(x, y, w=92, d=46, chair_side='south', *a, **k):
    n0 = len(OBJ); _desk(x, y, w, d, chair_side, *a, **k)
    TEAM.append((y, x, OBJ[n0][1]))  # the first thing a desk puts is its own top with what stands on it; the chair comes after
def table(x, y, w, d, *a, **k):
    r = _table(x, y, w, d, *a, **k)
    if (x, y) in OFFICE_TABLES: DESK[OFFICE_TABLES[(x, y)]] = [OBJ[-1][1]]
    return r
'''
mark = '# ---------------- geometry ----------------'
assert src.count(mark) == 1
src = src.replace(mark, hook + mark).replace("open(os.path.join(HERE, 'floor-plan.svg'), 'w').write(svg)", 'pass')
cwd = os.getcwd(); os.chdir(HERE)
ns = {'TEAM': [], 'DESK': {}, 'OFFICE_TABLES': OFFICE_TABLES, '__file__': os.path.join(HERE, 'generate_plan.py')}
exec(compile(src, 'generate_plan.py', 'exec'), ns)
os.chdir(cwd)
DESK = ns['DESK']
for k, s in ns['OBJ']:
    if k in OWNER_ITEMS: DESK[OWNER_ITEMS[k]].append(s)
for i, (_, _, s) in enumerate(sorted(ns['TEAM'], key=lambda t: (t[0], t[1]))): DESK['s%d' % (i + 1)] = [s]  # same order as gen-map.js
assert len(DESK) == 26, len(DESK)  # the two office desks and the 24 team desks (the third office is the Brainstorm room)
gone = {s for v in DESK.values() for s in v}
body = [o for o in ns['out'] if o and o not in gone]
assert len(ns['out']) - len(body) >= len(gone) - 0, 'every desk drawing was found in the plan'
defs = ''.join(o for o in ns['out_defs'] if o)
json.dump({'w': 2632, 'h': 1378, 'defs': defs, 'clean': ''.join(body), 'desks': DESK}, open(os.path.join(HERE, 'desk-clean.json'), 'w'))
print(len(DESK), 'desks taken out of the plan,', len(gone), 'drawings')
