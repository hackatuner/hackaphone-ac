"""Build the tuner database from the server's mods and the base game."""
import json, zipfile, re, os, io, base64, collections, glob, shutil, time

TOK = re.compile(r'//[^\n]*|/\*.*?\*/|("(?:[^"\\]|\\.)*")|([{}\[\]:])|([^\s,{}\[\]:"/]+)', re.S)

def _text(raw):
    try: return raw.decode('utf-8-sig')
    except UnicodeDecodeError: return raw.decode('latin-1')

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

def thumb(data, size=(360, 203)):
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(data)).convert('RGB'); im.thumbnail(size)
        out = io.BytesIO(); im.save(out, 'JPEG', quality=68)
        return 'data:image/jpeg;base64,' + base64.b64encode(out.getvalue()).decode()
    except Exception:
        return None

def mod_key(name):
    """A mod's name without ".zip" and the launcher's hash suffixes, for comparing lists."""
    name = re.sub(r'\.zip$', '', os.path.basename(str(name).strip()), flags=re.I)
    return re.sub(r'(-[0-9a-f]{8})+$', '', name).lower()

def mod_folder(launcher):
    cache_dir = 'Resources'
    try: cache_dir = json.load(open(os.path.join(launcher, 'Launcher.cfg'))).get('CachingDirectory', cache_dir)
    except (OSError, ValueError): pass
    return cache_dir if os.path.isabs(cache_dir) else os.path.join(launcher, cache_dir)

def server_mods(launcher, want=None):
    """Cached mod files for a server: the last one joined, a list of mod names, or 'all'."""
    cache_dir = mod_folder(launcher)
    if want is not None:
        try: files = [f for f in os.listdir(cache_dir) if f.lower().endswith('.zip')]
        except OSError: raise RuntimeError('Mod folder not found: ' + cache_dir)
        newest = {}
        for f in sorted(files, key=lambda f: os.path.getmtime(os.path.join(cache_dir, f))): newest[mod_key(f)] = f
        keys = list(newest) if want == 'all' else list(dict.fromkeys(mod_key(n) for n in want))
        found = [(re.sub(r'(-[0-9a-f]{8})?\.zip$', '', newest[k]), os.path.join(cache_dir, newest[k])) for k in keys if k in newest]
        return found, [k for k in keys if k not in newest], time.strftime('%d/%m/%Y')
    log = os.path.join(launcher, 'Launcher.log')
    try: lines = [x for x in open(log, errors='replace') if 'Mod info:' in x]
    except OSError: raise RuntimeError('No Launcher.log in ' + launcher)
    if not lines:
        raise RuntimeError('The launcher log has no mod list. Join the server once, then rescan.')
    mods = json.loads(lines[-1].split('Mod info:', 1)[1])
    try: cache = os.listdir(cache_dir)
    except OSError: raise RuntimeError('Mod folder not found: ' + cache_dir)
    found, missing = [], []
    for x in mods:
        name = os.path.basename(str(x['file_name']))
        hit = [f for f in cache if f.startswith(name[:-4]) and os.path.getsize(os.path.join(cache_dir, f)) == x['file_size']]
        if hit: found.append((re.sub(r'(-[0-9a-f]{8})?\.zip$', '', name), os.path.join(cache_dir, hit[0])))
        else: missing.append(name)
    return found, missing, lines[-1][1:11]

def read_zip(path, modded):
    """Everything the database needs from one zip, in a form that can be kept on disk."""
    out = {'parts': [], 'cfg': [], 'info': [], 'bad': 0}
    with zipfile.ZipFile(path) as z:
        names = z.namelist(); low = {n.lower(): n for n in names}
        for n in names:
            r = re.match(r'vehicles/([^/]+)/(.*)$', n, re.I)
            if not r: continue
            v, rest = r[1], r[2]; e = rest.lower()
            try:
                if not (e.endswith('.jbeam') or e.endswith('.pc') and '/' not in rest or e == 'info.json'): continue
                if z.getinfo(n).file_size > 30_000_000: raise ValueError('file too large')
                d = jload(_text(z.read(n)))
                if e.endswith('.jbeam'):
                    for k, p in d.items():
                        if isinstance(p, dict) and 'slotType' in p: out['parts'].append([v, k, part(p), nodes_of(p)])
                elif e.endswith('.pc'):
                    img = None
                    for x in ('.jpg', '.png', '.jpeg'):
                        pic = low.get(n[:-3].lower() + x)
                        if pic and modded: img = thumb(z.read(pic)); break
                    out['cfg'].append([v, rest[:-3], d, img])
                else:
                    i = {k: d[k] for k in ('Name', 'Brand', 'default_pc') if k in d}
                    if modded:
                        for x in ('default.jpg', 'default.png'):
                            pic = low.get(f'vehicles/{v}/{x}'.lower())
                            if pic: i['img'] = thumb(z.read(pic), (256, 144)); break
                    out['info'].append([v, i])
            except Exception:
                out['bad'] += 1
    return out

def build(launcher, content, out, progress=lambda done, total, text: None, want=None, cache=None):
    mods, missing, when = server_mods(launcher, want)
    base_zips = sorted(glob.glob(os.path.join(glob.escape(content), '*.zip')))
    if not any(os.path.basename(z).lower() == 'common.zip' for z in base_zips):
        raise RuntimeError('common.zip not found. Point "Game vehicles folder" at BeamNG.drive\\content\\vehicles.')
    parts, extra = collections.defaultdict(dict), {}
    cfg = collections.defaultdict(dict); info = {}; modded = collections.defaultdict(set)
    bad = 0

    def scan(path, src):
        nonlocal bad
        if cache:
            key = f'scan1|{os.path.basename(path)}|{os.path.getsize(path)}|{int(os.path.getmtime(path))}|{bool(src)}'
            found = _cached(cache, key, lambda: read_zip(path, bool(src)))
        else: found = read_zip(path, bool(src))
        bad += found['bad']
        for v, k, p, nodes in found['parts']:
            parts[v][k] = p
            extra[v, k] = nodes
            if src: modded[v].add(src)
        for v, name, d, img in found['cfg']:
            cfg[v][name] = {'pc': d, 'img': img, 'from': src or 'BeamNG'}
            if src: modded[v].add(src)
        for v, i in found['info']: info[v] = {**info.get(v, {}), **i}

    jobs = [(None, z) for z in base_zips] + mods
    for i, (src, path) in enumerate(jobs):
        progress(i, len(jobs), src or os.path.basename(path))
        try: scan(path, src)
        except Exception:
            bad += 1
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
        index.append({'model': v, 'file': fn, 'name': name, 'img': img, 'base': v in base_models, 'brand': i.get('Brand') if isinstance(i.get('Brand'), str) else '',
                      'mods': sorted(modded[v]), 'n': len(cfg[v])})
    if not index: raise RuntimeError('No cars found in the server mods.')
    js(os.path.join(out, 'common.js'), 'window.COMMON', {k: common[k] for k in used})
    js(os.path.join(out, 'index.js'), 'window.INDEX', {'cars': index, 'mods': len(mods), 'built': when})
    return {'cars': len(index), 'mods': len(mods), 'missing': len(missing), 'unreadable': bad, 'joined': when}

