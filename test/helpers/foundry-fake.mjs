/**
 * Stand-ins for the Foundry v14 globals the module touches, shaped like the real ones so a test cannot pass on a
 * method Foundry does not have. Each was checked against the installed source:
 *   Collection    resources/app/common/utils/collection.mjs (a Map; iterates values; contents, find, filter, map,
 *                 reduce, some, every, forEach, get(key, {strict}), getName, toJSON. No flatMap, no length, no at.)
 *   Hooks         resources/app/client/helpers/hooks.mjs (on returns a number id; once; off(name, fn|id); call stops
 *                 at the first false; callAll; once-handlers are removed before they run)
 *   game.settings resources/app/client/helpers/client-settings.mjs (get/set throw on a key nobody registered; set is
 *                 async and calls the setting's onChange; get returns the default until set)
 *   game.user     isGM, isActiveGM (true only for game.users.activeGM), id, name, targets (a Set), character
 *   Sequencer     modules/sequencer/dist/sequencer.js (Database.registerEntries(name, tree, isPrivate, override) refuses
 *                 a name with a period; entryExists matches a prefix of a flattened key, as the real one does;
 *                 getEntry returns the entry or false with softFail). The Sequence class is a global, not Sequencer.Sequence.
 *
 * Use: `const f = installFoundry({ isGM: true, settings: { "ddt-vault.folder": "ddt-vault/tokens" } })` before importing
 * a module script, then `f.restore()` in a finally (or never, in a file that owns its globals). Pieces can be built alone.
 * Add a method here only after finding it in the installed source.
 */

/** Foundry's Collection, copied in behaviour from common/utils/collection.mjs. */
export class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  find(condition) { let i = 0; for (const v of this.values()) { if (condition(v, i++, this)) return v; } return undefined; }
  filter(condition) { const out = []; let i = 0; for (const v of this.values()) if (condition(v, i++, this)) out.push(v); return out; }
  forEach(fn) { let i = 0; for (const v of this.values()) fn(v, i++); }
  get(key, { strict = false } = {}) {
    const entry = super.get(key);
    if (strict && entry === undefined) throw new Error(`The key ${key} does not exist in the ${this.constructor.name} Collection`);
    return entry;
  }
  getName(name, { strict = false } = {}) {
    const entry = this.find((e) => e.name === name);
    if (strict && entry === undefined) throw new Error(`An entry with name ${name} does not exist in the collection`);
    return entry ?? undefined;
  }
  map(transformer) { const out = []; let i = 0; for (const v of this.values()) out.push(transformer(v, i++, this)); return out; }
  reduce(reducer, initial) { let acc = initial, i = 0; for (const v of this.values()) acc = reducer(acc, v, i++, this); return acc; }
  some(condition) { let i = 0; for (const v of this.values()) if (condition(v, i++, this)) return true; return false; }
  every(condition) { let i = 0; for (const v of this.values()) if (!condition(v, i++, this)) return false; return true; }
  toJSON() { return this.map((e) => (typeof e.toJSON === "function" ? e.toJSON() : e)); }
}

/** A Collection keyed by each document's id. */
export const collectionOf = (docs = []) => new Collection(docs.map((d) => [d.id, d]));

/** Hooks with Foundry's semantics. `fired` logs every call/callAll as [name, ...args]; `handlers(name)` lists the fns. */
export function fakeHooks() {
  let next = 1;
  const events = new Map(), ids = new Map(), fired = [];
  const hooks = {
    fired,
    handlers: (hook) => (events.get(hook) ?? []).map((e) => e.fn),
    on(hook, fn, { once = false } = {}) {
      const entry = { hook, id: next++, fn, once };
      if (!events.has(hook)) events.set(hook, []);
      events.get(hook).push(entry);
      ids.set(entry.id, entry);
      return entry.id;
    },
    once(hook, fn) { return hooks.on(hook, fn, { once: true }); },
    off(hook, fn) {
      const list = typeof fn === "number" ? events.get(ids.get(fn)?.hook) : events.get(hook);
      if (!list) return;
      const i = list.findIndex((e) => (typeof fn === "number" ? e.id === fn : e.fn === fn));
      if (i < 0) return;
      ids.delete(list[i].id);
      list.splice(i, 1);
    },
    callAll(hook, ...args) {
      fired.push([hook, ...args]);
      for (const e of [...(events.get(hook) ?? [])]) { if (e.once) hooks.off(hook, e.id); e.fn(...args); }
    },
    call(hook, ...args) {
      fired.push([hook, ...args]);
      for (const e of [...(events.get(hook) ?? [])]) { if (e.once) hooks.off(hook, e.id); if (e.fn(...args) === false) return false; }
      return true;
    },
  };
  return hooks;
}

