// land.js — Virtual Land Tenure & Governance.
//
// Zones align with CITY blocks (24×24 = 576 parcels). Player can:
//   1. Walk into an unclaimed zone → prompt shows CLAIM cost.
//   2. Claim spends KAFC credits → Chain mints ERC-721 (LAND:{zoneId}).
//   3. Owned zones display a holographic pillar in their center; owner colour.
//   4. Governance: hold an owner to open a light propose/vote surface.
//
// Uses:  KafCade (spatial registry)  ·  Chain (mint + settle)  ·  KafCa (audit).

import * as THREE from 'three';
import { KafCade, ENTITY } from './kafcade.js';
import { TokenId } from './chain.js';
import { TOPIC } from './kafca.js';

const BASE_COST = 60;   // KAFC — cheap so onboarding user can claim right away
const OWNER_HUE_SEED = 0x9a1e2f;

function hueFor(addr) {
  let h = 0; for (let i = 0; i < addr.length; i++) h = (h * 31 + addr.charCodeAt(i)) >>> 0;
  return (h ^ OWNER_HUE_SEED) % 360;
}

export class LandTenure {
  constructor(scene, layout, cade, chain, bus, arm) {
    this.scene = scene;
    this.layout = layout;
    this.cade = cade;
    this.chain = chain;
    this.bus = bus;
    this.arm = arm;
    this.markers = new Map();   // zoneId → { mesh, colHex, ownerAddr }
    this.claims = this._loadClaims();
    this.onEvent = null;

    this._materialize();
  }

  _loadClaims() {
    // rehydrate from chain (LocalAdapter persists via localStorage)
    const tokens = this.chain.tokensOf();
    const map = {};
    for (const t of tokens) {
      if (t.id.startsWith('LAND:')) {
        const zoneId = parseInt(t.id.slice(5), 10);
        map[zoneId] = { owner: t.owner, meta: t.meta };
      }
    }
    return map;
  }

  _materialize() {
    for (const [zoneStr, claim] of Object.entries(this.claims)) {
      const zoneId = parseInt(zoneStr, 10);
      this._placeMarker(zoneId, claim.owner);
    }
  }

  _placeMarker(zoneId, owner) {
    if (this.markers.has(zoneId)) return;
    const z = KafCade.zoneCenter(zoneId);
    const hue = hueFor(owner);
    const col = new THREE.Color().setHSL(hue / 360, 0.65, 0.6);
    const geo = new THREE.CylinderGeometry(0.7, 1.1, 8, 6, 1, true);
    geo.translate(0, 4, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: 0.32,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(z.x, 0.1, z.z);
    this.scene.add(m);
    this.markers.set(zoneId, { mesh: m, colHex: col.getHex(), ownerAddr: owner });
    this.cade.register({ kind: ENTITY.LAND, x: z.x, z: z.z, y: 0.1, zoneId, owner, durable: true });
  }

  cost(zoneId) {
    // downtown blocks cost more (proximity to core boosts price)
    const z = KafCade.zoneCenter(zoneId);
    const dx = z.x, dz = z.z;
    const dist = Math.hypot(dx, dz);
    const prox = Math.max(0, 1 - dist / 600);
    return Math.round(BASE_COST + prox * 180);
  }

  currentZoneOf(pos) {
    // ignore extremely high altitudes (skywalks don't claim land)
    if (pos.y > 30) return null;
    return KafCade.zoneOf(pos.x, pos.z);
  }

  status(pos) {
    const zoneId = this.currentZoneOf(pos);
    if (zoneId == null) return null;
    const claim = this.claims[zoneId] || null;
    return {
      zoneId,
      cost: this.cost(zoneId),
      claim,
      mine: claim && claim.owner === this.chain.address()
    };
  }

  // Player action — hooked to a menu button. Deducts KAFC (via ARM+Chain),
  // mints LAND NFT, drops a marker, publishes to KafCa.
  claim(pos) {
    const s = this.status(pos);
    if (!s) return { ok: false, msg: 'NO ZONE' };
    if (s.claim) return { ok: false, msg: s.mine ? 'ALREADY YOURS' : 'ALREADY CLAIMED' };
    if (this.arm.profile.credits < s.cost) return { ok: false, msg: 'INSUFFICIENT CREDITS' };
    this.arm.profile.credits -= s.cost;
    this.arm.save();
    // reflect burn on-chain via transfer to burn address (adapter validates balance)
    this.chain.pay('0x000000BURN', s.cost);
    const meta = { zoneId: s.zoneId, claimedAt: Date.now(), price: s.cost };
    const r = this.chain.ownAsset(TokenId.land(s.zoneId), meta);
    if (!r.ok) return { ok: false, msg: r.err || 'MINT FAILED' };
    this.claims[s.zoneId] = { owner: this.chain.address(), meta };
    this._placeMarker(s.zoneId, this.chain.address());
    this.bus && this.bus.publish(TOPIC.LAND, { kind: 'claim', zoneId: s.zoneId, owner: this.chain.address(), price: s.cost });
    this.onEvent && this.onEvent('claim', s.zoneId);
    return { ok: true, zoneId: s.zoneId };
  }

  // Governance stub: token-weighted proposal (owners of parcels vote)
  propose(text) {
    const p = { id: 'p' + Date.now(), text, votes: {}, at: Date.now() };
    this._proposals = this._proposals || [];
    this._proposals.push(p);
    this.bus && this.bus.publish(TOPIC.LAND, { kind: 'propose', id: p.id, text });
    return p;
  }
  vote(pid, yes) {
    const p = (this._proposals || []).find(x => x.id === pid);
    if (!p) return false;
    const owned = this.chain.tokensOf().filter(t => t.id.startsWith('LAND:')).length;
    if (owned < 1) return false;
    p.votes[this.chain.address()] = { yes: !!yes, weight: owned };
    this.bus && this.bus.publish(TOPIC.LAND, { kind: 'vote', id: pid, yes: !!yes, weight: owned });
    return true;
  }
  proposals() { return (this._proposals || []).slice(-8); }

  update(dt, t) {
    for (const { mesh } of this.markers.values()) {
      mesh.rotation.y = t * 0.7;
      mesh.material.opacity = 0.28 + Math.sin(t * 1.6 + mesh.position.x * 0.01) * 0.08;
    }
  }
}