if __name__ == '__main__':
    import sys
    print(build(sys.argv[1], sys.argv[2], sys.argv[3]))


# ---------------------------------------------------------------- 3D models
import array, ast, hashlib, math, struct, zlib

def _cached(cache, key, make):
    f = os.path.join(cache, hashlib.sha1(key.encode()).hexdigest()[:20] + '.z')
    try:
        with open(f, 'rb') as h: return json.loads(zlib.decompress(h.read()))
    except (OSError, ValueError, zlib.error): pass
    value = make()
    os.makedirs(cache, exist_ok=True)
    with open(f + '.tmp', 'wb') as h: h.write(zlib.compress(json.dumps(value, separators=(',', ':')).encode(), 1))
    os.replace(f + '.tmp', f)
    return value

def _xyz(d, default):
    if not isinstance(d, dict): return default
    return [d[k] if scalar(d.get(k)) else default[n] for n, k in enumerate('xyz')]

_FUNCTIONS = {'abs': abs, 'min': min, 'max': max, 'floor': math.floor, 'ceil': math.ceil, 'round': round,
              'sqrt': math.sqrt, 'sin': math.sin, 'cos': math.cos, 'square': lambda x: x * x,
              'sign': lambda x: (x > 0) - (x < 0), 'clamp': lambda x, lo, hi: max(lo, min(hi, x))}

def _expression(node, env):
    zero = lambda v: 0 if v is None else v
    if isinstance(node, ast.Constant): return node.value
    if isinstance(node, ast.Name): return env.get(node.id)
    if isinstance(node, ast.UnaryOp):
        v = _expression(node.operand, env)
        if isinstance(node.op, ast.Not): return not v
        return -zero(v) if isinstance(node.op, ast.USub) else zero(v)
    if isinstance(node, ast.BinOp):
        a, b = zero(_expression(node.left, env)), zero(_expression(node.right, env))
        if isinstance(node.op, ast.Add): return a + b
        if isinstance(node.op, ast.Sub): return a - b
        if isinstance(node.op, ast.Mult): return a * b
        if isinstance(node.op, ast.Div): return a / b
        if isinstance(node.op, ast.Mod): return a % b
        if isinstance(node.op, ast.Pow) and abs(b) <= 8: return float(a) ** b
    if isinstance(node, ast.BoolOp):
        for part_ in node.values:
            v = _expression(part_, env)
            if bool(v) == isinstance(node.op, ast.Or): break
        return v
    if isinstance(node, ast.Compare) and len(node.ops) == 1:
        a, b = _expression(node.left, env), _expression(node.comparators[0], env)
        op = type(node.ops[0])
        if op is ast.Eq: return a == b
        if op is ast.NotEq: return a != b
        a, b = zero(a), zero(b)
        return {ast.Lt: a < b, ast.LtE: a <= b, ast.Gt: a > b, ast.GtE: a >= b}[op]
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
        args = [_expression(x, env) for x in node.args]
        if node.func.id == 'case' and len(args) == 3: return args[1] if args[0] else args[2]
        return _FUNCTIONS[node.func.id](*map(zero, args))
    raise ValueError('unsupported formula')

def formula(value, variables):
    """The value of a BeamNG "$=..." formula (a number or a piece name), or None if unsupported."""
    text = str(value)
    text = text[2:] if text[:2] in ('$=', '$+') else text
    if len(text) > 400: return None
    env = {'nil': None, 'true': True, 'false': False}
    def name(m):
        key = 'v_' + m[1].replace('.', '_')
        env[key] = variables.get('$' + m[1])
        return key
    text = re.sub(r'\$([A-Za-z_][\w.]*)', name, text).replace('~=', '!=').replace('^', '**')
    try: return _expression(ast.parse(text.strip(), mode='eval').body, env)
    except Exception: return None

def evaluate(value, variables):
    """A number, or a BeamNG formula such as "$=case($trackwidth_F == nil, $trackoffset_F+0.26, $trackwidth_F)".
    Anything unsupported counts as 0."""
    if num(value): return value
    out = formula(value, variables)
    try: return float(out) if out is not None and math.isfinite(out) else 0
    except (TypeError, ValueError): return 0

# numbers the dyno and the assistant read straight from the fitted parts
LIMIT_KEYS = ('maxRPM', 'maxTorqueRating', 'maxOverTorqueDamage', 'maxPhysicalRPM', 'cylinderWallTemperatureDamageThreshold',
              'engineBlockTemperatureDamageThreshold', 'headGasketDamageThreshold', 'pistonRingDamageThreshold',
              'connectingRodDamageThreshold', 'damageThresholdTemperature', 'radiatorArea', 'radiatorEffectiveness',
              'coolantVolume', 'oilVolume', 'oilRadiatorArea', 'radiatorFanMaxAirSpeed', 'lockTorque', 'lockTorqueCoef',
              'engineBlockMaterial')

def _limits(name, p):
    out = {}
    for section in p.values():
        if isinstance(section, dict):
            for key in LIMIT_KEYS:
                if scalar(section.get(key)) or key == 'engineBlockMaterial' and isinstance(section.get(key), str):
                    out[key] = section[key]
    ends = re.findall(r'_([FR])(?=_|$)', name + '_' + str(p.get('slotType', '')))
    for row in p.get('pressureWheels') or []:
        if isinstance(row, dict) and scalar(row.get('brakeTorque')):
            for e in ends[:1] or ['F', 'R']: out['brakeTorque' + e] = row['brakeTorque']
    return out