/**
 * game.settings. `values` presets stored values by "namespace.key"; a preset key counts as registered (with that value
 * as its default) so a test need not register every setting the code reads. Unknown keys throw, as in Foundry.
 */
export function fakeSettings(values = {}) {
  const settings = new Map(), store = new Map();
  for (const [id, v] of Object.entries(values)) { settings.set(id, { id, default: v }); store.set(id, structuredClone(v)); }
  const assert = (ns, key) => {
    const id = `${ns}.${key}`;
    if (!ns || !key) throw new Error(`You must specify both namespace and key portions of the setting, you provided "${id}"`);
    const s = settings.get(id);
    if (!s) throw new Error(`"${id}" is not a registered game setting`);
    return s;
  };
  return {
    settings, store,
    register(ns, key, data) {
      if (!ns || !key) throw new Error("You must specify both namespace and key portions of the setting");
      const id = `${ns}.${key}`;
      settings.set(id, { ...data, namespace: ns, key, id });
    },
    get(ns, key) { const s = assert(ns, key); return store.has(s.id) ? store.get(s.id) : s.default; },
    async set(ns, key, value) {
      const s = assert(ns, key);
      const v = value === undefined ? value : structuredClone(value);
      store.set(s.id, v);
      s.onChange?.(v, {});
      return v;
    },
  };
}

/** game.user plus game.users (a Collection, with activeGM). isActiveGM is true only for the active GM, as in Foundry. */
export function fakeUsers({ isGM = true, activeGM = isGM, id = "user1", name = "Tester", character = null, others = [] } = {}) {
  const users = new Collection();
  const make = (u) => {
    const user = { active: true, targets: new Set(), character: null, ...u };
    Object.defineProperty(user, "isActiveGM", { get: () => users.activeGM === user, enumerable: true });
    users.set(user.id, user);
    return user;
  };
  const user = make({ id, name, isGM, character });
  for (const o of others) make(o);
  Object.defineProperty(users, "activeGM", {
    get: () => (activeGM === true ? user : activeGM ? users.get(activeGM) ?? null : users.find((u) => u.isGM && u.active && u !== user) ?? null),
  });
  return { user, users };
}

/** Sequencer's Database, with the real one's key rules. `known` pre-registers flat keys ("ddt-vault.bolt.ember"). */
export function fakeSequencerDatabase(known = []) {
  const flatten = (obj, pre) => Object.entries(obj).flatMap(([k, v]) => {
    const path = `${pre}.${k}`;
    if (typeof v === "string") return [path.replace(/\.file$/, "")];
    if (Array.isArray(v)) return [path];
    if (v && typeof v === "object") return "file" in v ? [path] : flatten(v, path);
    return [];
  });
  const db = {
    entries: {}, privateModules: [], flattenedEntries: [...known], flattenedEntriesAdvanced: [], inverseFlattenedEntries: new Map(),
    registered: [], partial: [],
    registerEntries(name, tree, isPrivate = false, override = false) {
      if (name.includes(".")) throw new Error("Sequencer | Database | registerEntries | module name must not contain periods");
      db.registered.push([name, tree, isPrivate, override]);
      db.flattenedEntries = [...new Set([...db.flattenedEntries, ...flatten(tree, name)])];
      db.entries[name] = override ? tree : { ...db.entries[name], ...tree };
      return true;
    },
    entryExists(s) {
      if (typeof s !== "string" || !s.trim()) throw new Error("Sequencer | Database | entryExists | inString must be a non-empty string");
      s = s.trim().replace(/\[[0-9]+]$/, "");
      const match = db.flattenedEntries.find((k) => k.startsWith(s));
      // sequencer 4.3.2 sequencer-database.js entryExists: a match that is neither the key nor a dot-delimited child is a "partial segment prefix" (warned, to be removed).
      if (match && match !== s && !match.startsWith(`${s}.`)) db.partial.push(s);
      return !!match;
    },
    getEntry(s, { softFail = false } = {}) {
      if (!db.entryExists(s)) { if (softFail) return false; throw new Error(`Sequencer | Database | getEntry | Could not find ${s} in database`); }
      return s.split(".").reduce((v, p) => v?.[p], db.entries) ?? false;
    },
  };
  return db;
}

