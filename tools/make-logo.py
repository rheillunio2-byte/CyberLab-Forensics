"""Generates the CyberLab logo files from ONE definition of the geometry, and patches index.html so the header mark and
favicon can never drift from the files in assets/.   Run from the repository root:  python3 tools/make-logo.py

The mark: a lens-shaped "C" (the inspection ring, open on the right where a scan beam enters) around an isometric cube
(the 256^3 byte space that the 3D byte map draws) with three linked points inside (one byte triple, the unit of the map).
The wordmark is hand-built from strokes, not a font, so it renders identically everywhere; the crossbar of the "A" is the
byte triple again (three dots). The script is idempotent and fails loudly if it cannot find what it needs to patch."""
import json, math, os, re, urllib.parse
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); ASSETS = os.path.join(REPO, 'assets')
VERSION = '.'.join(json.load(open(os.path.join(REPO, 'package.json')))['version'].split('.')[:2])  # shown in the header, e.g. 5.5
MINT, BLUE, INK = '#70e0bf', '#7a8cff', '#eef6f4'
LIGHT = {'mint': '#12a384', 'blue': '#4357e6', 'ink': '#10202b', 'cube': '#12a384', 'white': '#10202b'}  # same logo on white backgrounds
DARK = {'mint': MINT, 'blue': BLUE, 'ink': INK, 'cube': '#9fe9d4', 'white': '#ffffff'}
def pt(a, r, cx=32, cy=32): return (cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a)))
f = lambda v: ('%.2f' % v).rstrip('0').rstrip('.')
# ---- mark geometry (viewBox 0 0 64 64)
R = 27; a0, a1 = pt(-38, R), pt(38, R)
RING = 'M%s %s A%d %d 0 1 0 %s %s' % (f(a0[0]), f(a0[1]), R, R, f(a1[0]), f(a1[1]))
V = [pt(a, 13.5) for a in (-90, -30, 30, 90, 150, 210)]
HEX = 'M' + ' L'.join('%s %s' % (f(x), f(y)) for x, y in V) + ' Z'
Y = 'M%s %s L32 32 L%s %s M32 32 L%s %s' % (f(V[5][0]), f(V[5][1]), f(V[1][0]), f(V[1][1]), f(V[3][0]), f(V[3][1]))
LINK = 'M26.2 35 L32 25 L38.2 36.5'
DOTS = [(26.2, 35, 2.1, 'mint'), (32, 25, 2.4, 'white'), (38.2, 36.5, 2.1, 'blue')]
def mark_body(cls=True, gid='lg-g', pal=DARK, bold=False):
    c = (lambda n: ' class="%s"' % n) if cls else (lambda n: '')
    g = '<defs><linearGradient id="%s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient></defs>' % (gid, pal['mint'], pal['blue'])
    s = g + '<path%s d="%s" fill="none" stroke="url(#%s)" stroke-width="%s" stroke-linecap="round"/>' % (c('lg-ring'), RING, gid, f(4 * (1.55 if bold else 1)))  # the favicon uses heavier strokes so it stays readable at 16 px
    s += '<g%s fill="none" stroke="%s" stroke-width="%s" stroke-linejoin="round" stroke-linecap="round"><path d="%s"/><path d="%s" opacity=".6"/></g>' % (c('lg-cube'), pal['cube'], f(1.7 * (1.7 if bold else 1)), HEX, Y)
    if not bold: s += '<path%s d="%s" fill="none" stroke="%s" stroke-opacity=".55" stroke-width="1"/>' % (c('lg-link'), LINK, pal['white'])
    for i, (x, y, r, key) in enumerate(DOTS):
        r = r * (1.35 if bold else 1); col = pal[key]
        s += '<circle%s cx="%s" cy="%s" r="%s" fill="%s" fill-opacity=".16"/><circle%s cx="%s" cy="%s" r="%s" fill="%s"/>' % (c('lg-halo lg-p%d' % (i + 1)), f(x), f(y), f(r * 2.2), col, c('lg-pt lg-p%d' % (i + 1)), f(x), f(y), f(r), col)
    if not bold: s += '<path%s d="M59.5 32 L48 32" stroke="%s" stroke-width="1.6" stroke-linecap="round" stroke-dasharray="2.2 2.8" fill="none"/><circle cx="60.6" cy="32" r="1.7" fill="%s"/>' % (c('lg-beam'), pal['mint'], pal['mint'])
    return s
