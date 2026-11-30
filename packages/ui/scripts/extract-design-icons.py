"""Extract distinct inline SVG icons from the design markup. Output: icons.json + contact-sheet.html."""
import sys, os, re, json, html
from html.parser import HTMLParser
from collections import Counter, defaultdict

SRC = sys.argv[1]
OUT = sys.argv[2]
VOID = {'br','img','input','hr','meta','link','path','circle','rect','line','polyline','polygon','ellipse','stop'}

class N:
    def __init__(s, tag, attrs, parent):
        s.tag, s.attrs, s.parent, s.kids = tag, dict(attrs), parent, []

class P(HTMLParser):
    def __init__(s):
        super().__init__(convert_charrefs=True)
        s.root = N('root', [], None); s.cur = s.root
    def handle_starttag(s, tag, attrs):
        n = N(tag, attrs, s.cur); s.cur.kids.append(n)
        if tag not in VOID: s.cur = n
    def handle_startendtag(s, tag, attrs):
        s.cur.kids.append(N(tag, attrs, s.cur))
    def handle_endtag(s, tag):
        c = s.cur
        while c is not None and c.tag != tag: c = c.parent
        if c is not None and c.parent is not None: s.cur = c.parent
    def handle_data(s, d):
        if d.strip(): s.cur.kids.append(d.strip())

def text(n, limit=60):
    if isinstance(n, str): return n
    if n.tag == 'svg': return ''
    return ' '.join(t for t in (text(k) for k in n.kids) if t)

def ser(n):
    if isinstance(n, str): return ''
    a = ' '.join(f'{k}="{v}"' for k, v in sorted(n.attrs.items()) if k not in ('style',))
    inner = ''.join(ser(k) for k in n.kids)
    return f'<{n.tag} {a}>{inner}</{n.tag}>'

def inner_ser(svg):
    return ''.join(ser(k) for k in svg.kids)

def walk(n):
    for k in n.kids:
        if not isinstance(k, str):
            yield k; yield from walk(k)

def norm_inner(svg):
    s = inner_ser(svg)
    s = re.sub(r'\s(stroke|fill)="(?!none|currentColor)[^"]*"', ' \1="C"', s)
    return re.sub(r'\s+', ' ', s)

def context(svg):
    c = []
    if svg.attrs.get('aria-label'): c.append(svg.attrs['aria-label'])
    p, depth = svg.parent, 0
    while p is not None and depth < 4:
        for k in ('aria-label', 'title'):
            if p.attrs.get(k): c.append(p.attrs[k])
        t = text(p)
        if t and len(t) <= 40 and p.tag in ('a','button','span','div','li','label'): c.append(t)
        p = p.parent; depth += 1
    # following sibling text
    sib = svg.parent.kids; i = sib.index(svg)
    for k in sib[i+1:i+3]:
        t = k if isinstance(k, str) else text(k)
        if t: c.append(t[:40]); break
    return c

icons = {}
for fam in sorted(os.listdir(SRC)):
    fd = os.path.join(SRC, fam)
    if not os.path.isdir(fd): continue
    for pg in sorted(os.listdir(fd)):
        f = os.path.join(fd, pg, '_template_markup.html')
        if not os.path.isfile(f): continue
        p = P(); p.feed(open(f, encoding='utf8').read())
        for svg in (n for n in walk(p.root) if n.tag == 'svg'):
            a = svg.attrs
            vb = a.get('sc-camel-view-box') or a.get('viewBox') or a.get('viewbox')
            key = (vb, a.get('fill') if a.get('fill') == 'currentColor' else 'none-ish', norm_inner(svg))
            e = icons.setdefault(key, dict(vb=vb, inner=inner_ser(svg), attrs=[], ctx=Counter(), pages=Counter(), count=0))
            e['count'] += 1
            e['attrs'].append({k: a.get(k) for k in ('fill','stroke-width','stroke-linecap','stroke-linejoin','width','height')})
            for c in context(svg): e['ctx'][c.strip()] += 1
            e['pages'][f'{fam}/{pg}'] += 1
out = []
for k, e in icons.items():
    sw = Counter(x['stroke-width'] for x in e['attrs']).most_common(1)[0][0]
    fill = Counter(x['fill'] for x in e['attrs']).most_common(1)[0][0]
    cap = Counter(x['stroke-linecap'] for x in e['attrs']).most_common(1)[0][0]
    join = Counter(x['stroke-linejoin'] for x in e['attrs']).most_common(1)[0][0]
    out.append(dict(nkey=k[2], vb=e['vb'], inner=re.sub(r'\s(stroke|fill)="(?!none|currentColor)[^"]*"', lambda m: ' %s="currentColor"' % m.group(1), e['inner']),
        strokeWidth=sw, fill=fill, cap=cap, join=join, count=e['count'],
        ctx=e['ctx'].most_common(8), pages=[p for p,_ in e['pages'].most_common(4)], npages=len(e['pages'])))
out.sort(key=lambda x: -x['count'])
json.dump(out, open(os.path.join(OUT, 'icons.json'), 'w', encoding='utf8'), indent=1, ensure_ascii=False)
print(len(out), 'distinct;', Counter(o['vb'] for o in out).most_common(6))
