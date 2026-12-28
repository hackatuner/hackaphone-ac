// The 3D garage: studio lighting, reflective floor, materials, live stance, brake lights and exhaust flames.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const VIEWS = { hero: [38, 12], front: [0, 4], rear: [158, 11], side: [90, 2] };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function canvasTexture(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  return t;
}
const carbonWeave = canvasTexture(128, 128, (g) => {
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const across = ((x + y) >> 1) % 2 === 0;
    const s = across ? g.createLinearGradient(x * 16, 0, x * 16 + 16, 0) : g.createLinearGradient(0, y * 16, 0, y * 16 + 16);
    s.addColorStop(0, '#0b0c0e'); s.addColorStop(.5, '#3b3f46'); s.addColorStop(1, '#0b0c0e');
    g.fillStyle = s; g.fillRect(x * 16, y * 16, 16, 16);
  }
}, 9);

// ---- materials -----------------------------------------------------------
const P = (o) => new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, ...o });
const LIB = {
  paint: P({ color: '#b0121c', metalness: .55, roughness: .15, clearcoat: 1, clearcoatRoughness: .04 }),
  glass: P({ color: '#0d141b', metalness: 0, roughness: .03, transparent: true, opacity: .46, depthWrite: false, envMapIntensity: 1.8 }),
  redglass: P({ color: '#8a0610', roughness: .03, transparent: true, opacity: .38, depthWrite: false, envMapIntensity: 1.6 }),
  lens: P({ color: '#dfeaff', roughness: .03, transparent: true, opacity: .22, depthWrite: false, envMapIntensity: 1.8 }),
  carbon: P({ map: carbonWeave, roughness: .42, metalness: .25, clearcoat: 1, clearcoatRoughness: .06 }),
  chrome: P({ color: '#e8ecf2', metalness: 1, roughness: .08 }),
  alloy: P({ color: '#aeb4bd', metalness: .95, roughness: .28 }),
  titanium: P({ color: '#a8978a', metalness: 1, roughness: .34, iridescence: .7, iridescenceIOR: 1.6 }),
  disc: P({ color: '#6f747b', metalness: .9, roughness: .4 }),
  rubber: P({ color: '#0b0b0c', metalness: 0, roughness: .86 }),
  plastic: P({ color: '#111317', metalness: .1, roughness: .55 }),
  interior: P({ color: '#1b1d22', metalness: 0, roughness: .72 }),
  mech: P({ color: '#565a62', metalness: .75, roughness: .45 }),
  head: P({ color: '#f4f8ff', emissive: '#cfe0ff', emissiveIntensity: 1.6, roughness: .12 }),
  tail: P({ color: '#5a0407', emissive: '#ff0a10', emissiveIntensity: .55, roughness: .12, clearcoat: 1 }),
  amber: P({ color: '#8a4a00', emissive: '#ff9500', emissiveIntensity: .35, roughness: .15 }),
  caliper: P({ color: '#b31217', emissive: '#ff5a00', emissiveIntensity: 0, metalness: .5, roughness: .3, clearcoat: 1 }),
};
const HOT = new Map();
function hotVersion(m) {
  if (!HOT.has(m)) { const h = m.clone(); h.emissive = new THREE.Color('#ff7a00'); h.emissiveIntensity = .55; HOT.set(m, h); }
  return HOT.get(m);
}

