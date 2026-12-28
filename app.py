"""Hacka Beam Tune desktop window."""
import base64, glob, hashlib, json, os, re, shutil, socket, socketserver, string, sys, threading, time, traceback, urllib.request
import core, updater

RES = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
LOCAL = os.environ.get('LOCALAPPDATA') or os.path.expanduser('~')
HOME = os.path.join(LOCAL, 'BeamMPServerTuner')
SETTINGS = os.path.join(HOME, 'settings.json')
VERSION, UPDATE_DIR = 6, None

CRASHES = os.path.join(LOCAL, 'HacksBeamTune', 'crash_logs')

def crash_log(text):
    """One timestamped file per day, so a problem can be looked at afterwards."""
    try:
        os.makedirs(CRASHES, exist_ok=True)
        with open(os.path.join(CRASHES, time.strftime('%Y-%m-%d') + '.log'), 'a', encoding='utf-8') as f:
            f.write(f"--- {time.strftime('%H:%M:%S')} version {VERSION}\n{text}\n")
    except OSError: pass

def watch():
    sys.excepthook = lambda *e: crash_log(''.join(traceback.format_exception(*e)))
    threading.excepthook = lambda a: crash_log(''.join(traceback.format_exception(a.exc_type, a.exc_value, a.exc_traceback)))

def write_whole(path, data):
    """Write beside the file, then swap it in, so a crash never leaves half a config."""
    tmp = path + '.tmp'
    with open(tmp, 'wb') as f:
        f.write(data); f.flush(); os.fsync(f.fileno())
    os.replace(tmp, path)

def version_key(p): return [int(x) for x in re.findall(r'\d+', os.path.basename(p))]

def ini_values(path):
    try: text = open(path, encoding='utf-8-sig', errors='replace').read()
    except OSError: return []
    out = []
    for line in text.splitlines():
        if '=' in line and not line.lstrip().startswith((';', '#')):
            v = os.path.expandvars(line.split('=', 1)[1].strip().strip('"'))
            if os.path.isabs(v): out.append(v)
    return out

def vehicles_under(root):
    vers = sorted((d for d in glob.glob(os.path.join(glob.escape(root), '*')) if re.fullmatch(r'\d+\.\d+', os.path.basename(d))), key=version_key, reverse=True)
    for d in [os.path.join(root, 'current'), *vers, root]:
        v = d if os.path.basename(d).lower() == 'vehicles' else os.path.join(d, 'vehicles')
        if os.path.isdir(v) and os.path.isdir(os.path.join(os.path.dirname(v), 'settings')): return v

def game_dirs():
    out = []
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Valve\Steam') as k:
            steam = winreg.QueryValueEx(k, 'SteamPath')[0]
        libs = [steam]
        try:
            vdf = open(os.path.join(steam, 'steamapps', 'libraryfolders.vdf'), encoding='utf-8', errors='replace').read()
            libs += [p.replace('\\\\', '\\') for p in re.findall(r'"path"\s+"([^"]+)"', vdf)]
        except OSError: pass
        out = [os.path.join(p, 'steamapps', 'common', 'BeamNG.drive') for p in libs]
    except (ImportError, OSError): pass
    return out + [f'{d}:\\SteamLibrary\\steamapps\\common\\BeamNG.drive' for d in string.ascii_uppercase[2:]]

def launcher_dirs():
    c = [os.path.join(os.environ.get('APPDATA', ''), 'BeamMP-Launcher')]
    for d in string.ascii_uppercase[2:]:
        c += [f'{d}:\\BeamMP-Launcher', f'{d}:\\BeamMP-Launcher\\BeamMP-Launcher']
    logs = [x for x in c if os.path.isfile(os.path.join(x, 'Launcher.log'))]
    return sorted(logs, key=lambda x: os.path.getmtime(os.path.join(x, 'Launcher.log')), reverse=True)

