// The 3D garage: studio lighting, reflective floor, materials, live stance, brake lights and exhaust flames.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { DragStrip } from './dragstrip.js';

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

const FLASH = new Map();
function flashVersion(m) {
  if (!FLASH.has(m)) { const h = m.clone(); h.emissive = new THREE.Color('#35e0ff'); FLASH.set(m, h); }
  return FLASH.get(m);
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
function bytes(b) { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; }
function geometry(cache, key, mesh, release) {
  if (cache.has(key)) return cache.get(key);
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
  // badge and grille groups carry their real texture coordinates, one per corner
  mesh.g.forEach(([, , coords], k) => {
    const group = groups[k];
    if (coords && group) { const real = new Float32Array(bytes(coords)); if (real.length === group.count * 2) uv.set(real, group.start * 2); }
  });
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeBoundingBox(); g.computeBoundingSphere();
  g.userData.names = parts.map((x) => x[0]);
  // once the graphics card has a mesh, the copy in page memory isn't needed
  if (release) for (const a of [...Object.values(g.attributes), g.index]) if (a) a.onUpload(function () { this.array = null; });
  cache.set(key, g);
  return g;
}

function matrix(pos, rot, scale) {
  const [x, y, z] = rot.map((a) => a * Math.PI / 180), cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  const r = [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, -sy, cy * sx, cy * cx];
  return new THREE.Matrix4().set(r[0] * scale[0], r[1] * scale[1], r[2] * scale[2], pos[0], r[3] * scale[0], r[4] * scale[1], r[5] * scale[2], pos[1], r[6] * scale[0], r[7] * scale[1], r[8] * scale[2], pos[2], 0, 0, 0, 1);
}

// one material per badge picture, shared by every mesh that uses it
function decals(data, into) {
  for (const [name, url] of Object.entries(data.textures || {})) {
    if (into.has(name)) continue;
    const map = new THREE.TextureLoader().load(url);
    map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
    into.set(name, P({ map, transparent: true, alphaTest: .4, metalness: .35, roughness: .3, clearcoat: 1, polygonOffset: true, polygonOffsetFactor: -1 }));
  }
  return into;
}

function makeMeshes(cache, model, data, release, textures) {
  return data.instances.map(([part, name, pos, rot, scale]) => {
    const g = geometry(cache, model + '|' + name + '|' + data.meshes[name].v.length, data.meshes[name], release);
    // tyre meshes are often named after the tyre's brand, so the slot they sit in decides
    const tyre = data.tyres?.includes(part);
    const kinds = g.userData.names.map((m) => (tyre && !/rim|wheel|lug|chrome|alloy|metal/i.test(m) ? 'rubber' : classify(m, name)));
    const textured = data.meshes[name].g.map(([material, , coords]) => (coords && textures?.get(material)) || null);
    const mesh = new THREE.Mesh(g, kinds.map((k, i) => textured[i] || LIB[k]));
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix(pos, rot, scale));
    mesh.userData = { part, name, kinds, textured, key: model + '|' + name + '|' + data.meshes[name].v.length, box: g.boundingBox.clone().applyMatrix4(mesh.matrix) };
    return mesh;
  });
}

