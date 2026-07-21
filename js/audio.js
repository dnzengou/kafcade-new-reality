// audio.js — procedural WebAudio: wind tied to speed, web thwip, land thuds,
// UI blips, city drone. No assets; volume + mute safe.

export class AudioSys {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.master = null;
    this.windGain = null;
    this.enabled = true;
    this._started = false;
  }

  _ensure() {
    if (this.ctx || !this.enabled) return !!this.ctx;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.settings.volume / 100 * 0.5;
      this.master.connect(this.ctx.destination);
      // wind: filtered noise loop
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass'; this.windFilter.frequency.value = 400; this.windFilter.Q.value = 0.6;
      this.windGain = this.ctx.createGain(); this.windGain.gain.value = 0;
      src.connect(this.windFilter).connect(this.windGain).connect(this.master);
      src.start();
      // city drone
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth'; osc.frequency.value = 48;
      const og = this.ctx.createGain(); og.gain.value = 0.016;
      const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 120;
      osc.connect(lp).connect(og).connect(this.master);
      osc.start();
      this._started = true;
    } catch (e) { this.enabled = false; }
    return this._started;
  }

  resume() { if (this._ensure() && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); }

  setVolume(v) { if (this.master && !this.muted) this.master.gain.value = v / 100 * 0.5; }

  setWind(speed01) {
    if (!this._started || !this.windGain) return;
    const g = Math.min(0.5, speed01 * speed01 * 0.55);
    this.windGain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.12);
    this.windFilter.frequency.setTargetAtTime(300 + speed01 * 900, this.ctx.currentTime, 0.15);
  }

  _blip(freq, dur, type = 'square', vol = 0.14, slide = 0) {
    if (!this._started) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  _thud(vol, freq) {
    if (!this._started) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(30, t + 0.18);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.25);
  }

  // ---- music: OFF / AMBIENT (low-tone generative) / TRAILER (licensed asset) ----
  initMusic(src, mode) {
    this._musicMode = mode || 'trailer';
    if (!this._music) {
      const el = new Audio(src);
      el.loop = true;
      el.preload = 'auto';
      el.volume = 0;
      this._music = el;
    }
    this._musicTarget = 0;
    this._nextPluck = 0;
    this.musicPaused = false;
  }

  musicStarted() {
    if (this.musicPaused) return false;
    if (this._musicMode === 'ambient') return this._ambientOn;
    return !!(this._music && !this._music.paused);
  }

  startMusic() {
    if (this.muted || this.musicPaused || this._musicMode === 'off') return;
    if (this._musicMode === 'ambient') this._startAmbient();
    else if (this._music) this._music.play().then(() => { this._musicTarget = 0.32; }).catch(() => {});
  }

  // pause = halt playback position, keep mode; resume picks up where it stopped
  setMusicPaused(p) {
    p = !!p;
    if (this.musicPaused === p) return;
    this.musicPaused = p;
    if (p) {
      if (this._music) { this._musicTarget = 0; this._music.pause(); }
      if (this._ambientOn) this._stopAmbient();
    } else {
      this.startMusic();
    }
  }

  setMusicMode(mode) {
    const was = this._musicMode;
    this._musicMode = mode;
    if (was === mode) return;
    // stop previous source
    if (this._music) this._musicTarget = 0;
    if (was === 'ambient') this._stopAmbient();
    if (mode === 'ambient') this._startAmbient();
    else if (mode === 'trailer' && this._music && !this.muted) this.startMusic();
  }

  setMute(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.settings.volume / 100 * 0.5;
    if (m) {
      if (this._music) this._musicTarget = 0;
      this._stopAmbient();
    } else {
      this.startMusic();
    }
  }

  _startAmbient() {
    if (this.muted || this._musicMode !== 'ambient' || this._ambientOn) return;
    if (!this._ensure()) return;
    const ctx = this.ctx;
    // low pad: two detuned saws through deep lowpass
    this._padGain = ctx.createGain();
    this._padGain.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 210; lp.Q.value = 0.4;
    this._padOsc = [55, 55 * 1.007, 110 * 0.5].map((f) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = f;
      o.connect(lp); o.start();
      return o;
    });
    // slow filter drift keeps the drone alive
    this._padLFO = ctx.createOscillator();
    this._padLFO.frequency.value = 0.05;
    const lfoG = ctx.createGain(); lfoG.gain.value = 60;
    this._padLFO.connect(lfoG).connect(lp.frequency);
    this._padLFO.start();
    lp.connect(this._padGain).connect(this.master);
    this._padGain.gain.setTargetAtTime(0.10, ctx.currentTime, 2.0);
    this._ambientOn = true;
    this._nextPluck = ctx.currentTime + 2;
  }

  _stopAmbient() {
    if (!this._ambientOn) return;
    const t = this.ctx.currentTime;
    this._padGain.gain.setTargetAtTime(0, t, 0.6);
    const oscs = this._padOsc, lfo = this._padLFO, g = this._padGain;
    setTimeout(() => { oscs.forEach(o => { try { o.stop(); } catch (_) {} }); try { lfo.stop(); } catch (_) {} g.disconnect(); }, 2500);
    this._ambientOn = false;
  }

  // sparse low pentatonic plucks over the pad
  _ambientPluck() {
    const ctx = this.ctx;
    const notes = [110, 130.8, 146.8, 164.8, 196];
    const f = notes[(Math.random() * notes.length) | 0] * (Math.random() < 0.3 ? 0.5 : 1);
    const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    o.type = 'sine'; o.frequency.value = f;
    lp.type = 'lowpass'; lp.frequency.value = 900;
    g.gain.setValueAtTime(0.06, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0005, ctx.currentTime + 2.8);
    o.connect(lp).connect(g).connect(this.master);
    o.start(); o.stop(ctx.currentTime + 3);
  }

  duckMusic(inGame) {
    if (this.muted || this._musicMode === 'off') return;
    if (this._musicMode === 'trailer' && this.musicStarted()) this._musicTarget = inGame ? 0.10 : 0.32;
    if (this._musicMode === 'ambient' && this._ambientOn) {
      this._padGain.gain.setTargetAtTime(inGame ? 0.05 : 0.10, this.ctx.currentTime, 1.0);
    }
  }

  updateMusic(dt, masterVol) {
    if (this._musicMode === 'trailer' && this._music) {
      const cur = this._music.volume;
      const tgt = (this.muted ? 0 : this._musicTarget) * (masterVol / 100);
      if (Math.abs(cur - tgt) > 0.005) this._music.volume = cur + (tgt - cur) * Math.min(1, dt * 2.5);
    }
    if (this._ambientOn && !this.muted && this.ctx.currentTime > this._nextPluck) {
      this._nextPluck = this.ctx.currentTime + 2.5 + Math.random() * 3.5;
      this._ambientPluck();
    }
  }

  thwip() { this._blip(880, 0.09, 'square', 0.10, 1400); }
  detach() { this._blip(520, 0.07, 'square', 0.07, -300); }
  land() { this._thud(0.16, 90); }
  heavyLand() { this._thud(0.34, 60); }
  walljump() { this._blip(660, 0.08, 'triangle', 0.1, 400); }
  ui() { this._blip(1200, 0.05, 'sine', 0.06, 200); }
  zip() { this._blip(1400, 0.16, 'sawtooth', 0.05, 800); }
}