def detect():
    games = [g for g in game_dirs() if os.path.isdir(os.path.join(g, 'content', 'vehicles'))]
    launchers = launcher_dirs()
    if launchers:
        try:
            for line in open(os.path.join(launchers[0], 'Launcher.log'), errors='replace'):
                if 'GameDir from' in line:
                    g = line.split('ini:', 1)[-1].strip()
                    if os.path.isdir(os.path.join(g, 'content', 'vehicles')): games.insert(0, g)
        except OSError: pass
    roots = []
    inis = [os.path.join(LOCAL, 'BeamNG', 'BeamNG.drive.ini'), os.path.join(LOCAL, 'BeamNG.drive', 'BeamNG.drive.ini')]
    inis = [os.path.join(g, 'startup.ini') for g in games] + inis
    for ini in inis: roots += ini_values(ini)
    roots += [os.path.join(LOCAL, 'BeamNG', 'BeamNG.drive'), os.path.join(LOCAL, 'BeamNG.drive'),
              os.path.join(os.path.expanduser('~'), 'Documents', 'BeamNG.drive')]
    vehicles = next((v for v in map(vehicles_under, roots) if v), '')
    return {'vehicles': vehicles, 'launcher': launchers[0] if launchers else '',
            'content': os.path.join(games[0], 'content', 'vehicles') if games else ''}

# ---- servers: profiles from the launcher log, favourites and the public list ----
LIST_URL = 'https://backend.beammp.com/servers-info'
ALL = 'all'

def clean(name): return re.sub(r'\^.', '', str(name or '')).strip()

def read_json(path, default):
    try:
        with open(path, encoding='utf-8-sig', errors='replace') as f: return json.load(f)
    except (OSError, ValueError): return default

def log_sessions(launcher):
    """[(when joined, [mod names])] from Launcher.log and any rotated copies, oldest first."""
    out = []
    for path in glob.glob(os.path.join(glob.escape(launcher), 'Launcher.log*')):
        try:
            with open(path, errors='replace') as f:
                for line in f:
                    if 'Mod info:' not in line: continue
                    try:
                        mods = [core.mod_key(m['file_name']) for m in json.loads(line.split('Mod info:', 1)[1])]
                        stamp = time.mktime(time.strptime(line[1:20], '%d/%m/%Y %H:%M:%S'))
                        out.append((stamp, mods))
                    except (ValueError, KeyError, TypeError, OverflowError): continue
        except OSError: continue
    return sorted(out, key=lambda x: x[0])

def live_mods(entry): return [core.mod_key(m) for m in str(entry.get('modlist', '')).replace('/', '').split(';') if m.strip()]
def address(entry): return f"{entry.get('ip')}:{entry.get('port')}"

def fetch_list():
    req = urllib.request.Request(LIST_URL, headers={'User-Agent': 'HackaBeamTune'})
    with urllib.request.urlopen(req, timeout=20) as r: data = json.loads(r.read(40_000_000))
    return [e for e in data if isinstance(e, dict)]

def overlap(a, b):
    a, b = set(a), set(b)
    return len(a & b) / len(a | b) if a | b else 0