// ---- garages -------------------------------------------------------------
const shade = (stops) => canvasTexture(512, 512, (g) => { const s = g.createRadialGradient(256, 256, 0, 256, 256, 256); stops.forEach(([at, c]) => s.addColorStop(at, c)); g.fillStyle = s; g.fillRect(0, 0, 512, 512); });
function flat(map, size, y) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = y;
  return m;
}
const puff = shade([[0, 'rgba(255,255,255,.9)'], [.5, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]);

function tile(size, draw, metres, plane = 36) {
  const t = canvasTexture(size, size, draw, plane / metres);
  return t;
}
// fades a tiled floor pattern into the background
const fade = () => shade([[0, '#fff'], [.16, '#fff'], [.42, '#000'], [1, '#000']]);

function patterned(map, y) {
  const m = flat(map, 36, y);
  m.material.alphaMap = fade();
  return m;
}
const hexTile = () => tile(208, (g) => {
  g.clearRect(0, 0, 208, 208); g.strokeStyle = 'rgba(150,170,205,.16)'; g.lineWidth = 2;
  const r = 208 / 6, h = r * Math.sqrt(3), sx = 208 / 4.5, sy = 208 / Math.round(208 / h);
  for (let c = -1; c < 6; c++) for (let k = -1; k < 6; k++) {
    const x = c * sx * 1.125, y = k * sy + (c % 2 ? sy / 2 : 0);
    g.beginPath(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * sy / Math.sqrt(3)); } g.closePath(); g.stroke();
  }
}, 1.6);
const diamondTile = () => tile(128, (g) => {
  g.fillStyle = '#4b5058'; g.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
    g.save(); g.translate(x * 32 + 16, y * 32 + 16); g.rotate((x + y) % 2 ? Math.PI / 4 : -Math.PI / 4);
    g.fillStyle = '#868d98'; g.fillRect(-11, -3, 22, 6); g.fillStyle = '#c3c9d2'; g.fillRect(-10, -3, 20, 2); g.restore();
  }
}, .5);
const asphaltTile = () => tile(512, (g) => {
  g.fillStyle = 'rgba(10,10,13,.82)'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) { const v = Math.random() * 60; g.fillStyle = `rgba(${v},${v},${v + 8},.8)`; g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2); }
  g.globalCompositeOperation = 'destination-out';   // puddles let the reflection through
  for (let i = 0; i < 22; i++) {
    const x = 60 + Math.random() * 390, y = 60 + Math.random() * 390, r = 20 + Math.random() * 55, s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, 'rgba(0,0,0,.75)'); s.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = s; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}, 6);

const glow = (color, power = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), fog: false });
function box(group, w, h, d, material, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z); group.add(m);
  return m;
}
function lights(group, list) {
  for (const [color, power, x, y, z] of list) { const l = new THREE.DirectionalLight(color, power); l.position.set(x, y, z); group.add(l); }
}
function free(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.alphaMap?.dispose(); m.dispose(); }
  });
}
// the reflections seen in the paint: glowing panels around a sphere
function reflections(renderer, sky, panels) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), new THREE.MeshBasicMaterial({ color: sky, side: THREE.BackSide })));
  for (const [w, h, x, y, z, power, color = '#ffffff'] of panels) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer), target = pmrem.fromScene(s, .02);
  pmrem.dispose(); free(s);
  return target;
}

