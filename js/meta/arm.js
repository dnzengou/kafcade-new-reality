// arm.js — Adoption · Retention · Monetization layer ("own · impact · engage · earn").
// Local-first metaverse economy: geotagged data shards, daily missions, streaks,
// XP levels, credit-unlockable suit accents. No PII, no network, localStorage only.

import * as THREE from 'three';
import { mulberry32, hash2 } from '../city/rng.js';

const PKEY = 'kafcade.profile.v1';
const DAY = 86400000;

export const UNLOCKS = [
  { id: 'def', name: 'FACTORY', color: null, cost: 0 },
  { id: 'ion', name: 'ION CYAN', color: 0x22e6ff, cost: 150 },
  { id: 'sol', name: 'SOL FLARE', color: 0xffb347, cost: 150 },
  { id: 'bio', name: 'BIO LIME', color: 0x7dff9b, cost: 200 },
  { id: 'nova', name: 'NOVA RED', color: 0xff4040, cost: 250 }
];

const MISSION_POOL = [
  { id: 'dist', label: (t) => `TRAVEL ${t / 1000} KM`, targets: [2000, 3000, 5000], reward: 40 },
  { id: 'swings', label: (t) => `WEB-SWING ×${t}`, targets: [15, 25, 40], reward: 35 },
  { id: 'shards', label: (t) => `COLLECT DATA SHARDS ×${t}`, targets: [5, 8, 12], reward: 35 },
  { id: 'wallruns', label: (t) => `WALL-RUN ×${t}`, targets: [3, 5, 8], reward: 30 },
  { id: 'zips', label: (t) => `ZIP-PULL ×${t}`, targets: [8, 12, 18], reward: 30 },
  { id: 'pods', label: (t) => `RESTORE BIO PODS ×${t}`, targets: [4, 6, 9], reward: 35 },
  { id: 'scans', label: (t) => `SCAN HERITAGE ×${t}`, targets: [1, 2, 3], reward: 40 }
];

function todayStr() { return new Date().toISOString().slice(0, 10); }

export class ARM {
  constructor() {
    this.profile = this._load();
    this.missions = [];
    this.baseline = null;
    this.sessionShards = 0;
    this.sessionPods = 0;
    this.sessionScans = 0;
    this.shards = null;
    this.onEvent = null; // (kind, payload) → notify/audio hooks
    this._rollMissions();
  }

  _load() {
    const def = {
      credits: 60, xp: 0, totalShards: 0, unlocks: ['def'], equipped: { 0: 'def', 1: 'def' },
      lastDay: null, streak: 0, onboarded: false, sessions: 0, playtime: 0
    };
    try {
      const raw = localStorage.getItem(PKEY);
      if (raw) return { ...def, ...JSON.parse(raw) };
    } catch (e) { /* fresh profile */ }
    return def;
  }

  save() {
    try { localStorage.setItem(PKEY, JSON.stringify(this.profile)); } catch (e) { /* non-fatal */ }
  }

  get level() { return Math.floor(Math.sqrt(this.profile.xp / 120)) + 1; }

  // ---- retention: daily streak + seeded missions ----
  _rollMissions() {
    const today = todayStr();
    if (this.profile.lastDay !== today) {
      const y = new Date(Date.now() - DAY).toISOString().slice(0, 10);
      this.profile.streak = this.profile.lastDay === y ? this.profile.streak + 1 : 1;
      this.profile.lastDay = today;
      this.profile.missionDay = today;
      this.profile.missionDone = [];
      this.save();
    }
    const seed = parseInt(today.replace(/-/g, ''), 10);
    const rng = mulberry32(seed);
    const pool = [...MISSION_POOL];
    this.missions = [];
    for (let i = 0; i < 3; i++) {
      const m = pool.splice((rng() * pool.length) | 0, 1)[0];
      const target = m.targets[(rng() * m.targets.length) | 0];
      this.missions.push({ id: m.id, label: m.label(target), target, reward: m.reward });
    }
    this.doneToday = new Set(this.profile.missionDone || []);
  }

  startSession(stats) {
    this.baseline = { ...stats };
    this.profile.sessions++;
    this.save();
  }

  missionProgress(m, stats) {
    if (!this.baseline) return 0;
    let cur;
    if (m.id === 'shards') cur = this.sessionShards;
    else if (m.id === 'pods') cur = this.sessionPods;
    else if (m.id === 'scans') cur = this.sessionScans;
    else {
      const key = m.id === 'dist' ? 'dist' : m.id;
      cur = (stats[key] ?? 0) - (this.baseline[key] ?? 0);
    }
    return Math.min(Math.max(cur, 0), m.target);
  }