def _jbeam_index(path):
    """part name -> model folder, meshes it shows, and offsets it gives its child slots."""
    out = {}
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            r = re.match(r'vehicles/([^/]+)/.*\.jbeam$', n, re.I)
            if not r or z.getinfo(n).file_size > 30_000_000: continue
            try: data = jload(_text(z.read(n)))
            except Exception: continue
            if not isinstance(data, dict): continue
            for name, p in data.items():
                if not isinstance(p, dict) or 'slotType' not in p: continue
                try:
                    flex, state = [], {}
                    for row in p.get('flexbodies') or []:
                        if isinstance(row, dict): state.update(row)
                        elif isinstance(row, list) and row and isinstance(row[0], str) and row[0] != 'mesh':
                            o = dict(state)
                            for x in row[1:]:
                                if isinstance(x, dict): o.update(x)
                            flex.append([row[0], _xyz(o.get('pos'), [0, 0, 0]), _xyz(o.get('rot'), [0, 0, 0]), _xyz(o.get('scale'), [1, 1, 1])])
                    offsets = {}
                    for key, col in (('slots', 0), ('slots2', 0)):
                        for row in rows(p.get(key)):
                            if isinstance(row, list) and row:
                                for x in row[1:]:
                                    if isinstance(x, dict) and ('nodeOffset' in x or 'nodeMove' in x):
                                        offsets[str(row[col])] = [_xyz(x[k], [0, 0, 0]) if k in x else None for k in ('nodeOffset', 'nodeMove')]
                    out[r[1].lower() + '/' + name] = {'f': flex, 'o': offsets, 'x': _limits(name, p)}
                except Exception: continue
    return out

class _Pack:
    """Just enough MessagePack to read BeamNG's .cdae files."""
    def __init__(self, data, at=0): self.d, self.i = data, at
    def take(self, n):
        out = self.d[self.i:self.i + n]
        if len(out) != n: raise ValueError('model file ends early')
        self.i += n
        return out
    def uint(self, n): return int.from_bytes(self.take(n), 'big')
    def next(self):
        c = self.uint(1)
        if c < 0x80: return c
        if c >= 0xe0: return c - 256
        if 0x80 <= c <= 0x8f: return self.map(c & 15)
        if 0x90 <= c <= 0x9f: return [self.next() for _ in range(c & 15)]
        if 0xa0 <= c <= 0xbf: return self.take(c & 31).decode('utf-8', 'replace')
        if c == 0xc0: return None
        if c in (0xc2, 0xc3): return c == 0xc3
        if c in (0xc4, 0xc5, 0xc6): return self.take(self.uint(1 << (c - 0xc4)))
        if c == 0xca: return struct.unpack('>f', self.take(4))[0]
        if c == 0xcb: return struct.unpack('>d', self.take(8))[0]
        if 0xcc <= c <= 0xcf: return self.uint(1 << (c - 0xcc))
        if 0xd0 <= c <= 0xd3: return int.from_bytes(self.take(1 << (c - 0xd0)), 'big', signed=True)
        if c in (0xd9, 0xda, 0xdb): return self.take(self.uint(1 << (c - 0xd9))).decode('utf-8', 'replace')
        if c in (0xdc, 0xdd): return [self.next() for _ in range(self.uint(2 << (c - 0xdc)))]
        if c in (0xde, 0xdf): return self.map(self.uint(2 << (c - 0xde)))
        raise ValueError('unknown data in model file')
    def map(self, n):
        out = {}
        for _ in range(n):
            k = self.next()
            out[k] = self.next()
        return out
    def vector(self):
        count, size, data = self.next(), self.next(), self.next()
        if len(data) != count * size: raise ValueError('bad block in model file')
        return data

def _cdae_header(data):
    """(header dictionary, offset of the body), or (None, 0) for a version we don't read."""
    if len(data) < 9 or struct.unpack_from('<H', data)[0] & 255 != 31: return None, 0
    size = struct.unpack_from('<I', data, 4)[0]
    return _Pack(data[8:8 + size]).next(), 8 + size

def _ints(data, code='i'):
    a = array.array(code)
    a.frombytes(data)
    return a

def _read_cdae(data, wanted):
    header, at = _cdae_header(data)
    if not header: return {}
    body = data[at:]
    if header.get('compression'):
        import zstandard
        if header.get('bodysize', 0) > 600_000_000: return {}
        body = zstandard.ZstdDecompressor().decompress(body, max_output_size=header['bodysize'])
    r = _Pack(body)
    for _ in range(6): r.next()  # sizes and bounds
    nodes = _ints(r.vector())  # name, parent, first object, first child, next sibling
    objects = _ints(r.vector())  # name, mesh count, first mesh, node, next sibling, first decal
    for _ in range(4): r.vector()
    rotations = _ints(r.vector(), 'h')
    translations = _ints(r.vector(), 'f')
    for _ in range(11): r.vector()  # animation tracks, object states, triggers, details
    names = [r.next() for _ in range(r.next())]

    mesh_owner = _owners(nodes, objects, names, wanted)

    meshes, materials = {}, {}
    total = r.next()
    try:
        for index in range(total):
            kind = r.next()
            if kind == 4:
                continue
            if kind != 0: break  # skinned meshes are laid out differently; car parts don't use them
            for _ in range(6): r.next()  # frames, parent, bounds, center, radius
            verts = r.vector()
            tverts = r.vector()
            for _ in range(4): r.vector()
            prims, idx = r.vector(), r.vector()
            r.vector(); r.next(); r.next()
            if index in mesh_owner: meshes[index] = (verts, prims, idx, tverts)
        else:
            if r.next() == 0:  # no animations, so the material list comes next
                count = r.next()
                while len(materials) < count:
                    v = r.next()
                    if isinstance(v, str): materials[len(materials)] = v
    except (ValueError, IndexError): pass
    return _place_binary(meshes, mesh_owner, materials, nodes, rotations, translations)

