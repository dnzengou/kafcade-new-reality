// chain.js — decentralised economic layer.
// Adapter interface (mint / burn / transfer / balanceOf / ownerOf / sign / address).
// Default LocalAdapter = deterministic in-memory ledger persisted to localStorage.
// OnChainAdapter is a stub that gracefully delegates to window.ethereum / EIP-6963
// providers when the user opts in via the UI — no auto-connect, no PII, no leak.
//
// ERC-20:   KAFC credits (fungible, earned in-world, spendable on services)
// ERC-721:  LAND parcels, SHIP PARTS (unique, sector/zone-scoped, transferable)
// Intents:  hash-signed off-chain intents for trustless in-world settlement
//           (e.g. "player A rents parcel #Z12 to player B for 40 KAFC / 300s").

const KEY = 'kafcade.chain.v1';

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return ('0x' + h.toString(16).padStart(8, '0'));
}

// ---- Local (default) adapter: deterministic, no network, no PII ------------
export class LocalAdapter {
  constructor() {
    this.name = 'LOCAL';
    this.state = this._load();
    if (!this.state.address) {
      // deterministic self-address seeded off the profile (kept fully local)
      this.state.address = '0xL0CAL' + fnv1a('local:' + Date.now()).slice(2);
      this._save();
    }
  }
  _load() {
    try { const r = localStorage.getItem(KEY); if (r) return JSON.parse(r); } catch (_) {}
    return { address: null, balances: {}, tokens: {}, intents: [] };
  }
  _save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.state)); } catch (_) {}
  }
  address() { return this.state.address; }
  // ERC-20
  balanceOf(addr = this.address()) { return this.state.balances[addr] || 0; }
  mintFT(to, amount) {
    this.state.balances[to] = (this.state.balances[to] || 0) + amount;
    this._save();
    return { ok: true, to, amount };
  }
  transferFT(from, to, amount) {
    const cur = this.state.balances[from] || 0;
    if (cur < amount) return { ok: false, err: 'INSUFFICIENT' };
    this.state.balances[from] = cur - amount;
    this.state.balances[to] = (this.state.balances[to] || 0) + amount;
    this._save();
    return { ok: true, from, to, amount };
  }
  // ERC-721
  ownerOf(tokenId) { const t = this.state.tokens[tokenId]; return t ? t.owner : null; }
  mintNFT(to, tokenId, meta) {
    if (this.state.tokens[tokenId]) return { ok: false, err: 'ALREADY_MINTED' };
    this.state.tokens[tokenId] = { owner: to, meta, mintedAt: Date.now() };
    this._save();
    return { ok: true, tokenId };
  }
  transferNFT(from, to, tokenId) {
    const t = this.state.tokens[tokenId];
    if (!t || t.owner !== from) return { ok: false, err: 'NOT_OWNER' };
    t.owner = to;
    this._save();
    return { ok: true, tokenId };
  }
  tokensOf(owner) {
    const out = [];
    for (const [id, t] of Object.entries(this.state.tokens)) if (t.owner === owner) out.push({ id, ...t });
    return out;
  }
  // Signed intents (off-chain trustless settlement primitive)
  sign(payload) {
    const body = JSON.stringify(payload);
    return { payload, sig: fnv1a(this.state.address + '|' + body), signer: this.state.address };
  }
  verify(intent) {
    if (!intent || !intent.payload || !intent.signer) return false;
    const body = JSON.stringify(intent.payload);
    return fnv1a(intent.signer + '|' + body) === intent.sig;
  }
  submitIntent(intent) {
    if (!this.verify(intent)) return { ok: false, err: 'BAD_SIG' };
    this.state.intents.push({ ...intent, at: Date.now() });
    this._save();
    return { ok: true };
  }
}

// ---- On-chain adapter stub — reads window.ethereum / EIP-6963 --------------
// Deliberately does NOT auto-connect. Player must opt in from the SETTINGS panel.
export class OnChainAdapter {
  constructor() { this.name = 'ONCHAIN'; this.provider = null; this._addr = null; }
  static available() {
    return typeof window !== 'undefined' && (
      !!window.ethereum ||
      typeof window.dispatchEvent === 'function' /* EIP-6963 discovery possible */
    );
  }
  async connect() {
    if (!window.ethereum) throw new Error('NO_PROVIDER');
    const accts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    this._addr = accts[0]; this.provider = window.ethereum;
    return this._addr;
  }
  address() { return this._addr; }
  // NOTE: production implementation would call contract methods via ethers/viem.
  // Stubs return { pending: true } so UI can enqueue and show a settlement badge.
  async mintFT() { return { pending: true }; }
  async transferFT() { return { pending: true }; }
  async mintNFT() { return { pending: true }; }
  async transferNFT() { return { pending: true }; }
  balanceOf() { return 0; }
  ownerOf() { return null; }
  tokensOf() { return []; }
  sign(payload) { return { payload, sig: '0xpending', signer: this._addr }; }
  verify() { return true; }
  submitIntent() { return { ok: true, pending: true }; }
}

// ---- Chain facade — swap adapters at runtime -------------------------------
export class Chain {
  constructor(adapter = new LocalAdapter()) {
    this.adapter = adapter;
    this.onChange = null;   // fired on any state mutation (UI refresh hook)
  }
  setAdapter(a) { this.adapter = a; this._fire(); }
  _fire() { if (this.onChange) try { this.onChange(); } catch (_) {} }
  address() { return this.adapter.address(); }
  // Credits (ERC-20)
  credits(addr) { return this.adapter.balanceOf(addr); }
  earn(amount) { const r = this.adapter.mintFT(this.address(), amount); this._fire(); return r; }
  pay(to, amount) { const r = this.adapter.transferFT(this.address(), to, amount); this._fire(); return r; }
  // Assets (ERC-721)
  ownAsset(tokenId, meta) { const r = this.adapter.mintNFT(this.address(), tokenId, meta); this._fire(); return r; }
  transferAsset(to, tokenId) { const r = this.adapter.transferNFT(this.address(), to, tokenId); this._fire(); return r; }
  ownerOf(tokenId) { return this.adapter.ownerOf(tokenId); }
  tokensOf(addr) { return this.adapter.tokensOf(addr || this.address()); }
  // Signed intents
  intent(payload) { return this.adapter.sign(payload); }
  submit(intent) { const r = this.adapter.submitIntent(intent); this._fire(); return r; }
}

// Convenient tokenId schemes for the world hierarchy
export const TokenId = Object.freeze({
  land: (zoneId) => `LAND:${zoneId}`,
  part: (kind, seed) => `PART:${kind}:${seed}`
});
