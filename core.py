"""Build the tuner database from the server's mods and the base game."""
import json, zipfile, re, os, io, base64, collections, glob, shutil

TOK = re.compile(r'//[^\n]*|/\*.*?\*/|("(?:[^"\\]|\\.)*")|([{}\[\]:])|([^\s,{}\[\]:"/]+)', re.S)

def jload(text):
    """Forgiving parser for BeamNG's JSON (comments, missing or extra commas)."""
    toks = [m for m in TOK.finditer(text) if m.lastindex]
    i = 0
    def val(depth=0):
        nonlocal i
        if depth > 60: raise ValueError('too deep')
        m = toks[i]; i += 1
        if m.lastindex == 1:
            try: return json.loads(m[1], strict=False)
            except ValueError: return m[1][1:-1]
        if m.lastindex == 3:
            s = m[3]
            if s == 'true': return True
            if s == 'false': return False
            if s == 'null': return None
            try: return float(s) if any(c in s for c in '.eE') else int(s)
            except ValueError: return s
        if m[2] == '{':
            d = {}
            while toks[i][2] != '}':
                k = val(depth + 1)
                if i < len(toks) and toks[i][2] == ':': i += 1
                if toks[i][2] == '}': break
                d[str(k)] = val(depth + 1)
            i += 1
            return d
        if m[2] == '[':
            a = []
            while toks[i][2] != ']':
                if toks[i][2] == ':': i += 1; continue
                a.append(val(depth + 1))
            i += 1
            return a
        return None
    return val()

def num(x): return isinstance(x, (int, float)) and not isinstance(x, bool)
def scalar(x): return num(x) or (isinstance(x, str) and x.startswith('$'))
def rows(t):
    if not isinstance(t, list) or not t or not isinstance(t[0], list): return []
    return t[1:]
def pairs(t): return [r[:3] for r in t if isinstance(r, list) and len(r) >= 2 and num(r[0]) and num(r[1])] if isinstance(t, list) else []

def part(p):
    info = p.get('information') if isinstance(p.get('information'), dict) else {}
    o = {'n': info.get('name'), 't': p.get('slotType'), 's': [], 'v': []}
    for r in rows(p.get('slots2')):
        if isinstance(r, list) and len(r) >= 4:
            o['s'].append([r[0], r[1], r[2] or [], r[3], r[4] if len(r) > 4 else r[0]])
    for r in rows(p.get('slots')):
        if isinstance(r, list) and len(r) >= 2 and isinstance(r[0], str):
            o['s'].append([r[0], [r[0]], [], r[1], r[2] if len(r) > 2 and isinstance(r[2], str) else r[0]])
    for r in rows(p.get('variables')):
        if isinstance(r, list) and len(r) >= 9 and isinstance(r[0], str):
            op = r[9] if len(r) > 9 and isinstance(r[9], dict) else {}
            o['v'].append(r[:9] + [op.get('minDis'), op.get('maxDis')])
    e = p.get('mainEngine')
    if isinstance(e, dict):
        tq = [r[:2] for r in pairs(e.get('torque'))]
        if tq: o['tq'] = tq
        for k, v in e.items():
            if k.startswith('torqueMod') and pairs(v):
                o.setdefault('tmul' if 'Mult' in k else 'tadd', []).append([r[:2] for r in pairs(v)])
    t = p.get('turbocharger')
    if isinstance(t, dict):
        o['tb'] = {'ws': t.get('wastegateStart'), 'p': [r[:2] for r in pairs(t.get('pressurePSI'))], 'e': pairs(t.get('engineDef'))}
    s = p.get('supercharger')
    if isinstance(s, dict):
        o['sc'] = {k: s[k] for k in ('pressurePSIPer1kRPM', 'crankLossPer1kRPM', 'gearRatio', 'type') if k in s}
    n = p.get('n2o')
    if isinstance(n, dict):
        d = {k: n[k] for k in ('addedPower', 'cutInRPM') if scalar(n.get(k))}
        if d: o['nos'] = d
    for k, v in p.items():
        if isinstance(v, dict) and 'gearRatios' in v: o['gr'] = v['gearRatios']
    fd, pt = {}, []
    for r in rows(p.get('powertrain')):
        if isinstance(r, list) and len(r) > 2:
            wheel = next((x['connectedWheel'] for x in r[3:] if isinstance(x, dict) and isinstance(x.get('connectedWheel'), str)), None)
            pt.append([str(r[1]), str(r[2]), wheel])
            for x in r[3:]:
                if isinstance(x, dict):
                    if 'gearRatio' in x and r[0] in ('differential', 'shaft'): fd[r[1]] = x['gearRatio']
    for k, v in p.items():
        if re.match(r'differential|torsionReactor|driveshaft|finaldrive|transfercase|wheelaxle', k) and isinstance(v, dict) and 'gearRatio' in v: fd[k] = v['gearRatio']
    if fd: o['fd'] = fd
    if pt: o['pt'] = pt
    # wheels and tyres: option dicts apply to the rows that follow them
    state, wr, tire = {}, [], {}
    for r in p.get('pressureWheels') or []:
        if isinstance(r, dict):
            state.update(r)
            for a, b in (('radius', 'r'), ('tireWidth', 'w'), ('frictionCoef', 'mu')):
                if num(r.get(a)) and r[a] > 0: tire[b] = r[a]
        elif isinstance(r, list) and len(r) > 3 and r[0] != 'name':
            for x in r:
                if isinstance(x, dict): state.update(x)
            rays = state.get('numRays', 16)
            m = sum(state[k] for k in ('nodeWeight', 'hubNodeWeight') if num(state.get(k)))
            wr.append([str(r[0]), str(r[3]), round(2 * rays * m, 1) if num(rays) else 0])
    if 'r' in tire or 'w' in tire: o['tire'] = tire
    if wr: o['wr'] = wr
    return {k: v for k, v in o.items() if v not in (None, [], {})}

