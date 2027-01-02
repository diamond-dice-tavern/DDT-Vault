/**
 * The shared compendium index: one list of the Item and Actor compendium entries the Vault's tools search (Item tables, Decks,
 * the encounter and loot generators). It is built quietly after the world is ready, a pack at a time with a pause between packs, from
 * pack indexes only (never whole documents), kept on this computer (IndexedDB) and reused while it is less than a day old and the set
 * of packs has not changed. The GM can resync by hand, stop a sync that is running (what was read so far is kept), or switch the
 * whole thing off with the client setting "Index my compendiums" (the tools then use only the SRD packs, read directly).
 *
 * Every row keeps its uuid, so a tool can show an info icon that opens the document sheet before or after adding it.
 * Nothing is written to a compendium. Everything above the "Foundry side" line is pure or takes its dependencies.
 */
import { ID, L, esc } from "./catalog.mjs";
import { readDetails } from "./decks-sources.mjs";

export const SETTING = "indexCompendiums";
export const MAX_AGE = 24 * 3600e3;
export const THROTTLE_MS = 30;
export const SRD_ITEM_PACKS = ["dnd5e.equipment24", "dnd5e.items", "dnd5e.tradegoods"];
export const SRD_ACTOR_PACK = "dnd5e.actors24";
export const FIELDS = ["img", "type", "system.price", "system.weight", "system.rarity", "system.details.cr", "system.details.type.value", "system.details.type.subtype", "system.details.habitat.value", "system.details.environment", "system.resources.legact.max"];
const GP = { cp: 0.01, sp: 0.1, ep: 0.5, gp: 1, pp: 10 };

export const isSrdPack = (id) => SRD_ITEM_PACKS.includes(id) || id === SRD_ACTOR_PACK;

/** The price of an index entry in gold pieces (dnd5e keeps { value, denomination }). 0 when unknown. */
export function priceGp(system) {
  const p = system?.price;
  if (typeof p === "number") return p;
  const v = Number(p?.value);
  return Number.isFinite(v) ? Math.round(v * (GP[p?.denomination] ?? 1) * 100) / 100 : 0;
}
export const weightOf = (system) => { const w = system?.weight; const v = Number(typeof w === "object" ? w?.value : w); return Number.isFinite(v) ? v : 0; };

/** One index row from a pack index entry. Actors are kept only when they are NPCs (the creatures the tools use). */
export function rowFromEntry(entry, pack) {
  const kind = pack.documentName, id = entry._id ?? entry.id;
  const uuid = entry.uuid ?? `Compendium.${pack.collection}.${kind}.${id}`;
  const row = { uuid, id, kind, name: String(entry.name ?? ""), type: String(entry.type ?? ""), img: entry.img || "", src: isSrdPack(pack.collection) ? "srd" : "mine", packId: pack.collection, pack: pack.title ?? pack.collection };
  if (kind === "Actor") {
    const d = readDetails(entry.system?.details);
    return { ...row, legendary: Number(entry.system?.resources?.legact?.max) > 0, cr: d.cr, ctype: d.type, subtype: d.subtype, habitats: d.habitats, price: 0, weight: 0, rarity: "" };
  }
  return { ...row, type: row.type || "loot", img: row.img || "icons/svg/item-bag.svg", price: priceGp(entry.system), weight: weightOf(entry.system), rarity: String(entry.system?.rarity ?? ""), cr: null, ctype: "", subtype: "", habitats: [] };
}

/** The packs the index reads: Item packs, and Actor packs. SRD packs come first, so the tools have something to show early. */
export function packsToIndex(packs) {
  return [...packs].filter((p) => p.documentName === "Item" || p.documentName === "Actor").sort((a, b) => isSrdPack(b.collection) - isSrdPack(a.collection));
}
/** A short fingerprint of the pack set and versions: a changed set means a rebuild. */
export const signature = (packs) => packsToIndex(packs).map((p) => `${p.collection}@${p.metadata?.packageVersion ?? p.metadata?.version ?? ""}`).sort().join("|");

