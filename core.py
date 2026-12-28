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

def thumb(data, size=(360, 203)):
    from PIL import Image
    try:
        im = Image.open(io.BytesIO(data)).convert('RGB'); im.thumbnail(size)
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
                            if pic: info[v]['img'] = thumb(z.read(pic), (256, 144)); break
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

def evaluate(value, variables):
    """A number, or a BeamNG formula such as "$=case($trackwidth_F == nil, $trackoffset_F+0.26, $trackwidth_F)".
    Anything unsupported counts as 0."""
    if num(value): return value
    text = str(value)
    text = text[2:] if text[:2] in ('$=', '$+') else text
    if len(text) > 300: return 0
    env = {'nil': None, 'true': True, 'false': False}
    def name(m):
        key = 'v_' + m[1]
        env[key] = variables.get('$' + m[1])
        return key
    text = re.sub(r'\$(\w+)', name, text).replace('~=', '!=').replace('^', '**')
    try:
        out = _expression(ast.parse(text.strip(), mode='eval').body, env)
        return float(out) if out is not None and math.isfinite(out) else 0
    except Exception: return 0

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
            try: data = jload(z.read(n).decode('utf-8-sig', 'replace'))
            except Exception: continue
            if not isinstance(data, dict): continue
            for name, p in data.items():
                if not isinstance(p, dict) or 'slotType' not in p: continue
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
                                if isinstance(x, dict) and 'nodeOffset' in x: offsets[str(row[col])] = _xyz(x['nodeOffset'], [0, 0, 0])
                out[r[1].lower() + '/' + name] = {'f': flex, 'o': offsets, 'x': _limits(name, p)}
    return out

