"""Multiplayer and monitoring: the room relay, LAN discovery, online presence, admin commands and Sentinel."""
import base64, collections, hashlib, json, os, random, re, socket, socketserver, struct, threading, time
import hbtkey

ROOM_PORT, LAN_PORT = 8765, 8766
BIG = 60000
PEER_TYPES = {'car', 'ready', 'unready', 'tree', 'mode', 'pos', 'done', 'cap', 'pc'}  # all a player may say to the other
CAPS = ('none', 'hp800', 'street', 'rwd')

def clip(text, n=40): return re.sub(r'[\x00-\x1f<>]', '', str(text or ''))[:n]

def presence_fields(p):
    """Only these ever leave the PC: the list in the Terms of Service."""
    if not isinstance(p, dict): return None
    ident = clip(p.get('hwid'), 24)
    if not re.fullmatch(r'HW(-[0-9A-F]{4}){4}', ident): return None
    def number(key, top):
        v = p.get(key)
        return int(v) if isinstance(v, (int, float)) and 0 <= v <= top else 0
    return {'hwid': ident, 'name': clip(p.get('name'), 24) or 'Driver', 'tier': p.get('tier') if p.get('tier') in ('ADM', 'VIP', 'PRO') else '?',
            'serial': number('serial', 2**32), 'car': clip(p.get('car'), 60), 'hp': number('hp', 20000), 'mode': clip(p.get('mode'), 24),
            'room': clip(p.get('room'), 4), 'version': number('version', 10**6), 'heap': number('heap', 10**6)}

def command(body, sig):
    """A genuine admin command, or None."""
    if not isinstance(body, str) or len(body) > 2000 or not hbtkey.check_text('ADMIN', body, sig): return None
    try: c = json.loads(body)
    except ValueError: return None
    if not isinstance(c, dict) or c.get('a') not in ('broadcast', 'close', 'ban', 'unban') or not isinstance(c.get('ts'), (int, float)): return None
    return c

