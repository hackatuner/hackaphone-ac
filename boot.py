"""Start the newest installed app code, falling back to the copy inside the exe."""
import importlib.util, sys
import hashlib, urllib.request, ssl, socket, socketserver  # make sure updates can use these
import array, ast, ctypes, math, struct, zlib
import xml.etree.ElementTree
import zstandard  # unpacks BeamNG's compiled .cdae models
import updater

BUILT = 6

def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod

def start():
    version, folder = updater.installed(BUILT)
    app = None
    if folder:
        try:
            load('core', folder + '/core.py')
            app = load('app', folder + '/app.py')
        except Exception:
            updater.forget()
            sys.modules.pop('core', None); sys.modules.pop('app', None)
            version, folder = BUILT, None
    if app is None:
        import core, app
    app.VERSION, app.UPDATE_DIR = version, folder
    app.main()

if __name__ == '__main__':
    start()
