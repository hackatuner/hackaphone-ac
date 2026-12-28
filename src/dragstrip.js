// The 1/4-mile night strip: everything is built when you enter and freed when you leave.
import * as THREE from 'three';

export const LANE = 2.6;
const FOG = '#0a0e1a', TILE = 12, NEAR = -60, FAR = 1200;
const MARKS = [[18.288, '60 ft'], [100.584, '330 ft'], [201.168, '660 ft', '1/8 MILE'], [304.8, '1,000 ft'], [402.336, '1,320 ft', '1/4 MILE'], [804.672, '2,640 ft', '1/2 MILE']];

function texture(w, h, draw, sharp, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = sharp;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
const glow = (color, k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), toneMapped: false });

// one 12 m square of road: grain, stones, seams and the rubber laid down in each lane
function asphalt(g, size) {
  g.fillStyle = '#1b1c21'; g.fillRect(0, 0, size, size);
  for (let i = 0; i < 90000; i++) { const v = 14 + Math.random() * 40, d = 1 + Math.random() * 2.4; g.fillStyle = `rgb(${v},${v},${v + 4})`; g.fillRect(Math.random() * size, Math.random() * size, d, d); }
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(150,160,180,${.1 + Math.random() * .25})`; g.fillRect(Math.random() * size, Math.random() * size, 1.5, 1.5); }
  const px = size / TILE;
  for (const lane of [-LANE, LANE]) for (const wheel of [-.8, .8]) {
    const x = (TILE / 2 + lane + wheel) * px, groove = g.createLinearGradient(x - .34 * px, 0, x + .34 * px, 0);
    groove.addColorStop(0, 'rgba(0,0,0,0)'); groove.addColorStop(.5, 'rgba(0,0,0,.6)'); groove.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = groove; g.fillRect(x - .34 * px, 0, .68 * px, size);
  }
}

// the black launch marks on the starting pads
function rubber(g, w, h) {
  for (const centre of [.28, .72]) for (let i = 0; i < 240; i++) {
    const x = w * (centre + (Math.random() - .5) * .2), y = Math.random() * h * .8, len = h * (.08 + Math.random() * .4);
    const fade = g.createLinearGradient(0, y, 0, y + len);
    fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(.5, `rgba(0,0,0,${.15 + Math.random() * .3})`); fade.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fade; g.fillRect(x, y, 2 + Math.random() * 14, len);
  }
}

// sky, mountains and a lit city, painted once around the horizon
function skyline(g, w, h) {
  const ground = h * (1 - 20 / 260), sky = g.createLinearGradient(0, 0, 0, ground);
  sky.addColorStop(0, '#02030a'); sky.addColorStop(.6, '#070b1c'); sky.addColorStop(.86, '#1a1c3c'); sky.addColorStop(1, '#2a2348');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(220,230,255,${Math.random() * .6})`; g.fillRect(Math.random() * w, Math.random() * h * .6, 1.5, 1.5); }
  const ridge = (colour, base, height, waves) => {
    g.fillStyle = colour; g.beginPath(); g.moveTo(0, ground);
    for (let x = 0; x <= w; x += 8) { const a = x / w * Math.PI * 2; g.lineTo(x, ground - base - height * (.5 + .25 * Math.sin(a * waves) + .15 * Math.sin(a * waves * 2.7 + 1) + .1 * Math.sin(a * waves * 6.3))); }
    g.lineTo(w, ground); g.fill();
  };
  ridge('#141634', 20, 92, 7); ridge('#0d1026', 4, 54, 13);
  for (let x = 0; x < w;) {
    const bw = 14 + Math.random() * 34, bh = 8 + Math.random() ** 2 * 74;
    g.fillStyle = '#080a17'; g.fillRect(x, ground - bh, bw, bh);
    for (let y = ground - bh + 4; y < ground - 4; y += 6) for (let c = x + 3; c < x + bw - 3; c += 5)
      if (Math.random() < .17) { g.fillStyle = Math.random() < .7 ? '#ffc36b' : '#7fd6ff'; g.fillRect(c, y, 2, 3); }
    x += bw + Math.random() * 18;
  }
  const haze = g.createLinearGradient(0, ground - 34, 0, ground);
  haze.addColorStop(0, 'rgba(10,14,26,0)'); haze.addColorStop(1, FOG);
  g.fillStyle = haze; g.fillRect(0, ground - 34, w, 34); g.fillStyle = FOG; g.fillRect(0, ground, w, h - ground);
}