export function classify(material, mesh) {
  const m = material.toLowerCase().replace(/-material$/, ''), n = mesh.toLowerCase(), both = m + ' ' + n;
  const lamp = /tail ?light|taillight|brakelight|brake_light|chmsl|3rd_?stop/.test(n) ? 'tail' : /head_?light|drl|foglight|foglamp/.test(n) ? 'head' : null;
  if (lamp === 'head') {
    if (/black/.test(m)) return 'plastic';
    if (/running|h(ig)?h?t?light_?mesh|headlightmesh|drl|led|emis/.test(m)) return 'head';
    if (/glass|opti|lens/.test(m)) return 'lens';
    return 'chrome';
  }
  if (lamp === 'tail') {
    if (/chrome|logo|baza(?!.*mesh)/.test(m) && !/glass/.test(m)) return 'chrome';
    if (/black|plastic/.test(m)) return 'plastic';
    if (/reverse|white/.test(m)) return 'lens';
    if (/glass/.test(m) && !/svet|brake/.test(m)) return 'redglass';
    return 'tail';
  }
  if (/glass|windshield|window|backlight_(?!.*tail)/.test(m)) return 'glass';
  if (/signal|indicator/.test(m)) return 'amber';
  if (/lights?($|_)|lamp|led_/.test(m) && /tail|stop|brake/.test(both)) return 'tail';
  if (/caliper/.test(both) && !/bolt|pad/.test(m)) return 'caliper';
  if (/carbon/.test(both)) return 'carbon';
  if (/tire|tyre/.test(both)) return 'rubber';
  if (/rubber|seal|trim_?rubber/.test(m)) return 'rubber';
  if (/brake_?disc|brakedisc|rotor|(^|_)disc/.test(both)) return 'disc';
  if (/exhaust|muffler|tailpipe|header|downpipe/.test(n)) return /chrome/.test(m) ? 'chrome' : 'titanium';
  if (/chrome|mirror_?glass|logo|emblem|badge|symbol/.test(m)) return 'chrome';
  if (/alum|alloy|steel|metal|rim|wheel(?!.*arch)/.test(m) || /(^|_)(rim|wheels?)(_|$)/.test(n)) return 'alloy';
  if (/seat|interior|dash|carpet|leather|alcantara|sueta|fabric|headliner|doorpanel|gauge|screen/.test(both)) return 'interior';
  if (/plastic|black|matte|matt($|_)|grill|underbody|vent|mesh/.test(m) || /grill|underbody|undertray|tub/.test(n)) return 'plastic';
  if (/engine|radiator|radtube|intercooler|icpipe|turbo|diff|susp|strut|spring|swaybar|arm_|hub|axle|transmission|driveshaft|halfshaft|subframe|steeringbox|tierod|fueltank|brake/.test(n)) return 'mech';
  return 'paint';
}

// ---- geometry ------------------------------------------------------------
const geometries = new Map();
function bytes(b) { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; }
function geometry(key, mesh) {
  if (geometries.has(key)) return geometries.get(key);
  const q = new Int16Array(bytes(mesh.v)), pos = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) pos[i] = q[i] / 1000;
  const parts = mesh.g.map(([name, b]) => [name, new Uint32Array(bytes(b))]);
  const index = new Uint32Array(parts.reduce((a, p) => a + p[1].length, 0));
  let g = new THREE.BufferGeometry(), at = 0;
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  parts.forEach(([, i], k) => { index.set(i, at); g.addGroup(at, i.length, k); at += i.length; });
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const groups = g.groups.slice();
  g = toCreasedNormals(g, Math.PI / 4.5);
  g.clearGroups(); groups.forEach((x) => g.addGroup(x.start, x.count, x.materialIndex));
  // box-projected UVs so textures (carbon weave) have somewhere to go
  const p = g.attributes.position.array, n = g.attributes.normal.array, uv = new Float32Array(p.length / 3 * 2);
  for (let i = 0, j = 0; i < p.length; i += 3, j += 2) {
    const ax = Math.abs(n[i]), ay = Math.abs(n[i + 1]), az = Math.abs(n[i + 2]);
    uv[j] = ax > ay && ax > az ? p[i + 1] : p[i];
    uv[j + 1] = az > ax && az > ay ? p[i + 1] : p[i + 2];
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeBoundingBox();
  g.userData.names = parts.map((x) => x[0]);
  geometries.set(key, g);
  return g;
}

function matrix(pos, rot, scale) {
  const [x, y, z] = rot.map((a) => a * Math.PI / 180), cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  const r = [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, -sy, cy * sx, cy * cx];
  return new THREE.Matrix4().set(r[0] * scale[0], r[1] * scale[1], r[2] * scale[2], pos[0], r[3] * scale[0], r[4] * scale[1], r[5] * scale[2], pos[1], r[6] * scale[0], r[7] * scale[1], r[8] * scale[2], pos[2], 0, 0, 0, 1);
}

function makeMeshes(model, data) {
  return data.instances.map(([part, name, pos, rot, scale]) => {
    const g = geometry(model + '|' + name + '|' + data.meshes[name].v.length, data.meshes[name]);
    const kinds = g.userData.names.map((m) => classify(m, name));
    const mesh = new THREE.Mesh(g, kinds.map((k) => LIB[k]));
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix(pos, rot, scale));
    mesh.userData = { part, name, kinds, box: g.boundingBox.clone().applyMatrix4(mesh.matrix) };
    return mesh;
  });
}

