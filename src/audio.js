// Engine sound made on the fly: firing pulses per cylinder, plus turbo, blow-off, supercharger and exhaust pops.
const WORKLET = `
class Engine extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'rpm', defaultValue: 800 }, { name: 'load', defaultValue: 0 }, { name: 'cut', defaultValue: 0 }];
  }
  constructor() {
    super();
    this.phase = 0; this.voices = []; this.lp = 0; this.dc = 0; this.prev = 0;
    this.set({ angles: [0, 180, 360, 540], weights: [1, 1, 1, 1], tone: 1 });
    this.port.onmessage = (e) => this.set(e.data);
  }
  set(c) { this.cfg = c; this.next = 0; this.phase = 0; this.voices = []; }
  process(_, outputs, p) {
    const out = outputs[0][0], rpm = p.rpm[0], load = p.load[0], cut = p.cut[0] > .5, c = this.cfg;
    const step = rpm / 60 * 360 / sampleRate;            // crank degrees per sample
    const decay = Math.exp(-1 / (sampleRate * (.0045 + 14 / Math.max(800, rpm) * .35) * c.tone));
    const smooth = 1 - Math.exp(-2 * Math.PI * (600 + rpm * .55 + load * 2600) / sampleRate);
    for (let i = 0; i < out.length; i++) {
      this.phase += step;
      while (this.phase >= c.angles[this.next] + (this.next === 0 && this.wrapped ? 720 : 0)) {
        const k = this.next;
        if (!cut) this.voices.push({ a: c.weights[k] * (.45 + load * .75) * (.93 + Math.random() * .14), t: 0, f: (58 + rpm * .021) / c.tone * (k % 2 ? 1.012 : 1) });
        this.next = (k + 1) % c.angles.length;
        this.wrapped = this.next === 0;
      }
      if (this.phase >= 720) { this.phase -= 720; this.wrapped = false; }
      let v = 0;
      for (let j = this.voices.length - 1; j >= 0; j--) {
        const x = this.voices[j], w = 2 * Math.PI * x.f * x.t / sampleRate;
        v += x.a * (Math.sin(w) + .5 * Math.sin(2 * w) + .28 * Math.sin(3.5 * w) + (Math.random() - .5) * (.35 + load * .5));
        x.a *= decay; x.t++;
        if (x.a < .004) this.voices.splice(j, 1);
      }
      this.lp += (Math.tanh(v * (.55 + load * .5)) - this.lp) * smooth;
      this.dc = this.lp - this.prev + .995 * this.dc; this.prev = this.lp;
      out[i] = this.dc;
    }
    return true;
  }
}
registerProcessor('hbt-engine', Engine);`;

const even = (n) => Array.from({ length: n }, (_, i) => i * 720 / n);
const ENGINES = {
  'Inline 3': { cyl: 3, angles: even(3), weights: [1, .9, .95], tone: 1.15 },
  'Inline 4': { cyl: 4, angles: even(4), weights: [1, .92, .97, .9], tone: 1 },
  'Boxer 4': { cyl: 4, angles: [0, 150, 360, 510], weights: [1, .6, .9, .55], tone: 1.3 },
  'Boxer 6': { cyl: 6, angles: even(6), weights: [1, .75, .9, .8, 1, .7], tone: .95 },
  'Inline 5': { cyl: 5, angles: even(5), weights: [1, .8, .95, .7, .9], tone: 1 },
  'Inline 6': { cyl: 6, angles: even(6), weights: [1, .96, .98, .95, 1, .97], tone: .85 },
  'V6': { cyl: 6, angles: [0, 90, 240, 330, 480, 570], weights: [1, .8, .95, .8, 1, .8], tone: 1 },
  'V8': { cyl: 8, angles: even(8), weights: [1, .55, .9, 1, .6, .95, .5, .65], tone: 1.45 },
  'V10': { cyl: 10, angles: even(10), weights: [1, .85, .95, .8, .9, 1, .85, .95, .8, .9], tone: .7 },
  'V12': { cyl: 12, angles: even(12), weights: even(12).map(() => .85), tone: .65 },
  'Rotary': { cyl: 6, angles: even(6), weights: [1, .5, 1, .5, 1, .5], tone: .75 },
  'Electric': { cyl: 0, angles: even(4), weights: [0, 0, 0, 0], tone: 1 },
};