def merge_profiles(saved, sessions, favourites, live):
    """Saved profiles plus whatever the logs, favourites and live list now tell us."""
    profiles = {p['id']: p for p in saved if isinstance(p, dict) and p.get('id')}
    by_address = {address(e): e for e in live}
    for fav in favourites if isinstance(favourites, list) else []:
        if not isinstance(fav, dict) or not fav.get('ip'): continue
        a = address(fav)
        p = profiles.setdefault(a, {'id': a, 'mods': [], 'seen': 0})
        p.update(name=clean(fav.get('sname')) or a, ip=fav.get('ip'), port=fav.get('port'), map=fav.get('map', ''))
    for a, p in profiles.items():
        entry = by_address.get(a)
        if entry and live_mods(entry) and not p.get('custom'): p['mods'] = live_mods(entry)
    for stamp, mods in sessions:
        if not mods: continue
        # which server was this? the log doesn't say, so compare mod lists, then the map
        best = max(((overlap(mods, live_mods(e)), address(e), e) for e in live if e.get('modlist')), default=(0, '', None))
        if best[0] >= .6:
            key, info = best[1], {'name': clean(best[2].get('sname')), 'ip': best[2].get('ip'), 'port': best[2].get('port')}
        else:
            hit = next((p for p in profiles.values() if p.get('ip') and overlap(mods, p.get('mods', [])) >= .6), None)
            if not hit:
                maps = [p for p in profiles.values() if p.get('ip') and core.mod_key(str(p.get('map', '')).split('/levels/')[-1].split('/')[0]) in mods]
                hit = maps[0] if len(maps) == 1 else None
            if hit: key, info = hit['id'], {}
            else:
                same = next((p for p in profiles.values() if overlap(mods, p.get('mods', [])) >= .9), None)
                key, info = (same['id'], {}) if same else ('joined-' + str(int(stamp)), {'name': 'Server joined ' + time.strftime('%d %b %H:%M', time.localtime(stamp))})
        holder = 'joined-' + str(int(stamp))
        if key != holder and not profiles.get(holder, {}).get('renamed'): profiles.pop(holder, None)
        p = profiles.setdefault(key, {'id': key, 'seen': 0})
        renamed = p.get('renamed')
        p.update({k: v for k, v in info.items() if v and not (renamed and k == 'name')})
        if stamp >= p.get('seen', 0): p['seen'], p['mods'] = stamp, mods
    return sorted(profiles.values(), key=lambda p: (-p.get('seen', 0), p.get('name', '').lower()))

class Servers:
    def __init__(self, api):
        self.api, self.live, self.stamp, self.busy, self.error = api, [], 0, False, ''
        self.lock = threading.Lock()

    def refresh(self, max_age=25):
        """Fetch the public list in the background; callers always get the last copy at once."""
        with self.lock:
            if self.busy or time.time() - self.stamp < max_age: return
            self.busy = True
        def work():
            try: self.live, self.error = fetch_list(), ''
            except Exception as e: self.error = str(e)
            finally: self.stamp, self.busy = time.time(), False
        threading.Thread(target=work, daemon=True).start()

    def profiles(self):
        s = self.api.get_settings()
        path = os.path.join(HOME, 'server_profiles.json')
        saved = read_json(path, [])
        favourites = read_json(os.path.join(os.path.dirname(s['vehicles']), 'settings', 'BeamMP', 'favorites.json'), []) if s['vehicles'] else []
        out = merge_profiles(saved, log_sessions(s['launcher']) if s['launcher'] else [], favourites, self.live)
        if out != saved:
            os.makedirs(HOME, exist_ok=True)
            write_whole(path, json.dumps(out, indent=1).encode('utf-8'))
        return out

    def listing(self):
        s = self.api.get_settings()
        try: have = {core.mod_key(f) for f in os.listdir(core.mod_folder(s['launcher'])) if f.lower().endswith('.zip')}
        except OSError: have = set()
        out = [{'id': p['id'], 'name': p.get('name', p['id']), 'mods': len(p.get('mods', [])), 'have': sum(m in have for m in p.get('mods', [])),
                'custom': bool(p.get('custom')), 'address': f"{p['ip']}:{p['port']}" if p.get('ip') else ''} for p in self.profiles()]
        return {'profiles': out, 'active': self.api._saved.get('profile', ''), 'cache': sorted(have), 'ready': bool(self.stamp)}

    def status(self):
        self.refresh()
        active = self.api._saved.get('profile', '')
        mine = next((p for p in self.profiles() if p['id'] == active), None) if active not in ('', ALL) else None
        if mine is None:  # no profile picked: the server joined most recently
            mine = next((p for p in self.profiles() if p.get('ip')), None)
        if not mine: return {'state': 'none'}
        entry = next((e for e in self.live if address(e) == mine['id'] or (mine.get('ip') and address(e) == f"{mine['ip']}:{mine['port']}")), None)
        if not entry: entry = next((e for e in self.live if clean(e.get('sname')) == mine.get('name')), None)
        base = {'name': mine.get('name'), 'address': f"{mine['ip']}:{mine['port']}" if mine.get('ip') else ''}
        if not self.stamp: return {**base, 'state': 'loading'}
        if not entry: return {**base, 'state': 'offline' if self.live else 'nolist', 'error': self.error}
        players = [clean(x) for x in str(entry.get('playerslist', '')).split(';') if x.strip()]
        return {'state': 'online', 'name': clean(entry.get('sname')), 'address': address(entry),
                'map': str(entry.get('map', '')).strip('/').split('/')[-2 if str(entry.get('map', '')).endswith('.json') else -1].replace('_', ' '),
                'players': int(entry.get('players') or len(players)), 'max': int(entry.get('maxplayers') or 0), 'list': players,
                'age': int(time.time() - self.stamp), 'stale': bool(self.error)}

    def save_custom(self, ident, name, mods):
        profiles = self.profiles()
        name = clean(name)[:80]
        if not name: return {'error': 'Give the list a name.'}
        p = next((p for p in profiles if p['id'] == ident), None)
        if p is None:
            p = {'id': 'custom-' + str(int(time.time() * 1000)), 'seen': 0}; profiles.append(p)
        p.update(name=name, renamed=True, custom=True, mods=[core.mod_key(m) for m in mods])
        write_whole(os.path.join(HOME, 'server_profiles.json'), json.dumps(profiles, indent=1).encode('utf-8'))
        return {'id': p['id']}