def svg(inner, vb, extra=''): return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s"%s>%s</svg>' % (vb, extra, inner)
# ---- wordmark: stroke letters in a 12 x 16 box, advance 15.5
LET = {'C': 'M10.4 3.6 A6.6 6.6 0 1 0 10.4 12.4', 'Y': 'M1.2 1.5 L6 8.4 L10.8 1.5 M6 8.4 V14.5', 'B': 'M2 1.5 V14.5 M2 1.5 H6.8 A3.2 3.2 0 0 1 6.8 7.9 H2 M2 7.9 H7.2 A3.3 3.3 0 0 1 7.2 14.5 H2',
       'E': 'M10.6 1.5 H2 V14.5 H10.6 M2 8 H9', 'R': 'M2 14.5 V1.5 H6.8 A3.2 3.2 0 0 1 6.8 7.9 H2 M6.2 7.9 L10.4 14.5', 'L': 'M2 1.5 V14.5 H10.6', 'A': 'M1 14.5 L6 1.5 L11 14.5'}
def wordmark(x0, y0, scale, word='CYBERLAB', split=5, pal=DARK):
    out = []; x = 0
    for i, ch in enumerate(word):
        col = pal['ink'] if i < split else pal['mint']
        g = '<g transform="translate(%s %s) scale(%s)" fill="none" stroke="%s" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="%s"/>' % (f(x0 + x * scale), f(y0), f(scale), col, LET[ch])
        if ch == 'A': g += ''.join('<circle cx="%s" cy="11.5" r="0.9" fill="%s" stroke="none"/>' % (cx, c) for cx, c in (('4.1', pal['mint']), ('6', pal['white']), ('7.9', pal['blue'])))  # the byte triple again
        out.append(g + '</g>'); x += 15.5
    return ''.join(out), x * scale
def lockup(pal=DARK, gid='lg-g'):
    sc = 1.75; wm, w = wordmark(82, 32 - 8 * sc, sc, pal=pal); width = 82 + w
    return svg(mark_body(False, gid, pal) + wm, '0 0 %s 64' % f(width), ' role="img" aria-label="CyberLab"')
def write(path, text): open(os.path.join(ASSETS, path), 'w', encoding='utf-8').write(text + '\n'); print('wrote assets/' + path, len(text), 'bytes')
os.makedirs(ASSETS, exist_ok=True)
write('logo-mark.svg', svg(mark_body(False), '0 0 64 64', ' role="img" aria-label="CyberLab logo mark"'))
write('logo.svg', lockup())
write('logo-light.svg', lockup(LIGHT, 'lg-gl'))
fav = svg('<rect width="64" height="64" rx="14" fill="#0b1118"/>' + mark_body(False, 'fv', DARK, bold=True), '0 0 64 64'); write('favicon.svg', fav)
# ---- patch index.html: inline header mark (with animation classes) and a data: favicon (the CSP allows img-src data: only)
p = os.path.join(REPO, 'cyberlab-forensics', 'index.html'); h = open(p, encoding='utf-8').read()
inline = svg(mark_body(True), '0 0 64 64', ' class="brand-mark" role="img" aria-label="CyberLab logo" focusable="false"')  # not "lg": .lg is the Behavior view's legend item
h, n_head = re.subn(r'<a class="identity"[^>]*>.*?</a>', lambda m: '<a class="identity" href="#analyze" aria-label="CyberLab, go to the analyze view">' + inline + '<span><b>CYBER<em>LAB</em></b><small>FORENSICS WORKBENCH <i>v' + VERSION + '</i></small></span></a>', h, count=1, flags=re.S)
assert n_head == 1, 'could not find the header brand link in index.html'
h, n_fav = re.subn(r'<link rel="icon"[^>]*>', lambda m: '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,' + urllib.parse.quote(fav, safe="/:=,() ").replace(' ', '%20') + '">', h, count=1)
assert n_fav == 1, 'could not find the favicon link in index.html'
open(p, 'w', encoding='utf-8').write(h); print('patched cyberlab-forensics/index.html')