window.EngineAudio = class {
  constructor() { this.on = false; this.ready = null; this.kind = 'Inline 4'; this.setup = { turbo: false, sc: false, pops: false, boost: 0 }; }
  static get kinds() { return Object.keys(ENGINES); }

  // browsers only allow sound after a click or key press, so this is called from one
  start() {
    if (this.ready) { this.ctx.resume(); return this.ready; }
    const ctx = this.ctx = new AudioContext();
    const master = this.master = ctx.createGain(); master.gain.value = 0;
    const squash = ctx.createDynamicsCompressor(); master.connect(squash); squash.connect(ctx.destination);
    const noise = this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const tone = (type) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; g.gain.value = 0; o.connect(g); g.connect(master); o.start(); return { o, g }; };
    this.whistle = tone('sine'); this.whine = tone('sawtooth'); this.motor = tone('triangle');
    const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.Q.value = 6; this.whine.g.disconnect(); this.whine.g.connect(filter); filter.connect(master);
    this.whineFilter = filter;
    // the page is a local file, where a blob: script is refused, so the module goes in as a data: URL
    this.ready = ctx.audioWorklet.addModule('data:text/javascript;charset=utf-8,' + encodeURIComponent(WORKLET)).then(() => {
      const node = this.node = new AudioWorkletNode(ctx, 'hbt-engine', { numberOfInputs: 0, outputChannelCount: [1] });
      const body = ctx.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 140; body.gain.value = 7; body.Q.value = .9;
      const rasp = this.rasp = ctx.createBiquadFilter(); rasp.type = 'peaking'; rasp.frequency.value = 1400; rasp.gain.value = 0; rasp.Q.value = 1.2;
      const level = ctx.createGain(); level.gain.value = .55;
      node.connect(body); body.connect(rasp); rasp.connect(level); level.connect(master);
      node.port.postMessage(ENGINES[this.kind]);
    });
    return this.ready;
  }

  setEngine(kind) { this.kind = kind; this.node?.port.postMessage(ENGINES[kind]); }
  setMuted(m) { this.muted = m; }

  update(rpm, throttle, boost, cut) {
    if (!this.node) return;
    const t = this.ctx.currentTime, set = (p, v, k = .025) => p.setTargetAtTime(v, t, k);
    const electric = this.kind === 'Electric';
    set(this.master.gain, this.muted ? 0 : .8, .05);
    set(this.node.parameters.get('rpm'), rpm, .012);
    set(this.node.parameters.get('load'), throttle);
    this.node.parameters.get('cut').setValueAtTime(cut ? 1 : 0, t);
    set(this.rasp.gain, this.setup.pops ? 9 : 2, .2);
    set(this.whistle.o.frequency, 1800 + boost * 190 + rpm * .25);
    set(this.whistle.g.gain, this.setup.turbo ? Math.min(.05, boost * .0022) : 0, .06);
    set(this.whine.o.frequency, rpm / 60 * 14);
    set(this.whineFilter.frequency, rpm / 60 * 28);
    set(this.whine.g.gain, this.setup.sc ? .03 + throttle * .11 : 0);
    set(this.motor.o.frequency, 120 + rpm * .28);
    set(this.motor.g.gain, electric ? .04 + throttle * .08 : 0);
  }

  burst(freq, q, length, volume, flutter) {
    if (!this.node || this.muted) return;
    const ctx = this.ctx, t = ctx.currentTime, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(volume, t);
    if (flutter) for (let i = 0; i < 9; i++) { g.gain.setValueAtTime(volume * (1 - i / 10), t + i * .045); g.gain.exponentialRampToValueAtTime(.002, t + i * .045 + .035); }
    else g.gain.exponentialRampToValueAtTime(.001, t + length);
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t, Math.random()); src.stop(t + (flutter ? .45 : length));
  }
  blowOff(boost) { this.burst(boost > 17 ? 2100 : 3400, 1.1, .34, Math.min(.5, .12 + boost * .012), boost > 17); }
  pop() { this.burst(180 + Math.random() * 500, .8, .07 + Math.random() * .06, .7 + Math.random() * .5); }
};
