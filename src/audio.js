// Engine sound made on the fly: firing pulses per cylinder, plus turbo, blow-off, supercharger and exhaust pops.
const WORKLET = `
class Engine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'rpm', defaultValue: 800 }, { name: 'load', defaultValue: 0 }, { name: 'cut', defaultValue: 0 }];
  }
  constructor() {
    super();
    this.phase = 0; this.va = new Float64Array(96); this.vt = new Int32Array(96); this.vf = new Float64Array(96); this.head = 0; this.lp = 0; this.dc = 0; this.prev = 0; this.air = 0;
    this.set({ angles: [0, 180, 360, 540], weights: [1, 1, 1, 1], tone: 1, scream: .04, intake: .5 });
    this.port.onmessage = (e) => this.set(e.data);
  }
  set(c) { this.cfg = c; this.next = 0; this.phase = 0; this.va.fill(0); }
  process(_, outputs, p) {
    const out = outputs[0][0], rpm = p.rpm[0], load = p.load[0], cut = p.cut[0] > .5, c = this.cfg;
    const step = rpm / 60 * 360 / sampleRate;            // crank degrees per sample
    const decay = Math.exp(-1 / (sampleRate * (.0045 + 14 / Math.max(800, rpm) * .35) * c.tone));
    const smooth = 1 - Math.exp(-2 * Math.PI * (600 + rpm * .55 + load * 2600) / sampleRate);
    for (let i = 0; i < out.length; i++) {
      this.phase += step;
      // one firing cycle is 720 degrees; each cylinder fires exactly once in it
      if (this.phase >= 720) { this.phase -= 720; this.next = 0; }
      while (this.next < c.angles.length && this.phase >= c.angles[this.next]) {
        const k = this.next++;
        if (cut) continue;
        const h = this.head = (this.head + 1) % 96;      // a fixed ring of pulses, the oldest is reused
        this.va[h] = c.weights[k] * (.45 + load * .75) * (.93 + Math.random() * .14); this.vt[h] = 0; this.vf[h] = (58 + rpm * .021) / c.tone * (k % 2 ? 1.012 : 1);
      }
      let v = 0, firing = 0;
      for (let j = 0; j < 96; j++) {
        const a = this.va[j];
        if (a < .004) continue;
        const t = this.vt[j]++, w = 2 * Math.PI * this.vf[j] * t / sampleRate;
        const edge = Math.min(1, t / 40);                // no click at the start of a pulse
        v += a * edge * (Math.sin(w) + .42 * Math.sin(2 * w) + .2 * Math.sin(3 * w) + c.scream * Math.sin(5 * w));
        firing += a; this.va[j] = a * decay;
      }
      // breathing noise that opens with the throttle and pulses with the firing order
      this.air += ((Math.random() * 2 - 1) - this.air) * .12;
      v += this.air * Math.min(1.5, firing) * (.12 + load * load * c.intake);
      this.lp += (v * (.5 + load * .45) - this.lp) * smooth;
      this.dc = this.lp - this.prev + .995 * this.dc; this.prev = this.lp;
      out[i] = this.dc;
    }
    return true;
  }
}
registerProcessor('hbt-engine', Engine);`;

