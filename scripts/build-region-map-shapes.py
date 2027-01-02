#!/usr/bin/env python3
"""Builds src/js/region-map-shapes.js from MuscleMapJS's male body paths.

    python scripts/build-region-map-shapes.py <MuscleMapJS checkout>

Each piece of the drawing goes to one of our muscle regions
(regionalVolume.js) or to the plain body. Muscles drawn as one piece but
tracked as several regions (chest, delts, biceps...) are cut along straight
lines with a small gap. The cuts are approximate, not anatomical borders.
Source: github.com/abdofallah/MuscleMapJS, checked at 04a9862 (MIT).
"""
import json
import os
import re
import sys

GAP = 3.0  # drawing units between two halves of a cut muscle

# piece -> region, or [(line through two points, region above/left of it), ..., last region].
# Lines are for the left half of the drawing and mirrored for the right one.
FRONT = {
    'chest0': [((255, 366, 357, 347), 'chest_upper'), ((255, 390, 357, 402), 'chest_mid'), 'chest_lower'],
    'deltoids0': [((246, 300, 219, 400), 'delt_side'), 'delt_front'],
    'biceps0': [((170, 466, 230, 474), [((218, 400, 192, 492), 'biceps_long'), 'biceps_short']), 'brachialis'],
    'triceps0': 'triceps_long', 'trapezius0': 'traps_upper',
    'abs0': 'abs_rectus', 'abs1': 'abs_rectus', 'abs2': 'abs_rectus', 'abs3': 'abs_rectus',
    'obliques2': 'obliques', 'obliques4': 'obliques', 'obliques5': 'obliques', 'obliques6': 'obliques', 'obliques7': 'obliques',
    'quadriceps0': [((262, 660, 284, 940), 'vasti'), 'rectus_femoris'],
    'quadriceps1': 'vasti', 'quadriceps2': 'vasti', 'adductors0': 'adductors', 'adductors2': 'adductors',
    'calves0': 'soleus', 'calves1': 'gastrocs',
    'forearm0': 'forearms', 'forearm1': 'forearms', 'forearm2': 'forearms',
}
BACK = {
    'trapezius0': [((980, 352, 1090, 338), 'traps_upper'), 'upper_back'],
    'deltoids0': [((952, 300, 924, 400), 'delt_side'), 'delt_rear'],
    'upper-back0': 'upper_back', 'upper-back1': 'lats', 'upper-back2': 'upper_back',
    'triceps0': 'triceps_lateral', 'triceps1': 'triceps_long', 'triceps2': 'triceps_lateral',
    'lower-back0': 'obliques', 'lower-back1': 'erectors',
    'forearm0': 'forearms', 'forearm1': 'forearms', 'forearm2': 'forearms', 'forearm3': 'forearms',
    'gluteal0': 'glute_upper', 'gluteal1': [((970, 700, 1080, 668), 'glute_upper'), 'glute_lower'],
    'adductors0': 'adductors', 'hamstring0': 'vasti', 'hamstring1': 'hams_semis', 'hamstring3': 'hams_semis',
    'hamstring2': [((970, 896, 1040, 904), 'hams_bf'), 'hams_short'],
    'calves0': 'gastrocs', 'calves2': 'gastrocs', 'calves1': 'soleus', 'calves3': 'soleus',
}
# Overlays MuscleMapJS lays on top of the drawing; we cut the muscles instead.
SKIP = {'serratus', 'hip-flexors', 'upper-chest', 'lower-chest', 'inner-quad', 'outer-quad', 'upper-abs', 'lower-abs',
        'front-deltoid', 'rear-deltoid', 'rotator-cuff', 'rhomboids', 'upper-trapezius', 'lower-trapezius'}
VIEW = {'front': FRONT, 'back': BACK}

NUM = re.compile(r'[+-]?(?:\d+\.?\d*|\.\d+)')
ARGS = {'m': 2, 'l': 2, 'h': 1, 'v': 1, 'c': 6, 's': 4, 'q': 4, 't': 2, 'a': 7, 'z': 0}


