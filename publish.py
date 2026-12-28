import hashlib, json, sys
try: version = json.load(open('update.json'))['version'] + 1
except OSError: version = 1
files = {n: hashlib.sha256(open(n, 'rb').read()).hexdigest() for n in ('app.py', 'core.py', 'index.html')}
json.dump({'version': version, 'notes': ' '.join(sys.argv[1:]), 'files': files}, open('update.json', 'w'), indent=1)
print('version', version)
