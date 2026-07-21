// camera.js — damped cinematic third-person camera.
// Spring-damped follow, velocity look-ahead, speed FOV kick, swing lag,
// dive pitch, wall-run roll, trauma shake (toggleable), geometry obstruction.

import * as THREE from 'three';
import { clamp, lerp } from './city/rng.js';
import { ST } from './player/physics.js';

const V = THREE.Vector3;
const _desired = new V(), _look = new V(), _head = new V(), _fwd = new V();

export class Camera {
  constructor(colliders, settings) {
    this.colliders = colliders;
    this.settings = settings;
    this.cam = new THREE.PerspectiveCamera(settings.fov, 1, 0.1, 4200);
    this.yaw = Math.PI;         // face -z initially... corrected on spawn
    this.pitch = -0.12;
    this.dist = 5.4;
    this.trauma = 0;
    this.roll = 0;
    this.fovKick = 0;
    this.shakeT = 0;
    this.pos = new V();
    this.initialized = false;
  }

  addTrauma(v) { this.trauma = Math.min(1, this.trauma + v); }

  onMouse(dx, dy) {
    const s = this.settings;
    const k = 0.0021 * s.sens;
    this.yaw -= dx * k;
    this.pitch += dy * k * (s.invertY ? -1 : 1); // mouse up → look up
    this.pitch = clamp(this.pitch, -1.35, 1.35);
  }

  forward(out) {
    // view direction (opposite of the camera offset basis)
    out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
    return out;
  }

  update(dt, player) {
    const s = this.settings;
    // desired offset depends on state
    let wantDist = 5.4, height = 2.0, side = 0.55, lag = 9;
    if (player.state === ST.SWING) { wantDist = 7.2; lag = 5.5; height = 1.6; }
    else if (player.state === ST.DIVE) { wantDist = 6.4; lag = 6; height = 1.2; }
    else if (player.state === ST.ZIP) { wantDist = 4.6; lag = 11; }
    else if (player.state === ST.WALLRUN) { wantDist = 4.9; lag = 8; }
    else if (player.state === ST.RECOVER) { wantDist = 4.2; height = 1.4; }
    this.dist = THREE.MathUtils.damp(this.dist, wantDist, 4, dt);

    player.headPos(_head);
    // camera basis
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    _fwd.set(sy * cp, sp, cy * cp); // backward direction from look target

    _desired.copy(_head);
    _desired.addScaledVector(_fwd, this.dist);
    _desired.x += cy * side; _desired.z += -sy * side;
    _desired.y += height - 1.5;

    // obstruction: ray from head to desired — real geometry
    const dx = _desired.x - _head.x, dy = _desired.y - _head.y, dz = _desired.z - _head.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const hit = this.colliders.raycast(_head.x, _head.y, _head.z, dx / len, dy / len, dz / len, len + 0.3);
    if (hit) {
      const t = Math.max(0.25, hit.t - 0.35) / len;
      _desired.set(_head.x + dx * t, _head.y + dy * t, _head.z + dz * t);
    }

    if (!this.initialized) { this.pos.copy(_desired); this.initialized = true; }
    const l = s.motion ? lag : lag * 2.2;
    this.pos.x = THREE.MathUtils.damp(this.pos.x, _desired.x, l, dt);
    this.pos.y = THREE.MathUtils.damp(this.pos.y, _desired.y, l, dt);
    this.pos.z = THREE.MathUtils.damp(this.pos.z, _desired.z, l, dt);

    // look-at with velocity lead
    _look.copy(_head);
    if (s.motion) _look.addScaledVector(player.vel, 0.06);
    _look.y += 0.2;

    // roll: wallrun tilt + swing sway
    let wantRoll = 0;
    if (player.state === ST.WALLRUN) wantRoll = -player.wall.side * 0.13;
    else if (player.state === ST.SWING) wantRoll = clamp(-player.vel.x * 0.002, -0.06, 0.06);
    if (!s.motion) wantRoll = 0;
    this.roll = THREE.MathUtils.damp(this.roll, wantRoll, 6, dt);

    // trauma shake
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    this.shakeT += dt * 30;
    let shX = 0, shY = 0;
    if (s.shake && this.trauma > 0) {
      const a = this.trauma * this.trauma;
      shX = Math.sin(this.shakeT * 1.3) * a * 0.22;
      shY = Math.cos(this.shakeT * 1.7) * a * 0.18;
    }

    this.cam.position.set(this.pos.x + shX, this.pos.y + shY, this.pos.z);
    this.cam.up.set(Math.sin(this.roll), Math.cos(this.roll), 0);
    this.cam.lookAt(_look);

    // FOV kick
    const speed = player.speed;
    const wantKick = s.motion ? clamp((speed - 14) / 46, 0, 1) * 13 : 0;
    this.fovKick = THREE.MathUtils.damp(this.fovKick, wantKick, 4, dt);
    const fov = s.fov + this.fovKick;
    if (Math.abs(this.cam.fov - fov) > 0.05) { this.cam.fov = fov; this.cam.updateProjectionMatrix(); }
  }

  // aim direction for webs: from camera through crosshair
  aimDir(out) {
    this.cam.getWorldDirection(out);
    return out;
  }

  get camYaw() { return this.yaw; } // movement basis: W = camera forward
}
