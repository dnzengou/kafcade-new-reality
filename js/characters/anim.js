// anim.js — procedural pose library + crossfade blender.
// Every state produces a full-body target pose each frame; the blender
// critically-damps each joint toward it, giving smooth crossfades between
// run / jump / swing / wallrun / dive / land / roll / recover / idle.

import * as THREE from 'three';
import { clamp, lerp } from '../city/rng.js';

const D = Math.PI / 180;
const JOINTS = [
  'root', 'spine', 'chest', 'neck', 'head',
  'shoulderL', 'upperArmL', 'forearmL', 'handL',
  'shoulderR', 'upperArmR', 'forearmR', 'handR',
  'hipL', 'thighL', 'shinL', 'footL',
  'hipR', 'thighR', 'shinR', 'footR'
];

export class Animator {
  constructor(rig) {
    this.rig = rig;
    this.cur = {}; this.tgt = {};
    for (const j of JOINTS) { this.cur[j] = new THREE.Euler(); this.tgt[j] = new THREE.Euler(); }
    this.state = 'idle';
    this.blend = 14;          // damping lambda (crossfade speed)
    this.time = 0;
    this.runPhase = 0;
    this.rootBob = 0;
  }

  setState(s, blendTime = 0.18) {
    if (this.state !== s) {
      this.state = s;
      this.blend = 3.2 / Math.max(0.05, blendTime);
    }
  }

  // ctx: {speed01, vy, heading, swing:{active,hand,elev,side}, wallSide, grounded, t}
  update(dt, ctx) {
    this.time += dt;
    const T = this.tgt;
    for (const j of JOINTS) T[j].set(0, 0, 0);
    this.rootBob = 0;

    const fn = this['pose_' + this.state] || this.pose_idle;
    fn.call(this, ctx, dt);

    // crossfade: damp every joint toward target
    const lam = this.blend;
    for (const j of JOINTS) {
      const c = this.cur[j], t = T[j], r = this.rig.joints[j];
      c.x = THREE.MathUtils.damp(c.x, t.x, lam, dt);
      c.y = THREE.MathUtils.damp(c.y, t.y, lam, dt);
      c.z = THREE.MathUtils.damp(c.z, t.z, lam, dt);
      r.rotation.copy(c);
    }
    this.rig.joints.root.position.y = 0.98 + this.rootBob;
  }

  // ---------- poses ----------
  pose_idle(ctx) {
    const t = this.time, T = this.tgt;
    T.chest.x = 3 * D + Math.sin(t * 1.6) * 2 * D;
    T.head.y = Math.sin(t * 0.4) * 8 * D;
    T.upperArmL.z = 8 * D; T.upperArmR.z = -8 * D;
    T.forearmL.x = -10 * D; T.forearmR.x = -10 * D;
    T.spine.y = Math.sin(t * 0.55) * 3 * D;
    this.rootBob = Math.sin(t * 1.6) * 0.012;
  }

  pose_menu(ctx) {
    const t = this.time, T = this.tgt;
    this.pose_idle(ctx);
    T.chest.x = -4 * D;
    T.head.x = -6 * D;
    T.upperArmR.x = -20 * D; T.forearmR.x = -35 * D; // hand near chest, heroic
    T.thighL.x = -6 * D; T.thighR.x = 4 * D;
    this.rootBob = Math.sin(t * 1.2) * 0.01;
  }

  pose_run(ctx, dt) {
    const T = this.tgt, s = ctx.speed01;
    this.runPhase += dt * (6 + s * 8);
    const p = this.runPhase, A = (25 + 45 * s) * D;
    T.thighL.x = Math.sin(p) * A;
    T.thighR.x = Math.sin(p + Math.PI) * A;
    T.shinL.x = Math.max(0, Math.sin(p - 1.2)) * 70 * D;
    T.shinR.x = Math.max(0, Math.sin(p + Math.PI - 1.2)) * 70 * D;
    T.footL.x = -T.thighL.x * 0.4 - 8 * D;
    T.footR.x = -T.thighR.x * 0.4 - 8 * D;
    T.upperArmL.x = Math.sin(p + Math.PI) * A * 0.75;
    T.upperArmR.x = Math.sin(p) * A * 0.75;
    T.forearmL.x = -30 * D - Math.max(0, Math.sin(p + Math.PI)) * 30 * D;
    T.forearmR.x = -30 * D - Math.max(0, Math.sin(p)) * 30 * D;
    T.chest.x = (8 + 14 * s) * D;
    T.chest.y = Math.sin(p) * 5 * D;
    T.head.x = -6 * D;
    T.spine.z = Math.sin(p) * 3 * D;
    this.rootBob = Math.abs(Math.sin(p)) * 0.05 * (0.4 + s);
  }

  pose_jump(ctx) {
    const T = this.tgt;
    T.thighL.x = -50 * D; T.shinL.x = 70 * D;
    T.thighR.x = -25 * D; T.shinR.x = 50 * D;
    T.upperArmL.x = -60 * D; T.upperArmR.x = -50 * D;
    T.upperArmL.z = 15 * D; T.upperArmR.z = -15 * D;
    T.chest.x = 12 * D;
  }