const even = (n) => Array.from({ length: n }, (_, i) => i * 720 / n);
const engine = (cyl, angles, weights, tone, scream = .04, intake = .5) => ({ cyl, angles, weights, tone, scream, intake });
const ENGINES = {
  'Inline 3': engine(3, even(3), [1, .9, .95], 1.15),
  'Inline 4': engine(4, even(4), [1, .92, .97, .9], 1, .06),
  'Boxer 4': engine(4, [0, 150, 360, 510], [1, .6, .9, .55], 1.3, .02),
  'Boxer 6': engine(6, even(6), [1, .75, .9, .8, 1, .7], .95, .08),
  'Inline 5': engine(5, even(5), [1, .8, .95, .7, .9], 1, .08),
  'Inline 6': engine(6, even(6), [1, .96, .98, .95, 1, .97], .85, .16, .65),    // metallic rasp
  'V6': engine(6, [0, 90, 240, 330, 480, 570], [1, .8, .95, .8, 1, .8], 1),
  'V8': engine(8, even(8), [1, .5, .92, 1, .55, .95, .45, .62], 1.5, .01, .8),   // cross-plane burble
  'V10': engine(10, even(10), [1, .85, .95, .8, .9, 1, .85, .95, .8, .9], .7, .2, .6),
  'V12': engine(12, even(12), even(12).map(() => .85), .65, .26, .6),
  'Rotary': engine(6, even(6), [1, .5, 1, .5, 1, .5], .75, .12),
  'Electric': engine(0, even(4), [0, 0, 0, 0], 1, 0, 0),
};
const TONES = {
  deep: { name: 'Deep Street', cutoff: .7, body: 9, rasp: 0, drive: 1.4, room: .16, pitch: 1.18 },
  race: { name: 'Titanium Race', cutoff: 1.35, body: 4, rasp: 7, drive: 2.2, room: .22, pitch: .9 },
  antilag: { name: 'Anti-Lag / 2-Step', cutoff: 1.1, body: 7, rasp: 5, drive: 2.6, room: .24, pitch: 1 },
};