def nodes_of(p):
    """Mass, moment along the car's length, and node positions for one part."""
    weight, mass, moment, pos = 25, 0.0, 0.0, {}
    for r in p.get('nodes') or []:
        if isinstance(r, dict):
            if num(r.get('nodeWeight')): weight = r['nodeWeight']
        elif isinstance(r, list) and len(r) >= 4 and num(r[2]):
            w = weight
            for x in r[4:]:
                if isinstance(x, dict) and num(x.get('nodeWeight')): w = x['nodeWeight']
            mass += w; moment += w * r[2]; pos[str(r[0])] = r[2]
    return mass, moment, pos

def thumb(data):
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(data)).convert('RGB'); im.thumbnail((360, 203))
        out = io.BytesIO(); im.save(out, 'JPEG', quality=68)
        return 'data:image/jpeg;base64,' + base64.b64encode(out.getvalue()).decode()
    except Exception:
        return None

def server_mods(launcher):
    """The mod list the server sent on the last join, matched to cached files."""
    log = os.path.join(launcher, 'Launcher.log')
    try: lines = [x for x in open(log, errors='replace') if 'Mod info:' in x]
    except OSError: raise RuntimeError('No Launcher.log in ' + launcher)
    if not lines:
        raise RuntimeError('The launcher log has no mod list. Join the server once, then rescan.')
    mods = json.loads(lines[-1].split('Mod info:', 1)[1])
    cache_dir = 'Resources'
    try: cache_dir = json.load(open(os.path.join(launcher, 'Launcher.cfg'))).get('CachingDirectory', cache_dir)
    except (OSError, ValueError): pass
    if not os.path.isabs(cache_dir): cache_dir = os.path.join(launcher, cache_dir)
    try: cache = os.listdir(cache_dir)
    except OSError: raise RuntimeError('Mod folder not found: ' + cache_dir)
    found, missing = [], []
    for x in mods:
        name = os.path.basename(str(x['file_name']))
        hit = [f for f in cache if f.startswith(name[:-4]) and os.path.getsize(os.path.join(cache_dir, f)) == x['file_size']]
        if hit: found.append((re.sub(r'(-[0-9a-f]{8})?\.zip$', '', name), os.path.join(cache_dir, hit[0])))
        else: missing.append(name)
    return found, missing, lines[-1][1:11]