# ---- live 1v1: a tiny relay the hosting player's app runs ----
class Relay(socketserver.ThreadingTCPServer):
    """Passes short messages between the two players of a room. Nothing is stored."""
    daemon_threads, allow_reuse_address = True, False
    def __init__(self, port):
        self.rooms, self.lock, self.count = {}, threading.Lock(), 0
        super().__init__(('0.0.0.0', port), Player)
        threading.Thread(target=self.serve_forever, daemon=True).start()

class Player(socketserver.BaseRequestHandler):
    def send(self, text):
        data = text.encode()
        head = bytes([129, len(data)]) if len(data) < 126 else bytes([129, 126]) + len(data).to_bytes(2, 'big')
        try:
            with self.writing: self.request.sendall(head + data)
        except OSError: pass

    def take(self, n):
        out = b''
        while len(out) < n:
            piece = self.request.recv(n - len(out))
            if not piece: raise ConnectionError
            out += piece
        return out

    def message(self):
        while True:
            first, second = self.take(2)
            op, size = first & 15, second & 127
            if size == 126: size = int.from_bytes(self.take(2), 'big')
            elif size == 127: raise ConnectionError
            if size > 8000 or not second & 128: raise ConnectionError
            mask = self.take(4)
            data = bytes(b ^ mask[i % 4] for i, b in enumerate(self.take(size)))
            if op == 8: raise ConnectionError
            if op == 1 and first & 128: return data.decode('utf-8', 'replace')

    def handle(self):
        server, self.writing, room = self.server, threading.Lock(), None
        with server.lock:
            if server.count >= 8: return
            server.count += 1
        try:
            self.request.settimeout(600)
            head = b''
            while b'\r\n\r\n' not in head:
                piece = self.request.recv(1024)
                if not piece or len(head) > 8000: return
                head += piece
            key = re.search(rb'(?i)sec-websocket-key:\s*(\S+)', head)
            if not key: return
            accept = base64.b64encode(hashlib.sha1(key[1] + b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest())
            self.request.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + b'\r\n\r\n')
            code = str(json.loads(self.message()).get('join', ''))[:4].upper()
            if len(code) != 4: return
            with server.lock:
                players = server.rooms.setdefault(code, [])
                full = len(players) >= 2
                if not full: players.append(self); room = code
            if full: return self.send('{"t":"full"}')
            self.send(json.dumps({'t': 'role', 'role': players.index(self)}))
            if len(players) == 2:
                for i, p in enumerate(list(players)):
                    p.send(json.dumps({'t': 'role', 'role': i}))
                    p.send('{"t":"peer","on":true}')
            while True:
                text = self.message()
                for p in list(server.rooms.get(room, [])):
                    if p is not self: p.send(text)
        except (OSError, ValueError, ConnectionError, AttributeError): pass
        finally:
            with server.lock:
                server.count -= 1
                others = server.rooms.get(room, [])
                if self in others: others.remove(self)
            for p in list(others): p.send('{"t":"peer","on":false}')

