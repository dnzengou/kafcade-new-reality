// physics.js — continuous momentum-preserving traversal state machine.
// States: GROUND AIR SWING ZIP WALLRUN DIVE LAND ROLL RECOVER.
// All anchor/zip/wall/floor validation runs against ColliderWorld (real
// geometry). Anti-tunneling sweep + sphere resolve. Five-probe grounding.

import * as THREE from 'three';
import { PHYS } from '../config.js';
import { clamp } from '../city/rng.js';

export const ST = Object.freeze({
  GROUND: 'GROUND', AIR: 'AIR', SWING: 'SWING', ZIP: 'ZIP',
  WALLRUN: 'WALLRUN', DIVE: 'DIVE', LAND: 'LAND', ROLL: 'ROLL', RECOVER: 'RECOVER'
});

const V = THREE.Vector3;
const _a = new V(), _b = new V(), _c = new V(), _d = new V();

export class Player {
  constructor(colliders, spawn) {
    this.colliders = colliders;
    this.spawn = { ...spawn };
    this.pos = new V(spawn.x, spawn.y + 0.1, spawn.z);   // feet
    this.vel = new V();
    this.state = ST.GROUND;
    this.stateT = 0;
    this.heading = 0;                                     // yaw of body
    this.grounded = true;
    this.groundY = spawn.y;
    this.rope = { active: false, anchor: new V(), len: 0, hand: 'right' };
    this.zip = { active: false, anchor: new V(), hand: 'left' };
    this.wall = { side: 0, nx: 0, nz: 0, timer: 0 };
    this.stats = { dist: 0, maxSpeed: 0, swings: 0, zips: 0, wallruns: 0 };
    this.gMult = 1;          // environment gravity (orbital / lunar)
    this.landK = 1;
    this.fallPeak = 0;
    this._aimCache = { t: -1, swing: null, zip: null };
    this.events = [];   // {type:'land'|'attach'|'detach'|'zip'|'walljump'|'heavy', ...}
  }

  headPos(out) { return (out || _a).set(this.pos.x, this.pos.y + PHYS.playerHeight * 0.85, this.pos.z); }
  get speed() { return this.vel.length(); }
  get hSpeed() { return Math.hypot(this.vel.x, this.vel.z); }

  respawn() {
    this.pos.set(this.spawn.x, this.spawn.y + 0.1, this.spawn.z);
    this.vel.set(0, 0, 0);
    this.rope.active = false; this.zip.active = false; this.wall.side = 0;
    this.state = ST.AIR; this.stateT = 0;
    this.events.push({ type: 'respawn' });
  }

  // ---------- aim validation (also drives HUD crosshair) ----------
  aim(ox, oy, oz, dx, dy, dz) {
    const hit = this.colliders.raycast(ox, oy, oz, dx, dy, dz, PHYS.webRange);
    if (!hit) return { swing: null, zip: null };
    const px = ox + dx * hit.t, py = oy + dy * hit.t, pz = oz + dz * hit.t;
    const anchor = new V(px, py, pz);
    const above = py > this.pos.y + PHYS.webMinAbove;
    return {
      swing: above ? { anchor, dist: hit.t, normal: hit } : null,
      zip: { anchor, dist: hit.t, normal: hit }
    };
  }

  trySwing(ox, oy, oz, dx, dy, dz) {
    const a = this.aim(ox, oy, oz, dx, dy, dz);
    if (!a.swing) return false;
    const r = this.rope;
    r.active = true;
    r.anchor.copy(a.swing.anchor);
    r.len = clamp(a.swing.dist, 5, PHYS.webRange);
    r.hand = r.hand === 'right' ? 'left' : 'right';
    this.zip.active = false;
    this._set(ST.SWING);
    this.stats.swings++;
    this.events.push({ type: 'attach', anchor: r.anchor, hand: r.hand });
    return true;
  }

  tryZip(ox, oy, oz, dx, dy, dz) {
    const a = this.aim(ox, oy, oz, dx, dy, dz);
    if (!a.zip) return false;
    this.zip.active = true;
    this.zip.anchor.copy(a.zip.anchor);
    this.zip.hand = this.zip.hand === 'right' ? 'left' : 'right';
    this.rope.active = false;
    this._set(ST.ZIP);
    this.stats.zips++;
    this.events.push({ type: 'zipattach', anchor: this.zip.anchor, hand: this.zip.hand });
    return true;
  }