def commands(d):
    for cmd, body in re.findall(r'([a-zA-Z])([^a-zA-Z]*)', d):
        n = ARGS[cmd.lower()]
        if n == 0:
            yield cmd, []
            continue
        pos, vals = 0, []
        while True:
            while pos < len(body) and body[pos] in ' ,':
                pos += 1
            if pos >= len(body):
                break
            if cmd.lower() == 'a' and len(vals) % 7 in (3, 4):  # flags may be glued together
                vals.append(float(body[pos]))
                pos += 1
                continue
            m = NUM.match(body, pos)
            vals.append(float(m.group()))
            pos = m.end()
        for i in range(0, len(vals), n):
            yield ('l' if cmd == 'm' and i else 'L' if cmd == 'M' and i else cmd), vals[i:i + n]


def flatten(d, steps=8):
    """One closed path as points. Arcs in this drawing are tiny corner roundings: straight lines."""
    pts, x, y, ctrl = [], 0.0, 0.0, None
    for cmd, a in commands(d):
        low, rel = cmd.lower(), cmd.islower()
        if low == 'z':
            continue
        ox, oy = (x, y) if rel else (0.0, 0.0)
        if low == 'h':
            x = ox + a[0]
            pts.append((x, y))
        elif low == 'v':
            y = oy + a[0]
            pts.append((x, y))
        elif low in 'mla':
            x, y = ox + a[-2], oy + a[-1]
            pts.append((x, y))
        else:
            p = [(ox + a[i], oy + a[i + 1]) for i in range(0, len(a), 2)]
            if low in 'st':
                p.insert(0, (2 * x - ctrl[0], 2 * y - ctrl[1]) if ctrl else (x, y))
            q = [(x, y)] + p
            for i in range(1, steps + 1):
                t = i / steps
                b = q
                while len(b) > 1:
                    b = [((1 - t) * u[0] + t * v[0], (1 - t) * u[1] + t * v[1]) for u, v in zip(b, b[1:])]
                pts.append(b[0])
            ctrl = p[-2]
            x, y = p[-1]
            continue
        ctrl = None
    return pts


def clip(pts, line, side):
    """The part of the shape on one side of the line (side 1: above/left), half a gap away from it."""
    x1, y1, x2, y2 = line
    nx, ny = y2 - y1, x1 - x2
    size = (nx * nx + ny * ny) ** 0.5
    nx, ny = nx / size, ny / size
    if (ny > 0) if abs(ny) > abs(nx) else (nx > 0):  # point the normal up, or left for steep lines
        nx, ny = -nx, -ny
    dist = [((x - x1) * nx + (y - y1) * ny) * side - GAP / 2 for x, y in pts]
    out = []
    for i, p in enumerate(pts):
        q, a, b = pts[i - 1], dist[i - 1], dist[i]
        if (a < 0) != (b < 0):
            t = a / (a - b)
            out.append((q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t))
        if b >= 0:
            out.append(p)
    return out


def to_d(pts):
    return 'M' + 'L'.join('%s %s' % (('%.1f' % x).rstrip('0').rstrip('.'), ('%.1f' % y).rstrip('0').rstrip('.')) for x, y in pts) + 'z'


def cut(pts, plan, mirror, out):
    if isinstance(plan, str):
        if len(pts) > 2:
            out.setdefault(plan, []).append(to_d([(mirror - x, y) for x, y in pts] if mirror else pts))
        return
    for step in plan[:-1]:
        cut(clip(pts, step[0], 1), step[1], mirror, out)
        pts = clip(pts, step[0], -1)
    cut(pts, plan[-1], mirror, out)