class Api:
    def __init__(self):
        self._window = None
        self._status = {'running': False}
        self._lock = threading.Lock()
        self._lock3d = threading.Lock()
        self._models, self._models_key, self._text3d = None, None, ''
        self._pending, self._ticket = {}, 0
        try: self._saved = json.load(open(SETTINGS))
        except (OSError, ValueError): self._saved = {}
        self._servers, self._full, self._relay = Servers(self), False, None

    def get_settings(self):
        found = detect()
        return {k: self._saved.get(k) or found[k] for k in found}

    def save_settings(self, s):
        keep = {k: v for k, v in self._saved.items() if k == 'profile'}
        self._saved = {**keep, **{k: str(v).strip() for k, v in s.items() if k in ('vehicles', 'launcher', 'content') and str(v).strip()}}
        self._remember()
        return self.get_settings()

    def _remember(self):
        os.makedirs(HOME, exist_ok=True)
        write_whole(SETTINGS, json.dumps(self._saved).encode('utf-8'))

    # ---- servers ----
    def servers(self):
        self._servers.refresh(); return self._servers.listing()
    def server_status(self):
        try: return self._servers.status()
        except Exception as e: return {**self._failed(e), 'state': 'nolist'}
    def save_server_list(self, ident, name, mods): return self._servers.save_custom(str(ident), name, [str(m) for m in mods])

    def use_profile(self, ident):
        """Switch the car list to one server's mods; each server's database is kept once built."""
        with self._lock:
            if self._status.get('running'): return {'error': 'A scan is already running.'}
            self._status = {'running': True, 'done': 0, 'total': 1, 'text': 'Starting'}
        threading.Thread(target=self._sync, args=(str(ident), False), daemon=True).start()
        return {}

    def _want(self, ident):
        if ident == ALL: return 'all'
        if not ident: return None
        p = next((p for p in self._servers.profiles() if p['id'] == ident), None)
        if not p or not p.get('mods'): raise RuntimeError('No mod list is known for this server yet. Join it once, or make a custom list.')
        return p['mods']

    # ---- drag strip ----
    def drag_bests(self): return read_json(os.path.join(HOME, 'drag_bests.json'), [])
    def drag_save(self, runs):
        os.makedirs(HOME, exist_ok=True)
        write_whole(os.path.join(HOME, 'drag_bests.json'), json.dumps(list(runs)[:10]).encode('utf-8'))
    def host_room(self, port=8765):
        """Only starts when the player presses Host; it stops when the app closes."""
        try:
            if not self._relay: self._relay = Relay(port)
        except OSError as e: return {'error': f'Port {port} is busy: {e}'}
        try: found = socket.gethostbyname_ex(socket.gethostname())[2]
        except OSError: found = []
        return {'port': self._relay.server_address[1], 'addresses': [a for a in found if not a.startswith('127.')] or ['your IP address']}

    def launch_beammp(self):
        exe = os.path.join(self.get_settings()['launcher'] or '', 'BeamMP-Launcher.exe')
        if not os.path.isfile(exe): return {'error': 'BeamMP-Launcher.exe not found. Check the folder in Settings.'}
        os.startfile(exe, cwd=os.path.dirname(exe))
        return {}

    def fullscreen(self, on=None):
        if on is None: on = not self._full
        if bool(on) != self._full and self._window:
            self._window.toggle_fullscreen(); self._full = bool(on)
        return self._full

    def browse(self):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.FOLDER)
        return r[0] if r else ''

    def _car_dir(self, model):
        root = self.get_settings()['vehicles']
        if not root or not os.path.isdir(root): raise RuntimeError('BeamNG vehicles folder not found. Set it in Settings.')
        if not model or model in ('.', '..') or re.search(r'[\\/:*?"<>|]', model): raise RuntimeError('Bad car name.')
        return os.path.join(root, model)

    def my_configs(self, model):
        out = {}
        try:
            for f in glob.glob(os.path.join(glob.escape(self._car_dir(model)), '*.pc')):
                try:
                    pc = core.jload(open(f, encoding='utf-8-sig', errors='replace').read())
                    img = None
                    if os.path.isfile(f[:-3] + '.jpg'): img = core.thumb(open(f[:-3] + '.jpg', 'rb').read())
                    out[os.path.basename(f)[:-3]] = {'pc': pc, 'img': img, 'from': 'Yours'}
                except Exception: pass
        except RuntimeError: pass
        return out

    def export(self, model, name, text, img, overwrite):
        try:
            d = self._car_dir(model)
            name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '', str(name)).strip(' .')
            if not name or re.fullmatch(r'(?i)(con|prn|aux|nul|com\d|lpt\d)(\..*)?', name): return {'error': 'Choose a different config name.'}
            path = os.path.join(d, name + '.pc')
            if os.path.exists(path) and not overwrite: return {'exists': True, 'name': name}
            json.loads(text)
            os.makedirs(d, exist_ok=True)
            write_whole(path, text.encode('utf-8'))
            pic = os.path.join(d, name + '.jpg')
            if img and img.startswith('data:image/jpeg;base64,') and not os.path.exists(pic):
                write_whole(pic, base64.b64decode(img.split(',', 1)[1]))
            return {'path': path, 'name': name}
        except Exception as e:
            return {'error': str(e)}

    def sync(self):
        with self._lock:
            if self._status.get('running'): return
            self._status = {'running': True, 'done': 0, 'total': 1, 'text': 'Starting'}
        threading.Thread(target=self._sync, daemon=True).start()

    def _sync(self, profile=None, rescan=True):
        new, live, old = (os.path.join(HOME, 'web', x) for x in ('data_new', 'data', 'data_old'))
        try:
            s = self.get_settings()
            if not s['launcher']: raise RuntimeError('BeamMP launcher folder not found. Set it in Settings.')
            def step(done, total, text): self._status = {'running': True, 'done': done, 'total': total, 'text': text}
            ident = self._saved.get('profile', '') if profile is None else profile
            want = self._want(ident)
            store = os.path.join(HOME, 'servers', hashlib.sha1(json.dumps([ident, want], sort_keys=True).encode()).hexdigest()[:16])
            shutil.rmtree(new, ignore_errors=True)
            if not rescan and os.path.isfile(os.path.join(store, 'result.json')):
                shutil.copytree(os.path.join(store, 'data'), new, copy_function=shutil.copyfile)
                result = read_json(os.path.join(store, 'result.json'), {})
            else:
                result = core.build(s['launcher'], s['content'], new, step, want)
                shutil.rmtree(store, ignore_errors=True)
                shutil.copytree(new, os.path.join(store, 'data'), copy_function=shutil.copyfile)
                write_whole(os.path.join(store, 'result.json'), json.dumps(result).encode('utf-8'))
            shutil.rmtree(old, ignore_errors=True)
            if os.path.isdir(live): os.rename(live, old)
            os.rename(new, live)
            shutil.rmtree(old, ignore_errors=True)
            open(os.path.join(HOME, 'synced'), 'w').close()
            self._saved['profile'] = ident; self._remember()
            try:
                with self._lock3d:
                    self._models_key = None
                    self._open_models().catalog(lambda text: step(1, 1, text))
            except Exception as e: self._failed(e)
            self._status = {'running': False, 'result': result}
        except Exception as e:
            shutil.rmtree(new, ignore_errors=True)
            os.makedirs(HOME, exist_ok=True)
            open(os.path.join(HOME, 'error.log'), 'w').write(traceback.format_exc())
            self._status = {'running': False, 'error': str(e)}

    def status(self): return self._status

    def _open_models(self):
        s = self.get_settings()
        want = self._want(self._saved.get('profile', ''))
        key = (s['launcher'], s['content'], json.dumps(want))
        if self._models_key != key:
            self._models = core.Models(s['launcher'], s['content'], os.path.join(HOME, 'cache3d'), want)
            self._models_key = key
        return self._models

    def _step(self, text): self._text3d = text

    def log_error(self, text): crash_log('page: ' + str(text)[:4000])

    def _failed(self, e):
        crash_log(traceback.format_exc())
        os.makedirs(HOME, exist_ok=True)
        open(os.path.join(HOME, 'error.log'), 'w').write(traceback.format_exc())
        return {'error': str(e)}

    def warm3d(self):
        """Index the mods in the background so the first car opens quickly."""
        def work():
            with self._lock3d:
                try: self._open_models().catalog(self._step)
                except Exception as e: self._failed(e)
                finally: self._text3d = ''
        threading.Thread(target=work, daemon=True).start()

    def car3d(self, model, mods, tree, variables=None, have=None):
        with self._lock3d:
            try:
                out = self._open_models().load(str(model), [str(m) for m in mods], [[str(a), str(b)] for a, b in tree], self._step,
                                               {str(k): float(v) for k, v in (variables or {}).items() if isinstance(v, (int, float))})
                # the meshes are collected in small pieces, so no single huge message reaches the page
                self._ticket += 1
                meshes, skip = out.pop('meshes'), {str(n) for n in have or []}
                out['kept'] = [n for n in meshes if n in skip]
                self._pending[self._ticket] = {n: m for n, m in meshes.items() if n not in skip}
                for old in [t for t in self._pending if t <= self._ticket - 3]: del self._pending[old]
                return {**out, 'ticket': self._ticket, 'names': list(self._pending[self._ticket])}
            except Exception as e:
                return self._failed(e)
            finally:
                self._text3d = ''

    def meshes3d(self, ticket, names):
        store = self._pending.get(ticket, {})
        out, size = {}, 0
        for n in names:
            m = store.pop(n, None)
            if m is None: continue
            out[n] = m
            size += len(m['v']) + sum(len(g[1]) for g in m['g'])
            if size > 4_000_000: break
        if not store: self._pending.pop(ticket, None)
        return out

    def status3d(self): return self._text3d

    def check_update(self):
        try:
            m = updater.check(VERSION)
            self._update = m
            return {'version': VERSION, 'new': m and m['version'], 'notes': m and m.get('notes', '')}
        except Exception:
            return {'version': VERSION, 'new': None}

    def install_update(self):
        try:
            updater.install(self._update)
            return {'ok': True}
        except Exception as e:
            return {'error': str(e)}

