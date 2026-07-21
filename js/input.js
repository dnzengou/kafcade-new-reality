// input.js — keyboard/mouse with pointer-lock (graceful drag fallback),
// per-frame edge detection, and synthetic injection hooks for automated tests.

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressed = new Set();     // edge-triggered, consumed per frame
    this.mouseDX = 0; this.mouseDY = 0;
    this.buttons = 0;             // bitmask: 1=LMB 2=RMB
    this.btnPressed = new Set();
    this.pointerLocked = false;
    this.lockFailed = false;
    this.enabled = false;         // gated by phase machine
    this._dragging = false;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (['Space', 'Tab'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.buttons = 0; });

    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      this.buttons |= (1 << e.button);
      this.btnPressed.add(e.button);
      if (!this.pointerLocked && !this.lockFailed) this.requestLock();
      if (!this.pointerLocked) this._dragging = true;
    });
    window.addEventListener('mouseup', (e) => {
      this.buttons &= ~(1 << e.button);
      this._dragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (this.pointerLocked) {
        this.mouseDX += e.movementX; this.mouseDY += e.movementY;
      } else if (this._dragging) {
        this.mouseDX += e.movementX; this.mouseDY += e.movementY;
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    });
    document.addEventListener('pointerlockerror', () => {
      this.lockFailed = true; // drag-look fallback stays active
    });
  }

  requestLock() {
    const fallback = () => {
      try {
        const q = this.canvas.requestPointerLock();
        if (q && q.catch) q.catch(() => { this.lockFailed = true; });
      } catch (_) { this.lockFailed = true; }
    };
    try {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(fallback);
    } catch (_) { fallback(); }
  }

  releaseLock() {
    if (this.pointerLocked) { try { document.exitPointerLock(); } catch (_) {} }
  }

  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }          // once per frame
  btn(b) { return (this.buttons & (1 << b)) !== 0; }
  btnHit(b) { return this.btnPressed.has(b); }

  axis() {
    let x = 0, z = 0;
    if (this.down('KeyW') || this.down('ArrowUp')) z -= 1;
    if (this.down('KeyS') || this.down('ArrowDown')) z += 1;
    if (this.down('KeyA') || this.down('ArrowLeft')) x -= 1;
    if (this.down('KeyD') || this.down('ArrowRight')) x += 1;
    const l = Math.hypot(x, z);
    return l > 0 ? { x: x / l, z: z / l } : { x: 0, z: 0 };
  }

  consumeMouse() {
    const d = { x: this.mouseDX, y: this.mouseDY };
    this.mouseDX = 0; this.mouseDY = 0;
    return d;
  }

  endFrame() { this.pressed.clear(); this.btnPressed.clear(); }

  // ---- test hooks ----
  injectKey(code, downMs = 120) {
    this.keys.add(code); this.pressed.add(code);
    setTimeout(() => this.keys.delete(code), downMs);
  }
  injectButton(b, downMs = 300) {
    this.buttons |= (1 << b); this.btnPressed.add(b);
    setTimeout(() => { this.buttons &= ~(1 << b); }, downMs);
  }
}