/** The age as words: "just now", "12 min ago", "3 h ago", "2 d ago". */
export function ageLabel(at, now = Date.now()) {
  const m = Math.max(0, Math.round((now - at) / 60000));
  if (m < 1) return L("Index.AgeNow");
  if (m < 60) return L("Index.AgeMin", { n: m });
  if (m < 48 * 60) return L("Index.AgeHour", { n: Math.round(m / 60) });
  return L("Index.AgeDay", { n: Math.round(m / 1440) });
}

/** Should the stored index be rebuilt? Missing, of another pack set, older than a day, or only partly read. */
export function isStale(stored, sig, now = Date.now()) {
  return !stored || stored.sig !== sig || !Array.isArray(stored.rows) || stored.partial === true || !(now - stored.at < MAX_AGE) || stored.at > now + 60000;
}

/* ---------------------------------------------------------------- storage */

export function memoryStore() {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
}
/** IndexedDB, one small key-value store; memory when the browser has none (the index is then rebuilt each session). */
export function idbStore(name = "ddt-vault-index", idb = globalThis.indexedDB) {
  if (!idb) return memoryStore();
  const open = () => new Promise((res, rej) => { const r = idb.open(name, 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => { const tx = db.transaction("kv", mode); const rq = fn(tx.objectStore("kv")); tx.oncomplete = () => { db.close(); res(rq?.result); }; tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); }; });
  };
  return { get: (k) => run("readonly", (s) => s.get(k)), set: (k, v) => run("readwrite", (s) => s.put(v, k)) };
}

/* ---------------------------------------------------------------- the manager */

/**
 * deps: { packs: () => packs, world: () => id, store, now, sleep, enabled: () => bool, throttle }.
 * status(): { enabled, syncing, stopped, partial, at, count, done, total }.
 */
