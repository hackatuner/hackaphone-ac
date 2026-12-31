"""Hacka Beam Tune desktop window. (c) 2026 Hackadat Gaming. All Rights Reserved."""
import base64, functools, glob, hashlib, json, os, re, secrets, shutil, socket, string, sys, threading, time, traceback, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import urllib.parse, subprocess
import core, updater, hbtkey, net, frontend

# beside the exe's own files, also when this code was loaded from an update folder
RES = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(getattr(sys.modules.get('__main__'), '__file__', __file__))))
LOCAL = os.environ.get('LOCALAPPDATA') or os.path.expanduser('~')
HOME = os.path.join(LOCAL, 'BeamMPServerTuner')
SETTINGS = os.path.join(HOME, 'settings.json')
VERSION, UPDATE_DIR = 20, None
PRODUCT, TERMS_VERSION = 'HBT v2.0', 1
LICENSE = os.path.join(HOME, 'license.json')
TERMS = os.path.join(HOME, 'terms.json')
DEFAULT_RELAY = ''  # an online relay everyone should use, as host:port; blank = network play only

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
def exe_dir():
    try: return __compiled__.containing_dir  # set by Nuitka
    except NameError: return os.path.dirname(os.path.abspath(sys.argv[0]))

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

class Api:
    def __init__(self):
        self._window = None
        self._status = {'running': False}
        self._lock = threading.Lock()
        self._lock3d = threading.Lock()
        self._models, self._models_key, self._text3d = None, None, ''
        self._pending, self._ticket = {}, 0
        self._opened_last = False
        try: self._saved = json.load(open(SETTINGS))
        except (OSError, ValueError): self._saved = {}
        self._servers, self._full = Servers(self), False
        self._presence, self._lic, self._reason = {}, None, ''
        self._net = net.Net(self._about_me, self._relay_url, os.path.join(HOME, 'bans.json'))
        self._check_license()

    # ---- terms and license ----
    def _terms(self):
        t = read_json(TERMS, {})
        return t if isinstance(t, dict) and t.get('terms') == TERMS_VERSION else None

    def _check_license(self):
        self._lic, self._reason = None, ''
        saved = read_json(LICENSE, {})
        if not self._terms() or not saved.get('key'): return
        try:
            now = time.time()
            if now < saved.get('seen', 0) - 2 * 86400: raise ValueError('This PC’s clock is set in the past.')
            self._lic = hbtkey.check_key(saved['key'], now=now)
            if now > saved.get('seen', 0) + 3600: write_whole(LICENSE, json.dumps({**saved, 'seen': now}).encode())
        except ValueError as e: self._reason = str(e)
        if self._lic:
            if self._lic['tier'] == 'ADM':
                self._net.secret = hbtkey.load_secret([exe_dir(), os.path.join(exe_dir(), 'KeyGen'), HOME])
            self._net.start()

    def _banned(self): return self._net.banned(hbtkey.hwid()) and (self._lic or {}).get('tier') != 'ADM'  # the owner can't lock themselves out
    def _unlocked(self): return bool(self._lic) and not self._banned()

    def gate_state(self):
        banned = 'This PC has been banned by Hackadat Gaming.' if self._banned() else ''
        return {'terms': bool(self._terms()), 'unlocked': self._unlocked(), 'hwid': hbtkey.hwid(), 'reason': banned or self._reason,
                'name': self._saved.get('name', '')}

    def accept_terms(self, agreed, name=''):
        if agreed is not True: return {'error': 'Tick the box to agree first.'}
        os.makedirs(HOME, exist_ok=True)
        write_whole(TERMS, json.dumps({'terms': TERMS_VERSION, 'accepted': time.strftime('%Y-%m-%dT%H:%M:%S%z'), 'app': VERSION, 'hwid': hbtkey.hwid()}).encode())
        if str(name).strip(): self._saved['name'] = net.clip(str(name).strip(), 24); self._remember()
        self._check_license()
        return {}

    def activate(self, key):
        if not self._terms(): return {'error': 'Accept the Terms of Service first.'}
        key = ''.join(str(key).split())
        time.sleep(.5)  # no point trying keys quickly
        try: info = hbtkey.check_key(key)
        except ValueError as e:
            if 'different PC' in str(e): self._net.event('wrong-pc', f'A PRO key was tried on the wrong PC ({hbtkey.hwid()})')
            return {'error': str(e)}
        os.makedirs(HOME, exist_ok=True)
        write_whole(LICENSE, json.dumps({'key': key, 'seen': time.time(), 'tier': info['tier']}).encode())
        self._check_license()
        return {} if self._unlocked() else {'error': self.gate_state()['reason']}

    def app_info(self):
        lic = self._lic or {}
        expiry = lic.get('expiry')
        return {'product': PRODUCT, 'version': VERSION, 'tier': lic.get('tier', ''), 'badge': hbtkey.BADGES.get(lic.get('tier'), ''),
                'expires': time.strftime('%d %b %Y', time.gmtime(expiry * 86400)) if expiry else '', 'hwid': hbtkey.hwid(),
                'name': self._saved.get('name', ''), 'accepted': (self._terms() or {}).get('accepted', '')}

    # ---- what the Terms of Service say is shared, and nothing else ----
    def _relay_url(self): return (self._saved.get('relay') or DEFAULT_RELAY).strip()

    def _about_me(self):
        if not self._terms() or not self._unlocked(): return None
        p = self._presence
        return {'hwid': hbtkey.hwid(), 'name': self._saved.get('name') or 'Driver', 'tier': self._lic['tier'], 'serial': self._lic['serial'],
                'car': p.get('car', ''), 'hp': p.get('hp', 0), 'mode': p.get('mode', ''), 'room': p.get('room', ''), 'version': VERSION, 'heap': p.get('heap', 0)}

    def net_poll(self, presence=None):
        if isinstance(presence, dict): self._presence = {k: presence[k] for k in ('car', 'hp', 'mode', 'room', 'heap') if k in presence}
        out = []
        while self._net.inbox: out.append(self._net.inbox.popleft())
        return out

    def find_room(self, code): return self._net.find(code)

    def admin_state(self):
        if not self._lic or self._lic['tier'] != 'ADM': return {'error': 'Admin Master Key needed.'}
        return self._net.admin_state()

    def admin_command(self, action, value=''):
        if not self._lic or self._lic['tier'] != 'ADM': return {'error': 'Admin Master Key needed.'}
        return self._net.admin_command(str(action), str(value))

    def import_pc(self, model, name, text):
        """Save a setup an opponent sent. Only a small, well-formed .pc for a plain car folder."""
        try:
            if len(str(text)) > 50000: return {'error': 'That setup is too large.'}
            pc = json.loads(text)
            if not isinstance(pc, dict) or not (isinstance(pc.get('parts'), dict) or isinstance(pc.get('partsTree'), dict)): return {'error': 'That is not a .pc setup.'}
            if not re.fullmatch(r'[A-Za-z0-9_\- ]{1,60}', str(model)): return {'error': 'Bad car name.'}
            base = 'HBT from ' + (re.sub(r'[^A-Za-z0-9 _-]', '', str(name))[:24].strip() or 'opponent')
            for n in range(1, 100):
                r = self.export(model, base if n == 1 else f'{base} {n}', json.dumps(pc, indent=2), None, False)
                if not r.get('exists'): return r
            return {'error': 'Too many setups with that name.'}
        except (ValueError, TypeError) as e: return {'error': str(e)}

    def get_settings(self):
        found = detect()
        return {**{k: self._saved.get(k) or found[k] for k in found}, 'name': self._saved.get('name', ''), 'relay': self._saved.get('relay', '')}

    def save_settings(self, s):
        keep = {k: v for k, v in self._saved.items() if k in ('profile', 'name', 'relay')}
        for k in ('name', 'relay'):
            if k in s: keep.pop(k, None)
        self._saved = {**keep, **{k: str(v).strip()[:300] for k, v in s.items() if k in ('vehicles', 'launcher', 'content', 'name', 'relay') and str(v).strip()}}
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
        write_whole(os.path.join(HOME, 'drag_bests.json'), json.dumps(list(runs)[:60]).encode('utf-8'))
    def host_room(self): return self._net.host()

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
            sig = mods_signature(s['launcher'], want)
            # "last server joined" changes from day to day, so its copy is filed under the mods themselves
            store = store_path(ident, want if ident else sig)
            if not rescan and not os.path.isfile(os.path.join(store, 'result.json')): store = self._store_with(sig) or store
            shutil.rmtree(new, ignore_errors=True)
            if not rescan and os.path.isfile(os.path.join(store, 'result.json')):
                shutil.copytree(os.path.join(store, 'data'), new, copy_function=shutil.copyfile)
                result = read_json(os.path.join(store, 'result.json'), {})
            else:
                result = {**build_apart(s['launcher'], s['content'], new, step, want), 'sig': sig}
                shutil.rmtree(store, ignore_errors=True)
                shutil.copytree(new, os.path.join(store, 'data'), copy_function=shutil.copyfile)
                write_whole(os.path.join(store, 'result.json'), json.dumps(result).encode('utf-8'))
            shutil.rmtree(old, ignore_errors=True)
            if os.path.isdir(live): os.rename(live, old)
            os.rename(new, live)
            shutil.rmtree(old, ignore_errors=True)
            open(os.path.join(HOME, 'synced'), 'w').close()
            self._saved['profile'] = ident; self._saved['sig'] = sig; self._remember()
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

    def _store_with(self, sig):
        """A database already built from exactly these mods, whichever server it was built for."""
        if not sig: return None
        s = self.get_settings()
        for result in glob.glob(os.path.join(glob.escape(HOME), 'servers', '*', 'result.json')):
            if read_json(result, {}).get('sig') == sig: return os.path.dirname(result)
        for p in self._servers.profiles():  # copies made before the mods were recorded
            old = store_path(p['id'], p.get('mods'))
            if p.get('mods') and os.path.isfile(os.path.join(old, 'result.json')) and mods_signature(s['launcher'], p['mods']) == sig: return old

    def load_last(self):
        """Called as the window opens: always start on the server joined last. Others load when picked."""
        with self._lock:
            if self._opened_last or self._status.get('running'): return {}
            self._opened_last = True
        try:
            s = self.get_settings()
            if not s['launcher']: return {'error': 'BeamMP launcher folder not found. Set it in Settings.'}
            sig = mods_signature(s['launcher'], None)
            if not sig: raise RuntimeError('The launcher log has no mod list yet. Join a server once, then press Rescan.')
            try:
                with open(os.path.join(HOME, 'web', 'data', 'index.js'), 'rb') as f: empty = b'"cars":[]' in f.read(200)
            except OSError: empty = True
            loaded = self._saved.get('sig')
            if loaded is None and not empty:  # first run of this version: what is on screen may already be it
                active = self._saved.get('profile', '')
                if active and active != ALL: loaded = mods_signature(s['launcher'], self._want(active))
            if loaded == sig and not empty:
                self._saved['profile'], self._saved['sig'] = '', sig; self._remember()
                return {'same': True}
        except Exception as e: return self._failed(e)
        self.use_profile('')
        return {'started': True}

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