export const ENVIRONMENTS = {
  showroom: {
    bg: '#0b0d12', fog: [11, 30], exposure: 1.05, mirror: true, shadow: 1, far: 20,
    sky: '#15181f', panels: [[14, 4, 0, 11, 0, 4.5], [3, 9, -10, 4, 4, 3, '#dfe8ff'], [3, 9, 10, 4, -3, 2.6, '#fff0df'], [12, 1.2, 0, 3, -11, 3.5], [8, 1, 0, 2, 11, 1.6], [20, 20, 0, -9, 0, .25, '#39404d']],
    build(g) {
      lights(g, [['#ffffff', 1.3, 4, 7, 5], ['#ff8a3d', .9, -6, 3, -5], ['#6aa8ff', .9, 6, 2, -4]]);
      g.add(flat(shade([[0, 'rgba(52,58,72,.72)'], [.12, 'rgba(26,30,39,.85)'], [.3, 'rgba(11,13,18,.98)'], [1, 'rgba(11,13,18,1)']]), 60, .002), patterned(hexTile(), .003));
      for (const x of [-4.5, 0, 4.5]) box(g, 2.6, .08, .9, glow('#dfe6f5'), x, 6.2, -2);
    },
  },
  tunnel: {
    bg: '#08070a', fog: [12, 42], exposure: 1.1, mirror: true, shadow: .85, far: 9.5,
    sky: '#0d0a0c', panels: [[1.2, 26, -4.5, 6, 0, 5, '#ff9a2a'], [1.2, 26, 4.5, 6, 0, 5, '#ff9a2a'], [.5, 30, -9, 1, 0, 4, '#ff2fa8'], [.5, 30, 9, 1, 0, 4, '#1fd8ff'], [8, 3, 0, 4, -12, 1.4, '#ffd9a0']],
    build(g) {
      lights(g, [['#ffb15a', 1.5, 2, 6, 3], ['#ff2fa8', 1, -7, 1.5, -2], ['#1fd8ff', 1, 7, 1.5, 2]]);
      g.add(flat(shade([[0, 'rgba(12,11,14,.25)'], [.2, 'rgba(10,9,12,.6)'], [.6, 'rgba(8,7,10,1)'], [1, 'rgba(8,7,10,1)']]), 60, .002), patterned(asphaltTile(), .003));
      const concrete = canvasTexture(256, 256, (c) => {
        c.fillStyle = '#4a4744'; c.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 4000; i++) { const v = 45 + Math.random() * 45; c.fillStyle = `rgba(${v},${v - 3},${v - 6},.5)`; c.fillRect(Math.random() * 256, Math.random() * 256, 3, 3); }
        c.fillStyle = '#26241f'; c.fillRect(0, 0, 256, 3); c.fillRect(0, 0, 3, 256);
      }, 1);
      concrete.repeat.set(10, 16);
      const arch = new THREE.Mesh(new THREE.CylinderGeometry(10, 10, 60, 40, 1, true, -Math.PI / 2, Math.PI), new THREE.MeshStandardMaterial({ map: concrete, emissive: '#3a2a1c', emissiveMap: concrete, side: THREE.BackSide, roughness: .95 }));
      arch.rotation.x = -Math.PI / 2; g.add(arch);
      const sodium = glow('#ffab3d', 1.6);
      for (let z = -27; z <= 27; z += 4.5) for (const x of [-4.6, 4.6]) box(g, .28, .12, 1.5, sodium, x, 8.7, z);
      box(g, .06, .06, 60, glow('#ff2fa8', 1.4), -9.82, .9, 0); box(g, .06, .06, 60, glow('#1fd8ff', 1.4), 9.82, .9, 0);
      for (const x of [-6.2, 6.2]) box(g, .12, .01, 60, glow('#d9a323', .7), x, .006, 0);
    },
  },
  dyno: {
    bg: '#121316', fog: [13, 34], exposure: 1.05, mirror: false, shadow: .9, far: 14,
    sky: '#1b1d21', panels: [[5, 2, -5, 9, 2, 4], [5, 2, 5, 9, -2, 4], [2, 8, -12, 4, 0, 2.2, '#cfe0ff'], [2, 8, 12, 4, 0, 2.2, '#ffe3c0'], [14, 1, 0, 3, -12, 2.5]],
    build(g) {
      lights(g, [['#ffffff', 1.6, 3, 8, 4], ['#9bb8ff', .8, -7, 3, -3], ['#ffd2a0', .7, 6, 2, -6]]);
      const floor = patterned(diamondTile(), .002); floor.material.color.set('#8b9099'); g.add(floor);
      const wall = new THREE.MeshStandardMaterial({ color: '#23262d', metalness: .5, roughness: .6 });
      box(g, 26, 6, .3, wall, 0, 3, -11);
      for (let x = -11; x <= 11; x += 2.75) box(g, .12, 6, .12, wall, x, 3, -10.8);
      for (const x of [-7, 0, 7]) box(g, 3.6, .1, .06, glow('#e8f0ff', 1.3), x, 4.4, -10.7);
      box(g, 26, .25, .05, glow('#d9a323', .8), 0, 1.1, -10.8);
    },
  },
  studio: {
    bg: '#e9ebef', fog: [14, 40], exposure: .82, mirror: true, shadow: .5, far: 20,
    sky: '#c9ced6', panels: [[16, 8, 0, 11, 0, 1.6], [6, 10, -11, 4, 3, 1.3], [6, 10, 11, 4, -3, 1.3], [14, 3, 0, 4, -12, 1.5], [14, 3, 0, 4, 12, 1.2], [3, 14, -6, 8, -6, .15, '#20242c']],
    build(g) {
      lights(g, [['#ffffff', 1.1, 4, 8, 5], ['#ffffff', .6, -6, 4, -4]]);
      g.add(flat(shade([[0, 'rgba(226,229,234,.8)'], [.2, 'rgba(230,233,238,.93)'], [.45, 'rgba(233,235,239,1)'], [1, 'rgba(233,235,239,1)']]), 60, .002));
    },
  },
};