export function createIndex(deps = {}) {
  const d = {
    packs: () => game.packs, world: () => game.world?.id ?? "world", store: null, now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    enabled: () => { try { return game.settings.get(ID, SETTING) !== false; } catch { return true; } }, throttle: THROTTLE_MS, ...deps,
  };
  d.store ??= idbStore();
  const st = { rows: [], at: 0, sig: "", partial: false, syncing: false, stopped: false, done: 0, total: 0, loaded: false };
  const listeners = new Set();
  let running = null, stopFlag = false, stoppedAuto = false; // stoppedAuto: no automatic sync until Resync, resume or a new session
  const emit = () => { for (const fn of listeners) { try { fn(status()); } catch (e) { console.warn(`${ID} | index listener`, e); } } };
  const key = () => `index:${d.world()}`;

  function status() {
    return { enabled: d.enabled(), syncing: st.syncing, stopped: st.stopped, partial: st.partial, at: st.at, count: st.rows.length, done: st.done, total: st.total };
  }

  async function load() {
    if (st.loaded) return;
    st.loaded = true;
    try {
      const s = await d.store.get(key());
      if (s && Array.isArray(s.rows)) Object.assign(st, { rows: s.rows, at: s.at ?? 0, sig: s.sig ?? "", partial: !!s.partial });
    } catch (e) { console.warn(`${ID} | index not read`, e); }
  }

  async function sync() {
    const packs = packsToIndex(d.packs()), sig = signature(d.packs());
    stopFlag = false;
    Object.assign(st, { syncing: true, stopped: false, done: 0, total: packs.length });
    emit();
    const rows = [];
    let done = 0;
    for (const pack of packs) {
      if (stopFlag) break;
      try {
        const index = await pack.getIndex({ fields: FIELDS });
        for (const e of index) { if (pack.documentName === "Actor" && e.type !== "npc") continue; rows.push(rowFromEntry(e, pack)); }
      } catch (e) { console.warn(`${ID} | index pack ${pack.collection} not read`, e); }
      st.done = ++done;
      emit();
      if (done < packs.length && !stopFlag) await d.sleep(d.throttle);
    }
    const partial = stopFlag || done < packs.length;
    if (stopFlag) stoppedAuto = true;
    if (partial && st.rows.length && !st.partial) {
      // A stopped sync never replaces a full index with part of one: keep the old rows as they were.
      Object.assign(st, { syncing: false, stopped: true });
    } else {
      Object.assign(st, { rows, at: d.now(), sig, partial, syncing: false, stopped: stopFlag });
      try { await d.store.set(key(), { rows, at: st.at, sig, partial }); } catch (e) { console.warn(`${ID} | index not saved`, e); }
    }
    emit();
  }

  /** Make sure the index is fresh: reuse what is stored when it is younger than a day and the packs are the same; else (or with force) read the packs. */
  async function ensure({ force = false } = {}) {
    if (!d.enabled()) return status();
    if (running) return running;
    if (stoppedAuto && !force) return status();
    running = (async () => {
      try {
        await load();
        if (force) stoppedAuto = false;
        if (force || isStale(st.loaded && st.at ? { rows: st.rows, at: st.at, sig: st.sig, partial: st.partial } : null, signature(d.packs()), d.now())) await sync();
      } finally { running = null; }
      return status();
    })();
    return running;
  }

  return {
    status, ensure, load,
    resync: () => ensure({ force: true }),
    /** Stop a running sync; the packs read so far are kept. */
    stop() { stopFlag = true; },
    /** Let automatic syncs run again (the setting was switched back on). */
    resume() { stoppedAuto = false; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Rows of one kind ("Item" or "Actor"); mine false leaves out everything but the SRD packs. Never waits for a sync that is running. */
    async rowsFor({ kind, mine = false } = {}) {
      if (!d.enabled()) return directSrd(kind, d);
      await load();
      if (!running) { if (!st.rows.length) await ensure(); else ensure().catch(() => {}); }
      if (!st.rows.length && stoppedAuto) return directSrd(kind, d);
      return st.rows.filter((r) => r.kind === kind && (mine || r.src === "srd"));
    },
    snapshot: () => ({ ...st, rows: st.rows }),
  };
}

/** Index off: the SRD packs only, read straight from their indexes (kept for the session, never stored). */
const direct = new Map();
async function directSrd(kind, d) {
  const out = [];
  for (const pack of packsToIndex(d.packs()).filter((p) => p.documentName === kind && isSrdPack(p.collection))) {
    if (!direct.has(pack.collection)) {
      try { const idx = await pack.getIndex({ fields: FIELDS }); direct.set(pack.collection, [...idx].filter((e) => kind !== "Actor" || e.type === "npc").map((e) => rowFromEntry(e, pack))); }
      catch (e) { console.warn(`${ID} | SRD pack ${pack.collection} not read`, e); direct.set(pack.collection, []); }
    }
    out.push(...direct.get(pack.collection));
  }
  return out;
}
export const resetDirect = () => direct.clear();

/* ---------------------------------------------------------------- markup */

/** The sync line shown near a search box. s: the manager's status(). Buttons carry data-ix-act="resync" or "stop". */
const syncMode = (s) => (!s.enabled ? "off" : s.syncing ? "syncing" : "idle");
const syncText = (s, now) => {
  if (!s.enabled) return L("Index.Off");
  if (s.syncing) return L("Index.Syncing", { done: s.done, total: s.total });
  return !s.at ? L("Index.Never") : s.partial ? L("Index.Partial", { age: ageLabel(s.at, now) }) : L("Index.Indexed", { age: ageLabel(s.at, now) });
};
export function syncBarHtml(s, now = Date.now()) {
  const mode = syncMode(s), text = `<span class="ddt-ix-text">${esc(syncText(s, now))}</span>`;
  if (mode === "off") return `<p class="ddt-ix-sync" role="status" data-ix="off">${text}</p>`;
  if (mode === "syncing") return `<p class="ddt-ix-sync" role="status" aria-live="polite" data-ix="syncing"><i class="fa-solid fa-rotate fa-spin" inert></i> ${text} <button type="button" class="ddt-ix-link" data-ix-act="stop"><i class="fa-solid fa-circle-stop" inert></i> ${esc(L("Index.Stop"))}</button></p>`;
  return `<p class="ddt-ix-sync" role="status" aria-live="polite" data-ix="idle">${text} <button type="button" class="ddt-ix-link" data-ix-act="resync"><i class="fa-solid fa-rotate" inert></i> ${esc(L("Index.Resync"))}</button></p>`;
}

/** Draw only the sync status lines of an open window again (progress, Stop, Resync), so nothing else in it is rebuilt. While a line keeps
 *  its mode only its text changes, so the live region and a focused button stay; when the mode changes the line is swapped and focus goes
 *  back to the button with the same data-ix-act. Returns how many were drawn. */
export function refreshSyncBars(root, s, now = Date.now(), doc = globalThis.document) {
  let n = 0;
  const mode = syncMode(s);
  for (const el of root?.querySelectorAll?.(".ddt-ix-sync") ?? []) {
    const span = el.dataset?.ix === mode ? el.querySelector?.(".ddt-ix-text") : null;
    if (span) span.textContent = syncText(s, now);
    else {
      const act = doc?.activeElement, had = act && el.contains?.(act) ? act.dataset?.ixAct : null;
      el.outerHTML = syncBarHtml(s, now);
      if (had) root.querySelector?.(`.ddt-ix-sync [data-ix-act="${had}"]`)?.focus?.();
    }
    n++;
  }
  return n;
}
/** True when a text field, text area, list or editor inside root has focus: a full redraw would take the cursor away. */
export function typingIn(root, doc = globalThis.document) {
  const a = doc?.activeElement;
  return !!a && !!root?.contains?.(a) && !!a.matches?.('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, [contenteditable]');
}

/** The info icon at the end of a result row: opens the document sheet for its uuid. */
export const infoButtonHtml = (uuid, name) => `<button type="button" class="ddt-ix-info" data-ix-info="${esc(uuid)}" aria-label="${esc(L("Index.InfoAria", { name }))}" title="${esc(L("Index.Info"))}"><i class="fa-solid fa-circle-info" inert></i></button>`;

/** Open a result's sheet (read only when its compendium is locked, as every compendium is by default). Returns false when it cannot be found. */
export async function openInfo(uuid, deps = {}) {
  const doc = await (deps.fromUuid ?? ((u) => fromUuid(u)))(uuid);
  if (!doc?.sheet) return false;
  doc.sheet.render({ force: true, mode: 1 });
  return true;
}

/** The "Include my compendiums" tick: off and explained when indexing is switched off. */
export function includeMineHtml({ checked, enabled, attr, label }) {
  return `<label class="ddt-vault-check"><input type="checkbox" ${attr} ${checked && enabled ? "checked" : ""} ${enabled ? "" : "disabled"}> ${esc(label)}</label>${enabled ? "" : `<small class="hint">${esc(L("Index.MineOff"))}</small>`}`;
}

export const INDEX_STYLE = `
.ddt-ix-sync { margin:0; font-size:12px; color:var(--dim); display:flex; flex-wrap:wrap; gap:4px 10px; align-items:center; }
.ddt-vault-root .ddt-ix-link { height:auto; min-height:0; padding:0 2px; border:0; background:transparent; color:#d9b46a; text-decoration:underline; font-size:12px; }
.ddt-vault-root .ddt-ix-info { height:26px; padding:0 6px; background:transparent; border:0; color:var(--brass); }
`;

/* ---------------------------------------------------------------- Foundry side */

/** The one index of this client. */
export const compIndex = createIndex();

/** The client setting was switched: on starts (restarts) indexing, off stops a running sync; either way the open windows draw again. */
export function applyIndexSetting(on, { index = compIndex, rerender = () => foundry.applications.instances?.get(`${ID}-vault`)?.render() } = {}) {
  if (on) index.resume?.();
  if (on) index.ensure().catch((e) => console.warn(`${ID} | index`, e)); else index.stop();
  rerender();
}

Hooks.once("init", () => {
  game.settings.register(ID, SETTING, { name: "DDTVAULT.Index.SettingName", hint: "DDTVAULT.Index.SettingHint", scope: "client", config: true, type: Boolean, default: true, onChange: (v) => applyIndexSetting(v !== false) });
});
/** The GM's client reads the packs a few seconds after the world is ready, when the browser is idle; a player's client only when a tool asks. */
Hooks.once("ready", () => {
  if (!game.user.isGM) return;
  const go = () => compIndex.ensure().catch((e) => console.warn(`${ID} | index`, e));
  setTimeout(() => (globalThis.requestIdleCallback ? requestIdleCallback(go, { timeout: 10000 }) : go()), 6000);
});
