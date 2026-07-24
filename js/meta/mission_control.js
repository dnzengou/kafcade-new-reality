// mission_control.js — AI-Collaborative Mission Control room.
//
// A volumetric holo-globe sits at the colony core (spawn tower rooftop).
// Standing near it opens a diegetic panel driven by 4 EvoMetaClaw agent
// personas mapped to mission roles (NAV, SCI, LOG, ENG). Each role reads a
// different projection of the current EvoMetaClaw fleet's weight vector and
// synthesises a fragment of a mission plan from the KafCa EO stream.
//
// User loop:
//   collect shards →  EO stream fills →  press F to open MC →  plan appears
//   → commit → publish to TOPIC.MISSION_PLAN + earn a completion reward.

import * as THREE from 'three';
import { TOPIC } from './kafca.js';

const ROLES = [
  { key: 'NAV', label: 'NAVIGATION',    color: 0x22e6ff, uses: ['seek', 'patrol'] },
  { key: 'SCI', label: 'SCIENCE',       color: 0x7dff9b, uses: ['sculpt', 'hover'] },
  { key: 'LOG', label: 'LOGISTICS',     color: 0xffb347, uses: ['patrol', 'social'] },
  { key: 'ENG', label: 'ENGINEERING',   color: 0xff7ae0, uses: ['hover', 'sculpt'] }
];

const MISSION_TEMPLATES = [
  { key: 'orbit', title: 'ORBITAL SURVEY',  need: { NAV: 0.35, SCI: 0.30, LOG: 0.15, ENG: 0.20 } },
  { key: 'relay', title: 'DEEP-RELAY LINK', need: { NAV: 0.20, SCI: 0.15, LOG: 0.30, ENG: 0.35 } },
  { key: 'terra', title: 'TERRA EO SWEEP',  need: { NAV: 0.25, SCI: 0.40, LOG: 0.20, ENG: 0.15 } },
  { key: 'lunar', title: 'LUNAR ANCHOR',    need: { NAV: 0.30, SCI: 0.20, LOG: 0.25, ENG: 0.25 } }
];

export class MissionControl {
  constructor(scene, layout, bus, evo, chain, arm) {
    this.scene = scene;
    this.layout = layout;
    this.bus = bus;
    this.evo = evo;
    this.chain = chain;
    this.arm = arm;
    this.onEvent = null;

    const s = layout.spawn;
    this.center = new THREE.Vector3(s.x, s.y + 2.6, s.z);
    this.plans = [];
    this.eoSeq = 0;

    this._buildHolo();

    // pipe scan events (heritage / shards) into a synthetic EO stream
    bus.subscribe(TOPIC.SHARD, (e) => this._pushEO('shard', e.payload));
    bus.subscribe(TOPIC.SCAN, (e) => this._pushEO('scan', e.payload));
    bus.subscribe(TOPIC.POD, (e) => this._pushEO('pod', e.payload));
    bus.subscribe(TOPIC.LAND, (e) => this._pushEO('land', e.payload));
  }

  _buildHolo() {
    // holo-globe
    const globe = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.9, 2),
      new THREE.MeshBasicMaterial({
        color: 0x35d8ff, wireframe: true, transparent: true, opacity: 0.55, fog: false
      })
    );
    globe.position.copy(this.center);
    this.scene.add(globe);
    this.globe = globe;

    // orbiting satellite dots (4)
    const g = new THREE.SphereGeometry(0.12, 8, 6);
    const m = new THREE.MeshBasicMaterial({ color: 0xffe08a, toneMapped: true });
    this.sats = [];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(g, m);
      this.scene.add(s);
      this.sats.push({ mesh: s, phase: (i / 4) * Math.PI * 2, r: 3.2 + i * 0.6 });
    }

    // ground pedestal (identifies the room)
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(2.4, 2.6, 0.4, 24),
      new THREE.MeshStandardMaterial({ color: 0x101a34, metalness: 0.7, roughness: 0.35 })
    );
    pedestal.position.set(this.center.x, this.center.y - 2.5, this.center.z);
    this.scene.add(pedestal);
  }

  _pushEO(kind, payload) {
    this.eoSeq++;
    this.bus.publish(TOPIC.EO, { kind, seq: this.eoSeq, payload });
  }

  isInRoom(playerPos) {
    const dx = playerPos.x - this.center.x, dz = playerPos.z - this.center.z;
    const dy = playerPos.y - (this.center.y - 2.5);
    return (dx * dx + dz * dz < 100) && (dy < 6 && dy > -1);
  }

  // Query the EvoMetaClaw fleet's average weights and synthesise a role vector
  currentRoleVector() {
    const avg = this.evo.summary().avg || { patrol: .2, seek: .2, hover: .2, sculpt: .2, social: .2 };
    const roles = {};
    for (const r of ROLES) {
      let sum = 0; for (const b of r.uses) sum += (avg[b] || 0);
      roles[r.key] = sum / r.uses.length;
    }
    // normalise
    const s = Object.values(roles).reduce((a, b) => a + b, 0) || 1;
    for (const k of Object.keys(roles)) roles[k] /= s;
    return roles;
  }

  // Synthesise the best-fit mission for the current fleet vector
  proposePlan() {
    const rv = this.currentRoleVector();
    let best = null, bestFit = -Infinity;
    for (const t of MISSION_TEMPLATES) {
      let fit = 0;
      for (const r of Object.keys(t.need)) fit -= Math.abs(rv[r] - t.need[r]);
      if (fit > bestFit) { bestFit = fit; best = t; }
    }
    const eoTail = this.bus.topic(TOPIC.EO).tail(24);
    const shardCount = eoTail.filter(e => e.payload.kind === 'shard').length;
    const scanCount = eoTail.filter(e => e.payload.kind === 'scan').length;
    return {
      id: 'plan' + Date.now(),
      mission: best.title,
      key: best.key,
      fit: bestFit,
      roles: rv,
      dataInputs: { shards: shardCount, scans: scanCount, eoWindow: eoTail.length },
      recommendedFleetGeneration: this.evo.telemetry.generations,
      composedAt: performance.now() / 1000
    };
  }

  commitPlan(plan) {
    this.plans.push(plan);
    this.bus.publish(TOPIC.MISSION_PLAN, plan);
    const reward = 25;
    this.arm.earn(reward, 30);
    this.chain.earn(reward);
    this.onEvent && this.onEvent('commit', plan);
    return { ok: true, reward };
  }

  update(dt, t) {
    if (this.globe) this.globe.rotation.y = t * 0.4;
    for (const s of this.sats) {
      s.phase += dt * 0.6;
      s.mesh.position.set(
        this.center.x + Math.cos(s.phase) * s.r,
        this.center.y + Math.sin(s.phase * 0.5) * 0.8,
        this.center.z + Math.sin(s.phase) * s.r
      );
    }
  }
}

export { ROLES, MISSION_TEMPLATES };
