"""Hacka Beam Tune desktop window."""
import base64, glob, json, os, re, shutil, string, sys, threading, traceback
import core, updater

RES = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
LOCAL = os.environ.get('LOCALAPPDATA') or os.path.expanduser('~')
HOME = os.path.join(LOCAL, 'BeamMPServerTuner')
SETTINGS = os.path.join(HOME, 'settings.json')
VERSION, UPDATE_DIR = 4, None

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

    def get_settings(self):
        found = detect()
        return {k: self._saved.get(k) or found[k] for k in found}

    def save_settings(self, s):
        self._saved = {k: str(v).strip() for k, v in s.items() if k in ('vehicles', 'launcher', 'content') and str(v).strip()}
        os.makedirs(HOME, exist_ok=True)
        json.dump(self._saved, open(SETTINGS, 'w'))
        return self.get_settings()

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
            with open(path, 'w', encoding='utf-8') as f: f.write(text)
            pic = os.path.join(d, name + '.jpg')
            if img and img.startswith('data:image/jpeg;base64,') and not os.path.exists(pic):
                with open(pic, 'wb') as f: f.write(base64.b64decode(img.split(',', 1)[1]))
            return {'path': path, 'name': name}
        except Exception as e:
            return {'error': str(e)}

    def sync(self):
        with self._lock:
            if self._status.get('running'): return
            self._status = {'running': True, 'done': 0, 'total': 1, 'text': 'Starting'}
        threading.Thread(target=self._sync, daemon=True).start()

    def _sync(self):
        new, live, old = (os.path.join(HOME, 'web', x) for x in ('data_new', 'data', 'data_old'))
        try:
            s = self.get_settings()
            if not s['launcher']: raise RuntimeError('BeamMP launcher folder not found. Set it in Settings.')
            def step(done, total, text): self._status = {'running': True, 'done': done, 'total': total, 'text': text}
            result = core.build(s['launcher'], s['content'], new, step)
            shutil.rmtree(old, ignore_errors=True)
            if os.path.isdir(live): os.rename(live, old)
            os.rename(new, live)
            shutil.rmtree(old, ignore_errors=True)
            open(os.path.join(HOME, 'synced'), 'w').close()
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
        key = (s['launcher'], s['content'])
        if self._models_key != key:
            self._models = core.Models(*key, os.path.join(HOME, 'cache3d'))
            self._models_key = key
        return self._models

    def _step(self, text): self._text3d = text

    def _failed(self, e):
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

    def car3d(self, model, mods, tree, variables=None):
        with self._lock3d:
            try:
                out = self._open_models().load(str(model), [str(m) for m in mods], [[str(a), str(b)] for a, b in tree], self._step,
                                               {str(k): float(v) for k, v in (variables or {}).items() if isinstance(v, (int, float))})
                # the meshes are collected in small pieces, so no single huge message reaches the page
                self._ticket += 1
                self._pending[self._ticket] = out.pop('meshes')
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
    sharp()
    import webview
    api = Api()
    api._window = webview.create_window('Hacka Beam Tune', prepare(), js_api=api, width=1600, height=900, min_size=(1100, 700), maximized=True, background_color='#0a0b0e')
    webview.start()

if __name__ == '__main__':
    main()