def prepare():
    web = os.path.join(HOME, 'web')
    os.makedirs(web, exist_ok=True)
    page = os.path.join(UPDATE_DIR, 'index.html') if UPDATE_DIR else os.path.join(RES, 'web', 'index.html')
    shutil.copyfile(page, os.path.join(web, 'index.html'))
    bundled, live = os.path.join(RES, 'web', 'data'), os.path.join(web, 'data')
    stamp = lambda d: open(os.path.join(d, 'index.js'), 'rb').read()[-40:] if os.path.isfile(os.path.join(d, 'index.js')) else b''
    # keep a player's own sync; otherwise use the database shipped in this exe
    if not os.path.isfile(os.path.join(live, 'index.js')) or (not os.path.isfile(os.path.join(HOME, 'synced')) and stamp(live) != stamp(bundled)):
        shutil.rmtree(live, ignore_errors=True)
        shutil.copytree(bundled, live, copy_function=shutil.copyfile)
    return os.path.join(web, 'index.html')

def default_tree(car, common):
    """The parts a car's default config fits, as [slot path, part name] pairs."""
    pool = {**common, **car['parts']}
    config = car['configs'].get(car['default']) or next(iter(car['configs'].values()), {'pc': {}})
    fitted = dict(config['pc'].get('parts') or {})
    def flatten(node):
        for ident, child in (node.get('children') or {}).items():
            fitted[child.get('path') or ident] = child.get('chosenPartName') or ''
            flatten(child)
    flatten(config['pc'].get('partsTree') or {})
    out = [['/', car['main']]]
    def walk(name, path, depth):
        for slot in pool[name].get('s', []):
            full = path + slot[0] + '/'
            part = fitted.get(full, fitted.get(slot[0], slot[3]))
            if part in pool and depth < 14:
                out.append([full, part]); walk(part, full, depth + 1)
    walk(car['main'], '/', 0)
    return out