// ---- studio --------------------------------------------------------------
function environment(renderer) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), new THREE.MeshBasicMaterial({ color: '#15181f', side: THREE.BackSide })));
  const box = (w, h, x, y, z, power, color = '#ffffff') => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  box(14, 4, 0, 11, 0, 4.5); box(3, 9, -10, 4, 4, 3, '#dfe8ff'); box(3, 9, 10, 4, -3, 2.6, '#fff0df');
  box(12, 1.2, 0, 3, -11, 3.5); box(8, 1, 0, 2, 11, 1.6); box(20, 20, 0, -9, 0, .25, '#39404d');
  const pmrem = new THREE.PMREMGenerator(renderer);
  const map = pmrem.fromScene(s, .02).texture; pmrem.dispose();
  return map;
}
function studio(renderer) {
  const scene = new THREE.Scene();
  scene.environment = environment(renderer);
  const key = new THREE.DirectionalLight('#ffffff', 1.3); key.position.set(4, 7, 5);
  const rim = new THREE.DirectionalLight('#ff8a3d', .9); rim.position.set(-6, 3, -5);
  const fill = new THREE.DirectionalLight('#6aa8ff', .9); fill.position.set(6, 2, -4);
  scene.add(key, rim, fill);
  return scene;
}
function makeRenderer(opts) {
  const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', ...opts });
  r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
  return r;
}

