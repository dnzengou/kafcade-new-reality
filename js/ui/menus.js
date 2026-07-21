// menus.js — main menu / pause / settings / controls overlays.
// Keyboard-navigable, ARIA-aware, phase-gated callbacks.

import { SKY_MODES, SKY_LABEL, GRAVITY_MODES } from '../config.js';
import { UNLOCKS } from '../meta/arm.js';

const $ = (id) => document.getElementById(id);

export class Menus {
  constructor(actions, settings) {
    this.a = actions;         // {start, resume, respawn, quit, applySettings, selectChar, qualityLabel}
    this.s = settings;
    this.charId = 0;
    this.layers = {
      menu: $('menu'), pause: $('pause'), settings: $('settings'),
      controls: $('controls'), loading: $('loading'), error: $('errorbox')
    };
    this._settingsFrom = 'menu';
    this._bind();
    this.syncSettings();
  }

  _bind() {
    const a = this.a;
    const click = (id, fn) => $(id).addEventListener('click', () => { fn(); });

    click('btn-start', () => a.start(this.charId));
    click('btn-settings', () => this.openSettings('menu'));
    click('btn-controls', () => this.show('controls'));
    click('btn-ctl-back', () => this.show('menu'));
    click('btn-resume', () => a.resume());
    click('btn-p-settings', () => this.openSettings('pause'));
    click('btn-respawn', () => a.respawn());
    click('btn-quit', () => a.quit());
    click('btn-set-back', () => this.show(this._settingsFrom));
    click('btn-reload', () => location.reload());

    for (const cid of [0, 1]) {
      $('char' + cid).addEventListener('click', () => this.selectChar(cid));
      $('char' + cid).addEventListener('mouseenter', () => a.previewChar(cid));
    }

    // settings inputs
    const S = this.s;
    $('set-quality').addEventListener('change', e => { S.set('quality', e.target.value); a.applySettings(); this.syncMeta(); });
    $('set-sky').addEventListener('change', e => { S.set('sky', e.target.value); a.applySettings(); this.syncMeta(); });
    $('set-gravity').addEventListener('change', e => { S.set('gravity', e.target.value); a.applySettings(); });
    $('set-music').addEventListener('change', e => { S.set('music', e.target.value); a.applySettings(); });
    $('set-muteall').addEventListener('change', e => { S.set('muteAll', e.target.checked); a.applySettings(); });
    $('set-musicpause').addEventListener('change', e => a.setMusicPaused(e.target.checked));
    $('set-sens').addEventListener('input', e => { S.set('sens', +e.target.value); $('out-sens').textContent = (+e.target.value).toFixed(1); });
    $('set-fov').addEventListener('input', e => { S.set('fov', +e.target.value); $('out-fov').textContent = e.target.value; a.applySettings(); });
    $('set-inverty').addEventListener('change', e => S.set('invertY', e.target.checked));
    $('set-shake').addEventListener('change', e => S.set('shake', e.target.checked));
    $('set-motion').addEventListener('change', e => S.set('motion', e.target.checked));
    $('set-toggle-swing').addEventListener('change', e => S.set('toggleSwing', e.target.checked));
    $('set-bigcross').addEventListener('change', e => { S.set('bigCross', e.target.checked); a.applySettings(); });
    $('set-flash').addEventListener('change', e => { S.set('flash', e.target.checked); a.applySettings(); });
    $('set-vol').addEventListener('input', e => { S.set('volume', +e.target.value); $('out-vol').textContent = e.target.value; a.applySettings(); });

    // keyboard: Escape handled by phase machine; Enter starts from menu
    window.addEventListener('keydown', (e) => {
      if (this.layers.menu.classList.contains('visible') && e.code === 'Enter') a.start(this.charId);
    });
  }

  selectChar(cid) {
    this.charId = cid;
    for (const i of [0, 1]) {
      $('char' + i).classList.toggle('selected', i === cid);
      $('char' + i).setAttribute('aria-pressed', i === cid ? 'true' : 'false');
    }
    this.renderStore();
    this.a.previewChar(cid);
  }

  openSettings(from) {
    this._settingsFrom = from;
    this.show('settings');
  }

  show(name) {
    for (const k of ['menu', 'pause', 'settings', 'controls']) {
      this.layers[k].classList.toggle('visible', k === name);
    }
    if (name && this.layers[name]) {
      const btn = this.layers[name].querySelector('button');
      if (btn) btn.focus({ preventScroll: true });
    }
  }

  hideAll() { this.show(null); }