def build(repo, side):
    plan = VIEW[side]
    text = open(os.path.join(repo, 'src/data/male-%s-paths.ts' % side), encoding='utf-8').read()
    zones, body, pieces, used = {}, [], [], set()
    for slug, block in re.findall(r"slug: '([^']+)',(.*?)(?=slug: '|\Z)", text, re.S):
        if slug in SKIP:
            continue
        for half in ('common', 'left', 'right'):
            found = re.search(half + r': \[(.*?)\]', block, re.S)
            for i, d in enumerate(re.findall(r"'([^']+)'", found[1] if found else '')):
                pieces.append((slug + str(i), half, d))
    # Mirror line, from the outer edges of the whole drawing.
    allx = [p[0] for _, _, d in pieces for p in flatten(d)]
    axis = min(allx) + max(allx)  # x + mirrored x

    # The right half lists its pieces in another order: name each one after
    # the left piece it mirrors.
    def centre(d):
        pts = flatten(d)
        return [(min(v) + max(v)) / 2 for v in zip(*pts)]
    lefts = {n: centre(d) for n, h, d in pieces if h == 'left'}
    taken = set()
    for k, (n, h, d) in enumerate(pieces):
        if h != 'right':
            continue
        cx, cy = centre(d)
        slug = re.sub(r'\d+$', '', n)
        match = min((m for m in lefts if re.sub(r'\d+$', '', m) == slug),
                    key=lambda m: (axis - cx - lefts[m][0]) ** 2 + (cy - lefts[m][1]) ** 2)
        assert match not in taken, match
        taken.add(match)
        pieces[k] = (match, h, d)
    xs, ys = [], []
    for n, half, d in pieces:
        pts = flatten(d)
        xs += [p[0] for p in pts]
        ys += [p[1] for p in pts]
        target = plan.get(n) if half != 'common' else None
        if target is None:
            body.append(d)
            continue
        used.add(n)
        if isinstance(target, str):
            zones.setdefault(target, []).append(d)
        else:
            cut([(axis - x, y) for x, y in pts] if half == 'right' else pts, target, axis if half == 'right' else 0, zones)
    assert used == set(plan), set(plan) - used
    box = [int(min(xs)) - 4, int(min(ys)) - 4, int(max(xs) - min(xs)) + 9, int(max(ys) - min(ys)) + 9]
    return {'viewBox': ' '.join(map(str, box)), 'body': ''.join(body), 'zones': {k: ''.join(v) for k, v in zones.items()}}


HEAD = '''/* Body drawing for region-map.js: one path per muscle region, front and back.
 * GENERATED by scripts/build-region-map-shapes.py. Don't edit by hand.
 *
 * Artwork from three MIT-licensed projects, each built on the next; muscles
 * regrouped and cut into regions here:
 *   MuscleMapJS (github.com/abdofallah/MuscleMapJS), Copyright (c) 2026 Abdofallah
 *   MuscleMap (github.com/melihcolpan/MuscleMap), Copyright (c) 2026 Melih Colpan
 *   react-native-body-highlighter (github.com/HichamELBSI/react-native-body-highlighter),
 *     Copyright (c) 2022 ELABBASSI Hicham
 *
%s
 */
(function (root) {
  'use strict';
  const shapes = %s;
  if (typeof module !== 'undefined' && module.exports) module.exports = shapes;
  if (root) root.RegionMapShapes = shapes;
})(typeof window !== 'undefined' ? window : null);
'''

if __name__ == '__main__':
    repo = sys.argv[1]
    licence = open(os.path.join(repo, 'LICENSE'), encoding='utf-8').read()
    terms = licence[licence.index('Permission is'):].strip().splitlines()
    data = {s: build(repo, s) for s in ('front', 'back')}
    dest = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'js', 'region-map-shapes.js')
    with open(dest, 'w', encoding='utf-8', newline='\n') as f:
        f.write(HEAD % ('\n'.join((' * ' + t).rstrip() for t in terms), json.dumps(data, indent=1)))
    print({s: (d['viewBox'], sorted(d['zones'])) for s, d in data.items()}, os.path.getsize(dest))
