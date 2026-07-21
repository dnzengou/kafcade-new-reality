// quality.js — presets + automatic fallback. Rolling FPS monitor steps the
// preset down (high→medium→low) when sustained fps < 28, and applies:
// pixel ratio, bloom, shadows, fog distance, vehicle density.

import { QUALITY, QUALITY_ORDER } from './config.js';

export class Quality {
  constructor(renderer, composer, scene, city, settings) {
    this.renderer = renderer;
    this.composer = composer;
    this.scene = scene;
    this.city = city;
    this.settings = settings;
    this.current = 'high';
    this.fpsAvg = 60;
    this._lowTime = 0;
    this._auto = true;
    this.onDowngrade = null; // callback(msg)
    this._initialized = false;
  }

  get preset() { return QUALITY[this.current]; }

  apply(mode) {
    const auto = mode === 'auto';
    this._auto = auto;
    const target = auto ? this.current : mode;
    this._applyPreset(target);
  }

  _applyPreset(name) {
    if (!QUALITY[name]) return;
    this.current = name;
    const p = QUALITY[name];
    const dpr = Math.min(window.devicePixelRatio || 1, p.pixelRatio);
    this.renderer.setPixelRatio(dpr);
    if (this.composer) this.composer.setPixelRatio(dpr);
    this.useBloom = p.bloom && !!this.composer;
    this.renderer.shadowMap.enabled = p.shadows;
    this.scene.fog.far = p.fogFar;
    this.scene.fog.near = p.fogFar * 0.08;
    if (this.city) this.city.setVehicleDensity(p.vehicles / 160);
    if (this.bloomPass) this.bloomPass.strength = p.bloomStrength;
  }

  stepDown() {
    const i = QUALITY_ORDER.indexOf(this.current);
    if (i > 0) {
      const next = QUALITY_ORDER[i - 1];
      this._applyPreset(next);
      if (this.onDowngrade) this.onDowngrade(next);
      return true;
    }
    return false;
  }

  update(dt, fps) {
    this.fpsAvg = this.fpsAvg * 0.95 + fps * 0.05;
    if (!this._auto) return;
    // grace period after start / preset change
    if (this._grace > 0) { this._grace -= dt; return; }
    if (this.fpsAvg < 28) {
      this._lowTime += dt;
      if (this._lowTime > 4) {
        this._lowTime = 0;
        if (this.stepDown()) this._grace = 8;
      }
    } else {
      this._lowTime = Math.max(0, this._lowTime - dt);
    }
  }

  setBloomPass(pass) { this.bloomPass = pass; if (pass) pass.strength = this.preset.bloomStrength; }
  markGrace(sec) { this._grace = sec; }
}