  setLoading(pct, status) {
    $('loadbar').style.width = Math.round(pct * 100) + '%';
    if (status) $('loadstatus').textContent = status;
  }

  loadingDone() {
    this.layers.loading.classList.remove('visible');
    this.show('menu');
  }

  loadingFail(msg) {
    $('loadstatus').textContent = 'FAULT: ' + msg;
    $('loadbar').style.background = '#ff4040';
  }

  fatal(msg) {
    $('error-text').textContent = String(msg).slice(0, 1200);
    this.layers.error.classList.add('visible');
  }

  syncSettings() {
    const S = this.s.data;
    $('set-quality').value = S.quality;
    $('set-sky').value = S.sky;
    $('set-gravity').value = S.gravity;
    $('set-music').value = S.music;
    $('set-muteall').checked = S.muteAll;
    $('set-musicpause').checked = this.a.musicPaused ? this.a.musicPaused() : false;
    $('set-sens').value = S.sens; $('out-sens').textContent = S.sens.toFixed(1);
    $('set-fov').value = S.fov; $('out-fov').textContent = S.fov;
    $('set-inverty').checked = S.invertY;
    $('set-shake').checked = S.shake;
    $('set-motion').checked = S.motion;
    $('set-toggle-swing').checked = S.toggleSwing;
    $('set-bigcross').checked = S.bigCross;
    $('set-flash').checked = S.flash;
    $('set-vol').value = S.volume; $('out-vol').textContent = S.volume;
    this.syncMeta();
  }

  syncMeta() {
    const S = this.s.data;
    $('menu-quality').textContent = 'QUALITY: ' + S.quality.toUpperCase();
    $('menu-sky').textContent = 'SKY: ' + (SKY_LABEL[S.sky] || 'DUSK');
  }

  pauseStats(player, session) {
    const s = player.stats;
    $('pause-stats').innerHTML =
      `SESSION ${Math.floor(session / 60)}:${String(Math.floor(session % 60)).padStart(2, '0')}<br>` +
      `DISTANCE ${(s.dist / 1000).toFixed(2)} KM · TOP SPEED ${Math.round(s.maxSpeed * 3.6)} KM/H<br>` +
      `SWINGS ${s.swings} · ZIPS ${s.zips} · WALL-RUNS ${s.wallruns}`;
    if (this.arm) $('pause-missions').innerHTML = this._missionsHtml(player);
  }

  // ---- ARM wiring ----
  setARM(arm) {
    this.arm = arm;
    this.renderStore();
    this.renderProfile();
    this.renderMenuMissions();
  }

  renderProfile() {
    if (!this.arm) return;
    $('profile-chip').textContent = this.arm.hudText();
  }

  _missionsHtml(player) {
    const arm = this.arm;
    const rows = arm.missions.map(m => {
      const done = arm.doneToday.has(m.id);
      const prog = player ? Math.round(arm.missionProgress(m, player.stats)) : 0;
      return `<div class="${done ? 'done' : ''}">${done ? '✓' : '▸'} ${m.label} ${done ? '' : `(${prog}/${m.target})`} <b>+${m.reward}⬡</b></div>`;
    });
    return `<b>DAILY MISSIONS</b> ${rows.join('')}`;
  }

  renderMenuMissions(player) {
    if (this.arm) $('menu-missions').innerHTML = this._missionsHtml(player || null);
  }

  renderStore() {
    const arm = this.arm;
    if (!arm) return;
    const row = $('store-row');
    row.innerHTML = '';
    for (const u of UNLOCKS) {
      const owned = arm.profile.unlocks.includes(u.id);
      const equipped = arm.profile.equipped[this.charId] === u.id;
      const b = document.createElement('button');
      b.className = 'store-btn' + (equipped ? ' equipped' : owned ? ' owned' : ' locked');
      const sw = u.color != null ? `<span class="store-swatch" style="background:#${u.color.toString(16).padStart(6, '0')};color:#${u.color.toString(16).padStart(6, '0')}"></span>` : '';
      const price = owned ? (equipped ? 'EQUIPPED' : 'OWNED') : `${u.cost}⬡`;
      b.innerHTML = `${sw}<span>${u.name} · ${price}</span>`;
      b.addEventListener('click', () => {
        const res = arm.buy(this.charId, u.id);
        if (res.ok) {
          this.a.applyUnlocks();
          this.renderStore();
          this.renderProfile();
          this.a.notify(`${u.name} ${equipped ? 'EQUIPPED' : 'ACQUIRED'}`);
        } else {
          this.a.notify(res.msg, 'warn');
        }
      });
      row.appendChild(b);
    }
  }
}