function buildStrip(sharp) {
  const world = new THREE.Group(), marks = new THREE.Group(), gantry = new THREE.Group(), loops = [], box = new THREE.BoxGeometry(1, 1, 1), dummy = new THREE.Object3D();
  world.add(marks); marks.add(gantry);
  const block = (parent, material, w, h, d, x, y, z) => { const m = new THREE.Mesh(box, material); m.scale.set(w, h, d); m.position.set(x, y, z); parent.add(m); return m; };
  const many = (parent, material, list) => {
    const m = new THREE.InstancedMesh(box, material, list.length);
    list.forEach(([w, h, d, x, y, z], i) => { dummy.scale.set(w, h, d); dummy.position.set(x, y, z); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); });
    m.frustumCulled = false; parent.add(m); return m;
  };
  // things that repeat slide back one spacing and start again, so the road never ends
  const loop = (spacing) => { const g = new THREE.Group(); world.add(g); loops.push([g, spacing]); return g; };
  const flat = (parent, material, w, d, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); parent.add(m); return m; };
  const mid = (NEAR + FAR) / 2, length = FAR - NEAR;
  const road = texture(2048, 2048, asphalt, sharp, [1, length / TILE]);
  flat(world, new THREE.MeshStandardMaterial({ map: road, roughness: .68, metalness: .18 }), TILE, length, 0, -.004, mid);
  flat(world, new THREE.MeshBasicMaterial({ color: '#070a12' }), 1800, 1800, 0, -.03, 0);
  const dashes = [], walls = [], posts = [], lamps = [];
  for (let z = NEAR; z < FAR; z += 4) { dashes.push([.09, .02, 2.2, 0, .012, z]); for (const x of [-6.4, 6.4]) walls.push([.55, .35, 3.9, x, .17, z], [.28, .6, 3.9, x, .62, z]); }
  many(loop(4), glow('#35e0ff', 1.2), dashes);
  for (const x of [-5.3, 5.3]) block(world, glow('#ff7a1a', 1.1), .08, .02, length, x, .012, mid);
  many(loop(4), new THREE.MeshStandardMaterial({ color: '#73767c', roughness: .9 }), walls);
  // stadium light trusses
  const steel = new THREE.MeshStandardMaterial({ color: '#2b2f38', metalness: .8, roughness: .4 });
  for (let z = -46; z <= FAR; z += 38) {
    for (const x of [-8, 8]) posts.push([.22, 8, .22, x, 4, z]);
    posts.push([16.2, .18, .18, 0, 8, z], [16.2, .08, .08, 0, 7.5, z]);
    for (const x of [-5.5, -2, 2, 5.5]) lamps.push([.9, .16, .3, x, 7.35, z]);
  }
  const trusses = loop(38); many(trusses, steel, posts); many(trusses, glow('#dfe9ff', 2.2), lamps);
  // the start line, wet VHT pads and their rubber
  flat(marks, glow('#dfe6f0'), 10.6, .25, 0, .006, 0);
  const vht = new THREE.MeshStandardMaterial({ color: '#0a0a0e', roughness: .08, metalness: .7, transparent: true, opacity: .8 });
  const streaks = new THREE.MeshBasicMaterial({ map: texture(1024, 2048, rubber, sharp), transparent: true, depthWrite: false });
  for (const x of [-LANE, LANE]) { flat(marks, vht, 3.6, 26, x, .001, 8); flat(marks, streaks, 2.4, 40, x, .004, 14); }
  // distance boards
  const board = (w, h, label, sub, wide) => new THREE.MeshBasicMaterial({ toneMapped: false, side: THREE.DoubleSide, map: texture(w, h, (g) => {
    g.fillStyle = '#080a10'; g.fillRect(0, 0, w, h); g.strokeStyle = '#ff7a1a'; g.lineWidth = h * .05; g.strokeRect(h * .03, h * .03, w - h * .06, h - h * .06);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${h * (sub && !wide ? .42 : .55)}px Orbitron,sans-serif`; g.fillText(label, w / 2, h * (sub && !wide ? .38 : .52), w * .9);
    if (sub && !wide) { g.fillStyle = '#ffb000'; g.font = `700 ${h * .22}px Orbitron,sans-serif`; g.fillText(sub, w / 2, h * .76, w * .9); }
  }, sharp) });
  for (const [z, label, sub] of MARKS) {
    const material = board(1024, 512, label, sub);
    for (const x of [-7.5, 7.5]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), material); p.position.set(x, 1.8, z); p.rotation.y = Math.PI; marks.add(p); }
    flat(marks, glow('#8f98a8'), 10.6, .12, 0, .005, z);
  }
  // finish gantry and laser beams; setMode() moves it to the end of the chosen distance
  for (const x of [-6.2, 6.2]) block(gantry, steel, .4, 6.8, .4, x, 3.4, 0);
  block(gantry, steel, 12.8, 1.5, .3, 0, 6.5, .1);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 1.3), board(2048, 256, 'FINISH', '', true)); banner.position.set(0, 6.5, -.1); banner.rotation.y = Math.PI; gantry.add(banner);
  const laser = new THREE.MeshBasicMaterial({ color: '#ff1040', transparent: true, opacity: .75, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  for (const y of [.12, .5]) block(gantry, laser, 12, .025, .025, 0, y, 0);
  flat(gantry, glow('#ffffff'), 10.6, .3, 0, .008, 0);
  const sky = new THREE.Mesh(new THREE.CylinderGeometry(900, 900, 260, 96, 1, true), new THREE.MeshBasicMaterial({ map: texture(4096, 1024, skyline, sharp), side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false }));
  sky.position.y = 110; sky.renderOrder = -1;
  return { world, marks, gantry, loops, road, sky };
}

// the Christmas tree stands still in front of both cars
function buildTree() {
  const tree = new THREE.Group(), bulb = new THREE.SphereGeometry(.075, 16, 12), dark = new THREE.MeshStandardMaterial({ color: '#15171c', metalness: .7, roughness: .45 });
  const pole = new THREE.Mesh(new THREE.BoxGeometry(.09, 1.9, .09), dark); pole.position.y = .95; tree.add(pole);
  const riser = pole.clone(); riser.position.y = .2; riser.scale.y = .5; tree.add(riser);
  const lamp = (color, y, small) => {
    const on = glow(color, 2.4), off = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(.13), roughness: .4 }), list = [];
    for (const x of [-.17, .17]) { const m = new THREE.Mesh(bulb, off); m.position.set(x, y, -.04); if (small) m.scale.setScalar(.62); tree.add(m); list.push(m); }
    return { set(lit, lane) { list.forEach((m, i) => { if (lane === undefined || lane === i) m.material = lit ? on : off; }); }, on, off };
  };
  // index 1 is the bulb on the player's side (+x)
  const lamps = { pre: lamp('#ffb000', 1.92, true), stage: lamp('#ffb000', 1.76, true), a1: lamp('#ffa000', 1.54), a2: lamp('#ffa000', 1.32), a3: lamp('#ffa000', 1.1), go: lamp('#19ff5a', .88), foul: lamp('#ff1220', .66) };
  return { group: tree, lamps };
}

// a rim of neon light with a see-through body, without building any new geometry
const ghostMaterial = (color) => new THREE.ShaderMaterial({
  uniforms: { color: { value: new THREE.Color(color) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: 'varying vec3 n; varying vec3 v; void main(){ vec4 p = modelViewMatrix * vec4(position,1.); n = normalize(normalMatrix * normal); v = -p.xyz; gl_Position = projectionMatrix * p; }',
  fragmentShader: 'uniform vec3 color; varying vec3 n; varying vec3 v; void main(){ float rim = pow(1. - abs(dot(normalize(n), normalize(v))), 2.2); gl_FragColor = vec4(color * (.55 + rim * 1.8), .10 + rim * .75); }',
});

export class DragStrip {
  constructor(show) {
    this.show = show;
    const s = this.saved = { bg: show.scene.background, fog: show.scene.fog, exposure: show.renderer.toneMappingExposure, mirror: show.mirror.visible, car: show.car.position.clone(), shadow: show.shadow.position.clone(), fov: show.camera.fov, camera: show.camera.position.clone(), target: show.controls.target.clone() };
    this.hidden = show.scene.children.filter((o) => o.visible && o !== show.car && o !== show.shadow && !show.smoke.includes(o));
    this.hidden.forEach((o) => { o.visible = false; });
    this.root = new THREE.Group(); show.scene.add(this.root);
    const renderer = show.renderer;
    this.parts = buildStrip(renderer.capabilities.getMaxAnisotropy()); this.root.add(this.parts.world, this.parts.sky);
    // render at least 1.5 pixels per point for crisp edges; drops back if the card can't keep up
    Object.assign(s, { ratio: renderer.getPixelRatio(), far: show.camera.far });
    renderer.setPixelRatio(Math.min(2, Math.max(window.devicePixelRatio || 1, 1.5))); show.resize();
    this.frames = 0; this.slow = 0;
    show.camera.far = 2000; show.camera.updateProjectionMatrix();
    const tree = buildTree(); this.lamps = tree.lamps; this.tree = tree.group; this.tree.position.set(0, .45, 5.5); this.tree.scale.setScalar(1.35); this.root.add(this.tree);
    const sun = new THREE.DirectionalLight('#cfdcff', 1.1); sun.position.set(3, 9, -4); this.root.add(sun);
    this.root.add(new THREE.HemisphereLight('#3a4a6a', '#08080a', .9));
    show.scene.background = new THREE.Color('#02030a'); show.scene.fog = new THREE.FogExp2(FOG, .0042);
    show.renderer.toneMappingExposure = 1.1;
    show.car.position.x = s.car.x + LANE; show.shadow.position.x = LANE;
    show.controls.enabled = false; show.tween = null; show.spin = false;
    this.state = { dist: 0, speed: 0, wheel: 0, accel: 0, spin: false, opp: 0, oppSpeed: 0 };
    this.angle = 0; this.oppAngle = 0; this.pitch = 0; this.puff = 0;
    this.ghost = null; this.ghostWheels = [];
    this.look = new THREE.Vector3();
  }

  setMode(finish, rolling) {
    this.parts.marks.visible = this.tree.visible = !rolling;
    this.parts.gantry.position.z = finish || 0; this.parts.gantry.visible = !!finish;
  }

  // the opponent shares this car's geometry; only its paint is new
  opponent(color) {
    this.clearOpponent();
    if (!color || !this.show.meshes?.length) return;
    const g = this.show.car.clone(true), material = this.ghostPaint = ghostMaterial(color), drop = [];
    g.traverse((o) => { if (o.isMesh) o.material = material; else if (o.isLight) drop.push(o); });
    // exhaust flames don't belong on the ghost
    const flames = this.show.flames.map((f) => this.show.chassis.children.indexOf(f));
    const chassis = g.children[this.show.car.children.indexOf(this.show.chassis)];
    flames.filter((i) => i >= 0).map((i) => chassis.children[i]).forEach((f) => f.removeFromParent());
    drop.forEach((l) => l.removeFromParent());
    g.position.x = this.saved.car.x - LANE;
    const under = new THREE.Mesh(new THREE.RingGeometry(.92, 1, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .8, toneMapped: false }));
    under.rotation.x = -Math.PI / 2; under.scale.set(1.25, 2.6, 1); under.position.set(-LANE, .02, 0);
    this.ghost = g; this.ring = under; this.root.add(g, under);
    this.ghostWheels = this.show.wheels.map((w) => g.children[this.show.car.children.indexOf(w.pivot)]?.children[0]).filter(Boolean);
    this.ghostZ = g.position.z;
  }

  clearOpponent() {
    if (!this.ghost) return;
    this.ghost.removeFromParent(); this.ring.removeFromParent();
    this.ghostPaint.dispose(); this.ring.geometry.dispose(); this.ring.material.dispose();
    this.ghost = this.ring = null; this.ghostWheels = [];
  }

  update(dt) {
    const show = this.show, s = this.state;
    this.parts.marks.position.z = -s.dist; this.tree.position.z = 5.5 - s.dist;
    for (const [group, spacing] of this.parts.loops) group.position.z = -(s.dist % spacing);
    this.parts.road.offset.y = -((s.dist % TILE) / TILE);
    if (this.frames < 240 && ++this.frames > 60 && (this.slow += dt > .028) > 90) { this.frames = 240; show.renderer.setPixelRatio(this.saved.ratio); show.resize(); }
    this.angle = (this.angle + s.wheel * dt) % (Math.PI * 2);
    for (const w of show.wheels) w.spinner.rotation.x = show.driven.includes(w.key[0]) && s.spin ? this.angle * 1.7 : this.angle;
    // squat under power, dive under brakes and at each gear change
    this.pitch += (Math.max(-.035, Math.min(.035, -s.accel * .0032)) - this.pitch) * Math.min(1, dt * 9);
    const f = show.stance.F.drop || 0, r = show.stance.R.drop || 0;
    if (show.chassis) show.chassis.rotation.x = (r - f) / (show.wheelbase || 2.8) + this.pitch;
    if (this.ghost) {
      const z = s.opp - s.dist;
      this.ghost.position.z = this.ghostZ + z; this.ring.position.z = z;
      this.ghost.visible = this.ring.visible = z > -40 && z < 250;
      this.oppAngle = (this.oppAngle + s.oppSpeed / .33 * dt) % (Math.PI * 2);
      for (const w of this.ghostWheels) w.rotation.x = this.oppAngle;
    }
    // tire smoke from the fixed pool
    this.puff -= dt;
    if (s.spin && this.puff <= 0) {
      this.puff = .045;
      for (const w of show.wheels) {
        if (!show.driven.includes(w.key[0])) continue;
        const p = show.smoke.find((x) => !x.visible);
        if (!p) break;
        p.visible = true; p.userData.age = 1.2; p.material.color.set('#c9ced8');
        p.position.set(show.car.position.x + w.home.x, .15, show.car.position.z - w.home.y - .35);
        p.userData.drift.set((Math.random() - .5) * .6, .35, -Math.min(9, s.speed) - .5);
      }
    }
    const mph = s.speed * 2.23694, fov = 40 + Math.max(0, Math.min(14, (mph - 100) * .2));
    const cam = show.camera;
    if (Math.abs(cam.fov - fov) > .05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix(); }
    this.look.set(LANE * .35, .75, 5);
    const k = Math.min(1, dt * 4);
    cam.position.x += (LANE + 2.6 - cam.position.x) * k; cam.position.y += (2.15 - cam.position.y) * k; cam.position.z += (-7.2 - Math.min(1.2, s.accel * .08) - cam.position.z) * k;
    cam.lookAt(this.look);
  }

  dispose() {
    const show = this.show, s = this.saved;
    this.clearOpponent();
    show.scene.remove(this.root);
    const shared = new Set();
    this.root.traverse((o) => {
      if (o.geometry && !shared.has(o.geometry)) { shared.add(o.geometry); o.geometry.dispose(); }
      if (o.isInstancedMesh) o.dispose();
      for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
    });
    for (const l of Object.values(this.lamps)) { l.on.dispose(); l.off.dispose(); }
    this.hidden.forEach((o) => { o.visible = true; });
    for (const p of show.smoke) p.visible = false;
    Object.assign(show.scene, { background: s.bg, fog: s.fog });
    show.renderer.toneMappingExposure = s.exposure; show.mirror.visible = s.mirror;
    show.car.position.copy(s.car); show.shadow.position.copy(s.shadow);
    show.renderer.setPixelRatio(s.ratio); show.resize();
    show.camera.far = s.far; show.camera.fov = s.fov; show.camera.updateProjectionMatrix(); show.camera.position.copy(s.camera); show.controls.target.copy(s.target);
    show.controls.enabled = true; show.controls.update();
    show.setStance(show.stance);
  }
}