  releaseWeb() {
    if (this.rope.active || this.zip.active) {
      this.rope.active = false; this.zip.active = false;
      this.events.push({ type: 'detach' });
      if (this.state === ST.SWING || this.state === ST.ZIP) this._set(ST.AIR);
    }
  }

  _set(s) { this.state = s; this.stateT = 0; this.landK = 0; }

  // ---------- main update ----------
  update(dt, ctl) {
    this.stateT += dt;
    const P = PHYS;
    const oldX = this.pos.x, oldY = this.pos.y, oldZ = this.pos.z;

    // wish direction in camera space (camYaw = camera yaw; W = camera forward)
    const sin = Math.sin(ctl.camYaw), cos = Math.cos(ctl.camYaw);
    const wishX = ctl.axis.x * cos + ctl.axis.z * sin;
    const wishZ = -ctl.axis.x * sin + ctl.axis.z * cos;

    const S = this.state;
    if (S === ST.GROUND) this._ground(dt, ctl, wishX, wishZ);
    else if (S === ST.AIR) this._air(dt, ctl, wishX, wishZ);
    else if (S === ST.DIVE) this._dive(dt, ctl, wishX, wishZ);
    else if (S === ST.SWING) this._swing(dt, ctl, wishX, wishZ);
    else if (S === ST.ZIP) this._zip(dt, ctl);
    else if (S === ST.WALLRUN) this._wallrun(dt, ctl, wishX, wishZ);
    else if (S === ST.LAND || S === ST.ROLL || S === ST.RECOVER) this._landing(dt, ctl, wishX, wishZ);

    // clamp speed
    const sp = this.vel.length();
    if (sp > P.maxSpeed) this.vel.multiplyScalar(P.maxSpeed / sp);

    // ---- integrate with anti-tunneling sweep ----
    let dx = this.vel.x * dt, dy = this.vel.y * dt, dz = this.vel.z * dt;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 1e-6) {
      const inv = 1 / dist;
      const hit = this.colliders.raycast(this.pos.x, this.pos.y + 0.5, this.pos.z, dx * inv, dy * inv, dz * inv, dist + 0.35);
      if (hit && hit.t < dist + 0.1) {
        // clamp to surface, slide along it
        const travel = Math.max(0, hit.t - 0.35);
        this.pos.x += dx * inv * travel; this.pos.y += dy * inv * travel; this.pos.z += dz * inv * travel;
        const vn = this.vel.x * hit.nx + this.vel.y * hit.ny + this.vel.z * hit.nz;
        if (vn < 0) { this.vel.x -= hit.nx * vn; this.vel.y -= hit.ny * vn; this.vel.z -= hit.nz * vn; }
        if (hit.ny > 0.6 && (this.state === ST.AIR || this.state === ST.DIVE)) this._touchdown();
      } else {
        this.pos.x += dx; this.pos.y += dy; this.pos.z += dz;
      }
    }

    // ---- sphere resolve safety net ----
    _b.set(this.pos.x, this.pos.y + 0.9, this.pos.z);
    const res = this.colliders.resolveSphere(_b, P.playerRadius + 0.35);
    if (res.collided) {
      const pushY = res.y - _b.y;
      this.pos.x += res.x - _b.x; this.pos.z += res.z - _b.z;
      this.pos.y += pushY;
      const nl = Math.hypot(res.nx, res.ny, res.nz) || 1;
      const vn = (this.vel.x * res.nx + this.vel.y * res.ny + this.vel.z * res.nz) / nl;
      if (vn < 0) { this.vel.x -= res.nx / nl * vn; this.vel.y -= res.ny / nl * vn; this.vel.z -= res.nz / nl * vn; }
      if (res.ground && (this.state === ST.AIR || this.state === ST.DIVE)) this._touchdown();
    }