# ---- websocket ----------------------------------------------------------------
class Socket:
    def __init__(self, sock, client):
        self.sock, self.client, self.lock, self.rest = sock, client, threading.Lock(), b''

    def send(self, obj):
        data = obj.encode() if isinstance(obj, str) else json.dumps(obj).encode()
        mask = 128 if self.client else 0
        head = bytes([129, mask | len(data)]) if len(data) < 126 else bytes([129, mask | 126]) + len(data).to_bytes(2, 'big')
        if self.client:
            key = os.urandom(4)
            data = key + bytes(b ^ key[i % 4] for i, b in enumerate(data))
        try:
            with self.lock: self.sock.sendall(head + data)
        except OSError: pass

    def take(self, n):
        while len(self.rest) < n:
            piece = self.sock.recv(max(4096, n - len(self.rest)))
            if not piece: raise ConnectionError
            self.rest += piece
        out, self.rest = self.rest[:n], self.rest[n:]
        return out

    def message(self):
        while True:
            first, second = self.take(2)
            op, size = first & 15, second & 127
            if size == 126: size = int.from_bytes(self.take(2), 'big')
            elif size == 127: raise ConnectionError
            if size > BIG or bool(second & 128) == self.client: raise ConnectionError
            mask = self.take(4) if second & 128 else None
            data = self.take(size)
            if mask: data = (int.from_bytes(data, 'big') ^ int.from_bytes((mask * (size // 4 + 1))[:size], 'big')).to_bytes(size, 'big')
            if op == 8: raise ConnectionError
            if op == 1 and first & 128: return data.decode('utf-8', 'replace')

def connect(address, timeout=4):
    host, _, port = address.replace('ws://', '').strip('/ ').partition(':')
    s = socket.create_connection((host, int(port or ROOM_PORT)), timeout)
    key = base64.b64encode(os.urandom(16)).decode()
    s.sendall(f'GET / HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n'.encode())
    head = b''
    while b'\r\n\r\n' not in head:
        piece = s.recv(1024)
        if not piece or len(head) > 8000: raise ConnectionError('No relay there.')
        head += piece
    if b' 101' not in head.split(b'\r\n')[0]: raise ConnectionError('That is not an HBT relay.')
    s.settimeout(30)
    out = Socket(s, True); out.rest = head.split(b'\r\n\r\n', 1)[1]
    return out

# ---- the relay: rooms for two, plus presence for the admin --------------------
class Hub(socketserver.ThreadingTCPServer):
    daemon_threads, allow_reuse_address = True, False

    def __init__(self, port=ROOM_PORT, on_event=None, on_command=None):
        self.lock = threading.RLock()
        self.rooms, self.clients, self.users, self.admins, self.bans = {}, set(), {}, set(), {}
        self.feed, self.on_event, self.on_command = collections.deque(maxlen=200), on_event, on_command
        super().__init__(('0.0.0.0', port), Player)
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def event(self, kind, text):
        e = {'t': time.time(), 'kind': kind, 'text': clip(text, 200)}
        self.feed.append(e)
        if self.on_event: self.on_event(e)

    def state(self):
        now = time.time()
        with self.lock:
            return {'users': [u for u in self.users.values() if now - u['last'] < 20],
                    'rooms': {c: len(r['players']) for c, r in self.rooms.items()}, 'feed': list(self.feed)}

    def apply(self, body, sig):
        c = command(body, sig)
        if not c: return False
        with self.lock:
            targets = list(self.clients)
            if c['a'] == 'ban': self.bans[clip(c.get('v'), 24)] = (body, sig)
            if c['a'] == 'unban': self.bans.pop(clip(c.get('v'), 24), None)
            if c['a'] == 'close':
                for p in list(self.rooms.get(clip(c.get('v'), 4), {}).get('players', [])):
                    p.ws.send({'t': 'closed'})
                    try: p.ws.sock.shutdown(socket.SHUT_RDWR)
                    except OSError: pass
        for p in targets: p.ws.send({'t': 'cmd', 'body': body, 'sig': sig})
        return True

class Player(socketserver.BaseRequestHandler):
    def handle(self):
        hub, self.ws, self.room, self.ident, self.nonce = self.server, Socket(self.request, False), None, '', ''
        with hub.lock:
            if len(hub.clients) >= 64: return
            hub.clients.add(self)
        try:
            self.request.settimeout(600)
            head = b''
            while b'\r\n\r\n' not in head:
                piece = self.request.recv(1024)
                if not piece or len(head) > 8000: return
                head += piece
            head, self.ws.rest = head.split(b'\r\n\r\n', 1)
            key = re.search(rb'(?i)sec-websocket-key:\s*(\S+)', head)
            if not key: return
            accept = base64.b64encode(hashlib.sha1(key[1] + b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest())
            self.request.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + b'\r\n\r\n')
            budget, stamp, self.last_pos = 120.0, time.time(), None
            while True:
                text = self.ws.message()
                now = time.time(); budget, stamp = min(120.0, budget + (now - stamp) * 80), now
                budget -= 1
                if budget < 0: continue  # flooding
                m = json.loads(text)
                if isinstance(m, dict): self.one(m, text)
        except (OSError, ValueError, ConnectionError, TypeError, AttributeError, KeyError): pass
        finally:
            with hub.lock:
                hub.clients.discard(self); hub.admins.discard(self)
                room = hub.rooms.get(self.room)
                others = []
                if room and self in room['players']:
                    room['players'].remove(self); others = list(room['players'])
                    if not others: del hub.rooms[self.room]
            for p in others: p.ws.send({'t': 'peer', 'on': False})

    def one(self, m, text):
        hub, ws = self.server, self.ws
        if 'join' in m: return self.join(m)
        t = m.get('t')
        if 'has' in m: return ws.send({'t': 'has', 'ok': str(m['has']) in hub.rooms})
        if t == 'presence':
            p = presence_fields(m.get('p'))
            if not p: return
            self.ident = p['hwid']
            with hub.lock:
                old = hub.users.get(p['hwid'])
                since = old['since'] if old and time.time() - old['last'] < 20 else time.time()
                hub.users[p['hwid']] = {**p, 'since': since, 'last': time.time()}
                for k in [k for k, u in hub.users.items() if time.time() - u['last'] > 600]: del hub.users[k]
            if p['hwid'] in hub.bans: body, sig = hub.bans[p['hwid']]; ws.send({'t': 'cmd', 'body': body, 'sig': sig})
        elif t == 'event': hub.event(clip(m.get('kind'), 16), m.get('text'))
        elif t == 'admin': self.nonce = base64.b64encode(os.urandom(18)).decode(); ws.send({'t': 'challenge', 'nonce': self.nonce})
        elif t == 'auth':
            if self.nonce and hbtkey.check_text('AUTH', self.nonce, m.get('sig')): hub.admins.add(self)
            self.nonce = ''
        elif t == 'state':
            if self in hub.admins: ws.send({'t': 'state', **hub.state()})
        elif t == 'cmd':
            if hub.apply(m.get('body'), m.get('sig')) and hub.on_command: hub.on_command(m.get('body'), m.get('sig'))
        elif t in PEER_TYPES and self.room:
            if t == 'pos': self.watch_speed(m)
            with hub.lock: others = [p for p in hub.rooms.get(self.room, {}).get('players', []) if p is not self]
            for p in others: p.ws.send(text)

    def watch_speed(self, m):
        """Sentinel: a car that jumps further than any car could is worth a note."""
        d, v, now = m.get('d'), m.get('v'), time.time()
        if not isinstance(d, (int, float)) or not isinstance(v, (int, float)): return
        last, self.last_pos = self.last_pos, (now, d)
        if v > 150 or (last and d - last[1] > 150 * (now - last[0]) + 40):
            if now - getattr(self, 'warned', 0) > 30:
                self.warned = now
                self.server.event('speed', f'Impossible drag speed in room {self.room} from {self.ident or "unknown"} ({v:.0f} m/s)')

    def join(self, m):
        hub, ws, code = self.server, self.ws, str(m.get('join', ''))[:4]
        if self.room or not re.fullmatch(r'[0-9A-Z]{4}', code): return
        self.ident = self.ident or clip(m.get('hwid'), 24)
        with hub.lock:
            room = hub.rooms.get(code)
            if not room and not m.get('create'): return ws.send({'t': 'none'})
            if room and m.get('create'): return ws.send({'t': 'taken'})
            if room and len(room['players']) >= 2: return ws.send({'t': 'full'})
            if not room:
                if len(hub.rooms) >= 30: return ws.send({'t': 'full'})
                room = hub.rooms[code] = {'players': []}
                hub.event('room', f'Room {code} opened by {clip(m.get("name"), 24) or "a driver"}')
            room['players'].append(self); self.room = code
            players = list(room['players'])
        ws.send({'t': 'role', 'role': players.index(self)})
        if len(players) == 2:
            for i, p in enumerate(players):
                p.ws.send({'t': 'role', 'role': i}); p.ws.send({'t': 'peer', 'on': True})

# ---- LAN broadcast (also reaches Hamachi and ZeroTier) -------------------------
def my_addresses():
    try: found = socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError: found = []
    try:  # the address used to reach the network (nothing is sent)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(('10.255.255.255', 1)); found = [*found, probe.getsockname()[0]]
    except OSError: pass
    return list(dict.fromkeys(a for a in found if not a.startswith('127.')))

class Lan:
    def __init__(self, handler, port=LAN_PORT):
        self.port, self.handler, self.sock = port, handler, None
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            s.bind(('', port)); self.sock = s
            threading.Thread(target=self.listen, daemon=True).start()
        except OSError: pass

    def targets(self):
        out = {'255.255.255.255', '127.0.0.1'}
        for a in my_addresses():
            x = a.split('.')
            out.add(x[0] + '.255.255.255' if x[0] == '25' else '.'.join(x[:3]) + '.255')
        return out

    def send(self, obj, to=None, sock=None):
        """to: (host, port) to answer one asker; otherwise everyone nearby."""
        sock = sock or self.sock
        if not sock: return
        data = json.dumps({'hbt': 2, **obj}).encode()
        for where in [to] if to else [(h, self.port) for h in self.targets()]:
            try: sock.sendto(data, where)
            except OSError: pass

    def ask(self, code, wait=2.0):
        """Who is hosting this room? Answers come back to a socket of its own."""
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1); s.settimeout(.35)
            end = time.time() + wait
            while time.time() < end:
                self.send({'t': 'find', 'code': code}, sock=s)
                try:
                    data, sender = s.recvfrom(2000)
                    m = json.loads(data)
                    if m.get('hbt') == 2 and m.get('t') == 'room' and str(m.get('code')) == code: return f'{sender[0]}:{int(m["port"])}'
                except (OSError, ValueError, TypeError, KeyError, AttributeError): continue
        finally: s.close()

    def listen(self):
        while True:
            try:
                data, sender = self.sock.recvfrom(8000)
                m = json.loads(data)
                if isinstance(m, dict) and m.get('hbt') == 2: self.handler(m, sender)
            except (ValueError, TypeError, AttributeError, KeyError): continue
            except OSError: time.sleep(1)

# ---- everything one app needs ---------------------------------------------------
class Net:
    def __init__(self, info, relay, bans_file, lan_port=LAN_PORT, room_port=ROOM_PORT):
        """info() -> this PC's presence, or None until terms and license are in place. relay() -> host:port or ''."""
        self.info, self.relay, self.bans_file, self.room_port = info, relay, bans_file, room_port
        self.lock = threading.RLock()
        self.users, self.inbox, self.events = {}, collections.deque(maxlen=20), collections.deque(maxlen=200)
        self.hub, self.link, self.remote, self.seen_ids, self.running = None, None, {}, collections.deque(maxlen=100), False
        self.peak, self.known, self.alerted, self.secret = 0, set(), set(), None
        try: self.bans = json.load(open(bans_file))
        except (OSError, ValueError): self.bans = {}
        self.lan = None; self.lan_port = lan_port

    def start(self):
        if self.running: return
        self.running, self.lan = True, Lan(self.heard, self.lan_port)
        threading.Thread(target=self.beat, daemon=True).start()

    def banned(self, ident):
        entry = self.bans.get(ident)
        if not entry: return False
        c = command(entry.get('body'), entry.get('sig'))
        return bool(c and c['a'] == 'ban' and c.get('v') == ident)

    # -- incoming
    def heard(self, m, sender):
        t = m.get('t')
        if t == 'presence':
            p = presence_fields(m.get('p'))
            if p: self.note(p)
        elif t == 'find' and self.hub and str(m.get('code')) in self.hub.rooms:
            self.lan.send({'t': 'room', 'code': m['code'], 'port': self.hub.server_address[1]}, sender)
        elif t == 'event': self.log({'t': time.time(), 'kind': clip(m.get('kind'), 16), 'text': clip(m.get('text'), 200)})
        elif t == 'cmd':
            if self.hub: self.hub.apply(m.get('body'), m.get('sig'))
            self.obey(m.get('body'), m.get('sig'))

    def note(self, p):
        now = time.time()
        with self.lock:
            old = self.users.get(p['hwid'])
            self.users[p['hwid']] = {**p, 'since': old['since'] if old and now - old['last'] < 20 else now, 'last': now}

    def log(self, e):
        with self.lock:
            if not any(x['text'] == e['text'] and abs(x['t'] - e['t']) < 3 for x in self.events): self.events.append(e)

    def obey(self, body, sig):
        c = command(body, sig)
        if not c: return
        mark = hashlib.sha1(body.encode()).hexdigest()
        with self.lock:
            if mark in self.seen_ids: return
            self.seen_ids.append(mark)
        me = self.info() or {}
        if c['a'] == 'broadcast' and time.time() - c['ts'] < 600: self.inbox.append({'t': 'broadcast', 'text': clip(c.get('v'), 200)})
        elif c['a'] in ('ban', 'unban'):
            ident = clip(c.get('v'), 24)
            old = command(self.bans.get(ident, {}).get('body'), self.bans.get(ident, {}).get('sig'))
            if old and old['ts'] >= c['ts']: return
            self.bans[ident] = {'body': body, 'sig': sig}
            try:
                with open(self.bans_file, 'w') as f: json.dump(self.bans, f)
            except OSError: pass
            if c['a'] == 'ban' and ident == me.get('hwid'): self.inbox.append({'t': 'banned'})
        elif c['a'] == 'close' and c.get('v') == me.get('room'): self.inbox.append({'t': 'closed'})

    # -- outgoing
    def event(self, kind, text, share=True):
        e = {'t': time.time(), 'kind': kind, 'text': clip(text, 200)}
        self.log(e)
        if share:
            if self.lan: self.lan.send({'t': 'event', **{k: e[k] for k in ('kind', 'text')}})
            if self.link: self.link.send({'t': 'event', 'kind': kind, 'text': e['text']})

    def beat(self):
        while self.running:
            try:
                p = presence_fields(self.info())
                if p:
                    self.note(p)
                    self.lan.send({'t': 'presence', 'p': p})
                    self.reach()
                    if self.link:
                        self.link.send({'t': 'presence', 'p': p})
                        if self.secret: self.link.send({'t': 'state'})
                elif self.bans: self.reach()  # a banned PC still listens for being let back in
            except Exception: pass
            time.sleep(4)

    def reach(self):
        """Keep one line open to the online relay, if one is set."""
        url = self.relay()
        with self.lock:
            if self.link and self.link.url != url: self.drop()
            if self.link or not url: return
            try: link = connect(url)
            except (OSError, ValueError, ConnectionError): return
            link.url, self.link = url, link
        def listen():
            try:
                while True:
                    try: m = json.loads(link.message())
                    except socket.timeout: continue
                    if m.get('t') == 'cmd': self.obey(m.get('body'), m.get('sig'))
                    elif m.get('t') == 'challenge' and self.secret: link.send({'t': 'auth', 'sig': hbtkey.sign_text(self.secret, 'AUTH', m['nonce'])}); link.send({'t': 'state'})
                    elif m.get('t') == 'state': self.remote = m
            except (OSError, ValueError, ConnectionError, KeyError): pass
            finally:
                if self.link is link: self.link, self.remote = None, {}
        threading.Thread(target=listen, daemon=True).start()
        if self.secret: link.send({'t': 'admin'})

    def drop(self):
        link, self.link, self.remote = self.link, None, {}
        if link:
            try: link.sock.shutdown(socket.SHUT_RDWR)
            except OSError: pass

    # -- rooms
    def local_hub(self):
        if not self.hub:
            self.hub = Hub(self.room_port, on_event=lambda e: self.event(e['kind'], e['text']), on_command=self.obey)
            self.hub.bans.update({k: (v['body'], v['sig']) for k, v in self.bans.items() if self.banned(k)})
        return self.hub

    def host(self):
        code = f'{random.SystemRandom().randrange(1000, 10000)}'
        url = self.relay()
        if url: return {'code': code, 'address': url, 'via': 'online', 'addresses': [url]}
        try: hub = self.local_hub()
        except OSError as e: return {'error': f'Port {self.room_port} is busy: {e}'}
        port = hub.server_address[1]
        return {'code': code, 'address': f'127.0.0.1:{port}', 'via': 'lan', 'addresses': [f'{a}:{port}' for a in my_addresses()]}

    def find(self, code):
        code = str(code)
        if not re.fullmatch(r'\d{4}', code): return {'error': 'The room code is 4 digits.'}
        url = self.relay()
        if url:
            try:
                s = connect(url); s.send({'has': code}); ok = json.loads(s.message()).get('ok'); s.sock.close()
                if ok: return {'address': url}
            except (OSError, ValueError, ConnectionError): pass
        self.start()
        found = self.lan.ask(code)
        if found: return {'address': found}
        return {'error': 'No room with that code on your network' + (' or relay' if url else '') + '. Type the host’s address below and join again.'}

    # -- admin
    def admin_state(self):
        now = time.time()
        with self.lock:
            users = {k: dict(u) for k, u in self.users.items() if now - u['last'] < 20}
            rooms = dict(self.hub.state()['rooms']) if self.hub else {}
            feed = list(self.events)
        for u in (self.hub.state()['users'] if self.hub else []) + self.remote.get('users', []):
            users.setdefault(u['hwid'], dict(u))
        rooms.update(self.remote.get('rooms', {}))
        for u in users.values():
            u['online'] = int(now - u['since']); u['banned'] = self.banned(u['hwid'])
            if u.get('room'): rooms.setdefault(u['room'], 0)
        for e in self.remote.get('feed', []): self.log(e)
        self.sentinel(users.values())
        with self.lock: feed = sorted(self.events, key=lambda e: e['t'])[-80:]
        return {'users': sorted(users.values(), key=lambda u: -u['online']), 'rooms': rooms, 'feed': feed, 'peak': self.peak,
                'relay': bool(self.link), 'signing': bool(self.secret), 'banned': [k for k in self.bans if self.banned(k)]}

    def sentinel(self, users):
        """SentinelBot's checks on who is online."""
        users = list(users)
        for u in users:
            if u['hwid'] not in self.known:
                self.known.add(u['hwid']); self.event('online', f"{u['name']} ({u['tier']}) came online, {u['hwid']}", False)
            if u.get('heap', 0) > 1500 and ('heap', u['hwid']) not in self.alerted:
                self.alerted.add(('heap', u['hwid'])); self.event('memory', f"Unusual memory use on {u['name']}: {u['heap']} MB", False)
        keys = collections.defaultdict(set)
        for u in users:
            if u.get('serial'): keys[(u['tier'], u['serial'])].add(u['hwid'])
        for (tier, serial), machines in keys.items():
            if tier != 'VIP' and len(machines) > 1 and ('dup', serial) not in self.alerted:
                self.alerted.add(('dup', serial)); self.event('duplicate', f'{tier} key #{serial} is on {len(machines)} PCs at once', False)
        if len(users) > self.peak:
            self.peak = len(users); self.event('peak', f'New peak: {self.peak} online at once', False)

    def admin_command(self, action, value):
        if not self.secret: return {'error': 'Admin actions need hbt_private.key next to the app.'}
        body = json.dumps({'a': action, 'v': clip(value, 200), 'ts': time.time()})
        sig = hbtkey.sign_text(self.secret, 'ADMIN', body)
        if not command(body, sig): return {'error': 'Unknown action.'}
        if self.hub: self.hub.apply(body, sig)
        if self.link: self.link.send({'t': 'cmd', 'body': body, 'sig': sig})
        if self.lan: self.lan.send({'t': 'cmd', 'body': body, 'sig': sig})
        self.obey(body, sig)
        self.event('admin', f'You sent: {action} {clip(value, 80)}', False)
        return {}