def _mat_mul(a, b):
    return [sum(a[r * 4 + k] * b[k * 4 + c] for k in range(4)) for r in range(4) for c in range(4)]
IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

def _local(node, ns):
    m = IDENTITY
    for c in node:
        t = c.tag.replace(ns, '')
        if t not in ('matrix', 'translate', 'rotate', 'scale'): continue
        v = [float(x) for x in c.text.split()]
        if t == 'matrix': s = v
        elif t == 'translate': s = [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1]
        elif t == 'scale': s = [v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1]
        else:
            x, y, z, a = v; co, si = math.cos(math.radians(a)), math.sin(math.radians(a)); k = 1 - co
            s = [x*x*k+co, x*y*k-z*si, x*z*k+y*si, 0, y*x*k+z*si, y*y*k+co, y*z*k-x*si, 0, z*x*k-y*si, z*y*k+x*si, z*z*k+co, 0, 0, 0, 0, 1]
        m = _mat_mul(m, s)
    return m

def _unparked(m):
    """BeamNG places a flexbody at the jbeam's `pos` (zero if it has none), not at the model file's node position.
    Authors drag doors, hoods and lights aside while working, so that position must be ignored."""
    return [0.0 if i in (3, 7, 11) else v for i, v in enumerate(m)]

def _b64(a): return base64.b64encode(a.tobytes()).decode()

_BINARY_CAP = 900_000_000  # unpacked size of one model file

def _kind(head):
    """What a model file really is, whatever its extension says: 'xml', 'cdae', 'dts' or None."""
    if head.lstrip(b'\xef\xbb\xbf \r\n\t')[:1] == b'<': return 'xml'
    if len(head) < 4: return None
    version = struct.unpack_from('<H', head)[0]
    if version & 255 == 31: return 'cdae'
    if 24 <= version <= 28: return 'dts'
    return None

def _read_dts(data):
    """Torque's binary model format: BeamNG's .cached.dts and .dts files, which some mods rename to .dae or .cdae.
    Returns the same pieces the .cdae reader works from. Raises ValueError on anything unexpected."""
    version, total, at16, at8 = struct.unpack_from('<IIII', data)
    version &= 255
    if not 26 <= version <= 28 or not 0 <= at16 <= at8 <= total or 16 + total * 4 > len(data): raise ValueError('unsupported model version')
    view = memoryview(data)
    buf32, buf16, buf8 = view[16:16 + at16 * 4], view[16 + at16 * 4:16 + at8 * 4], view[16 + at8 * 4:16 + total * 4]
    at = [0, 0, 0]; guards = [0]
    def take(which, buf, size):
        out = buf[at[which]:at[which] + size]
        if size < 0 or len(out) != size: raise ValueError('model file ends early')
        at[which] += size
        return out
    words = lambda n: take(0, buf32, n * 4)
    shorts = lambda n: take(1, buf16, n * 2)
    chars = lambda n: take(2, buf8, n)
    def get(n=1):
        v = struct.unpack('<%di' % n, words(n))
        return v[0] if n == 1 else v
    def guard():
        n = guards[0]
        a, b, c = get(), struct.unpack('<h', shorts(1))[0], chars(1)[0]
        if a != n or b != ((n + 32768) % 65536 - 32768) or c != n % 256: raise ValueError('model file layout not understood')
        guards[0] += 1
    nodes_n, objects_n, decals_n, subshapes_n, ifl_n, rot_n, trans_n, uni_n, align_n, arb_n, ground_n, states_n, decalstates_n, triggers_n, details_n, meshes_n, names_n = get(17)
    words(2); guard()
    words(11); guard()
    nodes = _ints(words(nodes_n * 5)); guard()
    objects = _ints(words(objects_n * 6)); guard()
    words(decals_n * 5); guard()
    words(ifl_n * 5); guard()
    words(subshapes_n * 3); guard()
    words(subshapes_n * 3); guard()
    rotations = _ints(shorts(nodes_n * 4), 'h'); translations = _ints(words(nodes_n * 3), 'f')
    shorts(rot_n * 4); words(trans_n * 3); guard()
    words(uni_n + align_n * 3 + arb_n * 3); shorts(arb_n * 4); guard()
    words(ground_n * 3); shorts(ground_n * 4); guard()
    words(states_n * 3); guard()
    words(decalstates_n); guard()
    words(triggers_n * 2); guard()
    words(details_n * 13); guard()
    meshes = {}
    for index in range(meshes_n):
        kind = get()
        if kind == 4: continue
        if kind not in (0, 1): raise ValueError('unsupported mesh type')
        guard()
        _, _, parent = get(3)
        words(10)
        nv = get(); shared = parent >= 0
        verts = None if shared else words(nv * 3)
        nt = get(); tverts = None if shared else words(nt * 2)
        nt2 = get(); words(0 if shared else nt2 * 2)
        colors = get(); words(0 if shared else colors)
        if not shared: words(nv * 3); chars(nv)
        prims = words(get() * 3)
        idx = words(get())
        shorts(get())
        words(2); guard()
        if kind == 1:  # skinned mesh: skip the bone weights
            n = get()
            if not shared:
                start = words(n * 3); words(n * 3); chars(n)
                if not len(verts): verts = start
            n = get(); words(0 if shared else n * 16)
            n = get(); words(0 if shared else n * 3)
            n = get(); words(0 if shared else n)
            guard()
        if shared and parent in meshes: verts, tverts = meshes[parent][0], meshes[parent][3]
        if verts is not None: meshes[index] = (verts, prims, idx, tverts)
    names = []
    for _ in range(names_n):
        end = at[2]
        while buf8[end]: end += 1
        names.append(bytes(buf8[at[2]:end]).decode('utf-8', 'replace')); at[2] = end + 1
    materials, p = {}, 16 + total * 4
    try:  # sequences (cars have none), then the material names
        if struct.unpack_from('<i', data, p)[0] == 0:
            count = struct.unpack_from('<i', data, p + 5)[0]; p += 9
            for i in range(min(count, 5000)):
                n = data[p]; materials[i] = data[p + 1:p + 1 + n].decode('utf-8', 'replace'); p += 1 + n
    except (struct.error, IndexError): pass
    return nodes, objects, rotations, translations, names, meshes, materials