    // ---- grounding (five probes) ----
    if (this.state === ST.GROUND || this.state === ST.LAND || this.state === ST.ROLL || this.state === ST.RECOVER) {
      const probe = this.colliders.probeGround(this.pos.x, this.pos.y + P.stepHeight, this.pos.z, 0.35, P.stepHeight + P.snapDist);
      if (probe.height > -100) {
        const target = probe.height;
        if (this.pos.y <= target + P.snapDist) {
          this.pos.y = target; this.groundY = target;
          if (this.vel.y < 0) this.vel.y = 0;
          this.grounded = true;
        } else {
          this.grounded = false;
          if (this.state === ST.GROUND) this._set(ST.AIR); // walked off ledge
        }
      } else {
        if (this.state === ST.GROUND) this._set(ST.AIR);
        this.grounded = false;
      }
    } else {
      // airborne: touchdown check via probes when falling
      if (this.vel.y <= 0 && this.state !== ST.SWING && this.state !== ST.ZIP) {
        const probe = this.colliders.probeGround(this.pos.x, this.pos.y + 0.4, this.pos.z, 0.35, 0.55);
        if (probe.height > -100 && this.pos.y <= probe.height + 0.12) {
          this.pos.y = probe.height;
          this._touchdown();
        }
      }
    }

    // swing rope constraint (post-integration)
    if (this.state === ST.SWING && this.rope.active) this._constrainRope(dt);

    // fell out of world — safety
    if (this.pos.y < -80) this.respawn();

    // heading follows horizontal velocity
    const hs = this.hSpeed;
    if (hs > 1.2) {
      const targetHeading = Math.atan2(this.vel.x, this.vel.z);
      let dh = targetHeading - this.heading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      this.heading += dh * Math.min(1, dt * 10);
    }