  _checkMissions(stats) {
    if (!this.baseline) return;
    for (const m of this.missions) {
      if (this.doneToday.has(m.id)) continue;
      if (this.missionProgress(m, stats) >= m.target) {
        this.doneToday.add(m.id);
        this.profile.missionDone = [...this.doneToday];
        this.earn(m.reward, m.reward);
        this.save();
        this.onEvent && this.onEvent('mission', m);
      }
    }
  }

  // public earn — world layer pays through here so level-ups fire once
  earn(credits, xp) {
    const before = this.level;
    this.profile.credits += credits;
    this.profile.xp += xp;
    if (this.level > before) this.onEvent && this.onEvent('levelup', this.level);
  }

  // ---- geotagged data shards ("own / engage") ----
  buildShards(city, layout, scene) {
    const spots = [];
    for (const p of city.pads) spots.push({ x: p.x, y: p.y + 0.8, z: p.z });
    const ring = layout.elev.ring;
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2 + 0.4;
      spots.push({ x: Math.cos(a) * ring.radius, y: ring.y + 2.2, z: Math.sin(a) * ring.radius });
    }
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2 + 0.2;
      spots.push({ x: Math.cos(a) * layout.metro.radius, y: layout.metro.y + 2.6, z: Math.sin(a) * layout.metro.radius });
    }
    const srng = mulberry32(999);
    for (let i = 0; i < 10; i++) {
      const k = (srng() * 24) | 0, j = (srng() * 24) | 0;
      spots.push({ x: (k - 12) * 62, y: 2.2, z: (j - 12) * 62 });
    }
    const geo = new THREE.OctahedronGeometry(0.55);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 2.0, 2.4), toneMapped: true });
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    this.shards = {
      mesh,
      items: spots.map((s, i) => ({ ...s, active: true, respawnAt: 0, phase: hash2(i, 3, 5) * 10 }))
    };
    this._dummy = new THREE.Object3D();
  }

  update(dt, player, t, hud) {
    if (this.baseline) this._checkMissions(player.stats);
    if (!this.shards) return;
    const d = this._dummy;
    this.shards.items.forEach((s, i) => {
      if (!s.active) {
        if (t > s.respawnAt) { s.active = true; }
        else { d.scale.setScalar(0.001); d.position.set(s.x, -50, s.z); d.updateMatrix(); this.shards.mesh.setMatrixAt(i, d.matrix); return; }
      }
      d.position.set(s.x, s.y + Math.sin(t * 2 + s.phase) * 0.35, s.z);
      d.rotation.set(0, t * 1.8 + s.phase, 0);
      d.scale.setScalar(1);
      d.updateMatrix();
      this.shards.mesh.setMatrixAt(i, d.matrix);
      // collect
      const dx = player.pos.x - s.x, dy = player.pos.y + 0.9 - s.y, dz = player.pos.z - s.z;
      if (dx * dx + dy * dy + dz * dz < 4.8) {
        s.active = false;
        s.respawnAt = t + 150;
        this.sessionShards++;
        this.profile.totalShards++;
        this.earn(12, 15);
        this.save();
        this.onEvent && this.onEvent('shard', this.sessionShards);
        // onboarding hook (adoption): first 3 shards
        if (!this.profile.onboarded && this.sessionShards >= 3) {
          this.profile.onboarded = true;
          this.earn(50, 60);
          this.save();
          this.onEvent && this.onEvent('onboarded');
        }
      }
    });
    this.shards.mesh.instanceMatrix.needsUpdate = true;
  }

  // ---- monetization: credit-unlocked suit accents (earned in-world only) ----
  buy(charId, unlockId) {
    const u = UNLOCKS.find(x => x.id === unlockId);
    if (!u) return { ok: false, msg: 'UNKNOWN ITEM' };
    if (this.profile.unlocks.includes(unlockId)) { this.equip(charId, unlockId); return { ok: true, equipped: true }; }
    if (this.profile.credits < u.cost) return { ok: false, msg: 'INSUFFICIENT CREDITS' };
    this.profile.credits -= u.cost;
    this.profile.unlocks.push(unlockId);
    this.profile.equipped[charId] = unlockId;
    this.save();
    return { ok: true };
  }

  equip(charId, unlockId) {
    if (!this.profile.unlocks.includes(unlockId)) return false;
    this.profile.equipped[charId] = unlockId;
    this.save();
    return true;
  }

  applyEquipped(chars) {
    for (const c of chars) {
      const u = UNLOCKS.find(x => x.id === (this.profile.equipped[c.id] || 'def'));
      if (u && u.color != null) c.setTrim(u.color);
      else c.resetTrim();
    }
  }

  hudText() {
    return `LV ${this.level} · ⬡ ${this.profile.credits} · STREAK ${this.profile.streak}d`;
  }
}
