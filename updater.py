"""Fetch app updates from GitHub. Downloads nothing until the player agrees."""
import hashlib, json, os, shutil, urllib.request

URL = 'https://raw.githubusercontent.com/hackatuner/hackaphone-ac/hacka-beam-tune/'
ALLOWED = ('app.py', 'core.py', 'index.html')
HOME = os.path.join(os.environ.get('LOCALAPPDATA') or os.path.expanduser('~'), 'BeamMPServerTuner')
ROOT = os.path.join(HOME, 'update')

def fetch(name, limit=5_000_000):
    req = urllib.request.Request(URL + name, headers={'User-Agent': 'HackaBeamTune', 'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=10) as r:
        data = r.read(limit + 1)
    if len(data) > limit: raise ValueError(name + ' is too large')
    return data

def installed(built):
    """(version, folder) of the downloaded update, if it is newer than this exe."""
    try:
        v = int(json.load(open(os.path.join(ROOT, 'current.json')))['version'])
        d = os.path.join(ROOT, str(v))
        if v > built and all(os.path.isfile(os.path.join(d, n)) for n in ALLOWED): return v, d
    except (OSError, ValueError, KeyError): pass
    return built, None

def check(current):
    m = json.loads(fetch('update.json'))
    return m if int(m['version']) > current else None

def install(m):
    v = int(m['version'])
    final, temp = os.path.join(ROOT, str(v)), os.path.join(ROOT, 'download')
    shutil.rmtree(temp, ignore_errors=True)
    os.makedirs(temp)
    for name in ALLOWED:
        data = fetch(name)
        if hashlib.sha256(data).hexdigest() != m['files'][name]:
            raise ValueError(name + ' did not download correctly. Try again in a few minutes.')
        with open(os.path.join(temp, name), 'wb') as f: f.write(data)
    shutil.rmtree(final, ignore_errors=True)
    os.rename(temp, final)
    with open(os.path.join(ROOT, 'current.json'), 'w') as f: json.dump({'version': v}, f)

def forget():
    try: os.remove(os.path.join(ROOT, 'current.json'))
    except OSError: pass