def mods_signature(launcher, want):
    """Which mod files a server uses, as one short code. Empty if that can't be told."""
    try: found = core.server_mods(launcher, want)[0]
    except (RuntimeError, OSError, ValueError, KeyError, TypeError): return ''
    if not found: return ''
    files = sorted(f'{os.path.basename(path)}:{os.path.getsize(path)}' for _, path in found)
    return hashlib.sha1('|'.join(files).encode()).hexdigest()[:16]

def store_path(ident, want):
    return os.path.join(HOME, 'servers', hashlib.sha1(json.dumps([ident, want], sort_keys=True).encode()).hexdigest()[:16])

def build_job(job):
    launcher, content, out, want = (job[k] for k in ('launcher', 'content', 'out', 'want'))
    return core.build(launcher, content, out, job['step'], want, cache=os.path.join(HOME, 'cachedb'))

def alive(pid):
    if os.name != 'nt':
        try: os.kill(pid, 0); return True
        except OSError: return False
    import ctypes
    handle = ctypes.windll.kernel32.OpenProcess(0x100000, False, pid)
    if not handle: return False
    try: return ctypes.windll.kernel32.WaitForSingleObject(handle, 0) != 0
    finally: ctypes.windll.kernel32.CloseHandle(handle)

def build_child(path):
    """HacksBeamTune.exe --build job.json: the heavy work, away from the window."""
    job = read_json(path, {})
    report, last = job['report'], [0]
    def say(data):
        try: write_whole(report, json.dumps(data).encode('utf-8'))
        except OSError: pass  # the window is reading it this instant; the next one gets through
    def step(done, total, text):
        if time.time() - last[0] < .4: return
        last[0] = time.time()
        if not alive(job['parent']): os._exit(1)  # the app was closed
        say({'done': done, 'total': total, 'text': text})
    job['step'] = step
    try:
        result = build_job(job)
        try:  # index the 3D models here too, so the first car opens without a wait
            core.Models(job['launcher'], job['content'], os.path.join(HOME, 'cache3d'), job['want']).catalog(lambda text: step(1, 1, text))
        except Exception: crash_log('index: ' + traceback.format_exc())
        end = {'result': result}
    except Exception as e:
        crash_log('build: ' + traceback.format_exc()); end = {'error': str(e)}
    for _ in range(20):
        try: write_whole(report, json.dumps(end).encode('utf-8')); return
        except OSError: time.sleep(.2)