def build(launcher, content, out, progress=lambda done, total, text: None):
    mods, missing, when = server_mods(launcher)
    base_zips = sorted(glob.glob(os.path.join(glob.escape(content), '*.zip')))
    if not any(os.path.basename(z).lower() == 'common.zip' for z in base_zips):
        raise RuntimeError('common.zip not found. Point "Game vehicles folder" at BeamNG.drive\\content\\vehicles.')
    parts, extra = collections.defaultdict(dict), {}
    cfg = collections.defaultdict(dict); info = {}; modded = collections.defaultdict(set)
    bad = 0

    def scan(z, src):
        nonlocal bad
        names = z.namelist(); low = {n.lower(): n for n in names}
        for n in names:
            r = re.match(r'vehicles/([^/]+)/(.*)$', n, re.I)
            if not r: continue
            v, rest = r[1], r[2]; e = rest.lower()
            try:
                if not (e.endswith('.jbeam') or e.endswith('.pc') and '/' not in rest or e == 'info.json'): continue
                if z.getinfo(n).file_size > 30_000_000: raise ValueError('file too large')
                d = jload(z.read(n).decode('utf-8-sig', 'replace'))
                if e.endswith('.jbeam'):
                    for k, p in d.items():
                        if isinstance(p, dict) and 'slotType' in p:
                            parts[v][k] = part(p)
                            extra[v, k] = nodes_of(p)
                    if src: modded[v].add(src)
                elif e.endswith('.pc'):
                    img = None
                    for x in ('.jpg', '.png', '.jpeg'):
                        pic = low.get(n[:-3].lower() + x)
                        if pic and src: img = thumb(z.read(pic)); break
                    cfg[v][rest[:-3]] = {'pc': d, 'img': img, 'from': src or 'BeamNG'}
                    if src: modded[v].add(src)
                else:
                    info[v] = {**info.get(v, {}), **{k: d[k] for k in ('Name', 'Brand', 'default_pc') if k in d}}
                    if src:
                        for x in ('default.jpg', 'default.png'):
                            pic = low.get(f'vehicles/{v}/{x}'.lower())
                            if pic: info[v]['img'] = thumb(z.read(pic)); break
            except Exception:
                bad += 1

    jobs = [(None, z) for z in base_zips] + mods
    for i, (src, path) in enumerate(jobs):
        progress(i, len(jobs), src or os.path.basename(path))
        try:
            with zipfile.ZipFile(path) as z: scan(z, src)
        except Exception:
            bad += 1
        if src is None:
            for v in list(modded): modded.pop(v)
    base_models = {v for v in (os.path.basename(z)[:-4] for z in base_zips)}

    # only keep node positions that wheels attach to
    wheel_nodes = {w[1] for d in parts.values() for p in d.values() for w in p.get('wr', [])}
    for (v, k), (mass, moment, pos) in extra.items():
        p = parts[v][k]
        if mass: p['m'] = [round(mass, 1), round(moment, 1)]
        ny = {a: round(b, 3) for a, b in pos.items() if a in wheel_nodes or re.match(r'[fr][hw]\d', a) and b}
        if ny: p['ny'] = ny

    progress(len(jobs), len(jobs), 'Writing database')
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(os.path.join(out, 'cars'))
    def js(path, expr, obj):
        with open(path, 'w', encoding='utf-8') as f: f.write(expr + '=' + json.dumps(obj, separators=(',', ':')) + ';\n')
    def types(p):
        t = p.get('t'); return t if isinstance(t, list) else [t]
    common = parts.get('common', {})
    index, used, files = [], set(), set()
    skip = re.compile(r'traffic|rimviewer|^common$', re.I)
    for v in sorted(modded):
        if skip.search(v) or v not in parts: continue
        mains = [k for k, p in parts[v].items() if 'main' in types(p)]
        if not mains: continue
        pool = {**common, **parts[v]}
        by = collections.defaultdict(list)
        for k, p in pool.items():
            for t in types(p): by[str(t)].append(k)
        main = mains[0]
        for c in cfg[v].values():
            m = c['pc'].get('mainPartName') if isinstance(c['pc'], dict) else None
            if m in mains: main = m; break
        seen, stack = {main}, [main]
        while stack:
            for s in pool[stack.pop()].get('s', []):
                for t in s[1]:
                    for k in by.get(str(t), []):
                        if k not in seen and not set(map(str, types(pool[k]))) & set(map(str, s[2])):
                            seen.add(k); stack.append(k)
        shared = [k for k in seen if k not in parts[v]]
        used |= set(shared)
        i = info.get(v, {})
        name = ' '.join(x for x in [i.get('Brand'), i.get('Name')] if isinstance(x, str)) or v
        img = i.get('img') or next((c['img'] for c in cfg[v].values() if c['img']), None)
        fn = re.sub(r'[^A-Za-z0-9_-]', '_', v)
        while fn.lower() in files: fn += '_'
        files.add(fn.lower())
        js(os.path.join(out, 'cars', fn + '.js'), 'window.CAR',
           {'model': v, 'main': main, 'parts': {k: parts[v][k] for k in seen if k in parts[v]},
            'common': shared, 'configs': cfg[v], 'default': i.get('default_pc')})
        index.append({'model': v, 'file': fn, 'name': name, 'img': img, 'base': v in base_models,
                      'mods': sorted(modded[v]), 'n': len(cfg[v])})
    if not index: raise RuntimeError('No cars found in the server mods.')
    js(os.path.join(out, 'common.js'), 'window.COMMON', {k: common[k] for k in used})
    js(os.path.join(out, 'index.js'), 'window.INDEX', {'cars': index, 'mods': len(mods), 'built': when})
    return {'cars': len(index), 'mods': len(mods), 'missing': len(missing), 'unreadable': bad, 'joined': when}

if __name__ == '__main__':
    import sys
    print(build(sys.argv[1], sys.argv[2], sys.argv[3]))