def check_cars(api, count=10):
    """Load modded cars for real and make sure each one has a body, not just wheels."""
    data = os.path.join(HOME, 'web', 'data')
    def script(*path):
        with open(os.path.join(data, *path), encoding='utf-8') as f: return json.loads(f.read().split('=', 1)[1].rstrip(';\n'))
    try:
        cars, common = script('index.js')['cars'], script('common.js')
    except (OSError, ValueError, IndexError) as e: return {'error': str(e)}
    out = {}
    for info in sorted(cars, key=lambda c: c['base'])[:count]:
        try:
            tree = default_tree(script('cars', info['file'] + '.js'), common)
            r = api.car3d(info['model'], info['mods'], tree)
            out[info['model']] = r.get('error') or {'pieces': len(r['instances']), 'body': r['body'], 'missing': r['missing']}
            api._pending.clear()
        except Exception as e: out[info['model']] = str(e)
    return out

def check_relay(api):
    """Two local players join one room and pass a message."""
    def player():
        s = socket.create_connection(('127.0.0.1', api._relay.server_address[1]), 5)
        s.sendall(b'GET / HTTP/1.1\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n')
        got = s.recv(4096)
        def send(text):
            data, mask = text.encode(), b'abcd'
            s.sendall(bytes([129, 128 | len(data)]) + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))
        send('{"join":"TEST"}')
        return s, send, got
    try:
        if api.host_room(0 if api._relay else 8765).get('error'): api._relay = Relay(0)
        a, send_a, hello = player()
        b, send_b, _ = player()
        time.sleep(.3); send_a('{"t":"pos","d":1}'); time.sleep(.3)
        seen = b.recv(4096)
        a.close(); b.close()
        return b'101' in hello and b'"pos"' in seen
    except Exception as e: return str(e)