export class Showroom {
  constructor(host) {
    this.host = host;
    const r = this.renderer = makeRenderer();
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    host.prepend(r.domElement);
    const scene = this.scene = studio(r);
    scene.background = new THREE.Color('#0b0d12');
    scene.fog = new THREE.Fog('#0b0d12', 11, 30);
    this.camera = new THREE.PerspectiveCamera(30, 1, .05, 200);
    this.controls = new OrbitControls(this.camera, r.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: .08, maxPolarAngle: Math.PI / 2 - .015, minDistance: 1.5, maxDistance: 20, enablePan: false });
    this.controls.addEventListener('start', () => { this.tween = null; this.spin = false; });
    this.car = new THREE.Group(); this.car.rotation.x = -Math.PI / 2; scene.add(this.car);
    this.floor = new THREE.Group(); scene.add(this.floor);
    this.mirror = new Reflector(new THREE.CircleGeometry(30, 64), { textureWidth: 1024, textureHeight: 1024, multisample: 4, color: '#8a8f99' });
    this.mirror.rotation.x = -Math.PI / 2;
    const shade = (stops) => canvasTexture(512, 512, (g) => { const s = g.createRadialGradient(256, 256, 0, 256, 256, 256); stops.forEach(([at, c]) => s.addColorStop(at, c)); g.fillStyle = s; g.fillRect(0, 0, 512, 512); });
    const flat = (map, size, y) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.y = y; return m; };
    const cover = flat(shade([[0, 'rgba(52,58,72,.72)'], [.12, 'rgba(26,30,39,.85)'], [.3, 'rgba(11,13,18,.98)'], [1, 'rgba(11,13,18,1)']]), 60, .002);
    this.shadow = flat(shade([[0, 'rgba(0,0,0,.92)'], [.55, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']]), 1, .004);
    this.floor.add(this.mirror, cover, this.shadow);
    this.paint = LIB.paint;
    this.stance = { F: {}, R: {} };
    this.wheels = []; this.flames = []; this.fire = 0; this.brake = 0; this.spin = true;
    this.center = new THREE.Vector3(0, .6, 0); this.size = 4.6;
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize(); this.view('hero', true);
    let last = performance.now();
    const tick = (now) => { requestAnimationFrame(tick); const dt = Math.min(.05, (now - last) / 1000); last = now; if (!document.hidden && !this.paused) this.frame(dt, now / 1000); };
    requestAnimationFrame(tick);
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    this.mirror.getRenderTarget().setSize(Math.round(w * pr * .7), Math.round(h * pr * .7));
  }

  distance() {
    const half = Math.tan(this.camera.fov * Math.PI / 360);
    return this.size * .5 / half / Math.min(1.55, Math.max(.6, this.camera.aspect)) * 1.12;
  }

  view(name, now) {
    const [az, el] = VIEWS[name].map((a) => a * Math.PI / 180);
    const d = this.distance() * (name === 'side' || name === 'front' ? .96 : 1);
    this.spin = false;
    this.tween = { to: new THREE.Spherical(d, Math.PI / 2 - el, az) };
    if (now) { this.controls.target.copy(this.center); this.camera.position.setFromSpherical(this.tween.to).add(this.center); this.tween = null; this.controls.update(); }
  }

  setCar(model, data, kindOfPart) {
    const fresh = model !== this.model;
    this.model = model;
    this.car.clear(); this.wheels = []; this.flames = [];
    const meshes = makeMeshes(model, data);
    const chassis = this.chassis = new THREE.Group(); this.car.add(chassis);
    this.meshes = meshes;
    const corners = new Map();
    for (const m of meshes) {
      const c = m.userData.box.getCenter(new THREE.Vector3());
      const kind = kindOfPart(m.userData.part);
      if (kind && Math.abs(c.x) > .45) {
        const key = (c.y < 0 ? 'F' : 'R') + (c.x < 0 ? 'L' : 'R');
        if (!corners.has(key)) corners.set(key, []);
        corners.get(key).push(m);
      } else chassis.add(m);
    }
    for (const [key, list] of corners) {
      const tyres = list.filter((m) => m.userData.kinds.includes('rubber') || m.userData.kinds.includes('alloy'));
      const box = new THREE.Box3(); (tyres.length ? tyres : list).forEach((m) => box.union(m.userData.box));
      const c = box.getCenter(new THREE.Vector3());
      const pivot = new THREE.Group(), inner = new THREE.Group();
      pivot.position.copy(c); inner.position.copy(c).negate(); pivot.add(inner); list.forEach((m) => inner.add(m));
      this.car.add(pivot);
      this.wheels.push({ key, pivot, home: c.clone() });
    }
    const all = new THREE.Box3(); meshes.forEach((m) => all.union(m.userData.box));
    if (meshes.length) {
      const size = all.getSize(new THREE.Vector3()), mid = all.getCenter(new THREE.Vector3());
      this.ground = all.min.z;
      this.car.position.set(-mid.x, -this.ground, mid.y);
      this.floor.position.y = 0;
      this.shadow.scale.set(size.x * 1.7, size.y * 1.35, 1);
      this.size = Math.max(size.y, 2);
      this.center.set(0, size.z * .42, 0);
      this.wheelbase = 2.8;
      const f = this.wheels.find((w) => w.key[0] === 'F'), r = this.wheels.find((w) => w.key[0] === 'R');
      if (f && r) this.wheelbase = Math.abs(r.home.y - f.home.y) || 2.8;
      this.makeFlames(meshes, all);
    }
    this.setStance(this.stance);
    if (fresh) { this.controls.target.copy(this.center); this.view('hero', true); this.spin = true; }
  }

  makeFlames(meshes, all) {
    let pipes = meshes.filter((m) => /exhaust ?_?tip|exhausttip|tailpipe/i.test(m.userData.name));
    if (!pipes.length) pipes = meshes.filter((m) => /exhaust|muffler/i.test(m.userData.name));
    const tips = [];
    for (const m of pipes) {
      const b = m.userData.box, c = b.getCenter(new THREE.Vector3());
      const spots = b.max.x - b.min.x > .7 ? [b.min.x + .14, b.max.x - .14] : [c.x];
      for (const x of spots) if (b.max.y > all.max.y - 1.1 && !tips.some((t) => Math.abs(t.x - x) < .12)) tips.push(new THREE.Vector3(x, b.max.y, c.z));
    }
    if (!tips.length) tips.push(new THREE.Vector3(-.5, all.max.y - .12, all.min.z + .33), new THREE.Vector3(.5, all.max.y - .12, all.min.z + .33));
    const cone = (radius, length, color) => {
      const g = new THREE.ConeGeometry(radius, length, 20, 1, true); g.translate(0, length / 2, 0);
      return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    };
    for (const t of tips.slice(0, 6)) {
      const g = new THREE.Group(); g.position.copy(t);
      g.add(cone(.06, .3, '#e8500a'), cone(.042, .19, '#2f6fff'), cone(.018, .09, '#cfe4ff'));
      const light = new THREE.PointLight('#ff7a20', 0, 3); light.position.y = .2; g.add(light);
      g.visible = false; this.chassis.add(g); this.flames.push(g);
    }
  }

  setStance(s) {
    this.stance = s;
    if (!this.chassis) return;
    const f = s.F.drop || 0, r = s.R.drop || 0;
    this.chassis.position.z = (f + r) / 2;
    this.chassis.rotation.x = (r - f) / (this.wheelbase || 2.8);
    for (const w of this.wheels) {
      const e = s[w.key[0]] || {}, side = w.home.x < 0 ? -1 : 1;
      w.pivot.position.copy(w.home); w.pivot.position.x += side * (e.offset || 0);
      // negative camber leans the top of the wheel in towards the car
      w.pivot.rotation.set(0, (e.camber || 0) * Math.PI / 180 * side, -(e.toe || 0) * Math.PI / 180 * side, 'ZYX');
    }
  }

  setPaint(hex, props) {
    this.paint.color.set(hex);
    if (props) { this.paint.metalness = clamp(props.metallic ?? .55, 0, 1); this.paint.roughness = clamp(props.roughness ?? .15, .08, .8); }
  }

  setHot(parts) {
    for (const m of this.meshes || []) m.material = m.userData.kinds.map((k) => parts.has(m.userData.part) ? hotVersion(LIB[k]) : LIB[k]);
  }

  setBrake(v) { this.brake = v; }
  flame(strength) { this.fire = Math.max(this.fire, strength); }

  frame(dt, t) {
    if (this.tween) {
      const now = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target)), to = this.tween.to, k = 1 - Math.exp(-dt * 6);
      let turn = to.theta - now.theta; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      now.theta += turn * k; now.phi += (to.phi - now.phi) * k; now.radius += (to.radius - now.radius) * k;
      this.controls.target.lerp(this.center, k);
      this.camera.position.setFromSpherical(now).add(this.controls.target);
      if (Math.abs(turn) + Math.abs(to.phi - now.phi) + Math.abs(to.radius - now.radius) < .004) this.tween = null;
    }
    this.controls.autoRotate = this.spin; this.controls.autoRotateSpeed = .9;
    this.controls.update(dt);
    LIB.tail.emissiveIntensity = .55 + this.brake * 5;
    LIB.caliper.emissiveIntensity = this.brake * 2.2;
    this.fire = Math.max(0, this.fire - dt * 6);
    for (const g of this.flames) {
      g.visible = this.fire > .02;
      if (!g.visible) continue;
      const flick = .6 + Math.random() * .7;
      g.scale.set(.8 + Math.random() * .4, Math.min(1.3, this.fire) * flick, .8 + Math.random() * .4);
      g.children.forEach((c, i) => { if (c.material) c.material.opacity = Math.min(.85, this.fire * (i ? .9 : .65)); else c.intensity = this.fire * flick * 1.4; });
    }
    this.renderer.render(this.scene, this.camera);
  }

  // a still picture of one part, for the part browser
  picture(model, data) {
    if (!this.thumb) {
      const r = makeRenderer({ alpha: true, preserveDrawingBuffer: true }); r.setSize(360, 240, false);
      this.thumb = { r, scene: studio(r), camera: new THREE.PerspectiveCamera(26, 1.5, .01, 100), group: new THREE.Group() };
      this.thumb.group.rotation.x = -Math.PI / 2; this.thumb.scene.add(this.thumb.group);
    }
    const t = this.thumb, meshes = makeMeshes(model, data), box = new THREE.Box3();
    t.group.clear(); meshes.forEach((m) => { t.group.add(m); box.union(m.userData.box); });
    const s = box.getBoundingSphere(new THREE.Sphere()), c = new THREE.Vector3(s.center.x, s.center.z, -s.center.y);
    const d = Math.max(.12, s.radius) / Math.sin(t.camera.fov * Math.PI / 360) * .95;
    t.camera.position.setFromSphericalCoords(d, 1.2, -.85).add(c); t.camera.lookAt(c);
    t.r.render(t.scene, t.camera);
    return t.r.domElement.toDataURL();
  }
}
window.Showroom = Showroom;
