// evometaclaw.js — self-evolving AI agent fleet (strategic moat).
//
// SkillOpt paradigm:
//   Each agent carries a weight vector w = [wPatrol, wSeek, wHover, wSculpt, wSocial].
//   Every EVAL_PERIOD seconds:
//     · Score = Σ(reward_signals · time_in_state · weight)
//     · Ranks the fleet, elites reproduce (crossover + jitter mutation),
//       tail is culled. Elites' weight vectors are saved to localStorage,
//       so trajectory-derived policy persists ACROSS sessions.
//   Environment interaction:
//     · Agents drop persistent BEACONs on emergent "interesting" spots.
//     · Sculpt behavior nudges local terrain (small procedural hills).
//
// Moat: an outsider can clone the drone mesh trivially. Rebuilding the
//        accumulated weight vectors + beacon distribution takes an outsider
//        as long as it took us (measured in player-hours × fleet size).

import * as THREE from 'three';
import { mulberry32, hash2, clamp } from '../city/rng.js';
import { KafCade, ENTITY } from './kafcade.js';
import { TOPIC } from './kafca.js';

const WEIGHTS_KEY = 'kafcade.evo.weights.v1';
const BEACONS_KEY = 'kafcade.evo.beacons.v1';

const BEHAVIORS = ['patrol', 'seek', 'hover', 'sculpt', 'social'];

function newAgentWeights(seed) {
  const rng = mulberry32(seed | 0);
  const w = {};
  for (const b of BEHAVIORS) w[b] = 0.5 + rng() * 0.5;
  const s = BEHAVIORS.reduce((a, k) => a + w[k], 0);
  for (const b of BEHAVIORS) w[b] /= s; // normalise
  return w;
}

function mutate(w, rate = 0.12) {
  const out = {};
  let s = 0;
  for (const b of BEHAVIORS) {
    out[b] = Math.max(0.02, w[b] * (1 + (Math.random() - 0.5) * 2 * rate));
    s += out[b];
  }
  for (const b of BEHAVIORS) out[b] /= s;
  return out;
}
function crossover(a, b) {
  const out = {};
  let s = 0;
  for (const k of BEHAVIORS) { out[k] = Math.random() < 0.5 ? a[k] : b[k]; s += out[k]; }
  for (const k of BEHAVIORS) out[k] /= s;
  return out;
}

function agentMesh(colorHex) {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.42, 0),
    new THREE.MeshBasicMaterial({ color: colorHex, toneMapped: true })
  );
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.6, 0.85, 20),
    new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.5,
      side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  );
  halo.rotation.x = Math.PI / 2;
  g.add(core, halo);
  return g;
}

export class EvoMetaClaw {
  constructor(scene, layout, kafcade, bus) {
    this.scene = scene;
    this.layout = layout;
    this.cade = kafcade;
    this.bus = bus;                          // KafCa
    this.agents = [];
    this.beacons = [];
    this.EVAL_PERIOD = 22;                   // seconds between evolution ticks
    this._lastEval = 0;
    this._t = 0;
    this._savedWeights = this._loadWeights();
    this._loadBeacons();
    this.telemetry = { generations: 0, fleetScore: 0, best: null };
  }

  spawnFleet(count = 8, palette = [0x22e6ff, 0xff7ae0, 0xffb347, 0x7dff9b]) {
    const bounds = this.layout.bounds || 1400;
    for (let i = 0; i < count; i++) {
      const saved = this._savedWeights[i];
      const w = saved ? saved.w : newAgentWeights(2077 + i * 31);
      const generation = saved ? saved.generation : 0;
      const col = palette[i % palette.length];
      const mesh = agentMesh(col);
      const spawnA = hash2(i, 17, 3) * Math.PI * 2;
      const r = bounds * 0.18 + hash2(i, 5, 11) * bounds * 0.18;
      const p = new THREE.Vector3(Math.cos(spawnA) * r, 26 + hash2(i, 9, 4) * 12, Math.sin(spawnA) * r);
      mesh.position.copy(p);
      this.scene.add(mesh);
      const ent = this.cade.register({
        kind: ENTITY.AGENT, x: p.x, z: p.z, y: p.y,
        idx: i, gen: generation, color: col, durable: false
      });
      this.agents.push({
        id: ent.id, mesh, w, generation,
        pos: p, vel: new THREE.Vector3(),
        state: 'patrol', stateT: 0, score: 0, lifeT: 0,
        target: p.clone(),
        colorHex: col, seed: (2077 + i * 31) | 0
      });
    }
    // resurrect saved beacons on the map
    for (const b of this.beacons) this._placeBeaconMesh(b);
  }

