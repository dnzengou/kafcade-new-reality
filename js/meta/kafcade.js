// kafcade.js — world-hierarchy registry (COLONY ▸ SECTOR ▸ ZONE ▸ ENTITY).
// Single source of truth for spatial indexing and persistent world state.
// Enables sharding (each sector = potential shard) and clean seamless clones.

import { CITY } from '../config.js';

const SNAP_KEY = 'kafcade.world.v1';
const SECTORS_PER_AXIS = 8;                 // 8x8 = 64 sectors covering the 24x24 city
const SECTOR_SPAN = CITY.blocks * CITY.pitch / SECTORS_PER_AXIS;
const HALF = (CITY.blocks * CITY.pitch) / 2;

export const ENTITY = Object.freeze({
  SHARD: 'shard', POD: 'pod', MONUMENT: 'monument',
  AGENT: 'agent', LAND: 'land', BEACON: 'beacon', PLAYER: 'player'
});

function sectorId(x, z) {
  const sx = Math.floor((x + HALF) / SECTOR_SPAN);
  const sz = Math.floor((z + HALF) / SECTOR_SPAN);
  const cx = Math.max(0, Math.min(SECTORS_PER_AXIS - 1, sx));
  const cz = Math.max(0, Math.min(SECTORS_PER_AXIS - 1, sz));
  return cx * SECTORS_PER_AXIS + cz;
}
function zoneId(x, z) {
  // finer 24x24 grid → zone parcels align with city blocks for land tenure
  const zx = Math.floor((x + HALF) / CITY.pitch);
  const zz = Math.floor((z + HALF) / CITY.pitch);
  const cx = Math.max(0, Math.min(CITY.blocks - 1, zx));
  const cz = Math.max(0, Math.min(CITY.blocks - 1, zz));
  return cx * CITY.blocks + cz;
}

export class KafCade {
  constructor() {
    this.entities = new Map();               // id → entity
    this.bySector = new Map();               // sectorId → Set(entityId)
    this.byZone = new Map();                 // zoneId → Set(entityId)
    this.byKind = new Map();                 // kind → Set(entityId)
    this.subs = new Map();                   // event → Set(fn)
    this._nextId = 1;
    this._restore();
  }

  static sectorOf(x, z) { return sectorId(x, z); }
  static zoneOf(x, z) { return zoneId(x, z); }
  static get SECTOR_SPAN() { return SECTOR_SPAN; }
  static get SECTORS_PER_AXIS() { return SECTORS_PER_AXIS; }
  static zoneCenter(zId) {
    const cx = Math.floor(zId / CITY.blocks), cz = zId % CITY.blocks;
    return {
      x: (cx + 0.5) * CITY.pitch - HALF,
      z: (cz + 0.5) * CITY.pitch - HALF,
      w: CITY.pitch, d: CITY.pitch
    };
  }

  on(event, fn) {
    if (!this.subs.has(event)) this.subs.set(event, new Set());
    this.subs.get(event).add(fn);
    return () => this.subs.get(event).delete(fn);
  }
  _emit(event, payload) {
    const s = this.subs.get(event); if (!s) return;
    for (const fn of s) { try { fn(payload); } catch (e) { console.warn('[kafcade sub]', e); } }
  }

  register(entity) {
    const id = entity.id || ('e' + (this._nextId++));
    entity.id = id;
    entity.sector = sectorId(entity.x, entity.z);
    entity.zone = zoneId(entity.x, entity.z);
    this.entities.set(id, entity);
    this._indexAdd(this.bySector, entity.sector, id);
    this._indexAdd(this.byZone, entity.zone, id);
    this._indexAdd(this.byKind, entity.kind, id);
    this._emit('entity:added', entity);
    return entity;
  }

  update(id, patch) {
    const e = this.entities.get(id); if (!e) return null;
    const oldSector = e.sector, oldZone = e.zone;
    Object.assign(e, patch);
    if (patch.x != null || patch.z != null) {
      const ns = sectorId(e.x, e.z), nz = zoneId(e.x, e.z);
      if (ns !== oldSector) {
        this.bySector.get(oldSector)?.delete(id);
        this._indexAdd(this.bySector, ns, id);
        e.sector = ns;
      }
      if (nz !== oldZone) {
        this.byZone.get(oldZone)?.delete(id);
        this._indexAdd(this.byZone, nz, id);
        e.zone = nz;
      }
    }
    this._emit('entity:updated', e);
    return e;
  }

  remove(id) {
    const e = this.entities.get(id); if (!e) return;
    this.bySector.get(e.sector)?.delete(id);
    this.byZone.get(e.zone)?.delete(id);
    this.byKind.get(e.kind)?.delete(id);
    this.entities.delete(id);
    this._emit('entity:removed', e);
  }

  _indexAdd(map, key, id) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(id);
  }

  query({ sector, zone, kind } = {}) {
    let ids = null;
    const intersect = (s) => { ids = ids ? new Set([...ids].filter(x => s.has(x))) : new Set(s); };
    if (sector != null && this.bySector.has(sector)) intersect(this.bySector.get(sector));
    if (zone != null && this.byZone.has(zone)) intersect(this.byZone.get(zone));
    if (kind != null && this.byKind.has(kind)) intersect(this.byKind.get(kind));
    if (!ids) ids = new Set(this.entities.keys());
    return [...ids].map(id => this.entities.get(id)).filter(Boolean);
  }

  sectorSummary() {
    const out = [];
    for (let s = 0; s < SECTORS_PER_AXIS * SECTORS_PER_AXIS; s++) {
      const set = this.bySector.get(s);
      out.push({ id: s, count: set ? set.size : 0 });
    }
    return out;
  }

  // ---- persistence: only durable entities (land claims, beacons); transient
  // (shard/pod/monument) come from world seed each boot.
  snapshot() {
    const durable = [...this.entities.values()].filter(e => e.durable);
    return { v: 1, seed: CITY.seed, entities: durable };
  }
  _restore() {
    try {
      const raw = localStorage.getItem(SNAP_KEY); if (!raw) return;
      const snap = JSON.parse(raw); if (snap.seed !== CITY.seed) return;
      for (const e of (snap.entities || [])) this.register(e);
    } catch (_) { /* fresh world */ }
  }
  save() {
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(this.snapshot())); } catch (_) { /* non-fatal */ }
  }
}