window.EngineAudio = class {
  constructor() { this.ready = null; this.kind = 'Inline 4'; this.tone = 'deep'; this.setup = { turbo: false, sc: false, pops: false, boost: 0 }; }
  static get kinds() { return Object.keys(ENGINES); }
  static get tones() { return Object.entries(TONES).map(([k, t]) => [k, t.name]); }

  // browsers only allow sound after a click or key press, so this is called from one
  start() {
    if (this.ready) { this.ctx.resume(); return this.ready; }
    const ctx = this.ctx = this.make ? this.make() : new AudioContext();
    const master = this.master = ctx.createGain(); master.gain.value = 0;
    // master bus: compressor, then a hard limiter, then headroom so nothing can clip
    const squash = ctx.createDynamicsCompressor(), limit = ctx.createDynamicsCompressor(), out = ctx.createGain(), top = ctx.createBiquadFilter();
    Object.assign(squash, {}); squash.threshold.value = -18; squash.ratio.value = 3.5; squash.attack.value = .006; squash.release.value = .2;
    limit.threshold.value = -5; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = .001; limit.release.value = .12;
    top.type = 'lowpass'; top.frequency.value = 9000; top.Q.value = .5;
    out.gain.value = .8; this.out = out;
    master.connect(squash); squash.connect(top); top.connect(limit); limit.connect(out); out.connect(ctx.destination);
    // stereo exhaust room: a short decaying noise burst, different in each ear
    const ir = ctx.createBuffer(2, Math.floor(ctx.sampleRate * .9), ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const x = ir.getChannelData(ch); let y = 0; for (let i = 0; i < x.length; i++) { y += ((Math.random() * 2 - 1) - y) * .35; x[i] = y * Math.pow(1 - i / x.length, 3.2); } }
    const room = ctx.createConvolver(); room.buffer = ir;
    const wet = this.wet = ctx.createGain(); wet.gain.value = .18; master.connect(wet); wet.connect(room); room.connect(squash);
    const noise = this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const tone = (type) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; g.gain.value = 0; o.connect(g); g.connect(master); o.start(); return { o, g }; };
    this.whistle = tone('sine'); this.whine = tone('sawtooth'); this.motor = tone('triangle');
    const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.Q.value = 6; this.whine.g.disconnect(); this.whine.g.connect(filter); filter.connect(master);
    this.whineFilter = filter;
    const rush = ctx.createBufferSource(); rush.buffer = noise; rush.loop = true;
    // pops, blow-off, thumps and steam all reuse these few nodes for the life of the app
    const channel = (source, type, f, q = 1) => { const x = ctx.createBiquadFilter(), g = ctx.createGain(); x.type = type; x.frequency.value = f; x.Q.value = q; g.gain.value = 0; source.connect(x); x.connect(g); g.connect(master); return { f: x, g }; };
    this.popper = channel(rush, 'bandpass', 300); this.valve = channel(rush, 'bandpass', 2500, 2.4);
    this.bang = channel(rush, 'lowpass', 900); this.steam = channel(rush, 'highpass', 3200);
    const low = ctx.createOscillator(), lowGain = ctx.createGain(); lowGain.gain.value = 0; low.connect(lowGain); lowGain.connect(master); low.start(); this.low = { o: low, g: lowGain };
    this.air = ctx.createBiquadFilter(); this.air.type = 'bandpass'; this.air.Q.value = 14;
    this.airGain = ctx.createGain(); this.airGain.gain.value = 0;
    rush.connect(this.air); this.air.connect(this.airGain); this.airGain.connect(master); rush.start();
    // the page is a local file, where a blob: script is refused, so the module goes in as a data: URL
    this.ready = ctx.audioWorklet.addModule('data:text/javascript;charset=utf-8,' + encodeURIComponent(WORKLET)).then(() => {
      const node = this.node = new AudioWorkletNode(ctx, 'hbt-engine', { numberOfInputs: 0, outputChannelCount: [1] });
      const filter = (type, frequency, Q = .7, gain = 0) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.Q.value = Q; f.gain.value = gain; return f; };
      const floor = filter('highpass', 32), body = this.body = filter('peaking', 120, .9, 7), formant = this.formant = filter('peaking', 520, 2.2, 3);
      const rasp = this.rasp = filter('peaking', 1700, 1.4), low1 = this.low1 = filter('lowpass', 2200), low2 = this.low2 = filter('lowpass', 3400);
      const warm = this.warm = ctx.createWaveShaper(); warm.oversample = '4x';
      const level = ctx.createGain(); level.gain.value = .5;
      node.connect(floor); floor.connect(body); body.connect(formant); formant.connect(rasp); rasp.connect(low1); low1.connect(warm); warm.connect(low2); low2.connect(level); level.connect(master);
      this.setTone(this.tone);
    }).catch((e) => {
      // no worklet on this machine: a plain oscillator still gives an engine note that follows the revs
      this.simple = ctx.createOscillator(); this.simple.type = 'sawtooth';
      const f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'lowpass'; f.frequency.value = 900; g.gain.value = .25;
      this.simple.connect(f); f.connect(g); g.connect(master); this.simple.start();
      console.warn('engine worklet failed: ' + e);
    });
    return this.ready;
  }

  setTone(name) {
    this.tone = TONES[name] ? name : 'deep';
    if (!this.warm) return;
    const t = TONES[this.tone], curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(x * t.drive) / Math.tanh(t.drive) * .8; }
    this.warm.curve = curve; this.body.gain.value = t.body; this.wet.gain.value = t.room;
    this.sendEngine();
  }
  sendEngine() { const e = ENGINES[this.kind]; this.node?.port.postMessage({ ...e, tone: e.tone * TONES[this.tone].pitch }); }

  setEngine(kind) { this.kind = kind; this.sendEngine(); }
  setMuted(m) { this.muted = m; }

  update(rpm, throttle, boost, cut) {
    if (!this.node && !this.simple) return;
    if (!Number.isFinite(rpm) || !Number.isFinite(throttle)) return;
    if (!Number.isFinite(boost)) boost = 0;
    const t = this.ctx.currentTime, set = (p, v, k = .025) => { if (Number.isFinite(v)) p.setTargetAtTime(v, t, k); };
    const electric = this.kind === 'Electric';
    set(this.master.gain, this.muted ? 0 : .75, .05);
    if (this.simple) { set(this.simple.frequency, Math.max(20, rpm / 60 * (ENGINES[this.kind].cyl || 2) / 2)); return; }
    set(this.node.parameters.get('rpm'), rpm, .012);
    set(this.node.parameters.get('load'), throttle);
    this.node.parameters.get('cut').setValueAtTime(cut ? 1 : 0, t);
    const tone = TONES[this.tone], open = (700 + rpm * .32 + throttle * 1900) * tone.cutoff;
    set(this.low1.frequency, Math.min(7000, open), .05); set(this.low2.frequency, Math.min(8500, open * 1.5), .05);
    set(this.formant.frequency, 320 + rpm * .09, .05);
    set(this.rasp.gain, tone.rasp + (this.setup.pops ? 3 : 0), .2);
    set(this.whistle.o.frequency, 1800 + boost * 190 + rpm * .25);
    set(this.whistle.g.gain, this.setup.turbo ? Math.min(.035, boost * .0015) : 0, .06);
    set(this.air.frequency, 1500 + boost * 190 + rpm * .25);
    set(this.airGain.gain, this.setup.turbo ? Math.min(.09, boost * .004) : 0, .08);
    set(this.whine.o.frequency, rpm / 60 * 14);
    set(this.whineFilter.frequency, rpm / 60 * 28);
    set(this.whine.g.gain, this.setup.sc ? .03 + throttle * .11 : 0);
    set(this.motor.o.frequency, 120 + rpm * .28);
    set(this.motor.g.gain, electric ? .04 + throttle * .08 : 0);
  }

  burst(channel, freq, q, length, volume, flutter) {
    if (!this.popper || this.muted || !Number.isFinite(freq + volume + length)) return;
    const t = this.ctx.currentTime, { f, g } = channel;
    f.frequency.setValueAtTime(freq, t); f.Q.setValueAtTime(q, t);
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(volume, t);
    if (flutter) for (let i = 0; i < 9; i++) { g.gain.setValueAtTime(volume * (1 - i / 10), t + i * .045); g.gain.exponentialRampToValueAtTime(.002, t + i * .045 + .035); }
    else g.gain.exponentialRampToValueAtTime(.001, t + length);
    g.gain.setValueAtTime(0, t + (flutter ? .45 : length) + .005);
  }
  blowOff(boost) {
    if (boost > 7) this.burst(this.valve, boost > 17 ? 1900 : 2500, 2.4, .5, Math.min(.55, .15 + boost * .012), true);   // stututu
    else this.burst(this.valve, 3000, 1.1, .34, Math.min(.4, .12 + boost * .012));
  }
  pop() { this.burst(this.popper, 140 + Math.random() * 420, 1, .08 + Math.random() * .07, .6 + Math.random() * .5); }

  // a rise and fall on a node that is already running
  shape(gain, at, volume, attack, length) {
    gain.setValueAtTime(.001, at); gain.exponentialRampToValueAtTime(volume, at + attack); gain.exponentialRampToValueAtTime(.001, at + length); gain.setValueAtTime(0, at + length + .001);
  }
  // one low thump: used for rod knock and the case letting go
  thump(at, from, to, volume, length) {
    this.low.o.frequency.setValueAtTime(from, at); this.low.o.frequency.exponentialRampToValueAtTime(to, at + length);
    this.shape(this.low.g.gain, at, volume, .004, length);
  }
  // rod knock, then the bang, then steam
  failure() {
    if (!this.node || this.muted) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(.8, t, .02);
    this.node.parameters.get('cut').setValueAtTime(1, t);
    for (const x of [this.low.g.gain, this.bang.g.gain, this.steam.g.gain]) x.cancelScheduledValues(t);
    [0, .17, .32, .45, .56].forEach((d, i) => this.thump(t + d, 190, 55, .35 + i * .09, .11));
    this.thump(t + .72, 110, 26, 1.1, .7);
    this.shape(this.bang.g.gain, t + .72, .8, .03, .45);
    this.shape(this.steam.g.gain, t + .95, .22, .03, 3.2);
  }
};