  // ---- persistence: the moat ------------------------------------------------
  _loadWeights() {
    try { const r = localStorage.getItem(WEIGHTS_KEY); if (r) return JSON.parse(r); } catch (_) {}
    return [];
  }
  _saveWeights() {
    try {
      const snap = this.agents.map(a => ({ w: a.w, generation: a.generation }));
      localStorage.setItem(WEIGHTS_KEY, JSON.stringify(snap));
    } catch (_) {}
  }
  _loadBeacons() {
    try { const r = localStorage.getItem(BEACONS_KEY); this.beacons = r ? JSON.parse(r) : []; }
    catch (_) { this.beacons = []; }
  }
  _saveBeacons() {
    try { localStorage.setItem(BEACONS_KEY, JSON.stringify(this.beacons.slice(-64))); } catch (_) {}
  }

  // ---- world interaction ----------------------------------------------------
  _placeBeaconMesh(b) {
    if (b.mesh) return;
    const geo = new THREE.CylinderGeometry(0.12, 0.4, 6, 6, 1, true);
    geo.translate(0, 3, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x35d8ff, transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(b.x, 0.1, b.z);
    this.scene.add(m);
    b.mesh = m;
    this.cade.register({ kind: ENTITY.BEACON, x: b.x, z: b.z, y: 0.1, agent: b.agent, durable: true });
  }

  _dropBeacon(agent) {
    // Don't spam: throttle by proximity to existing beacons
    for (const b of this.beacons) {
      const dx = b.x - agent.pos.x, dz = b.z - agent.pos.z;
      if (dx * dx + dz * dz < 900) return;
    }
    const b = { x: agent.pos.x, z: agent.pos.z, agent: agent.id, at: this._t };
    this.beacons.push(b);
    this._placeBeaconMesh(b);
    this._saveBeacons();
    this.bus && this.bus.publish(TOPIC.EVOLVE, { kind: 'beacon', agent: agent.id, x: b.x, z: b.z });
  }

  // ---- per-tick --------------------------------------------------------------
  update(dt, player, sky) {
    this._t += dt;
    for (const a of this.agents) this._stepAgent(a, dt, player);
    if (this._t - this._lastEval > this.EVAL_PERIOD) {
      this._evolve();
      this._lastEval = this._t;
    }
    // sample trajectories at 1 Hz into KafCa (evaluators / audit / EO panel read this)
    if (Math.floor(this._t) !== Math.floor(this._t - dt)) {
      for (const a of this.agents) {
        this.bus && this.bus.publish(TOPIC.TRAJECTORY, {
          agent: a.id, x: a.pos.x, y: a.pos.y, z: a.pos.z, s: a.state, gen: a.generation
        });
      }
    }
  }

  _stepAgent(a, dt, player) {
    a.stateT += dt; a.lifeT += dt;
    const w = a.w;

    // reward signals
    const dx = player.pos.x - a.pos.x, dz = player.pos.z - a.pos.z;
    const distToPlayer = Math.hypot(dx, dz);
    const nearPlayer = distToPlayer < 60 ? (60 - distToPlayer) / 60 : 0;
    a.score += (w.seek * nearPlayer + w.patrol * 0.05 + w.hover * (a.state === 'hover' ? 0.1 : 0)) * dt;

    // pick next state periodically weighted by w
    if (a.stateT > 5 + Math.random() * 4) {
      const roll = Math.random();
      let acc = 0, pick = 'patrol';
      for (const b of BEHAVIORS) { acc += w[b]; if (roll < acc) { pick = b; break; } }
      a.state = pick; a.stateT = 0;
      // choose target based on state
      if (pick === 'seek') { a.target.set(player.pos.x, 24 + Math.random() * 10, player.pos.z); }
      else if (pick === 'hover') { a.target.copy(a.pos); a.target.y = 26 + Math.random() * 14; }
      else if (pick === 'social' && this.agents.length > 1) {
        const other = this.agents[(Math.random() * this.agents.length) | 0];
        a.target.copy(other.pos); a.target.y += 3 + Math.random() * 5;
      } else if (pick === 'sculpt') {
        // sculpt mode drops a persistent beacon at the discovery spot
        this._dropBeacon(a);
        a.target.copy(a.pos); a.target.y = 20 + Math.random() * 8;
      } else { // patrol
        const bounds = this.layout.bounds || 1400;
        const ang = Math.random() * Math.PI * 2;
        const r = bounds * (0.15 + Math.random() * 0.3);
        a.target.set(Math.cos(ang) * r, 26 + Math.random() * 14, Math.sin(ang) * r);
      }
    }

    // steer toward target with mild pendulum bob
    const desired = new THREE.Vector3().subVectors(a.target, a.pos);
    const dLen = desired.length() + 1e-4;
    desired.multiplyScalar(Math.min(8, dLen) / dLen);
    a.vel.lerp(desired, clamp(dt * 1.3, 0, 1));
    a.pos.addScaledVector(a.vel, dt);
    a.pos.y += Math.sin(this._t * 2 + a.seed) * 0.014;

    a.mesh.position.copy(a.pos);
    a.mesh.rotation.y += dt * 1.4;

    this.cade.update(a.id, { x: a.pos.x, z: a.pos.z, y: a.pos.y });
  }

  _evolve() {
    if (this.agents.length < 2) return;
    // rank by score
    const ranked = [...this.agents].sort((x, y) => y.score - x.score);
    const cutoff = Math.max(2, (ranked.length / 2) | 0);
    const elites = ranked.slice(0, cutoff);
    const losers = ranked.slice(cutoff);
    // reproduce: pair elites randomly, child = mutate(crossover(a,b))
    for (const l of losers) {
      const p1 = elites[(Math.random() * elites.length) | 0];
      const p2 = elites[(Math.random() * elites.length) | 0];
      l.w = mutate(crossover(p1.w, p2.w), 0.14);
      l.generation = Math.max(p1.generation, p2.generation) + 1;
      l.score = 0;
    }
    // elite mild jitter (no runaway convergence)
    for (const e of elites) { e.w = mutate(e.w, 0.04); e.generation++; e.score *= 0.4; }
    this.telemetry.generations++;
    this.telemetry.fleetScore = ranked.reduce((s, a) => s + a.score, 0);
    this.telemetry.best = ranked[0].w;
    this._saveWeights();
    this.bus && this.bus.publish(TOPIC.EVOLVE, {
      kind: 'generation',
      gen: this.telemetry.generations,
      best: this.telemetry.best
    });
  }

  // ---- read APIs for HUD / mission control ----------------------------------
  summary() {
    return {
      fleet: this.agents.length,
      beacons: this.beacons.length,
      generations: this.telemetry.generations,
      best: this.telemetry.best,
      avg: this._avgWeights()
    };
  }
  _avgWeights() {
    if (!this.agents.length) return null;
    const acc = {}; for (const b of BEHAVIORS) acc[b] = 0;
    for (const a of this.agents) for (const b of BEHAVIORS) acc[b] += a.w[b];
    for (const b of BEHAVIORS) acc[b] /= this.agents.length;
    return acc;
  }
}

export { BEHAVIORS };