/**
 * A Sequence class that logs what is built: every section (effect, sound, ...) is a chain where any call returns the
 * section, except a new section kind or play(), which go to the sequence as in Sequencer; `log` lists the section kinds, `calls[i]` the [method, ...args] made on section i; `played` counts play().
 */
export function fakeSequence() {
  const rec = { log: [], calls: [], played: 0 };
  class Sequence {
    constructor(...args) { this.args = args; }
    play() { rec.played++; return Promise.resolve(this); }
  }
  const KINDS = ["effect", "sound", "wait", "animation", "macro", "thenDo"];
  for (const kind of KINDS) {
    Sequence.prototype[kind] = function (...a) {
      rec.log.push(kind);
      const row = a.length ? [["args", ...a]] : [];
      rec.calls.push(row);
      const seq = this;
      const p = new Proxy({}, { get: (_, n) => (n === "then" ? undefined : n === "play" || KINDS.includes(n) ? (...b) => seq[n](...b) : (...b) => { row.push([n, ...b]); return p; }) });
      return p;
    };
  }
  return { Sequence, ...rec, get log() { return rec.log; }, get calls() { return rec.calls; }, get played() { return rec.played; } };
}

/**
 * Sequencer's EffectManager as far as the module uses it: `persisted` lists effects as { data: { name } } (what Sequencer
 * keeps in scene flags across a reload); `effects` is the same list; getEffects({ name }) takes a string, with * as a
 * wildcard, or a RegExp, and no filter returns all; endEffects({ name }) removes those named and logs them in `ended`.
 */
export function fakeEffectManager(persisted = []) {
  const em = { persisted, ended: [], get effects() { return em.persisted; } };
  const match = (q, n) => (q instanceof RegExp ? q.test(n) : String(q).includes("*") ? new RegExp(`^${String(q).split("*").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(n) : q === n);
  em.getEffects = ({ name } = {}) => em.persisted.filter((e) => name === undefined || match(name, e.data?.name ?? ""));
  em.endEffects = ({ name } = {}) => { em.ended.push({ name }); em.persisted = em.persisted.filter((e) => name !== undefined && !match(name, e.data?.name ?? "")); };
  return em;
}

/** Sequencer (Database and EffectManager, which is what the module uses) and the global Sequence class. */
export function fakeSequencer(known = []) {
  const seq = fakeSequence();
  // Sequencer.Preloader (modules/sequencer/dist/sequencer.js SequencerPreloader): preload(srcs) loads here, preloadForClients(srcs) on every client; both resolve when done. `calls` logs [method, srcs].
  const Preloader = { calls: [], preload(s) { Preloader.calls.push(["preload", s]); return Promise.resolve(0); }, preloadForClients(s) { Preloader.calls.push(["preloadForClients", s]); return Promise.resolve(); } };
  return { Sequencer: { Database: fakeSequencerDatabase(known), EffectManager: fakeEffectManager(), Preloader }, Sequence: seq.Sequence, record: seq };
}

/**
 * Put the fakes on globalThis. Options: isGM, activeGM, settings (values by "ns.key"), sequencer (true or a key list),
 * game (extra game fields), foundry (extra foundry fields). Returns the pieces and restore(), which puts back what was there.
 */
export function installFoundry({ isGM = true, activeGM, settings = {}, sequencer = false, game = {}, foundry = {} } = {}) {
  const names = ["game", "Hooks", "foundry", "Sequencer", "Sequence"];
  const saved = Object.fromEntries(names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  const hooks = fakeHooks();
  const s = fakeSettings(settings);
  const { user, users } = fakeUsers({ isGM, activeGM: activeGM ?? isGM });
  const seq = sequencer ? fakeSequencer(Array.isArray(sequencer) ? sequencer : []) : null;
  const g = { user, users, settings: s, i18n: { localize: (k) => k, format: (k) => k }, modules: new Collection(), packs: new Collection(),
    items: new Collection(), actors: new Collection(), folders: new Collection(), ...game };
  globalThis.game = g;
  globalThis.Hooks = hooks;
  globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, ...foundry };
  if (seq) { globalThis.Sequencer = seq.Sequencer; globalThis.Sequence = seq.Sequence; }
  const restore = () => { for (const n of names) { if (saved[n]) Object.defineProperty(globalThis, n, saved[n]); else delete globalThis[n]; } };
  return { game: g, hooks, settings: s, user, users, sequencer: seq, restore };
}