def _owners(nodes, objects, names, wanted):
    """mesh number -> {wanted name: node it sits on}"""
    owners = {}
    for o in range(len(objects) // 6):
        name_index, count, first, node = objects[o * 6:o * 6 + 4]
        name = names[name_index]
        node_name = names[nodes[node * 5]] if node >= 0 else name
        for label in (name, node_name):
            if label in wanted and count: owners.setdefault(first, {})[label] = node
    return owners

def _place_binary(meshes, owners, materials, nodes, rotations, translations):
    """Turn raw vertex and triangle blocks into the form the page draws."""
    def placement(n):
        m = IDENTITY
        for _ in range(64):
            if n < 0: break
            x, y, z, w = (v / 32767 for v in rotations[n * 4:n * 4 + 4])
            k = 2 / ((x*x + y*y + z*z + w*w) or 1)
            t = translations[n * 3:n * 3 + 3]
            # Torque quaternions turn the other way round from the usual textbook form
            local = [1-k*(y*y+z*z), k*(x*y+z*w), k*(x*z-y*w), t[0],
                     k*(x*y-z*w), 1-k*(x*x+z*z), k*(y*z+x*w), t[1],
                     k*(x*z+y*w), k*(y*z-x*w), 1-k*(x*x+y*y), t[2], 0, 0, 0, 1]
            m = _mat_mul(local, m)
            n = nodes[n * 5 + 1]
        return m
    found = {}
    for index, (verts, prims, idx, tverts) in meshes.items():
        if index not in owners: continue
        floats, prims, idx = _ints(verts, 'f'), _ints(prims, 'I'), _ints(idx, 'I')
        coords = _ints(tverts, 'f') if tverts is not None and len(tverts) else []
        for label, node in owners[index].items():
            m = _unparked(placement(node))
            out = array.array('h')
            for i in range(0, len(floats), 3):
                x, y, z = floats[i:i + 3]
                for k in (0, 4, 8):
                    v = (m[k]*x + m[k+1]*y + m[k+2]*z + m[k+3]) * 1000
                    out.append(int(max(-32000, min(32000, v))) if v == v else 0)
            groups = {}
            for p in range(0, len(prims), 3):
                start, count, flags = prims[p:p + 3]
                tri = idx[start:start + count]
                if flags & 0xC0000000 == 0x40000000:  # strip
                    flat = array.array('I')
                    for j in range(len(tri) - 2):
                        a, b, c = tri[j:j + 3]
                        if a != b and b != c and a != c: flat.extend((b, a, c) if j & 1 else (a, b, c))
                    tri = flat
                mat = flags & 0x0FFFFFFF
                groups.setdefault(materials.get(mat, str(mat)), array.array('I')).extend(tri)
            if len(out) and groups:
                g = []
                for k, v in groups.items():
                    g.append([k, _b64(v)])
                    if coords and (_DECAL.search(k) or _DECAL.search(label)) and len(v) < 60000 and max(v, default=0) * 2 + 1 < len(coords):
                        uv = array.array('f')
                        for i in v: uv.extend((coords[i * 2], 1 - coords[i * 2 + 1]))
                        g[-1].append(_b64(uv))
                found[label] = {'v': _b64(out), 'g': g}
    return found

def _fragment(data):
    """Parse one piece of a Collada file, forgiving stray control characters and bare ampersands."""
    import xml.etree.ElementTree as ET
    try: return ET.fromstring(data)
    except ET.ParseError:
        data = re.sub(rb'[\x00-\x08\x0b\x0c\x0e-\x1f]', b'', data)
        data = re.sub(rb'&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)', b'&amp;', data)
        return ET.fromstring(data.decode('utf-8', 'replace').encode('utf-8'))

def _block(data, tag, at=0):
    """The bytes of the first <tag ...>...</tag> at or after `at`, or None."""
    m = re.compile(b'<' + tag + rb'[\s>]').search(data, at)
    if not m: return None
    end = data.find(b'</' + tag + b'>', m.start())
    return None if end < 0 else data[m.start():end + len(tag) + 3]

def _starts(data, tag):
    """id -> where each <tag id="..."> begins."""
    return {m[1].decode('utf-8', 'replace'): m.start() for m in re.finditer(b'<' + tag + rb'\b[^>]*?\sid="([^"]*)"', data)}

def _read_collada(data, wanted):
    """Read only the pieces that are asked for, so a 600 MB file never has to be parsed whole."""
    head = data[:20000]
    unit = re.search(rb'<unit\b[^>]*?meter="([^"]+)"', head)
    unit = float(unit[1]) if unit else 1.0
    y_up = re.search(rb'<up_axis>\s*Y_UP', head) is not None
    geometry_at, controller_at = _starts(data, b'geometry'), _starts(data, b'controller')
    library = _block(data, b'library_nodes')
    shared_nodes = {n.get('id'): n for n in _fragment(library).iter('node')} if library else {}
    found = {}
    def source_of(ref, controller):
        if not controller: return ref
        if ref not in controller_at: return None
        piece = _block(data, b'controller', controller_at[ref])
        skin = _fragment(piece).find('skin') if piece else None
        return skin.get('source', '')[1:] if skin is not None else None
    def walk(node, parent, inherited, depth):
        if depth > 40: return
        m = _mat_mul(parent, _local(node, ''))
        name = node.get('name')
        label = name if name in wanted else inherited
        for kind in ('instance_geometry', 'instance_controller'):
            for inst in node.findall(kind):
                if label:
                    gid = source_of(inst.get('url', '')[1:], kind == 'instance_controller')
                    if gid in geometry_at: found.setdefault(label, []).append((gid, _unparked(m)))
        for inst in node.findall('instance_node'):
            target = shared_nodes.get(inst.get('url', '')[1:])
            if target is not None: walk(target, m, label, depth + 1)
        for c in node.findall('node'): walk(c, m, inherited, depth + 1)
    at = 0
    while True:
        scenes = _block(data, b'visual_scene', at)
        if not scenes: break
        at = data.find(scenes, at) + len(scenes)
        for n in _fragment(scenes).findall('node'): walk(n, IDENTITY, None, 0)

    raw = {}  # name -> (vertex list in metres, {material: indices})
    for name, items in found.items():
        verts, groups, maps = array.array('f'), {}, {}
        for gid, m in items:
            try:
                piece = _block(data, b'geometry', geometry_at[gid])
                mesh = _fragment(piece).find('mesh') if piece else None
                if mesh is None: continue
                sources = {s.get('id'): s for s in mesh.findall('source')}
                vert = mesh.find('vertices')
                pos_id = next(i.get('source')[1:] for i in vert.findall('input') if i.get('semantic') == 'POSITION')
                src = sources[pos_id]
                values = array.array('f', map(float, src.find('float_array').text.split()))
                accessor = src.find('technique_common/accessor')
                stride = int(accessor.get('stride', 3)) if accessor is not None else 3
                base = len(verts) // 3
                for i in range(0, len(values) - 2, stride):
                    x, y, z = values[i], values[i + 1], values[i + 2]
                    p = [(m[r]*x + m[r+1]*y + m[r+2]*z + m[r+3]) * unit for r in (0, 4, 8)]
                    if y_up: p = [p[0], -p[2], p[1]]
                    verts.extend(p)
                for tag in ('triangles', 'polylist'):
                    for tri in mesh.findall(tag):
                        inputs = tri.findall('input')
                        p = tri.find('p')
                        if p is None or not p.text: continue
                        step = max(int(i.get('offset', 0)) for i in inputs) + 1
                        off = next(int(i.get('offset', 0)) for i in inputs if i.get('semantic') == 'VERTEX')
                        numbers_ = p.text.split()
                        idx = array.array('I', (int(v) + base for v in numbers_[off::step]))
                        material = tri.get('material') or ''
                        corner = None  # which texture coordinate each corner uses
                        if _DECAL.search(material) or _DECAL.search(name):
                            tex = next((i for i in inputs if i.get('semantic') == 'TEXCOORD' and i.get('set', '0') in ('0', '1')), None)
                            if tex is not None and len(idx) < 60000:
                                source = sources[tex.get('source')[1:]]
                                acc = source.find('technique_common/accessor')
                                wide = int(acc.get('stride', 2)) if acc is not None else 2
                                values_ = array.array('f', map(float, source.find('float_array').text.split()))
                                corner = [(values_[int(c) * wide], values_[int(c) * wide + 1]) for c in numbers_[int(tex.get('offset', 0))::step]]
                        if tag == 'polylist':
                            flat, order, k0 = array.array('I'), [], 0
                            for c in map(int, tri.findtext('vcount').split()):
                                for k in range(1, c - 1):
                                    flat.extend((idx[k0], idx[k0 + k], idx[k0 + k + 1])); order.extend((k0, k0 + k, k0 + k + 1))
                                k0 += c
                            idx = flat
                            if corner: corner = [corner[i] for i in order]
                        have = groups.setdefault(material, array.array('I'))
                        if corner and len(corner) == len(idx) and len(maps.get(material, ())) == len(have) * 2:
                            maps.setdefault(material, array.array('f')).extend(x for pair in corner for x in pair)
                        have.extend(idx)
            except Exception:  # one broken piece doesn't cost the rest
                continue
        if len(verts) and groups: raw[name] = (verts, groups, maps)
    # some exports are in centimetres without saying so
    size = max((max(v[a::3]) - min(v[a::3]) for v, _, _ in raw.values() for a in range(3)), default=0)
    shrink = .01 if size > 30 else 1
    out = {}
    for name, (verts, groups, maps) in raw.items():
        mm = array.array('h', (int(max(-32000, min(32000, v * 1000 * shrink))) if v == v else 0 for v in verts))
        out[name] = {'v': _b64(mm), 'g': [[k, _b64(v)] + ([_b64(maps[k])] if len(maps.get(k, ())) == len(v) * 2 else []) for k, v in groups.items()]}
    return out

def _read_meshes(path, dae, wanted):
    """Vertices (millimetres) and triangles for the wanted pieces of one model file."""
    with zipfile.ZipFile(path) as z:
        if z.getinfo(dae).file_size > _BINARY_CAP: return {}
        data = z.read(dae)
    kind = _kind(data[:64])
    if kind == 'xml': return _read_collada(data, wanted)
    if kind == 'cdae': return _read_cdae(data, wanted)
    if kind == 'dts':
        nodes, objects, rotations, translations, names, meshes, materials = _read_dts(data)
        return _place_binary(meshes, _owners(nodes, objects, names, wanted), materials, nodes, rotations, translations)
    return {}

_DECAL = re.compile(r'badge|logo|emblem|letter|symbol|grill|roundel', re.I)
_HIDDEN = re.compile(r'(_lod\d|lod\d+$|colmesh|collision|_col$|^col_|__slod|^nulldetail|^start\d*$|^base\d*$|^detail\d)', re.I)

_BODY = re.compile(r'unibody|body|shell|chassis|cabin|door(?!glass|panel)|fender|hood|bonnet|trunk|tailgate|bumper(?!bar|sig)|roof|quarter', re.I)

def has_body(instances, meshes):
    """True when something like an outer shell is among the pieces: one big panel set, or several body panels."""
    panels = set()
    for _, name, _, _, _ in instances:
        m = meshes.get(name)
        if not m: continue
        a = array.array('h', base64.b64decode(m['v']))
        if not a: continue
        ext = [max(a[i::3]) - min(a[i::3]) for i in range(3)]
        if ext[1] > 2000 and ext[0] > 1000 and ext[2] > 400: return True
        if _BODY.search(name) and max(ext) > 500: panels.add(name)
    return len(panels) >= 4

def _dae_names(path):
    """piece name -> the model file inside the zip that holds it. Readable Collada wins over compiled copies."""
    out = {}
    with zipfile.ZipFile(path) as z:
        files = [n for n in z.namelist() if n.lower().endswith(('.dae', '.cdae', '.dts'))]
        kinds = {}
        for n in files:
            try:
                with z.open(n) as f: kinds[n] = _kind(f.read(64))
            except Exception: kinds[n] = None
        for want in ('xml', 'cdae', 'dts'):
            for n in files:
                if kinds[n] != want: continue
                try:
                    if z.getinfo(n).file_size > _BINARY_CAP: continue
                    data = z.read(n)
                    if want == 'xml':
                        for m in re.finditer(rb'<node\b[^>]*?\sname="([^"]+)"', data):
                            out.setdefault(m[1].decode('utf-8', 'replace'), n)
                    elif want == 'cdae':
                        header, _ = _cdae_header(data)
                        for name in (header or {}).get('objectNames', []): out.setdefault(name, n)
                    else:
                        _, objects, _, _, names, _, _ = _read_dts(data)
                        for o in range(len(objects) // 6): out.setdefault(names[objects[o * 6]], n)
                except Exception: continue
    return out

class Models:
    """Finds and converts the meshes for whatever parts are fitted to a car."""
    def __init__(self, launcher, content, cache, want=None):
        self.content, self.cache = content, cache
        self.mods = server_mods(launcher, want)[0]
        self.memory = {}  # indexes for the car on screen only
        self.model, self._catalog = None, None

    def _key(self, kind, path): return f'3|{kind}|{os.path.basename(path)}|{os.path.getsize(path)}'
    def _once(self, kind, path, make):
        key = self._key(kind, path)
        if key not in self.memory: self.memory[key] = _cached(self.cache, key, lambda: make(path))
        return self.memory[key]
    def _textures(self, meshes, zips, folder, progress):
        """Pictures for the badge, logo and grille materials, read from the mods' own material files."""
        need = {g[0] for m in meshes.values() for g in m['g'] if len(g) > 2}
        if not need: return {}
        plain = lambda s: re.sub(r'[-_]material$', '', str(s).strip(), flags=re.I).lower()
        wanted = {plain(n): n for n in need}
        defs, files, opened, out = {}, {}, [], {}
        try:
            for path in zips:
                try: z = zipfile.ZipFile(path)
                except Exception: continue
                opened.append(z)
                for n in z.namelist():
                    low = n.lower()
                    if low.endswith(('.png', '.dds', '.jpg', '.jpeg')): files.setdefault(low, (z, n))
                    elif low.endswith('materials.json') and low.startswith(('vehicles/' + folder.lower() + '/', 'vehicles/common/')):
                        try:
                            if z.getinfo(n).file_size > 8_000_000: continue
                            for key, d in jload(_text(z.read(n))).items():
                                if not isinstance(d, dict): continue
                                for label in (d.get('mapTo'), d.get('name'), key):
                                    if label and plain(label) in wanted: defs.setdefault(plain(label), d)
                        except Exception: continue
            def find(ref):
                if not isinstance(ref, str) or not ref: return None
                low = ref.replace('\\', '/').lower()
                at = low.find('vehicles/')
                low = low[at:] if at >= 0 else low.lstrip('/')
                stem = os.path.splitext(low)[0]
                for name in (low, stem + '.dds', stem + '.png', stem + '.color.dds', stem + '.color.png'):
                    if name in files: return files[name]
            from PIL import Image
            def picture(hit):
                z, n = hit
                if z.getinfo(n).file_size > 24_000_000: return None
                im = Image.open(io.BytesIO(z.read(n))); im.load(); im.thumbnail((512, 512))
                return im
            for key, d in list(defs.items())[:40]:
                try:
                    stages = [s for s in d.get('Stages', []) if isinstance(s, dict)]
                    colour = next((h for s in stages for h in [find(s.get('baseColorMap') or s.get('colorMap') or s.get('diffuseMap'))] if h), None)
                    if not colour: continue
                    im = picture(colour)
                    if im is None: continue
                    im = im.convert('RGBA')
                    cut = next((h for s in stages for h in [find(s.get('opacityMap'))] if h), None)
                    if cut and cut != colour:
                        mask = picture(cut)
                        if mask is not None:
                            mask = mask.getchannel('A') if mask.mode == 'RGBA' and mask.getextrema()[3][0] < 250 else mask.convert('L')
                            im.putalpha(mask.resize(im.size))
                    buf = io.BytesIO(); im.save(buf, 'PNG')
                    if buf.tell() < 900_000: out[wanted[key]] = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()
                except Exception: continue
        finally:
            for z in opened: z.close()
        return out

    def _parts(self, path): return self._once('jbeam5', path, _jbeam_index)
    def _names(self, path): return self._once('models', path, _dae_names)

    def _zips(self, model, car_mods):
        base = [os.path.join(self.content, f) for f in (model + '.zip',)]
        common = [os.path.join(self.content, 'common.zip')]
        own = [p for n, p in self.mods if n in car_mods]
        return [p for p in own + base + common if os.path.isfile(p)]

    def catalog(self, progress=lambda text: None):
        """Which zip holds each part and mesh. Built once per mod list, so a car click never searches every mod."""
        if self._catalog: return self._catalog
        zips = [p for p in [os.path.join(self.content, 'common.zip')] + [p for n, p in self.mods] if os.path.isfile(p)]
        key = 'catalog4|' + '|'.join(f'{os.path.basename(p)}:{os.path.getsize(p)}' for p in zips)
        def make():
            parts, meshes = {}, {}
            for i, path in enumerate(zips):
                progress(f'Indexing mods once: {i + 1} of {len(zips)}, {os.path.basename(path)}')
                try:
                    for k in _cached(self.cache, self._key('jbeam3', path), lambda: _jbeam_index(path)): parts.setdefault(k, []).append(i)
                except Exception: pass
                try:
                    for k in _cached(self.cache, self._key('models', path), lambda: _dae_names(path)): meshes.setdefault(k, []).append(i)
                except Exception: pass
            return {'parts': parts, 'meshes': meshes}
        self._catalog = _cached(self.cache, key, make)
        self._catalog['zips'] = zips  # full paths are this computer's, so they aren't cached
        return self._catalog

    def load(self, model, car_mods, tree, progress=lambda text: None, variables=None):
        """tree: [[slot path, part name], ...] with parents before children."""
        if model != self.model:  # keep only one car's indexes in memory
            self.memory, self.model = {}, model
        first = self._zips(model, set(car_mods))
        book = self.catalog(progress)
        folder = model.lower()
        def table(path):
            try: return self._parts(path)
            except Exception: return {}
        def lookup(name):
            keys = (folder + '/' + name, 'common/' + name)
            for key in keys:
                for path in first:
                    found = table(path).get(key)
                    if found: return found
            for key in keys:  # a part from another mod: open just that one
                for i in book['parts'].get(key, [])[:1]:
                    found = table(book['zips'][i]).get(key)
                    if found: return found
        offsets, instances, limits = {'/': [[0] * 3, [0] * 3]}, [], {}
        for path, name in tree:
            info = lookup(name)
            if not info: continue
            def numbers(v): return [evaluate(x, variables or {}) for x in v]
            for k, v in info.get('x', {}).items():
                v = v if k == 'engineBlockMaterial' else evaluate(v, variables or {})
                if v: limits[k] = v
            shift, move = offsets.get(path, ([0] * 3, [0] * 3))  # nodeOffset (mirrored left/right) and nodeMove (not)
            for slot in [p for p, _ in tree if p.startswith(path) and p != path and p[len(path):].count('/') == 1]:
                # as in the game, a slot's own setting replaces the inherited one rather than adding to it
                own = info['o'].get(slot[len(path):-1], (None, None))
                offsets[slot] = [numbers(a) if a else b for a, b in zip(own, (shift, move))]
            for mesh, pos, rot, scale in info['f']:
                if mesh.startswith('$'):
                    mesh = formula(mesh, variables or {})
                    if not isinstance(mesh, str): continue
                pos, rot, scale = numbers(pos), numbers(rot), numbers(scale)
                x = pos[0] + (shift[0] if pos[0] >= 0 else -shift[0]) + move[0]
                instances.append([name, mesh, [x, pos[1] + shift[1] + move[1], pos[2] + shift[2] + move[2]], rot, scale])
        tyres = sorted({name for path, name in tree if re.search(r'tire|tyre', path.rstrip('/').rsplit('/', 1)[-1], re.I)})
        need = {i[1] for i in instances}
        meshes, used = {}, set()
        def plain(n): return re.sub(r'[\s_\-.]+', '', re.sub(r'(_lod\d+|\.\d{3})$', '', n, flags=re.I)).lower()
        def convert(path, request):
            """request: {name in the model file: name the part asks for}"""
            try: names = self._names(path)
            except Exception: return
            by_file = collections.defaultdict(dict)
            for stored, asked in request.items():
                if asked not in meshes and stored in names: by_file[names[stored]][stored] = asked
            for dae, wanted in by_file.items():
                progress('Converting ' + os.path.basename(dae))
                todo = {}
                for stored, asked in wanted.items():
                    key = self._key('mesh3|' + dae + '|' + stored, path)
                    f = os.path.join(self.cache, hashlib.sha1(key.encode()).hexdigest()[:20] + '.z')
                    hit = _cached(self.cache, key, dict) if os.path.isfile(f) else None
                    if hit: meshes[asked] = hit
                    else: todo[stored] = asked
                if not todo: continue
                try: got = _read_meshes(path, dae, set(todo))
                except Exception as e:
                    progress(f'Could not read {os.path.basename(dae)}: {e}')
                    continue  # nothing is cached, so a later version can try again
                for stored, asked in todo.items():
                    if stored in got:
                        meshes[asked] = got[stored]
                        _cached(self.cache, self._key('mesh3|' + dae + '|' + stored, path), lambda: got[stored])
        def sources():
            yield from first
            # then only the other mods the catalog says hold something still missing
            extra = {i for n in need - set(meshes) for i in book['meshes'].get(n, [])[:1]}
            yield from (book['zips'][i] for i in sorted(extra) if book['zips'][i] not in first)
        for path in sources():
            if not need - set(meshes): break
            progress('Opening ' + os.path.basename(path))
            convert(path, {n: n for n in need - set(meshes)})
        # names that differ only in capitals, separators or an export suffix
        for path in first:
            if not need - set(meshes): break
            try: close = {plain(k): k for k in self._names(path)}
            except Exception: continue
            convert(path, {close[plain(n)]: n for n in need - set(meshes) if plain(n) in close})
        fallback = False
        if sum(i[1] in meshes for i in instances) < 3:
            # never an empty garage: show whatever the car's own model files contain
            for path in first:
                try: names = self._names(path)
                except Exception: continue
                own = {k: k for k, f in names.items() if f.lower().startswith('vehicles/' + folder + '/') and not _HIDDEN.search(k)}
                if len(own) < 3: continue
                progress('Showing the whole model from ' + os.path.basename(path))
                convert(path, dict(list(own.items())[:400]))
                extra = [['', k, [0, 0, 0], [0, 0, 0], [1, 1, 1]] for k in own if k in meshes]
                if extra:
                    instances, fallback = extra, True
                    break
        rescued = 0
        if not fallback and not has_body(instances, meshes):
            # wheels and an engine alone: bring in one of each body panel from the car's own model files
            for path in first:
                try: names = self._names(path)
                except Exception: continue
                own = {k: k for k, f in names.items() if f.lower().startswith('vehicles/' + folder + '/') and _BODY.search(k) and not _HIDDEN.search(k)}
                if not own: continue
                progress('Restoring the body from ' + os.path.basename(path))
                convert(path, dict(list(own.items())[:200]))
                best = {}
                for k in own:
                    if k not in meshes: continue
                    side = re.search(r'(?:^|_)(fl|fr|rl|rr|f|r)(?:_|$)', k, re.I)
                    slot = (_BODY.search(k)[0].lower(), side[1].lower() if side else '')
                    if slot not in best or len(meshes[k]['v']) > len(meshes[best[slot]]['v']): best[slot] = k
                have = {i[1] for i in instances}
                extra = [['', k, [0, 0, 0], [0, 0, 0], [1, 1, 1]] for k in best.values() if k not in have]
                instances += extra; rescued += len(extra)
                if has_body(instances, meshes): break
        lost = sorted({i[1] for i in instances if i[1] not in meshes})
        textures = {}
        try: textures = self._textures(meshes, first, folder, progress)
        except Exception as e: progress(f'Badges skipped: {e}')
        return {'tyres': tyres, 'textures': textures, 'rescued': rescued, 'body': has_body(instances, meshes), 'meshes': meshes, 'instances': [i for i in instances if i[1] in meshes],
                'missing': len(lost), 'lost': lost, 'limits': limits, 'fallback': fallback}