function buildEnvironment(renderer, scene, name, reflectionsOnly) {
  const spec = ENVIRONMENTS[name], target = reflections(renderer, spec.sky, spec.panels), group = new THREE.Group();
  scene.environment = target.texture;
  if (reflectionsOnly) lights(group, [['#ffffff', 1.3, 4, 7, 5], ['#ff8a3d', .9, -6, 3, -5], ['#6aa8ff', .9, 6, 2, -4]]);
  else {
    spec.build(group);
    scene.background = new THREE.Color(spec.bg);
    scene.fog = new THREE.Fog(spec.bg, ...spec.fog);
  }
  scene.add(group);
  const beds = new Set();
  return {
    mirror: spec.mirror, shadow: spec.shadow, exposure: spec.exposure, far: spec.far,
    rollerBed(width) {
      const bed = new THREE.Group(), w = width + .2;
      const knurl = canvasTexture(64, 64, (c) => { c.fillStyle = '#8b929d'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#3c414a'; for (let y = 0; y < 64; y += 8) c.fillRect(0, y, 64, 3); c.fillStyle = '#ff8a1a'; c.fillRect(0, 0, 9, 64); }, 1);
      knurl.center.set(.5, .5); knurl.rotation = Math.PI / 2;
      const steel = new THREE.MeshStandardMaterial({ map: knurl, metalness: .8, roughness: .35 });
      const drums = [-.24, .24].map((z) => {
        const holder = new THREE.Group(), shape = new THREE.CylinderGeometry(.19, .19, w, 32);
        shape.rotateZ(Math.PI / 2);
        holder.add(new THREE.Mesh(shape, steel)); holder.position.set(0, -.125, z); bed.add(holder);
        return holder;
      });
      box(bed, w + .16, .004, 1.02, new THREE.MeshBasicMaterial({ color: '#030304' }), 0, .004, 0);
      const edge = glow('#ff7a1a', 1.3);
      for (const x of [-(w / 2 + .1), w / 2 + .1]) box(bed, .035, .012, 1.06, edge, x, .01, 0);
      for (const z of [-.53, .53]) box(bed, w + .2, .012, .035, edge, 0, .01, z);
      bed.userData.drums = drums; bed.userData.width = width; beds.add(bed);
      return bed;
    },
    dropBed(b) { b.removeFromParent(); free(b); beds.delete(b); },
    dispose() {
      scene.remove(group); free(group); beds.forEach((b) => { b.removeFromParent(); free(b); }); beds.clear();
      target.dispose(); scene.environment = null;
    },
  };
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
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    host.prepend(r.domElement);
    const scene = this.scene = new THREE.Scene();
    this.geometries = new Map();
    this.camera = new THREE.PerspectiveCamera(30, 1, .05, 200);
    this.controls = new OrbitControls(this.camera, r.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: .08, maxPolarAngle: Math.PI / 2 - .015, minDistance: 1.5, maxDistance: 20, enablePan: false });
    this.controls.addEventListener('start', () => { this.tween = null; this.spin = false; });
    this.car = new THREE.Group(); this.car.rotation.x = -Math.PI / 2; scene.add(this.car);
    this.mirror = new Reflector(new THREE.CircleGeometry(30, 64), { textureWidth: 1024, textureHeight: 1024, multisample: 4, color: '#8a8f99' });
    this.mirror.rotation.x = -Math.PI / 2; scene.add(this.mirror);
    this.shadow = flat(shade([[0, 'rgba(0,0,0,.92)'], [.55, 'rgba(0,0,0,.6)'], [1, 'rgba(0,0,0,0)']]), 1, .006);
    scene.add(this.shadow);
    this.rollers = []; this.driven = 'R'; this.rollSpeed = 0; this.angle = 0; this.blowing = 0;
    // a fixed set of smoke puffs, made once and reused
    this.smoke = Array.from({ length: 30 }, () => {
      const p = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, transparent: true, opacity: 0, depthWrite: false }));
      p.visible = false; p.userData = { age: 0, drift: new THREE.Vector3() }; scene.add(p); return p;
    });
    this.decals = new Map(); this.flash = new Set(); this.flashLeft = 0; this.hot = new Set();
    this.paint = LIB.paint;
    this.stance = { F: {}, R: {} };
    this.wheels = []; this.flames = []; this.fire = 0; this.brake = 0; this.spin = true;
    this.center = new THREE.Vector3(0, .6, 0); this.size = 4.6;
    this.setEnvironment('showroom');
    r.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.paused = true; });
    // the graphics driver came back: rebuild what lived on the card, then ask for the car again
    r.domElement.addEventListener('webglcontextrestored', () => { this.disposeCar(); this.setEnvironment(this.environmentName); this.paused = false; this.lost?.(); });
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
    this.mirror.getRenderTarget().setSize(Math.round(w * pr * .55), Math.round(h * pr * .55));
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
    if (fresh) this.disposeCar();
    const before = fresh ? null : new Set((this.meshes || []).map((m) => m.userData.name));
    this.flash.clear();
    this.model = model;
    this.disposeFlames(); this.car.clear(); this.wheels = [];
    let meshes = makeMeshes(this.geometries, model, data, true, decals(data, this.decals));
    // some mods park spare pieces metres away from the car; they would drag the camera off it
    const centres = meshes.map((m) => m.userData.box.getCenter(new THREE.Vector3()));
    const middle = (k) => centres.map((c) => c[k]).sort((a, b) => a - b)[centres.length >> 1];
    if (meshes.length) {
      const y = middle('y'), z = middle('z');
      meshes = meshes.filter((m, i) => Math.abs(centres[i].x) < 3.5 && Math.abs(centres[i].y - y) < 9 && centres[i].z - z < 3.5 && z - centres[i].z < 2);
    }
    // parts that are no longer fitted leave memory too
    const used = new Set(meshes.map((m) => m.userData.key));
    for (const [key, g] of this.geometries) if (!used.has(key)) { g.dispose(); this.geometries.delete(key); }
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
      // pivot carries camber and toe; spinner turns the wheel; calipers stay still
      const pivot = new THREE.Group(), spinner = new THREE.Group(), turning = new THREE.Group(), still = new THREE.Group();
      pivot.position.copy(c); turning.position.copy(c).negate(); still.position.copy(c).negate();
      spinner.add(turning); pivot.add(spinner, still);
      list.forEach((m) => (m.userData.kinds.includes('caliper') ? still : turning).add(m));
      this.car.add(pivot);
      const size = box.getSize(new THREE.Vector3());
      this.wheels.push({ key, pivot, spinner, home: c.clone(), radius: size.z / 2 || .33, width: size.x || .3 });
    }
    const all = new THREE.Box3(); meshes.forEach((m) => all.union(m.userData.box));
    if (meshes.length) {
      const size = all.getSize(new THREE.Vector3()), mid = all.getCenter(new THREE.Vector3());
      this.ground = all.min.z;
      this.car.position.set(-mid.x, -this.ground, mid.y);
      this.shadow.scale.set(size.x * 1.7, size.y * 1.35, 1);
      this.size = Math.max(size.y, 2);
      this.center.set(0, size.z * .42, 0);
      this.wheelbase = 2.8;
      const f = this.wheels.find((w) => w.key[0] === 'F'), r = this.wheels.find((w) => w.key[0] === 'R');
      if (f && r) this.wheelbase = Math.abs(r.home.y - f.home.y) || 2.8;
      this.makeFlames(meshes, all);
      this.hood = new THREE.Vector3(0, size.z * .62, size.y * .5 - .9);
    }
    this.setStance(this.stance);
    // newly fitted pieces light up for a moment
    const added = before ? meshes.filter((m) => !before.has(m.userData.name)) : [];
    if (added.length && added.length < 60) { added.forEach((m) => this.flash.add(m)); this.flashLeft = 1.1; this.setHot(this.hot); }
    if (fresh) { this.controls.target.copy(this.center); this.view('hero', true); this.spin = true; }
  }

  disposeFlames() {
    for (const g of this.flames) { g.removeFromParent(); g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); }
    this.flames = [];
  }

  disposeCar() {
    this.dragExit();
    this.disposeFlames(); this.car.clear(); this.flash.clear();
    for (const g of this.geometries.values()) g.dispose();
    this.geometries.clear(); this.meshes = [];
    for (const m of this.decals.values()) { m.map?.dispose(); m.dispose(); }
    this.decals.clear(); this.wheels = []; this.chassis = null; this.model = null;
    this.renderer.renderLists.dispose();
    this.layRollers(); this.repair();
  }

  setEnvironment(name) {
    const spec = ENVIRONMENTS[name] ? name : 'showroom';
    this.stageSet?.dispose(); this.rollers = [];
    const set = this.stageSet = buildEnvironment(this.renderer, this.scene, spec);
    this.environmentName = spec;
    this.mirror.visible = set.mirror;
    this.shadow.material.opacity = set.shadow;
    this.renderer.toneMappingExposure = set.exposure;
    this.controls.maxDistance = set.far;
    this.layRollers();
    if (this.model) this.view('hero');
  }

  layRollers() {
    const list = !this.drag && this.environmentName === 'dyno' && this.stageSet ? this.wheels.filter((w) => this.driven.includes(w.key[0])) : [];
    list.forEach((w, i) => {
      const side = w.home.x < 0 ? -1 : 1, offset = (this.stance[w.key[0]] || {}).offset || 0;
      let bed = this.rollers[i];
      if (bed && Math.abs(bed.userData.width - w.width) > .02) { this.stageSet.dropBed(bed); bed = null; }
      if (!bed) { bed = this.rollers[i] = this.stageSet.rollerBed(w.width); this.scene.add(bed); }
      bed.visible = true;
      bed.position.set(this.car.position.x + w.home.x + side * offset, 0, this.car.position.z - w.home.y);
    });
    for (let i = list.length; i < this.rollers.length; i++) this.rollers[i].visible = false;
  }

  setDrive(drive) {
    const ends = drive === 'FWD' ? 'F' : drive === 'AWD' ? 'FR' : 'R';
    if (ends === this.driven) return;
    this.driven = ends; this.layRollers();
  }

  roll(speed) { this.rollSpeed = speed; }

  // mechanical failure: flash from under the hood, then smoke
  blow() { this.blowing = 5; this.flashLight = 1; }
  repair() {
    this.blowing = 0; this.flashLight = 0;
    for (const p of this.smoke) p.visible = false;
    if (this.boom) this.boom.intensity = 0;
  }

  smokeStep(dt) {
    if (this.flashLight > 0 && !this.boom) { this.boom = new THREE.PointLight('#ff8a20', 0, 7); this.scene.add(this.boom); }
    if (this.boom) { this.flashLight = Math.max(0, (this.flashLight || 0) - dt * 1.8); this.boom.intensity = this.flashLight * 40 * (.5 + Math.random()); if (this.hood) this.boom.position.copy(this.hood); }
    if (this.blowing > 0 && this.hood) {
      this.blowing -= dt;
      const p = Math.random() < dt * 9 && this.smoke.find((x) => !x.visible);
      if (p) {
        p.visible = true; p.userData.age = 0; p.material.opacity = 0; p.material.color.set(this.flashLight > .5 ? '#ffb070' : '#9aa0a8');
        p.position.copy(this.hood); p.position.x += (Math.random() - .5) * .9; p.position.z += (Math.random() - .5) * .5;
        p.userData.drift.set((Math.random() - .5) * .35, .45 + Math.random() * .5, (Math.random() - .5) * .35);
      }
    }
    for (const p of this.smoke) {
      if (!p.visible) continue;
      const d = p.userData;
      d.age += dt; p.position.addScaledVector(d.drift, dt); p.scale.setScalar(.25 + d.age * .6);
      p.material.opacity = Math.max(0, Math.min(.6, d.age * 2) * (1 - d.age / 3.5));
      if (d.age > 3.5) p.visible = false;
    }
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
    if (this.environmentName === 'dyno') this.layRollers();
  }

  setPaint(hex, props) {
    this.paint.color.set(hex);
    if (props) { this.paint.metalness = clamp(props.metallic ?? .55, 0, 1); this.paint.roughness = clamp(props.roughness ?? .15, .08, .8); }
  }

  setHot(parts) {
    this.hot = parts;
    for (const m of this.meshes || []) m.material = m.userData.kinds.map((k, i) => this.flash.has(m) ? flashVersion(LIB[k]) : parts.has(m.userData.part) ? hotVersion(LIB[k]) : m.userData.textured[i] || LIB[k]);
  }

  setBrake(v) { this.brake = v; }
  flame(strength) { this.fire = Math.max(this.fire, strength); }

  frame(dt, t) {
    if (this.drag) this.tween = null;
    if (this.tween) {
      const now = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target)), to = this.tween.to, k = 1 - Math.exp(-dt * 6);
      let turn = to.theta - now.theta; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      now.theta += turn * k; now.phi += (to.phi - now.phi) * k; now.radius += (to.radius - now.radius) * k;
      this.controls.target.lerp(this.center, k);
      this.camera.position.setFromSpherical(now).add(this.controls.target);
      if (Math.abs(turn) + Math.abs(to.phi - now.phi) + Math.abs(to.radius - now.radius) < .004) this.tween = null;
    }
    this.controls.autoRotate = this.spin; this.controls.autoRotateSpeed = .9;
    if (!this.drag) this.controls.update(dt);
    LIB.tail.emissiveIntensity = .55 + this.brake * 5;
    LIB.caliper.emissiveIntensity = this.brake * 2.2;
    this.fire = Math.max(0, this.fire - dt * 6);
    const turning = this.environmentName === 'dyno' ? this.rollSpeed : 0;
    this.angle = (this.angle + turning * dt) % (Math.PI * 2);
    for (const w of this.wheels) w.spinner.rotation.x = this.driven.includes(w.key[0]) ? this.angle : 0;
    for (const bed of this.rollers) for (const drum of bed.userData.drums) drum.rotation.x = -this.angle * 1.6;
    this.smokeStep(dt);
    if (this.flash.size) {
      this.flashLeft -= dt;
      const glowNow = .2 + .8 * Math.abs(Math.sin(this.flashLeft * 7));
      for (const m of FLASH.values()) m.emissiveIntensity = glowNow;
      if (this.flashLeft <= 0) { this.flash.clear(); this.setHot(this.hot); }
    }
    for (const g of this.flames) {
      g.visible = this.fire > .02;
      if (!g.visible) continue;
      const flick = .6 + Math.random() * .7;
      g.scale.set(.8 + Math.random() * .4, Math.min(1.3, this.fire) * flick, .8 + Math.random() * .4);
      g.children.forEach((c, i) => { if (c.material) c.material.opacity = Math.min(.85, this.fire * (i ? .9 : .65)); else c.intensity = this.fire * flick * 1.4; });
    }
    this.drag?.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  dragEnter() { if (!this.drag && this.meshes?.length) this.drag = new DragStrip(this); return !!this.drag; }
  dragExit() { if (!this.drag) return; this.drag.dispose(); this.drag = null; }

  // a still picture of one part, for the part browser
  picture(model, data) {
    if (!this.thumb) {
      const r = makeRenderer({ alpha: true, preserveDrawingBuffer: true }); r.setSize(360, 240, false);
      const scene = new THREE.Scene(), set = buildEnvironment(r, scene, 'showroom', true);
      this.thumb = { r, scene, set, camera: new THREE.PerspectiveCamera(26, 1.5, .01, 100), group: new THREE.Group() };
      this.thumb.group.rotation.x = -Math.PI / 2; this.thumb.scene.add(this.thumb.group);
    }
    const t = this.thumb, cache = new Map(), meshes = makeMeshes(cache, model, data), box = new THREE.Box3();
    t.group.clear(); meshes.forEach((m) => { t.group.add(m); box.union(m.userData.box); });
    const s = box.getBoundingSphere(new THREE.Sphere()), c = new THREE.Vector3(s.center.x, s.center.z, -s.center.y);
    const d = Math.max(.12, s.radius) / Math.sin(t.camera.fov * Math.PI / 360) * .95;
    t.camera.position.setFromSphericalCoords(d, 1.2, -.85).add(c); t.camera.lookAt(c);
    t.r.render(t.scene, t.camera);
    const url = t.r.domElement.toDataURL('image/webp', .85);
    t.group.clear(); cache.forEach((g) => g.dispose());
    return url;
  }

  dropThumbs() {
    if (!this.thumb) return;
    this.thumb.set.dispose(); this.thumb.r.dispose(); this.thumb.r.forceContextLoss(); this.thumb = null;
  }
}
window.Showroom = Showroom;