def child_command(job):
    if hasattr(sys.modules.get('__main__'), '__compiled__'): return [os.path.abspath(sys.argv[0]), '--build', job]
    return [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'boot.py'), '--build', job]

def build_apart(launcher, content, out, step, want):
    os.makedirs(HOME, exist_ok=True)
    job, report = os.path.join(HOME, 'build_job.json'), os.path.join(HOME, 'build_report.json')
    spec = {'launcher': launcher, 'content': content, 'out': out, 'want': want, 'report': report, 'parent': os.getpid()}
    write_whole(job, json.dumps(spec).encode('utf-8'))
    try: os.remove(report)
    except OSError: pass
    try:
        flags = 0x08000000 | 0x00004000 if os.name == 'nt' else 0  # no console, below-normal priority
        child = subprocess.Popen(child_command(job), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
        while True:
            done = child.poll() is not None
            state = read_json(report, {})
            if 'result' in state: return state['result']
            if 'error' in state: raise RuntimeError(state['error'])
            if 'total' in state: step(state['done'], state['total'], state['text'])
            if done: break
            time.sleep(.3)
    except OSError: pass
    crash_log('build: the helper process did not finish; building inside the app')
    return build_job({**spec, 'step': step})

def prepare():
    """The car database lives on disk; the program's own pages never do."""
    web = os.path.join(HOME, 'web')
    data = os.path.join(web, 'data')
    os.makedirs(os.path.join(data, 'cars'), exist_ok=True)
    if not os.path.isfile(os.path.join(data, 'index.js')):
        for name, text in (('index.js', 'window.INDEX={"cars":[],"mods":0,"built":"never"};'), ('common.js', 'window.COMMON={};')):
            write_whole(os.path.join(data, name), text.encode())
    try: os.remove(os.path.join(web, 'index.html'))  # left by older versions
    except OSError: pass
    return data

def page(name):
    if name == 'app' and UPDATE_DIR:
        with open(os.path.join(UPDATE_DIR, 'index.html'), 'rb') as f: return f.read()
    return frontend.load(name)

def serve(api):
    """A server only this PC can reach, on a secret path. Nothing but the sign-in page until unlocked."""
    token, data = secrets.token_urlsafe(24), os.path.realpath(prepare())
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            parts = urllib.parse.unquote(self.path.split('?')[0]).split('/')
            if len(parts) < 3 or not secrets.compare_digest(parts[1].encode(), token.encode()): return self.send_error(404)
            rest, unlocked = parts[2:], api._unlocked()
            try:
                if rest in ([''], ['index.html']): body, kind = page('app' if unlocked else 'gate'), 'text/html; charset=utf-8'
                elif unlocked and rest[0] == 'data':
                    path = os.path.realpath(os.path.join(data, *rest[1:]))
                    if not path.startswith(data + os.sep): return self.send_error(404)
                    with open(path, 'rb') as f: body, kind = f.read(), 'text/javascript; charset=utf-8'
                else: return self.send_error(404)
            except OSError: return self.send_error(404)
            self.send_response(200)
            self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body))); self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            try: self.wfile.write(body)
            except OSError: pass
    for port in (47615, 47616, 47617, 0):  # a steady port keeps the page's remembered choices
        try:
            class Server(ThreadingHTTPServer): daemon_threads, allow_reuse_address = True, False
            server = Server(('127.0.0.1', port), Handler); break
        except OSError:
            if not port: raise
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{server.server_address[1]}/{token}/index.html'

