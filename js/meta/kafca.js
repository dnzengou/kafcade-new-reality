// kafca.js — real-time streaming pipeline (E + Im + Bl).
//   Evaluate  — run reducer/metric over a topic window
//   Improve   — replay a topic through a policy to fire improvement events
//   Blueprint — serialize a topic's tail for audit / persistence / cross-shard
// Ring-buffered per topic (backpressure = drop-oldest). Zero external deps.

const DEFAULT_CAP = 512;

class Topic {
  constructor(name, cap) {
    this.name = name;
    this.cap = cap;
    this.buf = new Array(cap);
    this.head = 0;
    this.size = 0;
    this.seq = 0;
    this.subs = new Set();          // fn(event)
    this.evaluator = null;          // fn(window) → metric
  }
  publish(payload) {
    const evt = { seq: ++this.seq, t: performance.now() / 1000, payload };
    this.buf[this.head] = evt;
    this.head = (this.head + 1) % this.cap;
    this.size = Math.min(this.size + 1, this.cap);
    for (const fn of this.subs) { try { fn(evt); } catch (e) { console.warn('[kafca sub]', e); } }
    return evt.seq;
  }
  window(n = this.size) {
    const out = [];
    const take = Math.min(n, this.size);
    for (let i = 0; i < take; i++) {
      const idx = (this.head - take + i + this.cap) % this.cap;
      out.push(this.buf[idx]);
    }
    return out;
  }
  tail(n) { return this.window(n); }
}

export class KafCa {
  constructor() {
    this.topics = new Map();
  }
  topic(name, opts = {}) {
    if (!this.topics.has(name)) {
      const t = new Topic(name, opts.cap || DEFAULT_CAP);
      if (opts.evaluator) t.evaluator = opts.evaluator;
      this.topics.set(name, t);
    }
    return this.topics.get(name);
  }
  publish(name, payload) { return this.topic(name).publish(payload); }
  subscribe(name, fn) {
    const t = this.topic(name);
    t.subs.add(fn);
    return () => t.subs.delete(fn);
  }
  // Evaluate — run the topic's evaluator (or an ad-hoc reducer) over recent window
  evaluate(name, reducer, windowN) {
    const t = this.topic(name);
    const evts = t.window(windowN);
    const fn = reducer || t.evaluator;
    if (!fn) return null;
    return fn(evts);
  }
  // Improve — replay window through a policy fn; policy may publish to same/other topic
  improve(name, policy, windowN) {
    const t = this.topic(name);
    const evts = t.window(windowN);
    let count = 0;
    for (const evt of evts) {
      const patch = policy(evt);
      if (patch) { this.publish(patch.topic || name, patch.payload); count++; }
    }
    return count;
  }
  // Blueprint — serialize a topic for durable persistence / cross-shard handoff
  blueprint(name, windowN) {
    const t = this.topic(name);
    return {
      name, cap: t.cap, seq: t.seq,
      events: t.window(windowN).map(e => ({ seq: e.seq, t: e.t, payload: e.payload }))
    };
  }
  restore(name, blueprint) {
    const t = this.topic(name, { cap: blueprint.cap });
    for (const e of blueprint.events) {
      t.buf[t.head] = { ...e };
      t.head = (t.head + 1) % t.cap;
      t.size = Math.min(t.size + 1, t.cap);
    }
    t.seq = Math.max(t.seq, blueprint.seq);
    return t;
  }
}

// Canonical topic names used across the metaverse
export const TOPIC = Object.freeze({
  TRAJECTORY: 'trajectory',       // player + agent position samples
  MISSION: 'event.mission',
  SHARD: 'event.shard',
  POD: 'event.pod',
  SCAN: 'event.scan',
  EO: 'eo.stream',                // simulated Earth Observation feed (geospatial)
  EVOLVE: 'agent.evolve',         // SkillOpt weight updates
  LAND: 'event.land',             // claim/govern events
  MISSION_PLAN: 'mission.plan'    // mission-control synthesised plans
});