  pose_air(ctx) {
    const T = this.tgt, vy = clamp(ctx.vy / 20, -1, 1);
    T.thighL.x = -20 * D + vy * 10 * D; T.shinL.x = 35 * D;
    T.thighR.x = -8 * D - vy * 8 * D; T.shinR.x = 25 * D;
    T.upperArmL.z = 55 * D; T.upperArmR.z = -55 * D;
    T.upperArmL.x = -20 * D; T.upperArmR.x = -20 * D;
    T.forearmL.x = -15 * D; T.forearmR.x = -15 * D;
    T.chest.x = 6 * D - vy * 8 * D;
    T.head.x = -8 * D;
  }

  pose_dive(ctx) {
    const T = this.tgt;
    T.upperArmL.x = 150 * D; T.upperArmR.x = 150 * D; // arms swept back
    T.upperArmL.z = 10 * D; T.upperArmR.z = -10 * D;
    T.forearmL.x = -8 * D; T.forearmR.x = -8 * D;
    T.thighL.x = 6 * D; T.thighR.x = -4 * D;
    T.shinL.x = 8 * D; T.shinR.x = 8 * D;
    T.chest.x = 4 * D; T.head.x = -14 * D;
    T.spine.x = -4 * D;
  }

  pose_swing(ctx) {
    const T = this.tgt, sw = ctx.swing;
    const elev = clamp(sw.elev ?? 0.8, -0.4, 1.4);      // anchor elevation angle
    const reach = 120 * D + elev * 40 * D;
    if (sw.hand === 'right') {
      T.upperArmR.x = -reach; T.upperArmR.z = -12 * D;
      T.forearmR.x = -8 * D;
      T.upperArmL.x = 40 * D; T.upperArmL.z = 25 * D;
      T.chest.y = -10 * D;
    } else {
      T.upperArmL.x = -reach; T.upperArmL.z = 12 * D;
      T.forearmL.x = -8 * D;
      T.upperArmR.x = 40 * D; T.upperArmR.z = -25 * D;
      T.chest.y = 10 * D;
    }
    T.thighL.x = -35 * D; T.shinL.x = 55 * D;
    T.thighR.x = -18 * D; T.shinR.x = 40 * D;
    T.chest.x = 10 * D; T.head.x = -18 * D;
  }

  pose_zip(ctx) {
    const T = this.tgt, sw = ctx.swing;
    if (sw.hand === 'right') { T.upperArmR.x = -95 * D; T.upperArmR.z = -6 * D; }
    else { T.upperArmL.x = -95 * D; T.upperArmL.z = 6 * D; }
    const other = sw.hand === 'right' ? 'L' : 'R';
    T['upperArm' + other].x = -70 * D;
    T.thighL.x = -25 * D; T.shinL.x = 30 * D;
    T.thighR.x = -15 * D; T.shinR.x = 25 * D;
    T.chest.x = 6 * D; T.head.x = -10 * D;
  }

  pose_wallrun(ctx) {
    const T = this.tgt, side = ctx.wallSide; // -1 wall on left, +1 right
    this.runPhase += 0.16;
    const p = this.runPhase, A = 40 * D;
    T.thighL.x = Math.sin(p) * A; T.thighR.x = Math.sin(p + Math.PI) * A;
    T.shinL.x = Math.max(0, Math.sin(p - 1.2)) * 60 * D;
    T.shinR.x = Math.max(0, Math.sin(p + Math.PI - 1.2)) * 60 * D;
    T.root.z = -side * 18 * D;
    T.chest.z = -side * 12 * D;
    T.head.z = side * 14 * D;
    if (side < 0) { T.upperArmL.x = -80 * D; T.upperArmL.z = 30 * D; }
    else { T.upperArmR.x = -80 * D; T.upperArmR.z = -30 * D; }
    T.spine.y = side * 10 * D;
  }

  pose_land(ctx) {
    const T = this.tgt, k = ctx.landK ?? 0; // 0..1 recovery progress
    const c = (1 - k);
    T.thighL.x = -80 * D * c; T.shinL.x = 100 * D * c;
    T.thighR.x = -60 * D * c; T.shinR.x = 80 * D * c;
    T.chest.x = 30 * D * c; T.head.x = -20 * D * c;
    T.upperArmL.z = 30 * D * c; T.upperArmR.z = -30 * D * c;
    this.rootBob = -0.34 * c;
  }

  pose_roll(ctx) {
    const T = this.tgt;
    T.thighL.x = -100 * D; T.shinL.x = 120 * D;
    T.thighR.x = -90 * D; T.shinR.x = 110 * D;
    T.upperArmL.x = -60 * D; T.upperArmR.x = -60 * D;
    T.forearmL.x = -80 * D; T.forearmR.x = -80 * D;
    T.chest.x = 40 * D; T.head.x = 30 * D;
  }

  pose_recover(ctx) {
    const T = this.tgt, k = ctx.landK ?? 0, c = 1 - k;
    T.thighL.x = -90 * D * c; T.shinL.x = 110 * D * c;
    T.thighR.x = -20 * D * c; T.shinR.x = 90 * D * c; // one knee down
    T.chest.x = 45 * D * c; T.head.x = 20 * D * c;
    T.upperArmL.x = 20 * D * c; T.upperArmR.x = -30 * D * c;
    this.rootBob = -0.42 * c;
  }
}