# everything else refuses to run until the terms are accepted and a key is in place
OPEN = {'gate_state', 'accept_terms', 'activate', 'app_info', 'log_error', 'fullscreen'}
def guarded(method):
    @functools.wraps(method)
    def run(self, *args):
        if not self._unlocked(): return {'error': 'locked'}
        return method(self, *args)
    return run
for _name, _method in list(vars(Api).items()):
    if not _name.startswith('_') and callable(_method) and _name not in OPEN: setattr(Api, _name, guarded(_method))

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

def check_relay():
    """Two local players join one room and pass a message."""
    try:
        hub = net.Hub(0)
        a, b = (net.connect(f'127.0.0.1:{hub.server_address[1]}') for _ in range(2))
        a.send({'join': '1234', 'create': True}); time.sleep(.2); b.send({'join': '1234'}); time.sleep(.3)
        a.send({'t': 'pos', 'd': 1, 'v': 1}); time.sleep(.3)
        seen = ''
        for _ in range(6):
            seen = b.message()
            if '"pos"' in seen: break
        a.sock.close(); b.sock.close(); hub.shutdown()
        return '"pos"' in seen
    except Exception as e: return str(e)

def selftest(out):
    """Used when building: check the bundle without opening a window."""
    api = Api()
    report = {'data': os.path.isdir(prepare()), 'pages': [len(page('app')), len(page('gate'))], 'hwid': hbtkey.hwid()}
    url = serve(api)
    with urllib.request.urlopen(url, timeout=10) as r: report['served'] = 'HBT-GATE' in r.read().decode() and not api._unlocked()
    report['locked'] = [Api.sync(api), Api.export(api, 'x', 'y', '{}', None, False)]
    if os.environ.get('HBT_TEST_KEY'):
        report['terms'] = api.accept_terms(True, 'Selftest')
        report['activate'] = api.activate(os.environ['HBT_TEST_KEY'])
        report['info'] = api.app_info()
        api._sync() if '--sync' in sys.argv else None
        report['sync'] = api.status()
        where = api.get_settings()
        if where['launcher'] and where['content']:
            steps = []
            try: report['helper'] = build_apart(where['launcher'], where['content'], os.path.join(HOME, 'selftest_db'), lambda *a: steps.append(a[:2]), None)
            except Exception as e: report['helper'] = str(e)
            report['helper_steps'] = len(steps)
        report['export'] = api.export('selftest_car', 'selftest', '{"format":2}', None, False)
        report['configs'] = list(api.my_configs('selftest_car'))
        report['import'] = api.import_pc('selftest_car', 'Friend<>', '{"parts":{}}')
        report['admin'] = api.admin_state()
        settings = api.get_settings()
        if settings['launcher'] and settings['content']: report['cars'] = check_cars(api)
    import webview, clr_loader, PIL.JpegImagePlugin  # must be in the bundle
    report['webview'] = True
    try:
        import zstandard
        packed = zstandard.ZstdCompressor().compress(b'model' * 9)
        report['cdae'] = zstandard.ZstdDecompressor().decompress(packed) == b'model' * 9
    except Exception as e: report['cdae'] = str(e)
    report['formula'] = core.evaluate('$=case($a == nil, $b+0.26, $a)', {'$b': 0.01})
    report['version'] = VERSION
    report['relay'] = check_relay()
    json.dump(report, open(out, 'w'), indent=1)

def relay_only(port):
    """HacksBeamTune.exe --relay [port]: an always-on relay for friends who aren't on one network."""
    net.Hub(port)
    while True: time.sleep(3600)

def sharp():
    """Ask Windows to draw the window at the screen's real resolution instead of stretching it."""
    try:
        import ctypes
        try: ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except (AttributeError, OSError): ctypes.windll.user32.SetProcessDPIAware()
    except Exception: pass

def main():
    if len(sys.argv) > 2 and sys.argv[1] == '--build': return build_child(sys.argv[2])
    if len(sys.argv) > 2 and sys.argv[1] == '--selftest': return selftest(sys.argv[2])
    if len(sys.argv) > 1 and sys.argv[1] == '--relay': return relay_only(int(sys.argv[2]) if len(sys.argv) > 2 else net.ROOM_PORT)
    watch()
    sharp()
    import webview
    api = Api()
    api._window = webview.create_window('Hacka Beam Tune', serve(api), js_api=api, width=1600, height=900, min_size=(1100, 700), maximized=True, background_color='#0a0b0e')
    icon = os.path.join(RES, 'hbt_icon.ico')
    webview.start(icon=icon if os.path.isfile(icon) else None, debug=False)

if __name__ == '__main__':
    main()
