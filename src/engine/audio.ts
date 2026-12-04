import { prefs } from '../data/prefs';
// Bruitages doux synthétisés avec Web Audio (aucun fichier son requis).
// Une musique d'ambiance pourra être branchée plus tard avec setMusic(url).

const PENTA = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66];

class Sfx {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfxGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private loops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode }>();
  private music: HTMLAudioElement | null = null;
  private lastPlay = new Map<string, number>();
  muted = prefs.get('leitner-muted') === '1';
  volume = Number(prefs.get('leitner-volume') ?? '0.7');
  musicVolume = Number(prefs.get('leitner-music') ?? '0.18');

  /** À appeler sur un geste utilisateur (exigence des navigateurs). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;
    // léger filtre global pour adoucir les aigus
    const soft = this.ctx.createBiquadFilter();
    soft.type = 'lowpass';
    soft.frequency.value = 7000;
    this.master.connect(soft).connect(this.ctx.destination);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 0.55;
    this.sfxGain.connect(this.master);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) {
      // bruit « rose » approximatif, plus doux que le blanc
      const w = Math.random() * 2 - 1;
      b = 0.97 * b + 0.03 * w;
      d[i] = (w * 0.35 + b * 3) * 0.5;
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    prefs.set('leitner-muted', m ? '1' : '0');
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.05);
    if (this.music) this.music.muted = m;
  }
  setVolume(v: number) {
    this.volume = v;
    prefs.set('leitner-volume', String(v));
    if (this.ctx && !this.muted) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
  setMusicVolume(v: number) {
    this.musicVolume = v;
    prefs.set('leitner-music', String(v));
    if (this.music) this.music.volume = v;
  }
  /** Branche une musique d'ambiance en boucle (volume bas). */
  setMusic(url: string | null) {
    this.music?.pause();
    this.music = null;
    if (!url) return;
    const a = new Audio(url);
    a.loop = true;
    a.volume = this.musicVolume;
    a.muted = this.muted;
    a.play().catch(() => {});
    this.music = a;
  }

  private ok(key: string, minGap = 0.03): boolean {
    if (!this.ctx || this.muted) return false;
    const t = this.ctx.currentTime;
    if ((this.lastPlay.get(key) ?? -1) > t - minGap) return false;
    this.lastPlay.set(key, t);
    return true;
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = 'sine', delay = 0, slideTo?: number) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfxGain);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, vol: number, type: BiquadFilterType, f0: number, f1 = f0, q = 1, delay = 0, attack = 0.005) {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfxGain);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  // ----------- Bruitages -----------
  select() {
    if (!this.ok('select', 0.05)) return;
    this.tone(880 + Math.random() * 60, 0.09, 0.12, 'sine');
    this.tone(1320, 0.06, 0.04, 'sine', 0.012);
  }
  hover() {
    if (!this.ok('hover', 0.08)) return;
    this.tone(1400 + Math.random() * 200, 0.04, 0.025, 'sine');
  }
  pickup() {
    if (!this.ok('pickup', 0.08)) return;
    this.noise(0.18, 0.22, 'bandpass', 2500, 4200, 0.8);
    this.tone(660, 0.12, 0.05, 'sine', 0, 880);
  }
  divider() {
    if (!this.ok('divider', 0.06)) return;
    this.tone(420 + Math.random() * 40, 0.07, 0.12, 'triangle');
    this.noise(0.05, 0.1, 'bandpass', 1800, 1800, 3);
  }
  thud(intensity: number) {
    if (!this.ok('thud', 0.05)) return;
    const v = Math.min(1, intensity);
    this.noise(0.1 + v * 0.08, 0.08 + v * 0.3, 'lowpass', 900 + v * 1200, 200, 0.7);
    this.tone(110 + Math.random() * 30, 0.12, 0.05 + v * 0.12, 'sine', 0, 70);
  }
  paperSlide() {
    if (!this.ok('slide', 0.05)) return;
    this.noise(0.28, 0.14, 'bandpass', 1800, 3500, 0.6, 0, 0.06);
  }
  file() {
    if (!this.ok('file', 0.05)) return;
    this.noise(0.3, 0.16, 'bandpass', 3200, 1500, 0.7, 0, 0.04);
    this.tone(PENTA[Math.floor(Math.random() * 3)] / 2, 0.35, 0.05, 'sine', 0.18);
  }
  flip() {
    if (!this.ok('flip', 0.1)) return;
    this.noise(0.22, 0.2, 'bandpass', 900, 3800, 1.2, 0, 0.03);
  }
  success() {
    if (!this.ok('success', 0.2)) return;
    [0, 2, 4].forEach((k, i) => this.tone(PENTA[k] * 1.0, 0.5, 0.07, 'sine', i * 0.09));
    this.tone(PENTA[6], 0.6, 0.03, 'sine', 0.3);
  }
  retry() {
    if (!this.ok('retry', 0.2)) return;
    this.tone(PENTA[2] / 2, 0.35, 0.07, 'sine');
    this.tone(PENTA[0] / 2, 0.45, 0.06, 'sine', 0.14);
  }
  evaporate() {
    if (!this.ok('evap', 0.2)) return;
    for (let i = 0; i < 5; i++) this.tone(PENTA[i + 2] * 2, 0.4, 0.025, 'sine', i * 0.07);
    this.noise(0.9, 0.05, 'highpass', 4000, 7000, 0.5, 0, 0.2);
  }
  appear() {
    if (!this.ok('appear', 0.15)) return;
    this.tone(PENTA[4], 0.3, 0.04, 'sine', 0, PENTA[5]);
  }
  tool() {
    if (!this.ok('tool', 0.06)) return;
    this.tone(1046, 0.06, 0.06, 'triangle');
    this.noise(0.05, 0.06, 'highpass', 3000);
  }
  wood() {
    if (!this.ok('wood', 0.06)) return;
    this.tone(300 + Math.random() * 80, 0.09, 0.12, 'triangle', 0, 240);
  }
  /** Feuillage secoué. */
  /** galet contre galet */
  stone(v = 0.5) {
    if (!this.ok('stone', 0.05)) return;
    const f = 850 + Math.random() * 500;
    this.tone(f, 0.07, 0.04 + v * 0.1, 'triangle', 0, f * 0.8);
    this.tone(f * 2.7, 0.04, 0.02 + v * 0.04, 'sine');
    this.noise(0.04, 0.06 + v * 0.14, 'bandpass', 2600, 2000, 2.5);
  }
  /** la pile de galets s'écroule */
  tumble() {
    if (!this.ok('tumble', 0.3)) return;
    for (let i = 0; i < 4; i++) {
      const f = 700 + Math.random() * 600;
      this.tone(f, 0.06, 0.08, 'triangle', i * 0.07 + Math.random() * 0.04, f * 0.8);
      this.noise(0.04, 0.12, 'bandpass', 2400, 1800, 2.5, i * 0.07);
    }
  }
  /** petit carillon zen */
  chime(n = 3) {
    if (!this.ok('chime', 0.15)) return;
    for (let i = 0; i < n; i++) {
      const f = PENTA[(i * 2 + 1) % PENTA.length] * 2;
      this.tone(f, 1.3, 0.045, 'sine', i * 0.13);
      this.tone(f * 2.76, 0.5, 0.01, 'sine', i * 0.13);
    }
  }
  /** cuillère contre la tasse */
  clink() {
    if (!this.ok('clink', 0.05)) return;
    const f = 2100 + Math.random() * 300;
    this.tone(f, 0.4, 0.06, 'sine');
    this.tone(f * 1.52, 0.28, 0.035, 'sine');
    this.tone(f * 2.4, 0.16, 0.018, 'sine');
    this.noise(0.03, 0.06, 'highpass', 5000);
  }
  /** bloup bloup */
  bubbles(n = 4) {
    if (!this.ok('bubbles', 0.08)) return;
    for (let i = 0; i < n; i++) {
      const f = 180 + Math.random() * 240;
      this.tone(f, 0.09, 0.05, 'sine', i * 0.08 + Math.random() * 0.05, f * 2.6);
    }
  }
  /** ça déborde */
  splash() {
    if (!this.ok('splash', 0.3)) return;
    this.noise(0.55, 0.16, 'lowpass', 2600, 400, 0.7, 0, 0.02);
    this.noise(0.35, 0.08, 'bandpass', 1200, 600, 1, 0.1);
  }
  /** pschhh de vapeur */
  steamPuff() {
    if (!this.ok('steam', 0.3)) return;
    this.noise(0.7, 0.07, 'highpass', 3000, 6500, 0.5, 0, 0.1);
  }
  rustle() {
    if (!this.ok('rustle', 0.15)) return;
    for (let i = 0; i < 6; i++) this.noise(0.12 + Math.random() * 0.1, 0.2, 'bandpass', 2500 + Math.random() * 2500, 1800, 0.9, i * 0.07 + Math.random() * 0.03, 0.01);
    this.tone(PENTA[3] * 2, 0.5, 0.03, 'sine', 0.1);
    this.tone(PENTA[5] * 2, 0.6, 0.025, 'sine', 0.25);
  }

  // ----------- Le chat -----------
  private lastCat = '';
  /** Le chat réagit : miaou, mew, mrrp, ronron… (renvoie la variante jouée) */
  cat(): 'miaou' | 'mew' | 'mrrp' | 'mraow' | 'purr' {
    const all = ['miaou', 'mew', 'mrrp', 'mraow', 'purr', 'purr'] as const;
    let v: (typeof all)[number];
    do v = all[Math.floor(Math.random() * all.length)];
    while (v === this.lastCat);
    this.lastCat = v;
    if (!this.ctx || this.muted) return v;
    const p = 0.92 + Math.random() * 0.16; // chaque miaou est un peu différent
    if (v === 'miaou')
      this.meow(0.8, [[0, 520], [0.14, 780], [0.5, 640], [0.8, 430]].map(([t, f]) => [t, f * p]), [[0, 420, 2300], [0.25, 950, 1500], [0.8, 480, 950]], 0.55);
    else if (v === 'mew') this.meow(0.38, [[0, 820 * p], [0.12, 1050 * p], [0.38, 760 * p]], [[0, 450, 2400], [0.38, 900, 1600]], 0.45);
    else if (v === 'mrrp') this.meow(0.5, [[0, 380 * p], [0.3, 430 * p], [0.5, 640 * p]], [[0, 600, 1200], [0.5, 750, 1700]], 0.5, 27);
    else if (v === 'mraow') this.meow(1.0, [[0, 400 * p], [0.25, 620 * p], [0.65, 520 * p], [1.0, 360 * p]], [[0, 650, 1300], [0.3, 1000, 1450], [1.0, 450, 850]], 0.55);
    else this.purrSound(2.6);
    return v;
  }

  /** Voix de chat : source en dents de scie + 2 formants qui glissent (i → a → ou). */
  private meow(dur: number, pitch: number[][], formants: number[][], vol: number, trill = 0) {
    const c = this.ctx!;
    const t = c.currentTime + 0.01;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(pitch[0][1], t);
    for (const [dt, f] of pitch.slice(1)) o.frequency.linearRampToValueAtTime(f, t + dt);
    const vib = c.createOscillator();
    vib.frequency.value = 5.5;
    const vibG = c.createGain();
    vibG.gain.value = 9;
    vib.connect(vibG).connect(o.frequency);
    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(vol, t + 0.05);
    out.gain.setValueAtTime(vol, t + dur * 0.6);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const mk = (idx: 1 | 2, q: number, g: number) => {
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = q;
      f.frequency.setValueAtTime(formants[0][idx], t);
      for (const fm of formants.slice(1)) f.frequency.linearRampToValueAtTime(fm[idx], t + fm[0]);
      const gg = c.createGain();
      gg.gain.value = g;
      o.connect(f).connect(gg).connect(out);
    };
    mk(1, 5, 1.6);
    mk(2, 7, 1.1);
    // un peu de souffle
    const n = c.createBufferSource();
    n.buffer = this.noiseBuf;
    const nf = c.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 3000;
    const ng = c.createGain();
    ng.gain.value = 0.08;
    n.connect(nf).connect(ng).connect(out);
    let dest: AudioNode = out;
    if (trill) {
      // roulement « rrr » : modulation d'amplitude rapide
      const am = c.createGain();
      am.gain.value = 0.55;
      const lfo = c.createOscillator();
      lfo.frequency.value = trill;
      const lg = c.createGain();
      lg.gain.value = 0.45;
      lfo.connect(lg).connect(am.gain);
      out.connect(am);
      dest = am;
      lfo.start(t);
      lfo.stop(t + dur + 0.1);
    }
    dest.connect(this.master);
    for (const s of [o, vib, n] as AudioScheduledSourceNode[]) {
      s.start(t);
      s.stop(t + dur + 0.1);
    }
  }

  /** Ronron audible même sur un haut-parleur de téléphone (énergie entre 200 et 900 Hz). */
  private purrSound(dur: number) {
    const c = this.ctx!;
    const t = c.currentTime + 0.01;
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.9, t + 0.35);
    env.gain.setValueAtTime(0.9, t + dur - 0.5);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    env.connect(this.master);
    // pulsations ~25 Hz, plus lentes à l'inspiration
    const am = c.createGain();
    am.gain.value = 0;
    const lfo = c.createOscillator();
    lfo.type = 'triangle';
    lfo.frequency.setValueAtTime(24, t);
    for (let k = 0; k < dur; k += 1.2) {
      lfo.frequency.linearRampToValueAtTime(27, t + k + 0.6);
      lfo.frequency.linearRampToValueAtTime(22, t + k + 1.2);
    }
    const lg = c.createGain();
    lg.gain.value = 0.5;
    lfo.connect(lg).connect(am.gain);
    const bias = c.createConstantSource();
    bias.offset.value = 0.5;
    bias.connect(am.gain);
    am.connect(env);
    const n = c.createBufferSource();
    n.buffer = this.noiseBuf;
    n.loop = true;
    for (const [f, q, g] of [[260, 1.2, 1.4], [520, 1.5, 0.9], [900, 2, 0.35]]) {
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const gg = c.createGain();
      gg.gain.value = g;
      n.connect(bp).connect(gg).connect(am);
    }
    const hum = c.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 50;
    const hf = c.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 400;
    const hg = c.createGain();
    hg.gain.value = 0.25;
    hum.connect(hf).connect(hg).connect(am);
    for (const s of [n, lfo, bias, hum] as AudioScheduledSourceNode[]) {
      s.start(t);
      s.stop(t + dur + 0.1);
    }
  }

  /** Bruit continu (crayon, gomme) modulé par la vitesse. */
  loop(name: 'pencil' | 'eraser' | 'marker', intensity: number) {
    if (!this.ctx || this.muted) return;
    let l = this.loops.get(name);
    if (!l) {
      const c = this.ctx;
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const filter = c.createBiquadFilter();
      filter.type = name === 'eraser' ? 'lowpass' : 'bandpass';
      filter.frequency.value = name === 'pencil' ? 3800 : name === 'marker' ? 2200 : 900;
      filter.Q.value = name === 'pencil' ? 1.4 : 0.8;
      const gain = c.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.sfxGain);
      src.start();
      l = { src, gain, filter };
      this.loops.set(name, l);
    }
    const max = name === 'eraser' ? 0.5 : name === 'marker' ? 0.18 : 0.22;
    const v = Math.min(1, intensity) * max;
    l.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
    if (name === 'eraser') l.filter.frequency.setTargetAtTime(500 + intensity * 900, this.ctx.currentTime, 0.05);
  }
  stopLoops() {
    if (!this.ctx) return;
    for (const l of this.loops.values()) l.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
  }
}

export const sfx = new Sfx();