    this.stats.dist += Math.hypot(this.pos.x - oldX, this.pos.z - oldZ);
    this.stats.maxSpeed = Math.max(this.stats.maxSpeed, sp);
    this.landK = Math.min(1, this.landK + dt * 2.2);
  }

  // ---------- states ----------
  _ground(dt, ctl, wx, wz) {
    const P = PHYS;
    const max = ctl.diveHeld ? P.sprintSpeed : P.runSpeed;
    const has = (wx !== 0 || wz !== 0);
    if (has) {
      this.vel.x += wx * P.runAccel * dt;
      this.vel.z += wz * P.runAccel * dt;
      const hs = this.hSpeed;
      if (hs > max) { const k = max / hs; this.vel.x *= k; this.vel.z *= k; }
    } else {
      const f = Math.max(0, 1 - dt * 10);
      this.vel.x *= f; this.vel.z *= f;
    }
    if (ctl.jump) {
      this.vel.y = P.jumpVel;
      this.grounded = false;
      this._set(ST.AIR);
      this.events.push({ type: 'jump' });
      return;
    }
    if (ctl.swingHit) this._trySwingFromCtl(ctl);
    else if (ctl.zipHit) this._tryZipFromCtl(ctl);
  }

  _air(dt, ctl, wx, wz) {
    const P = PHYS;
    this.vel.y -= (P.gravity * this.gMult) * dt;
    if (this.vel.y < -P.terminalVel) this.vel.y = -P.terminalVel;
    this._airControl(dt, wx, wz, P.airAccel, P.runSpeed * 1.5);
    this._airCommon(dt, ctl, wx, wz);
  }

  _dive(dt, ctl, wx, wz) {
    const P = PHYS;
    this.vel.y -= (P.gravity * this.gMult) * P.diveGravMult * dt;
    if (this.vel.y < -P.terminalVel) this.vel.y = -P.terminalVel;
    this._airControl(dt, wx, wz, P.airAccel * 2.2, P.diveMaxSpeed);
    if (!ctl.diveHeld) { this._set(ST.AIR); return; }
    this._airCommon(dt, ctl, wx, wz, true);
  }

  _airControl(dt, wx, wz, accel, cap) {
    if (wx === 0 && wz === 0) return;
    this.vel.x += wx * accel * dt;
    this.vel.z += wz * accel * dt;
    const hs = this.hSpeed;
    if (hs > cap) {
      // don't kill swing momentum — only damp the excess softly
      const k = 1 - Math.min(1, dt * 0.8);
      const target = cap + (hs - cap) * k;
      this.vel.x *= target / hs; this.vel.z *= target / hs;
    }
  }

  _airCommon(dt, ctl, wx, wz, diving = false) {
    if (ctl.swingHit) this._trySwingFromCtl(ctl);
    else if (ctl.zipHit) this._tryZipFromCtl(ctl);
    else if (ctl.diveHeld && this.state === ST.AIR && !diving) this._set(ST.DIVE);
    else this._tryWallrun(ctl, wx, wz);
  }

  _swing(dt, ctl, wx, wz) {
    const P = PHYS;
    if (!this.rope.active || (!ctl.swingHeld && !ctl.toggleSwing)) { this.releaseWeb(); return; }
    if (ctl.swingHit && ctl.toggleSwing) { this.releaseWeb(); return; }
    this.vel.y -= (P.gravity * this.gMult) * dt;
    // pump: input adds tangential force along swing plane
    const fwd = ctl.axis.z < 0 ? 1 : (ctl.axis.z > 0 ? -1 : 0);
    if (fwd !== 0) {
      _c.subVectors(this.pos, this.rope.anchor).normalize();       // radial
      _d.crossVectors(_c, new V(0, 1, 0));
      if (_d.lengthSq() < 0.01) _d.set(1, 0, 0); else _d.normalize();
      // choose the tangential direction closest to velocity
      if (this.vel.dot(_d) < 0) _d.negate();
      this.vel.addScaledVector(_d, fwd * P.swingPump * dt);
    }
    // light air steering
    this._airControl(dt, wx, wz, P.airAccel * 0.5, P.maxSpeed);
    // drag
    this.vel.multiplyScalar(1 - P.swingDamping * dt);
    // rope shorten while holding W slightly (Spider-style pull-in)
    if (ctl.axis.z < 0 && this.rope.len > 7) this.rope.len -= dt * 3.2;
    if (ctl.jump) { // boost release
      const boost = 5.5;
      this.vel.y += boost;
      this.events.push({ type: 'jump' });
      this.releaseWeb();
      return;
    }
  }

  _constrainRope(dt) {
    const r = this.rope;
    _c.subVectors(this.pos, r.anchor);
    // measure from chest height
    _c.y -= 1.2;
    const d = _c.length();
    if (d > r.len) {
      _c.multiplyScalar(1 / d);
      // clamp position to rope sphere
      const excess = d - r.len;
      this.pos.addScaledVector(_c, -excess);
      // remove outward radial velocity
      const vr = this.vel.dot(_c);
      if (vr > 0) this.vel.addScaledVector(_c, -vr);
    }
  }

  _zip(dt, ctl) {
    const P = PHYS;
    if (!this.zip.active || !ctl.zipHeld) { this.releaseWeb(); return; }
    _c.subVectors(this.zip.anchor, this.pos);
    _c.y -= 1.2;
    const d = _c.length();
    if (d < 2.6) { // arrival
      const n = this.zip.normal;
      this.releaseWeb();
      if (n && n.ny > 0.6) { this.pos.y = this.zip.anchor.y; this._set(ST.GROUND); this.vel.set(0, 0, 0); }
      else { this.vel.y = Math.max(this.vel.y, 5.5); this._set(ST.AIR); }
      return;
    }
    _c.multiplyScalar(1 / d);
    const target = Math.min(P.zipSpeed, 14 + (P.zipSpeed - 14) * Math.min(1, this.stateT * 2));
    this.vel.addScaledVector(_c, P.zipAccel * dt);
    const sp = this.vel.length();
    if (sp > target) this.vel.multiplyScalar(target / sp);
    this.vel.y -= (P.gravity * this.gMult) * 0.15 * dt;
    if (ctl.jump) { this.vel.y += 6; this.releaseWeb(); }
  }

  _tryWallrun(ctl, wx, wz) {
    const P = PHYS;
    if (this.hSpeed < 6 || this.vel.y > 4 || this.state === ST.WALLRUN) return;
    const hx = this.pos.x, hy = this.pos.y + 1.1, hz = this.pos.z;
    // probe both sides relative to velocity
    const hs = this.hSpeed; const fx = this.vel.x / hs, fz = this.vel.z / hs;
    for (const side of [-1, 1]) {
      const rx = -fz * side, rz = fx * side;
      const hit = this.colliders.raycast(hx, hy, hz, rx, 0, rz, P.playerRadius + 0.55);
      if (hit && Math.abs(hit.ny) < 0.3) {
        const hasInput = (wx !== 0 || wz !== 0);
        if (!hasInput) continue;
        this.wall.side = side; this.wall.nx = hit.nx; this.wall.nz = hit.nz;
        this.wall.timer = P.wallRunTime;
        this._set(ST.WALLRUN);
        this.stats.wallruns++;
        this.events.push({ type: 'wallrun', side });
        return;
      }
    }
  }

  _wallrun(dt, ctl, wx, wz) {
    const P = PHYS;
    this.wall.timer -= dt;
    // verify wall still present
    const side = this.wall.side;
    const hs = Math.max(0.1, this.hSpeed);
    const fx = this.vel.x / hs, fz = this.vel.z / hs;
    const rx = -fz * side, rz = fx * side;
    const hit = this.colliders.raycast(this.pos.x, this.pos.y + 1.1, this.pos.z, rx, 0, rz, P.playerRadius + 0.9);
    const wallGone = !hit || Math.abs(hit.ny) > 0.3;
    if (wallGone || this.wall.timer <= 0 || hs < 4.5) { this._set(ST.AIR); return; }
    // stick to wall, reduced gravity, speed maintained along wall
    this.vel.y -= P.wallRunGrav * dt;
    this.vel.x -= rx * P.wallStickVel * dt * 10 * 0.2;
    this.vel.z -= rz * P.wallStickVel * dt * 10 * 0.2;
    const keep = Math.max(hs, P.runSpeed * 0.95);
    const alongX = -rz * side, alongZ = rx * side; // tangent away from wall normal
    const dot = this.vel.x * alongX + this.vel.z * alongZ;
    const sgn = dot >= 0 ? 1 : -1;
    this.vel.x = alongX * keep * sgn + (-rx * 0.5);
    this.vel.z = alongZ * keep * sgn + (-rz * 0.5);
    if (ctl.jump) { // wall jump
      this.vel.x += -rx * 8.5; this.vel.z += -rz * 8.5;
      this.vel.y = P.jumpVel * 0.92;
      this.events.push({ type: 'walljump' });
      this._set(ST.AIR);
      return;
    }
    if (ctl.swingHit) { this._trySwingFromCtl(ctl); return; }
    if (ctl.zipHit) { this._tryZipFromCtl(ctl); return; }
  }

  _landing(dt, ctl, wx, wz) {
    const P = PHYS;
    const dur = this.state === ST.LAND ? 0.22 : this.state === ST.ROLL ? 0.55 : 1.1;
    if (this.state === ST.ROLL) {
      // keep momentum with friction
      const f = Math.max(0, 1 - dt * 3.2);
      this.vel.x *= f; this.vel.z *= f;
    } else {
      const f = Math.max(0, 1 - dt * 8);
      this.vel.x *= f; this.vel.z *= f;
    }
    if (this.state !== ST.RECOVER && ctl.jump && this.stateT > 0.08) {
      this.vel.y = P.jumpVel; this._set(ST.AIR);
      this.events.push({ type: 'jump' });
      return;
    }
    if (this.stateT >= dur) this._set(ST.GROUND);
  }

  _touchdown() {
    const impact = -this.vel.y;
    this.vel.y = 0;
    if (impact < PHYS.landRoll) { this._set(ST.LAND); this.events.push({ type: 'land', impact }); }
    else if (impact < PHYS.landHeavy) {
      this._set(ST.ROLL);
      this.vel.x *= 0.62; this.vel.z *= 0.62;
      this.events.push({ type: 'roll', impact });
    } else {
      this._set(ST.RECOVER);
      this.vel.x *= 0.15; this.vel.z *= 0.15;
      this.events.push({ type: 'heavy', impact });
    }
  }

  _trySwingFromCtl(ctl) {
    const h = this.headPos();
    this.trySwing(h.x, h.y, h.z, ctl.camDir.x, ctl.camDir.y, ctl.camDir.z);
  }
  _tryZipFromCtl(ctl) {
    const h = this.headPos();
    this.tryZip(h.x, h.y, h.z, ctl.camDir.x, ctl.camDir.y, ctl.camDir.z);
  }
}
