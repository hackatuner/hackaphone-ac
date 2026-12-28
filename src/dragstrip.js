// The 1/4-mile night strip: everything is built when you enter and freed when you leave.
import * as THREE from 'three';

export const QUARTER = 402.336, LANE = 2.6;
const MARKS = [[18.288, '60 ft'], [100.584, '330 ft'], [201.168, '1/8 MILE'], [304.8, '1000 ft'], [QUARTER, 'FINISH']];

function texture(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
const glow = (color, k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), toneMapped: false });

function buildStrip() {
  const world = new THREE.Group(), box = new THREE.BoxGeometry(1, 1, 1), dummy = new THREE.Object3D();
  const block = (parent, material, w, h, d, x, y, z) => { const m = new THREE.Mesh(box, material); m.scale.set(w, h, d); m.position.set(x, y, z); parent.add(m); return m; };
  const many = (material, list) => {
    const m = new THREE.InstancedMesh(box, material, list.length);
    list.forEach(([w, h, d, x, y, z], i) => { dummy.scale.set(w, h, d); dummy.position.set(x, y, z); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); });
    m.frustumCulled = false; world.add(m); return m;
  };
  const asphalt = texture(256, 256, (g) => {
    g.fillStyle = '#17181c'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) { const v = 18 + Math.random() * 38; g.fillStyle = `rgb(${v},${v},${v + 5})`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
  }, [3, 150]);
  const flat = (material, w, d, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), material); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); world.add(m); return m; };
  flat(new THREE.MeshStandardMaterial({ map: asphalt, roughness: .72, metalness: .15 }), 12, 620, 0, -.004, 260);
  flat(new THREE.MeshStandardMaterial({ color: '#050506', roughness: .98 }), 90, 700, 0, -.03, 260);
  // wet, sticky launch pads
  const vht = new THREE.MeshStandardMaterial({ color: '#0a0a0e', roughness: .08, metalness: .7, transparent: true, opacity: .85 });
  for (const x of [-LANE, LANE]) flat(vht, 3.6, 26, x, .001, 8);
  const dashes = [], edges = [];
  for (let z = -20; z < 560; z += 4) dashes.push([.09, .02, 2.2, 0, .012, z]);
  for (const x of [-5.3, 5.3]) edges.push([.08, .02, 600, x, .012, 270]);
  many(glow('#35e0ff', 1.2), dashes); many(glow('#ff7a1a', 1.1), edges);
  flat(glow('#dfe6f0'), 10.6, .25, 0, .006, .0);
  // concrete jersey barriers
  const concrete = new THREE.MeshStandardMaterial({ color: '#73767c', roughness: .9 }), walls = [];
  for (const x of [-6.4, 6.4]) for (let z = -18; z < 560; z += 4) walls.push([.55, .35, 3.9, x, .17, z], [.28, .6, 3.9, x, .62, z]);
  many(concrete, walls);
  // stadium light trusses
  const steel = new THREE.MeshStandardMaterial({ color: '#2b2f38', metalness: .8, roughness: .4 }), posts = [], lamps = [];
  for (let z = 30; z <= 520; z += 38) {
    for (const x of [-8, 8]) posts.push([.22, 8, .22, x, 4, z]);
    posts.push([16.2, .18, .18, 0, 8, z], [16.2, .08, .08, 0, 7.5, z]);
    for (const x of [-5.5, -2, 2, 5.5]) lamps.push([.9, .16, .3, x, 7.35, z]);
  }
  many(steel, posts); many(glow('#dfe9ff', 2.2), lamps);
  // distance boards
  const boards = [];
  for (const [z, label] of MARKS) {
    const map = texture(256, 128, (g) => { g.fillStyle = '#0b0d12'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#ff7a1a'; g.lineWidth = 8; g.strokeRect(4, 4, 248, 120); g.fillStyle = '#fff'; g.font = '700 46px Orbitron,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 128, 66, 230); });
    const material = new THREE.MeshBasicMaterial({ map, toneMapped: false, side: THREE.DoubleSide }); boards.push(material);
    for (const x of [-7.3, 7.3]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(1.8, .9), material); p.position.set(x, 1.6, z); p.rotation.y = Math.PI; world.add(p); }
    flat(glow('#8f98a8'), 10.6, .12, 0, .005, z);
  }
  // finish gantry and laser beams
  for (const x of [-6.2, 6.2]) block(world, steel, .4, 6.4, .4, x, 3.2, QUARTER);
  block(world, steel, 12.8, .9, .4, 0, 6.2, QUARTER + .05);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(8, .75), boards[boards.length - 1]); sign.position.set(0, 6.2, QUARTER - .2); sign.rotation.y = Math.PI; world.add(sign);
  const laser = new THREE.MeshBasicMaterial({ color: '#ff1040', transparent: true, opacity: .7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  for (const y of [.12, .5]) block(world, laser, 12, .025, .025, 0, y, QUARTER);
  return world;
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
    this.world = buildStrip(); this.root.add(this.world);
    const tree = buildTree(); this.lamps = tree.lamps; this.tree = tree.group; this.tree.position.set(0, .45, 5.5); this.tree.scale.setScalar(1.35); this.root.add(this.tree);
    const sun = new THREE.DirectionalLight('#cfdcff', 1.1); sun.position.set(3, 9, -4); this.root.add(sun);
    this.root.add(new THREE.HemisphereLight('#3a4a6a', '#08080a', .9));
    show.scene.background = new THREE.Color('#04050a'); show.scene.fog = new THREE.Fog('#04050a', 45, 260);
    show.renderer.toneMappingExposure = 1.1;
    show.car.position.x = s.car.x + LANE; show.shadow.position.x = LANE;
    show.controls.enabled = false; show.tween = null; show.spin = false;
    this.state = { dist: 0, speed: 0, wheel: 0, accel: 0, spin: false, opp: 0, oppSpeed: 0 };
    this.angle = 0; this.oppAngle = 0; this.pitch = 0; this.puff = 0;
    this.ghost = null; this.ghostWheels = [];
    this.look = new THREE.Vector3();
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
    this.world.position.z = -s.dist; this.tree.position.z = 5.5 - s.dist;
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
    show.camera.fov = s.fov; show.camera.updateProjectionMatrix(); show.camera.position.copy(s.camera); show.controls.target.copy(s.target);
    show.controls.enabled = true; show.controls.update();
    show.setStance(show.stance);
  }
}