def selftest(out):
    """Used when building: check the bundle without opening a window."""
    api = Api()
    report = {'page': os.path.isfile(prepare()), 'settings': api.get_settings()}
    api._sync() if '--sync' in sys.argv else None
    report['sync'] = api.status()
    report['export'] = api.export('selftest_car', 'selftest', '{"format":2}', None, False)
    report['configs'] = list(api.my_configs('selftest_car'))
    import webview, clr_loader, PIL.JpegImagePlugin  # must be in the bundle
    report['webview'] = True
    try:
        import zstandard
        packed = zstandard.ZstdCompressor().compress(b'model' * 9)
        report['cdae'] = zstandard.ZstdDecompressor().decompress(packed) == b'model' * 9
    except Exception as e: report['cdae'] = str(e)
    report['formula'] = core.evaluate('$=case($a == nil, $b+0.26, $a)', {'$b': 0.01})
    report['version'] = VERSION
    report['relay'] = check_relay(api)
    if report['settings']['launcher'] and report['settings']['content']:
        report['cars'] = check_cars(api)
    if '--update' in sys.argv:
        updater.URL = os.environ['HBT_TEST_URL']
        report['check'] = api.check_update()
        report['install'] = api.install_update() if report['check']['new'] else None
    json.dump(report, open(out, 'w'), indent=1)

def sharp():
    """Ask Windows to draw the window at the screen's real resolution instead of stretching it."""
    try:
        import ctypes
        try: ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except (AttributeError, OSError): ctypes.windll.user32.SetProcessDPIAware()
    except Exception: pass

def main():
    if len(sys.argv) > 2 and sys.argv[1] == '--selftest': return selftest(sys.argv[2])
    watch()
    sharp()
    import webview
    api = Api()
    api._window = webview.create_window('Hacka Beam Tune', prepare(), js_api=api, width=1600, height=900, min_size=(1100, 700), maximized=True, background_color='#0a0b0e')
    webview.start()

if __name__ == '__main__':
    main()
