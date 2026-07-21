// config.js — constants, quality presets, settings store (localStorage-backed, fault-tolerant)

export const PHASES = Object.freeze({
  BOOT: 'BOOT', MENU: 'MENU', STARTING: 'STARTING',
  PLAY: 'PLAY', PAUSE: 'PAUSE', FAULT: 'FAULT'
});

// Legal transitions — strict phase protection
export const TRANSITIONS = Object.freeze({
  BOOT:     ['MENU', 'FAULT'],
  MENU:     ['STARTING', 'FAULT'],
  STARTING: ['PLAY', 'MENU', 'FAULT'],
  PLAY:     ['PAUSE', 'FAULT'],
  PAUSE:    ['PLAY', 'MENU', 'FAULT'],
  FAULT:    []
});

export const QUALITY = Object.freeze({
  high:   { name: 'HIGH',   pixelRatio: 2.0,  bloom: true,  bloomStrength: 0.55, shadows: true,  fogFar: 1500, vehicles: 160, chunkCull: 1.15, shadowMap: 1024 },
  medium: { name: 'MEDIUM', pixelRatio: 1.25, bloom: true,  bloomStrength: 0.4,  shadows: false, fogFar: 1050, vehicles: 90,  chunkCull: 1.0,  shadowMap: 0 },
  low:    { name: 'LOW',    pixelRatio: 1.0,  bloom: false, bloomStrength: 0,    shadows: false, fogFar: 680,  vehicles: 40,  chunkCull: 0.85, shadowMap: 0 }
});
export const QUALITY_ORDER = ['low', 'medium', 'high'];

export const CITY = Object.freeze({
  seed: 2077,
  blocks: 24,          // blocks per axis
  block: 44,           // building lot size (m)
  street: 18,          // street width (m)
  get pitch() { return this.block + this.street; }, // 62
});

// gravity modes — space metaverse environments
export const GRAVITY_MODES = Object.freeze({
  orbital: { label: 'ORBITAL (1.0g)', mult: 1.0 },
  lunar:   { label: 'LUNAR (0.55g)',  mult: 0.55 }
});

export const PHYS = Object.freeze({
  gravity: 22.0,             // stylized gravity m/s^2
  runSpeed: 11.5,
  sprintSpeed: 16.5,
  runAccel: 60,
  airAccel: 16,
  jumpVel: 9.5,
  playerRadius: 0.42,
  playerHeight: 1.8,
  stepHeight: 0.55,
  snapDist: 0.5,
  webRange: 130,
  webMinAbove: 2.0,          // anchor must be this far above hand (unless zip)
  ropeStiffness: 1.0,
  swingPump: 10.0,
  swingDamping: 0.012,
  zipSpeed: 34,
  zipAccel: 60,
  diveGravMult: 1.9,
  diveMaxSpeed: 68,
  wallRunTime: 2.4,
  wallRunGrav: 3.5,
  wallStickVel: 2.0,
  landRoll: 15,              // fall speed thresholds
  landHeavy: 26,
  maxSpeed: 90,
  terminalVel: 85
});

export const DEFAULT_SETTINGS = Object.freeze({
  quality: 'auto', sky: 'dusk', sens: 1.0, fov: 75, invertY: false,
  shake: true, motion: true, toggleSwing: false, bigCross: false,
  flash: true, volume: 70, music: 'trailer', muteAll: false, gravity: 'orbital'
});

const KEY = 'megapolis.settings.v1';

export const Settings = {
  data: { ...DEFAULT_SETTINGS },
  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        for (const k of Object.keys(DEFAULT_SETTINGS)) {
          if (k in parsed && typeof parsed[k] === typeof DEFAULT_SETTINGS[k]) this.data[k] = parsed[k];
        }
      }
    } catch (e) { /* private mode etc — defaults stay */ }
    return this.data;
  },
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* non-fatal */ }
  },
  set(k, v) { this.data[k] = v; this.save(); }
};

export const SKY_MODES = ['dusk', 'night', 'day', 'cycle'];
export const SKY_LABEL = { dusk: 'ECLIPSE', night: 'NIGHT SIDE', day: 'ORBITAL DAY', cycle: 'ORBIT CYCLE' };