def _dae_names(path):
    """mesh name -> the .dae file inside the zip that holds it."""
    out = {}
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            if n.lower().endswith('.dae'):
                try: data = z.read(n)
                except Exception: continue
                for m in re.finditer(rb'<node\b[^>]*?\sname="([^"]+)"', data):
                    out.setdefault(m[1].decode('utf-8', 'replace'), n)
        # compiled models fill in whatever the .dae files don't have
        for n in z.namelist():
            if n.lower().endswith('.cdae'):
                try:
                    header, _ = _cdae_header(z.read(n))
                    for name in (header or {}).get('objectNames', []): out.setdefault(name, n)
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

    def placement(n):
        """4x4 matrix that moves a node's vertices into the car."""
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

    mesh_owner = {}
    for o in range(len(objects) // 6):
        name_index, count, first, node = objects[o * 6:o * 6 + 4]
        name = names[name_index]
        node_name = names[nodes[node * 5]] if node >= 0 else name
        for label in (name, node_name):
            if label in wanted and count: mesh_owner.setdefault(first, {})[label] = node

    meshes, materials = [], {}
    total = r.next()
    try:
        for index in range(total):
            kind = r.next()
            if kind == 4:
                continue
            if kind != 0: break  # skinned meshes are laid out differently; car parts don't use them
            for _ in range(6): r.next()  # frames, parent, bounds, center, radius
            verts = r.vector()
            for _ in range(5): r.vector()
            prims, idx = r.vector(), r.vector()
            r.vector(); r.next(); r.next()
            if index in mesh_owner: meshes.append((index, verts, _ints(prims, 'I'), _ints(idx, 'I')))
        else:
            if r.next() == 0:  # no animations, so the material list comes next
                count = r.next()
                while len(materials) < count:
                    v = r.next()
                    if isinstance(v, str): materials[len(materials)] = v
    except (ValueError, IndexError): pass
    found = {}
    for index, verts, prims, idx in meshes:
        floats = _ints(verts, 'f')
        for label, node in mesh_owner[index].items():
            m = placement(node)
            out = array.array('h')
            for i in range(0, len(floats), 3):
                x, y, z = floats[i:i + 3]
                out.extend(max(-32000, min(32000, round((m[k*4]*x + m[k*4+1]*y + m[k*4+2]*z + m[k*4+3]) * 1000))) for k in range(3))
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
                groups.setdefault(materials.get(flags & 0x0FFFFFFF, str(flags & 0x0FFFFFFF)), array.array('I')).extend(tri)
            if len(out) and groups:
                found[label] = {'v': _b64(out), 'g': [[k, _b64(v)] for k, v in groups.items()]}
    return found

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

def _b64(a): return base64.b64encode(a.tobytes()).decode()

def _read_meshes(path, dae, wanted):
    """Vertices (millimetres) and triangles for the wanted nodes of one model file."""
    import xml.etree.ElementTree as ET
    with zipfile.ZipFile(path) as z:
        if z.getinfo(dae).file_size > 250_000_000: return {}
        if dae.lower().endswith('.cdae'): return _read_cdae(z.read(dae), wanted)
        root = ET.fromstring(z.read(dae))
    ns = root.tag[:root.tag.index('}') + 1] if root.tag.startswith('{') else ''
    unit_el = root.find(f'{ns}asset/{ns}unit')
    unit = float(unit_el.get('meter', 1)) if unit_el is not None else 1.0
    y_up = root.findtext(f'{ns}asset/{ns}up_axis') == 'Y_UP'
    geoms = {g.get('id'): g for g in root.iter(ns + 'geometry')}
    found = {}
    def walk(node, parent):
        m = _mat_mul(parent, _local(node, ns))
        name = node.get('name')
        for inst in node.findall(ns + 'instance_geometry'):
            if name in wanted and inst.get('url', '')[1:] in geoms: found.setdefault(name, []).append((geoms[inst.get('url')[1:]], m))
        for c in node.findall(ns + 'node'): walk(c, m)
    for scene in root.iter(ns + 'visual_scene'):
        for n in scene.findall(ns + 'node'): walk(n, IDENTITY)
    out = {}
    for name, items in found.items():
        verts, groups = array.array('h'), {}
        for geom, m in items:
            mesh = geom.find(ns + 'mesh')
            if mesh is None: continue
            sources = {s.get('id'): s for s in mesh.findall(ns + 'source')}
            vert = mesh.find(ns + 'vertices')
            pos_id = next(i.get('source')[1:] for i in vert.findall(ns + 'input') if i.get('semantic') == 'POSITION')
            src = sources[pos_id]
            values = [float(x) for x in src.find(ns + 'float_array').text.split()]
            stride = int(src.find(f'{ns}technique_common/{ns}accessor').get('stride', 3))
            base = len(verts) // 3
            for i in range(0, len(values), stride):
                x, y, z_ = values[i:i + 3]
                p = [(m[r*4]*x + m[r*4+1]*y + m[r*4+2]*z_ + m[r*4+3]) * unit for r in range(3)]
                if y_up: p = [p[0], -p[2], p[1]]
                verts.extend(max(-32000, min(32000, round(v * 1000))) for v in p)
            for tag in ('triangles', 'polylist'):
                for tri in mesh.findall(ns + tag):
                    inputs = tri.findall(ns + 'input')
                    step = max(int(i.get('offset', 0)) for i in inputs) + 1
                    off = next(int(i.get('offset', 0)) for i in inputs if i.get('semantic') == 'VERTEX')
                    p = tri.find(ns + 'p')
                    if p is None or not p.text: continue
                    idx = [int(v) + base for v in p.text.split()[off::step]]
                    if tag == 'polylist':
                        flat, at = [], 0
                        for c in map(int, tri.findtext(ns + 'vcount').split()):
                            for k in range(1, c - 1): flat += (idx[at], idx[at + k], idx[at + k + 1])
                            at += c
                        idx = flat
                    groups.setdefault(tri.get('material') or '', array.array('I')).extend(idx)
        if len(verts) and groups:
            out[name] = {'v': _b64(verts), 'g': [[k, _b64(v)] for k, v in groups.items()]}
    return out

class Models:
    """Finds and converts the meshes for whatever parts are fitted to a car."""
    def __init__(self, launcher, content, cache):
        self.content, self.cache = content, cache
        self.mods = server_mods(launcher)[0]
        self.memory = {}  # indexes for the car on screen only
        self.model, self._catalog = None, None

    def _key(self, kind, path): return f'1|{kind}|{os.path.basename(path)}|{os.path.getsize(path)}'
    def _once(self, kind, path, make):
        key = self._key(kind, path)
        if key not in self.memory: self.memory[key] = _cached(self.cache, key, lambda: make(path))
        return self.memory[key]
    def _parts(self, path): return self._once('jbeam3', path, _jbeam_index)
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
        key = 'catalog1|' + '|'.join(f'{os.path.basename(p)}:{os.path.getsize(p)}' for p in zips)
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
        offsets, instances, limits = {'/': [0, 0, 0]}, [], {}
        for path, name in tree:
            info = lookup(name)
            if not info: continue
            def numbers(v): return [evaluate(x, variables or {}) for x in v]
            for k, v in info.get('x', {}).items():
                v = v if k == 'engineBlockMaterial' else evaluate(v, variables or {})
                if v: limits[k] = v
            off = offsets.get(path, [0, 0, 0])
            for slot in [p for p, _ in tree if p.startswith(path) and p != path and p[len(path):].count('/') == 1]:
                o = numbers(info['o'].get(slot[len(path):-1], [0, 0, 0]))
                offsets[slot] = [off[0] + o[0], off[1] + o[1], off[2] + o[2]]
            for mesh, pos, rot, scale in info['f']:
                pos, rot, scale = numbers(pos), numbers(rot), numbers(scale)
                x = pos[0] + (off[0] if pos[0] >= 0 else -off[0])
                instances.append([name, mesh, [x, pos[1] + off[1], pos[2] + off[2]], rot, scale])
        need = {i[1] for i in instances}
        meshes = {}
        def sources():
            yield from first
            # then only the other mods the catalog says hold something still missing
            extra = {i for n in need - set(meshes) for i in book['meshes'].get(n, [])[:1]}
            yield from (book['zips'][i] for i in sorted(extra) if book['zips'][i] not in first)
        for path in sources():
            if not need - set(meshes): break
            progress('Opening ' + os.path.basename(path))
            try: names = self._names(path)
            except Exception: continue
            by_file = collections.defaultdict(set)
            for n in need - set(meshes):
                if n in names: by_file[names[n]].add(n)
            for dae, wanted in by_file.items():
                progress('Converting ' + os.path.basename(dae))
                missing = []
                for n in wanted:
                    key = self._key('mesh|' + dae + '|' + n, path)
                    f = os.path.join(self.cache, hashlib.sha1(key.encode()).hexdigest()[:20] + '.z')
                    if os.path.isfile(f): meshes[n] = _cached(self.cache, key, dict)
                    else: missing.append(n)
                if missing:
                    try: got = _read_meshes(path, dae, set(missing))
                    except ImportError: continue  # an older exe can't unpack .cdae; try again after it's replaced
                    except Exception: got = {}
                    for n in missing:
                        value = got.get(n, {})
                        meshes[n] = _cached(self.cache, self._key('mesh|' + dae + '|' + n, path), lambda: value)
        return {'meshes': {n: m for n, m in meshes.items() if m}, 'instances': [i for i in instances if meshes.get(i[1])],
                'missing': len({i[1] for i in instances if not meshes.get(i[1])}), 'limits': limits}
