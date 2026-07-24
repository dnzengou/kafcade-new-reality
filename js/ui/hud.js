// hud.js — speed/altitude/state readouts, anchor crosshair, notifications,
// hints, web rope meter, FPS overlay. Pure DOM, throttled writes.

export class HUD {
  constructor() {
    this.el = {
      hud: document.getElementById('hud'),
      speed: document.getElementById('speed-val'),
      alt: document.getElementById('alt-val'),
      state: document.getElementById('hud-state'),
      clock: document.getElementById('hud-clock'),
      cross: document.getElementById('crosshair'),
      hint: document.getElementById('hud-hint'),
      web: document.getElementById('hud-web'),
      webLen: document.getElementById('web-len'),
      fps: document.getElementById('hud-fps'),
      fpsVal: document.getElementById('fps-val'),
      profile: document.getElementById('hud-profile'),
      missions: document.getElementById('hud-missions'),
      prompt: document.getElementById('hud-prompt'),
      promptBar: document.querySelector('#prompt-bar i'),
      notifs: document.getElementById('notifications'),
      chain: document.getElementById('hud-chain'),
      action: document.getElementById('hud-action')
    };
    this._last = { speed: -1, alt: -1, state: '', clock: '', fps: -1, chain: '', action: '' };
    this._hintTimer = 0;
    this._t = 0;
  }

  action(text) {
    if (!this.el.action) return;
    if (text === this._last.action) return;
    this._last.action = text || '';
    if (text) { this.el.action.textContent = text; this.el.action.classList.remove('hidden'); }
    else this.el.action.classList.add('hidden');
  }

  setChain(chain) {
    if (!this.el.chain || !chain) return;
    const addr = chain.address() || '—';
    const bal = chain.credits(addr) || 0;
    const txt = `⬢ ${addr.slice(0, 8)} · ${bal} KAFC`;
    if (txt === this._last.chain) return;
    this._last.chain = txt;
    this.el.chain.textContent = txt;
  }

  show(on) { this.el.hud.classList.toggle('visible', on); }

  notify(msg, kind = 'info', ttl = 3400) {
    const d = document.createElement('div');
    d.className = 'toast' + (kind === 'warn' ? ' warn' : kind === 'bad' ? ' bad' : '');
    d.textContent = msg;
    this.el.notifs.appendChild(d);
    while (this.el.notifs.children.length > 5) this.el.notifs.firstChild.remove();
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 450); }, ttl);
  }

  showHints() {
    this.el.hint.style.opacity = '1';
    this._hintTimer = 9;
  }

  update(dt, player, aim, skyLabel, fps, showFps, arm) {
    this._t += dt;
    if (this._hintTimer > 0) {
      this._hintTimer -= dt;
      if (this._hintTimer <= 0) this.el.hint.style.opacity = '0';
    }
    // throttle DOM writes to 10 Hz
    if (this._t < 0.1) return;
    this._t = 0;

    if (arm) {
      this.el.profile.textContent = arm.hudText();
      const rows = arm.missions.map(m => {
        const done = arm.doneToday.has(m.id);
        const prog = Math.round(arm.missionProgress(m, player.stats));
        return `<div class="${done ? 'done' : ''}">${done ? '✓' : '▸'} ${m.label} ${done ? '' : `${prog}/${m.target}`}</div>`;
      });
      this.el.missions.innerHTML = `<div class="m-title">DAILY MISSIONS</div>${rows.join('')}`;
    }

    const kmh = Math.round(player.speed * 3.6);
    if (kmh !== this._last.speed) { this.el.speed.textContent = kmh; this._last.speed = kmh; }
    const alt = Math.round(player.pos.y);
    if (alt !== this._last.alt) { this.el.alt.textContent = alt; this._last.alt = alt; }
    if (player.state !== this._last.state) {
      this.el.state.textContent = player.state;
      this._last.state = player.state;
    }
    if (skyLabel !== this._last.clock) { this.el.clock.textContent = skyLabel; this._last.clock = skyLabel; }

    // crosshair: swing-valid / zip-only / invalid
    const cls = aim.swing ? 'ch-valid' : aim.zip ? 'ch-zip' : 'ch-invalid';
    if (this._last.cls !== cls) {
      this.el.cross.classList.remove('ch-valid', 'ch-zip', 'ch-invalid');
      this.el.cross.classList.add(cls);
      this._last.cls = cls;
    }

    // web meter
    const rope = player.rope.active || player.zip.active;
    this.el.web.classList.toggle('hidden', !rope);
    if (rope) this.el.webLen.textContent = Math.round(player.rope.active ? player.rope.len : 0) + 'm';

    this.el.fps.classList.toggle('hidden', !showFps);
    if (showFps) this.el.fpsVal.textContent = Math.round(fps);
  }

  setBigCross(on) { this.el.cross.classList.toggle('big', on); }

  prompt(progress) {
    if (progress == null) { this.el.prompt.classList.add('hidden'); return; }
    this.el.prompt.classList.remove('hidden');
    this.el.promptBar.style.width = Math.round(Math.min(1, progress) * 100) + '%';
  }
}
