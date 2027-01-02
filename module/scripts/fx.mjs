/**
 * Spell effects. Our own video and sound families are listed in an effects manifest (fx.json, next to the token catalog),
 * downloaded per family into the GM's data folder like tokens (free from our host, premium through the Patreon pass),
 * registered with Sequencer under the namespace "ddt-vault", and played from a per-activity item flag:
 *   flags["ddt-vault"].fx = { "<activity id>" | "*": { cast, travel, impact, sound, scale } }
 * where each step names a Sequencer key under our namespace, "<family>.<colour>" (cast: a disk under the caster; travel: a
 * projectile from the caster to each target, with distance variants; impact: a burst at each target or placed template;
 * sound: a sound at the start). Runs only on the client of the user who used the activity; Sequencer broadcasts it.
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 *
 * Manifest (schema 1): { schema, updated, families: [ { id: "<family>-<colour>", family, colour, title, kind, tier, rev,
 *   template?: [grid px, start pad, end pad], markers?: { loop: { start, end }, forcedEnd },
 *   files: [ { key, type: "video"|"audio", distance?: ft, duration: ms, size?: px, bytes } ] } ] }
 * Keys are "fx/<id>/<name>-<10 hex>.webm|ogg" for free families and "t<tier>/fx/..." for premium ones.
 */
import { ID, L, esc, artBase, makeFolder } from "./catalog.mjs";
import { fetchPremium, unlocked } from "./patron.mjs";
import { hostBase, noteLiveKeys } from "./channel.mjs";

/** Where free effect files are read from: the module's own copy on a local-art test install, else the channel's host. */
const fxUrl = (key) => `${game.modules?.get(ID)?.flags?.localArt ? artBase() : hostBase(undefined, key)}${key}`;

/** The Sequencer namespace (no periods allowed). It need not match a module id. */
export const NAMESPACE = ID;
/** The newest manifest layout this version understands. */
export const SCHEMA = 1;
export const KINDS = ["projectile", "disk", "burst", "aura", "cone", "wall", "impact", "sound", "melee", "zone", "mark"];
/** Art is drawn at 200 px per 5 ft grid square (the JB2A and Boss Loot convention). */
const GRID_PX = 200;

const word = /^[a-z0-9-]+$/;
const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const baseName = (key) => key.split("/").pop();
const prefix = (tier) => (tier > 0 ? `t${tier}/` : "");

const validFile = (f, c) => !!f && typeof f.key === "string" && f.key.startsWith(`${prefix(c.tier)}fx/${c.id}/`)
  && new RegExp(`^${prefix(c.tier)}fx/${c.id}/[a-z0-9-]+-[0-9a-f]{10}\\.${c.kind === "sound" ? "ogg" : "webm"}$`).test(f.key)
  && f.type === (c.kind === "sound" ? "audio" : "video")
  && (f.distance == null || (c.kind !== "sound" && Number.isInteger(f.distance) && f.distance >= 1 && f.distance <= 300))
  && num(f.duration, 0, 600000) && (f.size == null || num(f.size, 1, 8000)) && num(f.bytes, 0, 50e6);
/** One manifest family that is safe to download, register and show. The manifest is read from the network, so all of it is checked. */
export function validFamily(c) {
  return !!c && [c.id, c.family, c.colour].every((s) => typeof s === "string" && word.test(s)) && c.id === `${c.family}-${c.colour}`
    && typeof c.title === "string" && typeof c.rev === "string" && KINDS.includes(c.kind)
    && Number.isInteger(c.tier) && c.tier >= 0 && c.tier <= 9
    && (c.template == null || (Array.isArray(c.template) && c.template.length === 3 && c.template.every((n) => num(n, 0, 4000))))
    && (c.markers == null || (num(c.markers.loop?.start, 0, 600000) && num(c.markers.loop?.end, 0, 600000) && num(c.markers.forcedEnd, 0, 600000)))
    && Array.isArray(c.files) && c.files.length > 0 && c.files.every((f) => validFile(f, c));
}
/** The valid families of a manifest this version can read, or null (not a manifest, or a newer schema: wait for a module update). */
export function usable(j) {
  if (!j || !Array.isArray(j.families) || (j.schema ?? 1) > SCHEMA) return null;
  return j.families.filter(validFamily);
}

/** The effects folder: a sibling of the token folder ("ddt-vault/tokens" -> "ddt-vault/fx"). */
export const fxFolderOf = (tokenFolder) => {
  const parts = String(tokenFolder ?? "").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  parts.pop();
  return [...parts, "fx"].join("/");
};
/** Where a family's file lands in the GM's data folder. */
export const localPath = (c, f, root) => `${root}/${c.id}/${baseName(f.key)}`;

/** "none", "part" or "all" files of a family are in its folder. have: Set of file names. */
export function stateOf(c, have = new Set()) {
  const n = c.files.filter((f) => have.has(baseName(f.key))).length;
  return n === 0 ? "none" : n === c.files.length ? "all" : "part";
}

/**
 * The Sequencer entries for the files that exist: { <family>: { <colour>: { file, _template?, _markers? } } }. A file with a
 * distance becomes a range key ("30ft"); several takes at one distance, or several plain files, become a list (Sequencer picks one).
 * have: Map family id -> Set of file names present.
 */
export function entriesOf(families, have, root) {
  const tree = {};
  for (const c of families) {
    const here = have.get(c.id);
    const files = c.files.filter((f) => here?.has(baseName(f.key)));
    if (!files.length) continue;
    const pick = (list) => (list.length === 1 ? list[0] : list);
    const paths = (list) => pick(list.map((f) => localPath(c, f, root)));
    const ranged = files.filter((f) => f.distance);
    let file;
    if (ranged.length) {
      file = {};
      for (const f of ranged) (file[`${String(f.distance).padStart(2, "0")}ft`] ??= []).push(f);
      for (const k of Object.keys(file)) file[k] = paths(file[k]);
    } else file = paths(files);
    const template = c.template ?? (c.kind === "sound" ? null : [GRID_PX, 0, 0]);
    (tree[c.family] ??= {})[c.colour] = { file, ...(template ? { _template: template } : {}), ...(c.markers && c.kind !== "sound" ? { _markers: c.markers } : {}) };
  }
  return tree;
}
/** The manifest kind of each key: { "cone.ember": "cone", "deluxe.breath-pyre": "cone" }. Sound families are left out. */
export function kindsOf(families) {
  return Object.fromEntries(families.filter((c) => c.kind !== "sound").map((c) => [`${c.family}.${c.colour}`, c.kind]));
}
/** The longest take of each key, in ms: { "bolt.ember": 1300 }. */
export function durationsOf(families) {
  return Object.fromEntries(families.map((c) => [`${c.family}.${c.colour}`, Math.max(...c.files.map((f) => f.duration))]));
}

/** Take our namespace out of Sequencer's database. Registering a smaller tree over a bigger one throws otherwise (stale flattened entries). */
function clearNamespace(db) {
  const pre = `${NAMESPACE}.`;
  if (db.entries && NAMESPACE in db.entries) delete db.entries[NAMESPACE];
  if (Array.isArray(db.flattenedEntries)) db.flattenedEntries = db.flattenedEntries.filter((e) => !e.startsWith(pre));
  if (Array.isArray(db.flattenedEntriesAdvanced)) db.flattenedEntriesAdvanced = db.flattenedEntriesAdvanced.filter((e) => !String(e?.path).startsWith(pre));
  if (db.inverseFlattenedEntries instanceof Map) for (const [k, v] of [...db.inverseFlattenedEntries]) if (String(v).startsWith(pre)) db.inverseFlattenedEntries.delete(k);
}
/** A sound must never loop on its markers (an older stored tree may still carry them): the tree with them taken off the "sound" family. */
export function withoutSoundMarkers(tree) {
  if (!tree?.sound || !Object.values(tree.sound).some((e) => e && typeof e === "object" && "_markers" in e)) return tree;
  const sound = Object.fromEntries(Object.entries(tree.sound).map(([k, e]) => { if (e && typeof e === "object" && "_markers" in e) { const { _markers, ...rest } = e; return [k, rest]; } return [k, e]; }));
  return { ...tree, sound };
}
/** Register a ready tree with Sequencer (our old entries are removed first, so a re-register after a download replaces them). False when there is nothing to do or Sequencer refused; never throws. */
export function registerTree(tree, S = globalThis.Sequencer) {
  preloaded.clear();
  const db = S?.Database;
  if (!db?.registerEntries || !tree || !Object.keys(tree).length) return false;
  try { clearNamespace(db); return db.registerEntries(NAMESPACE, withoutSoundMarkers(tree), false, true) !== false; }
  catch (e) { console.warn(`${ID} | effects not registered`, e); return false; }
}
export const registerEntries = (families, have, root, S = globalThis.Sequencer) => registerTree(entriesOf(families, have, root), S);

/* ---- the per-activity flag ---- */

const KEY = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const STEP_KEYS = ["cast", "travel", "impact", "after", "sound", "travelSound", "transfer", "transferImpact"];
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
/** The cleaned fx entry (each step a key, or an ordered list of keys: the first one registered plays) for an activity (its own id, else "*"), or null. Pure. */
export function fxOf(item, activity) {
  const all = item?.flags?.[ID]?.fx ?? item?.getFlag?.(ID, "fx");
  const raw = all && activity ? (all[activity.id] ?? all["*"]) : null;
  if (!raw || typeof raw !== "object") return null;
  const out = {};
  for (const k of STEP_KEYS) {
    const v = typeof raw[k] === "string" ? raw[k] : Array.isArray(raw[k]) ? raw[k].filter((x) => typeof x === "string" && KEY.test(x)) : null;
    if (typeof v === "string" ? KEY.test(v) : v?.length) out[k] = v;
  }
  if (!Object.keys(out).length) return null;
  if (typeof raw.scale === "number" && Number.isFinite(raw.scale)) out.scale = Math.min(4, Math.max(0.25, raw.scale));
  return out;
}

/**
 * Whether a whole fx flag (what a recipe may set on an item) is well formed: { "*" | activityId: { <step>: key | [keys], scale? } },
 * every key shaped like a Sequencer key, only the known steps, at least one step per entry. Pure; the same rules fxOf cleans by.
 */
export function validFxFlag(f) {
  const obj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
  const key = (k) => typeof k === "string" && KEY.test(k);
  if (!obj(f) || !Object.keys(f).length) return false;
  return Object.entries(f).every(([id, e]) => (id === "*" || /^[A-Za-z0-9]{1,32}$/.test(id)) && obj(e) && Object.keys(e).every((k) => k === "scale" || STEP_KEYS.includes(k))
    && STEP_KEYS.some((k) => k in e) && STEP_KEYS.every((k) => !(k in e) || key(e[k]) || (Array.isArray(e[k]) && e[k].length > 0 && e[k].every(key)))
    && (e.scale == null || (typeof e.scale === "number" && Number.isFinite(e.scale))));
}

/** Every Sequencer key named by the fx flags of the given items (any activity entry, any step, every key of a list). Pure. */
export function keysOf(items) {
  const keys = new Set();
  for (const item of items) {
    const all = item?.flags?.[ID]?.fx;
    if (all && typeof all === "object") for (const e of Object.values(all)) for (const k of STEP_KEYS) for (const x of asList(e?.[k])) if (typeof x === "string" && KEY.test(x)) keys.add(x);
  }
  return keys;
}
/** The families those keys stand for (key "a.b" is family id "a-b") that are not complete yet and that this patron may fetch (free always, premium with a valid pass). Pure. */
export function missingFamilies(keys, families, have, patron = {}) {
  const ids = new Set([...keys].map((k) => k.replace(".", "-")));
  // A sound key may stand for its distance variants ("sound.bolt-ember" -> sound-bolt-ember-05ft ... -90ft).
  const wanted = (c) => ids.has(c.id) || (c.id.startsWith("sound-") && /-\d\dft$/.test(c.id) && ids.has(c.id.replace(/-\d\dft$/, "")));
  return families.filter((c) => wanted(c) && stateOf(c, have.get(c.id)) !== "all" && (c.tier === 0 || unlocked(c, patron)));
}
/** Fetch the families the given items need. Null when there is no Sequencer or nothing is missing; else { families, files }. Deps for tests. */
export async function ensureFx(items, { families, have, patron, sequencer, download, refresh }) {
  if (!sequencer) return null;
  const need = missingFamilies(keysOf(items), families, have, patron);
  if (!need.length) return null;
  return { families: need.length, files: await downloadThenRefresh(need, download, refresh) };
}
/** Download each family, and register whatever arrived even when a later family fails (the error is rethrown after the refresh). Returns the files fetched. */
export async function downloadThenRefresh(need, download, refresh) {
  let files = 0;
  try { for (const c of need) files += await download(c); }
  finally { await refresh(); }
  return files;
}

/**
 * Automated Animations matches an item by its name. Its per-item flags count only with a schema version (5 in AA 8), so
 * flags.autoanimations.isEnabled = false alone does nothing. This opt-out is honoured: { killAnim: true, version: 5 }.
 * (Or rename the item, or turn AA off for it in AA's own menu.)
 */
export const AA_OPTOUT = { killAnim: true, version: 5 };
/** Automated Animations would also animate this item (our flag is set and AA's opt-out is not on it). */
export const aaConflict = (item) => {
  if (!game.modules.get("autoanimations")?.active || !item?.flags?.[ID]?.fx) return false;
  const aa = item.flags.autoanimations;
  return !(Number(aa?.version) >= AA_OPTOUT.version && (aa.killAnim || aa.isEnabled === false));
};

/* ---- area shapes and sound distance ---- */

/** length and width in pixels of a line (dnd5e 6 shape { type: "line", length, width }; an older "ray" template: distance and width in grid units), only when there is one. */
const lineOf = (s, t, px) => {
  const ray = t?.t === "ray" && s === t && px;
  const length = ray ? (t.distance != null ? t.distance * px : null) : s.length ?? null;
  const width = ray ? (t.width != null ? t.width * px : null) : s.width ?? null;
  return { ...(length != null ? { length } : {}), ...(width != null ? { width } : {}) };
};
/** A placed template, whatever dnd5e gave: a region document (its first shape holds x, y, rotation, radius, angle, type) or an older template document. radius in pixels. */
export function templateOf(t, grid = {}) {
  const s = t?.shapes?.[0] ?? t ?? {};
  const px = grid.size && grid.distance ? grid.size / grid.distance : null;
  return {
    x: s.x ?? t?.x, y: s.y ?? t?.y, rotation: s.rotation ?? t?.direction ?? 0,
    radius: s.radius ?? (t?.distance != null && px && t?.t !== "ray" ? t.distance * px : null), angle: s.angle ?? t?.angle ?? null,
    type: s.type ?? (t?.t === "ray" ? "line" : t?.t) ?? null, ...(t?.uuid ? { uuid: t.uuid } : {}),
    // A line or wall (dnd5e 6: shape { type: "line", length px, width }; an older "ray" template: distance and width in grid units).
    ...lineOf(s, t, px),
  };
}
/** Where a template's far end is (the cone's tip along its centre line): rounded to a pixel. */
const farEnd = (t, k = 1) => ({ x: Math.round(t.x + Math.cos((t.rotation * Math.PI) / 180) * (t.radius ?? t.length) * k), y: Math.round(t.y + Math.sin((t.rotation * Math.PI) / 180) * (t.radius ?? t.length) * k) });
/** Sequencer's distance variants, as the grid squares from which each one plays (its own rule for a range key). */
const FT_SQUARES = { "05ft": 0, "15ft": 2, "30ft": 5, "60ft": 9, "90ft": 15 };
/** The key to play for a sound step: the key itself when registered, else its distance variant ("<key>-30ft") that the travel video's range picks for that many grid squares. Null when neither exists. */
export function soundKey(key, known, squares) {
  // Variants first: Sequencer reports a plain parent key as existing (partial-prefix match), and playing it picks a random child.
  const have = Object.keys(FT_SQUARES).filter((ft) => known.has(`${key}-${ft}`));
  if (!have.length) return known.has(key) ? key : null;
  const n = Number.isFinite(squares) ? squares : 5;
  const at = have.filter((ft) => FT_SQUARES[ft] <= n).pop() ?? have[0];
  return `${key}-${at}`;
}
const BURSTISH = /^(burst|sunrise)\./;
/** Keys that are drawn along a line between two points (their video comes in distance variants). */
const LINEISH = /^(wall|beam)\./;

/**
 * The steps to play, in order. targets: things to aim at (tokens); templates: placed template points { x, y }; known: Set of
 * keys Sequencer has; durations: ms by key; mode: "on" | "silent" | "off". `wait` is for Sequencer's waitUntilFinished
 * (negative: start the next step that long before this one ends); null: do not wait.
 */
export function plan(flag, { targets = [], templates = [], known, durations = {}, mode = "on", squares, ranged = new Set(), held = false, notes = [], kinds = {}, missed = null }) {
  if (mode === "off" || !flag) return [];
  // A step is a key or an ordered list; the first one Sequencer has is the one that plays (the free core can back up a deluxe set).
  const pick = (v) => asList(v).find((k) => known.has(k)) ?? null;
  const f = { ...flag, sound: asList(flag.sound).map((k) => soundKey(k, known, squares)).find(Boolean) ?? null, cast: pick(flag.cast), travel: pick(flag.travel), impact: pick(flag.impact), after: pick(flag.after), travelSound: asList(flag.travelSound).map((k) => soundKey(k, known, squares)).find(Boolean) ?? null, transfer: pick(flag.transfer), transferImpact: pick(flag.transferImpact) };
  flag = f;
  const ok = (k) => !!k;
  const cones = (t) => t.type === "cone" && t.radius > 0;
  // Bolts fly to targets, else to placed points (a cone starts at the caster, so nothing flies to it). Impacts fill the placed area when there is one.
  const aim = targets.length ? targets : templates.filter((t) => !cones(t));
  const hits = templates.length ? templates : targets;
  const scale = flag.scale ?? 1;
  const steps = [];
  // What a key is comes from its manifest kind (kinds), so a premium key such as "deluxe.breath-pyre" behaves like its kind. Without kinds (an older stored tree) the name decides.
  const isZone = (k) => kinds[k] === "zone" || k.startsWith("zone-") || kinds[k] === "wall" || k.startsWith("wall.");
  const kindOf = (k) => kinds[k] ?? (k.startsWith("cone.") ? "cone" : LINEISH.test(k) ? "wall" : null);
  const isRanged = (k) => ranged.has(k) || ["wall", "projectile", "melee"].includes(kindOf(k)) || LINEISH.test(k);
  const lines = (t) => t.type === "line" && t.length > 0;
  if (ok(flag.sound) && mode !== "silent") steps.push({ role: "sound", db: flag.sound, at: "caster", wait: null, ms: durations[flag.sound] > 0 ? durations[flag.sound] : null });
  const later = (ok(flag.travel) && aim.length) || (ok(flag.impact) && hits.length);
  if (ok(flag.cast)) steps.push({ role: "cast", db: flag.cast, at: "caster", scale, wait: later ? -Math.round((durations[flag.cast] ?? 1000) * 0.5) : null });
  const point = (a) => (targets.length ? a : { x: a.x, y: a.y });
  if (ok(flag.travel)) aim.forEach((to, i) => steps.push({ role: "travel", db: flag.travel, at: "caster", to: point(to), ...(missed?.has(to) ? { missed: true } : {}), wait: i === aim.length - 1 && ok(flag.impact) ? -Math.round((durations[flag.travel] ?? 800) * 0.25) : null }));
  // The bolts' or darts' own sound, when they start a while after the cast: it follows the travel step (see alignSound).
  if (ok(flag.travelSound) && mode !== "silent" && flag.travelSound !== flag.sound && steps.some((s) => s.role === "travel")) steps.push({ role: "sound", db: flag.travelSound, at: "caster", wait: null, ms: durations[flag.travelSound] > 0 ? durations[flag.travelSound] : null, chain: "travel" });
  // Where an impact key lands on a placed point or area: stretched on a line or cone, sized to a circle, else scaled.
  const place = (db, h) => {
    if (lines(h) && isRanged(db)) return { role: "impact", db, at: { x: h.x, y: h.y }, to: farEnd(h), wait: null };
    if (!templates.length) return { role: "impact", db, at: h, scale: flag.scale ?? (BURSTISH.test(db) ? 0.5 : 1), wait: null };
    if (cones(h)) return kindOf(db) === "cone" ? { role: "impact", db, at: { x: h.x, y: h.y }, to: farEnd(h), scale, wait: null } : { role: "impact", db, at: farEnd(h, 0.5), scale, wait: null };
    if (h.type === "circle" && h.radius > 0) return { role: "impact", db, at: { x: h.x, y: h.y }, size: Math.round(2 * h.radius * scale), scale, wait: null };
    return { role: "impact", db, at: { x: h.x, y: h.y }, scale, wait: null };
  };
  if (ok(flag.impact)) {
    for (const h of hits) {
      const st = place(flag.impact, h);
      // A zone (a looping ground effect) on a placed template stays until the template is deleted or the concentration ends.
      if (templates.length && h.uuid && isZone(flag.impact)) st.zone = h.uuid;
      steps.push(st);
    }
  }
  // After the impact, on the ground, a little later (the scorch under a fireball).
  if (ok(flag.after)) for (const h of hits) steps.push({ ...place(flag.after, h), below: true, delay: Math.round((durations[flag.impact] ?? 1500) * 0.4) });
  // Transfer (Life Exchange: drain one creature, heal another): a bolt from the first target to the second, then an optional burst on the second. Fewer than two targets: skipped.
  if (ok(flag.transfer) && targets.length >= 2) {
    const [from, to] = targets, burst = ok(flag.transferImpact);
    steps.push({ role: "transfer", db: flag.transfer, from, to, wait: burst ? -Math.round((durations[flag.transfer] ?? 800) * 0.25) : null });
    if (burst) steps.push({ role: "transferImpact", db: flag.transferImpact, at: to, scale: flag.scale ?? (BURSTISH.test(flag.transferImpact) ? 0.5 : 1), wait: null });
  }
  // A distance-variant key needs two points: with none, Sequencer fails on the bare entry, so the step is skipped (and says so).
  const out = steps.filter((st) => {
    if (st.to || !isRanged(st.db) || st.role === "sound") return true;
    notes.push(`${st.role} ${st.db} has distance variants and nothing to stretch to (no target or line): skipped`);
    return false;
  });
  if (held) hold(out, durations);
  return out;
}
/** Held effects (the caster concentrates): the cast disk and the bolts stay until ended, so nothing can wait for them; later steps start by delay instead. */
function hold(steps, durations) {
  let base = 0, t = 0;
  for (const st of steps) {
    if (st.role === "impact") { if (t) st.delay = t; continue; }
    if (st.role !== "cast" && st.role !== "travel") continue;
    st.hold = true;
    const d = durations[st.db] ?? (st.role === "cast" ? 1000 : 800);
    if (st.role === "travel" && base) st.delay = base;
    if (st.wait != null) { if (st.role === "cast") base = t = Math.round(d * 0.5); else t = base + Math.round(d * 0.75); st.wait = null; }
  }
}

/** A wait so long that the next section starts the moment the effect is ready: Sequencer waits for the effect's duration to be known (its file loaded), then this negative time has already passed. */
const UNTIL_READY = -1e7;
/**
 * Sound and picture start together: the sound is not played in parallel with the first effect (which waits for its file, and can start
 * 50-600 ms late) but as the section right after it, released when that effect is ready. The wait the effect had (so the next step
 * still starts when it was designed to) moves to the sound. Left as it was when the first effect is held (a persisted effect never
 * releases), when there is no sound or effect, or when a needed length is unknown. Pure.
 */
export function alignSound(steps, durations = {}) {
  let out = steps;
  const main = out.find((s) => s.role === "sound" && !s.chain), first = out.find((s) => s.role !== "sound");
  if (main && first) out = chainSound(out, main, first, durations) ?? out;
  // A sound that belongs to a later step (the darts after the cast) is released by that step; when that cannot be, it starts when the step is due.
  for (const snd of out.filter((s) => s.role === "sound" && s.chain)) {
    const next = chainSound(out, snd, out.find((s) => s.role === snd.chain), durations);
    if (next) { out = next; continue; }
    const cast = out.find((s) => s.role === "cast"), wait = cast?.origWait ?? cast?.wait, dC = durations[cast?.db];
    const delay = wait != null && dC > 0 ? Math.max(0, dC + wait) : 0;
    out = out.map((s) => (s === snd ? { ...s, ...(delay ? { delay } : {}) } : s));
  }
  return out;
}
/** The steps with `snd` moved right after `eff`, which waits for its own start; null when that cannot be done. */
function chainSound(steps, snd, eff, durations) {
  if (!snd || !eff || eff.hold || eff.zone || eff.sync) return null;
  const dE = durations[eff.db];
  if (eff.wait != null && !(dE > 0 && snd.ms > 0)) return null;
  const out = [];
  for (const st of steps) {
    if (st === snd) continue;
    if (st === eff) out.push({ ...eff, sync: true, origWait: eff.wait, wait: null }, { ...snd, wait: eff.wait == null ? null : Math.round(dE + eff.wait - snd.ms) });
    else out.push(st);
  }
  return out;
}

/**
 * When the steps' effect reaches the creatures, in ms after they start playing (Sequencer runs sections in order; a section with
 * waitUntilFinished(w) lets the next start at its own start + its length + w, others let it start at once). The moment is the first
 * impact's start plus 30% of it (at most 300 ms: a cone or burst spreading over them); with no impact, the end of the last bolt;
 * else the end of the last effect (held ones count as their start). A sound alone lands nothing (0). Pure.
 */
export function landingMs(steps, durations = {}) {
  const dur = (st) => (st.role === "sound" ? st.ms ?? durations[st.db] ?? 0 : durations[st.db] ?? (st.role === "cast" ? 1000 : st.role === "travel" || st.role === "transfer" ? 800 : 1000));
  let t = 0, impact = null, bolt = null, end = 0;
  for (const st of steps) {
    const start = t + (st.delay ?? 0);
    if (st.role !== "sound") {
      if (impact == null && (st.role === "impact" || st.role === "transferImpact")) impact = start + Math.min(300, Math.round(dur(st) * 0.3));
      if (st.role === "travel" || st.role === "transfer") bolt = Math.max(bolt ?? 0, start + dur(st));
      end = Math.max(end, start + (st.hold || st.zone ? 0 : dur(st)));
    }
    if (st.sync) t = start;
    else if (st.wait != null) t = start + dur(st) + st.wait;
  }
  return Math.max(0, Math.round(impact ?? bolt ?? end));
}

/** Files already asked for this session: a repeat play does not wait. */
const preloaded = new Set();
export const resetPreloaded = () => preloaded.clear();
/**
 * Have every file of the steps in the cache before they play, on every client for a GM (Sequencer broadcasts the effect, and a player's
 * client would otherwise load it on arrival), on this one otherwise. Each file once per session; never waits longer than opts.ms. True when asked.
 */
export async function preloadSteps(steps, S = globalThis.Sequencer, { ms = 2500 } = {}) {
  const P = S?.Preloader;
  const keys = [...new Set(steps.map((st) => `${NAMESPACE}.${st.db}`))].filter((k) => !preloaded.has(k));
  if (!keys.length || !P?.preload) return false;
  keys.forEach((k) => preloaded.add(k));
  let timer;
  try {
    // A GM's client also tells the others to cache the files, but never waits for them: one slow client must not delay the first play.
    if (game.user?.isGM && P.preloadForClients) Promise.resolve(P.preloadForClients(keys)).catch(() => {});
    const job = P.preload(keys);
    await Promise.race([Promise.resolve(job), new Promise((r) => { timer = setTimeout(r, ms); timer.unref?.(); })]);
  } catch (e) { keys.forEach((k) => preloaded.delete(k)); console.warn(`${ID} | effects not preloaded`, e); } finally { clearTimeout(timer); }
  return true;
}

/** Play the steps. opts.name: held steps (cast, travel) persist under this name until Sequencer.EffectManager.endEffects({ name }). */
export function run(steps, Seq, src, opts = {}) {
  const seq = new Seq();
  for (const st of steps) {
    const db = `${NAMESPACE}.${st.db}`;
    // A sound plays once: no markers, and it ends at its known length (a looped bed would otherwise never stop).
    if (st.role === "sound") { const s = seq.sound().file(db).volume(0.8); if (st.ms > 0) s.duration(st.ms); if (st.delay) s.delay(st.delay); if (st.wait != null) s.waitUntilFinished(st.wait); continue; }
    const e = seq.effect().file(db);
    if (st.delay) e.delay(st.delay);
    if (st.hold && opts.name) { e.persist().name(opts.name); if (src && (st.role === "cast" || st.role === "travel")) e.attachTo(src, st.role === "travel" ? { followRotation: false } : undefined); }
    if (st.role === "cast") { e.atLocation(src); if (!st.above) e.belowTokens(); e.scaleToObject(2.5 * st.scale); }
    else if (st.role === "travel") { e.atLocation(src).stretchTo(st.to); if (st.missed) e.missed(); }
    else if (st.role === "transfer") e.atLocation(st.from).stretchTo(st.to);
    else if (st.role === "transferImpact") e.atLocation(st.at).scale(st.scale);
    else if (st.to) e.atLocation(st.at).stretchTo(st.to);
    else if (st.size) e.atLocation(st.at).size(st.size);
    else e.atLocation(st.at).scale(st.scale);
    if (st.zone) e.persist().name(zoneName(st.zone)).belowTokens();
    else if (st.below) e.belowTokens();
    if (st.sync) e.waitUntilFinished(UNTIL_READY);
    else if (st.wait != null) e.waitUntilFinished(st.wait);
  }
  return seq.play();
}

/** The keys of a flag that Sequencer has (a sound key may stand for its distance variants). has: key -> boolean. */
export function knownKeys(flag, has) {
  const known = new Set();
  for (const k of STEP_KEYS.flatMap((s) => asList(flag[s]))) {
    if (has(k)) known.add(k);
    for (const ft of Object.keys(FT_SQUARES)) if (has(`${k}-${ft}`)) known.add(`${k}-${ft}`);
  }
  return known;
}

/** Play an activity's effects for everyone (Sequencer broadcasts). False when nothing was played. */
export async function playFx(activity, results, S = globalThis.Sequencer) {
  return playFlag(fxOf(activity?.item, activity), activity, results, S);
}
/**
 * Play one fx entry (a cleaned flag, or an automatic recipe) for an activity. opts.hold: keep a concentration spell's cast and beams
 * until it ends (default yes); opts.missed: a Set of target tokens the attack missed (their impacts are dropped, their bolts fly wide);
 * opts.onSteps(steps, durations): what will play, before the files are cached; opts.onRun(): the moment it starts playing.
 */
/**
 * Is this a registered Sequencer entry, by its full name or as a dot-delimited parent ("ddt-vault.arrow.steel" over its ".05ft" children)?
 * Never by a partial segment: Sequencer's entryExists also matches "ddt-vault.sound.flask-ember" to "...flask-ember-15ft", warns that this
 * will be removed, and playing such a name picks a random child. Reads Sequencer.Database.flattenedEntries (cached per list); without it,
 * falls back to entryExists.
 */
const exactCache = new WeakMap();
export function entryExact(S, path) {
  const db = S?.Database, list = db?.flattenedEntries;
  if (!Array.isArray(list)) return !!db?.entryExists?.(path);
  let c = exactCache.get(list);
  if (!c || c.n !== list.length) {
    const set = new Set();
    for (const e of list) { const p = String(e).split("."); for (let i = 1; i <= p.length; i++) set.add(p.slice(0, i).join(".")); }
    c = { n: list.length, set };
    exactCache.set(list, c);
  }
  return c.set.has(path);
}

export async function playFlag(flag, activity, results, S = globalThis.Sequencer, opts = {}) {
  // Sequence is a global of Sequencer (there is no Sequencer.Sequence).
  const Seq = globalThis.Sequence ?? S?.Sequence;
  if (!flag || !Seq || !S?.Database?.entryExists) return false;
  const mode = game.settings.get(ID, "fx");
  if (mode === "off") return false;
  const has = (k) => entryExact(S, `${NAMESPACE}.${k}`);
  const known = knownKeys(flag, has);
  const src = activity.actor?.getActiveTokens?.()?.[0] ?? null;
  const grid = globalThis.canvas?.scene?.grid;
  const templates = (results?.templates ?? []).map((t) => templateOf(t, grid)).filter((t) => Number.isFinite(t.x) && Number.isFinite(t.y));
  const targets = [...(game.user.targets ?? [])];
  const first = (targets[0] ?? templates[0]);
  const from = src?.center, to = first?.center ?? first, gs = globalThis.canvas?.grid?.size;
  const squares = from && to && Number.isFinite(to.x) && gs ? Math.hypot(to.x - from.x, to.y - from.y) / gs : undefined;
  const ready = game.settings.get(ID, "fxReady");
  const holdKey = opts.hold === false ? null : heldUuid(activity);
  const notes = [], missed = opts.missed?.size ? opts.missed : null;
  let steps = plan(flag, { targets, templates, known, durations: ready?.durations ?? {}, mode, squares, ranged: rangedKeys(ready?.tree), held: !!holdKey && !!src, notes, kinds: ready?.kinds ?? {}, missed });
  if (missed) steps = steps.filter((st) => !(st.role === "impact" && missed.has(st.at)));
  if (notes.length) console.info(`${ID} | ${notes.join("; ")}`);
  if (!src) steps = steps.filter((s) => s.role === "sound" || s.at !== "caster");
  if (!steps.length) return false;
  steps = alignSound(steps, ready?.durations ?? {});
  opts.onSteps?.(steps, ready?.durations ?? {});
  await preloadSteps(steps, S);
  let name;
  if (holdKey && steps.some((s) => s.hold)) { endHeld(holdKey, S); name = heldName(holdKey, src, results); held.set(holdKey, [...(held.get(holdKey) ?? []), name]); heldAt.set(name, ++heldCount); }
  const zones = steps.filter((s) => s.zone).map((s) => zoneName(s.zone));
  if (holdKey && zones.length) held.set(holdKey, [...new Set([...(held.get(holdKey) ?? []), ...zones])]);
  if (name) lateEnd.set(name, Math.max(0, ...steps.map((s) => s.delay ?? 0)) + 500);
  opts.onRun?.();
  await run(steps, Seq, src, { name });
  return true;
}

/** The Sequencer keys ("wall.ember") whose registered entry has distance variants ("30ft"). tree: the stored ready tree. Pure. */
export function rangedKeys(tree) {
  const out = new Set();
  for (const [fam, colours] of Object.entries(tree ?? {})) for (const [col, e] of Object.entries(colours ?? {})) {
    const f = e?.file;
    if (f && typeof f === "object" && !Array.isArray(f) && Object.keys(f).some((k) => /^\d+ft$/.test(k))) out.add(`${fam}.${col}`);
  }
  return out;
}

/* ---- held effects: a concentration spell's disk and beams stay until concentration ends ---- */

/** Item uuid -> names of the persisted effects this client started for it. */
const held = new Map();
/** Held name -> ms after which a delayed step (the beam) may have started, so ending ends it once more. */
const lateEnd = new Map();
let heldCount = 0;
/** Held name -> the request number it was created under (a later end skips a name held again), and fallback name -> its concentration effect uuid once known. */
const heldAt = new Map();
const boundTo = new Map();
/** The item uuid to hold effects under when the activity needs concentration (dnd5e makes a concentration effect only then; the held effects end with it), else null. */
export function heldUuid(activity) {
  const item = activity?.item;
  if (!item?.uuid) return null;
  return activity.duration?.concentration ? item.uuid : null;
}
const isConcentration = (e) => !!(e?.statuses?.has?.("concentrating") || e?.system?.type === "concentrating");
const HELD = "ddt-held-";
/** Persisted zone effects are named for their template (region) uuid. */
export const ZONE = "ddt-zone-";
export const zoneName = (id) => `${ZONE}${id}`;
/** End the zone of a deleted template (the active GM; Sequencer broadcasts). True when there was one. */
export async function endZone(uuid, S = globalThis.Sequencer, sceneId) {
  const em = S?.EffectManager;
  if (!uuid || !em?.getEffects || !game.user?.isActiveGM) return false;
  const q = sceneId ? { name: zoneName(uuid), sceneId } : { name: zoneName(uuid) };
  try { if (!em.getEffects(q).length) return false; await em.endEffects(q); return true; } catch (e) { console.warn(`${ID} | zone not ended`, e); return false; }
}
/**
 * A deterministic name, so a held effect Sequencer keeps across a reload can be found again: by the concentration effect's uuid
 * when the results carry it, else by the item's uuid and the caster token's id (and a counter, so a recast never ends itself).
 */
function heldName(itemUuid, src, results) {
  const eff = (results?.effects ?? []).find((e) => isConcentration(e) && e.uuid);
  return eff ? `${HELD}e:${eff.uuid}` : `${HELD}i:${itemUuid}|${src?.id ?? src?.document?.id ?? ""}#${++heldCount}`;
}
/** Where a held name's effect can still be found: { item, alive }. */
function heldState(name) {
  const m = /^ddt-held-(e|i):(.*)$/.exec(name);
  if (!m) return null;
  try {
    if (m[1] === "e") {
      const eff = globalThis.fromUuidSync?.(m[2]);
      if (!eff || !isConcentration(eff)) return { item: null, alive: false };
      return { item: eff.flags?.dnd5e?.item?.uuid ?? null, alive: true };
    }
    const [item, rest] = m[2].split("|"), tokenId = rest.split("#")[0];
    const doc = globalThis.fromUuidSync?.(item);
    const scene = globalThis.canvas?.scene;
    if (!doc || (tokenId && scene?.tokens && !scene.tokens.get(tokenId))) return { item, alive: false };
    const conc = [...(doc.actor?.effects ?? [])].some((e) => isConcentration(e) && e.flags?.dnd5e?.item?.uuid === item);
    return { item, alive: conc };
  } catch { return { item: null, alive: true }; } // when unsure, leave it
}
/**
 * After a reload (ready, canvasReady): the active GM ends persisted held effects whose concentration effect, item or token no
 * longer resolves, and takes back the ones still live so deleting their concentration effect ends them. Returns how many it ended.
 */
export function sweepHeld(S = globalThis.Sequencer) {
  if (!game.user?.isActiveGM) return 0;
  const em = S?.EffectManager;
  if (!em) return 0;
  let list;
  try { list = em.effects ?? em.getEffects?.({}) ?? []; } catch { return 0; }
  const found = new Set([...list].map((e) => e?.data?.name).filter((n) => typeof n === "string" && n.startsWith(HELD)));
  let ended = 0;
  for (const name of [...list].map((e) => e?.data?.name).filter((n) => typeof n === "string" && n.startsWith(ZONE))) {
    let doc;
    try { doc = globalThis.fromUuidSync?.(name.slice(ZONE.length)); } catch { /* unresolved: gone */ }
    if (!doc) { try { em.endEffects({ name }); ended++; } catch (e) { console.warn(`${ID} | zone not ended`, e); } }
  }
  for (const name of found) {
    const st = heldState(name);
    if (!st) continue;
    if (st.alive) { if (st.item && !(held.get(st.item) ?? []).includes(name)) held.set(st.item, [...(held.get(st.item) ?? []), name]); continue; }
    try { em.endEffects({ name }); ended++; } catch (e) { console.warn(`${ID} | held effect not ended`, e); }
  }
  return ended;
}
/** End what was held for an actor that was deleted, or whose token was. Cheap: nothing held, nothing to read. */
export function endHeldFor(actorUuid, S = globalThis.Sequencer) {
  if (!held.size || !actorUuid) return 0;
  let n = 0;
  for (const uuid of [...held.keys()]) if (uuid.startsWith(`${actorUuid}.Item.`)) n += endHeld(uuid, S);
  return n;
}
/**
 * End what this client held for an item (broadcast by Sequencer). pick(name) limits it to some names; the rest stay held.
 * The delayed second end only targets the names ended now, and skips one that was held again (created) after this request.
 */
export function endHeld(uuid, S = globalThis.Sequencer, pick = null) {
  const all = held.get(uuid);
  if (!all) return 0;
  const names = pick ? all.filter(pick) : all;
  if (!names.length) return 0;
  const rest = all.filter((n) => !names.includes(n));
  if (rest.length) held.set(uuid, rest); else held.delete(uuid);
  const end = (name) => { try { S?.EffectManager?.endEffects?.({ name }); } catch (e) { console.warn(`${ID} | held effect not ended`, e); } };
  for (const name of names) {
    end(name);
    const stamp = heldAt.get(name);
    // A step with a delay may not have started yet: end the name again once it has (unless it was held again meanwhile).
    const ms = lateEnd.get(name) ?? 3000;
    lateEnd.delete(name);
    heldAt.delete(name); boundTo.delete(name);
    const t = setTimeout(() => { if (!heldAt.has(name) || heldAt.get(name) === stamp) { if (![...held.values()].some((l) => l.includes(name))) end(name); } }, ms);
    t?.unref?.();
  }
  return names.length;
}
/** Another concentration effect of the same item still on the actor (the recast's new one), other than the deleted one. */
function otherConcentration(effect, itemUuid) {
  try {
    return [...(effect?.parent?.effects ?? [])].some((e) => e !== effect && e?.uuid !== effect?.uuid && isConcentration(e) && (!itemUuid || (e.flags?.dnd5e?.item?.uuid ?? itemUuid) === itemUuid));
  } catch { return false; }
}
/** dnd5e.beginConcentrating: the item-named fallback effects of this cast belong to this concentration effect from now on. */
export function onBeginConcentrating(_actor, item, effect) {
  const uuid = item?.uuid, eff = effect?.uuid;
  if (!uuid || !eff) return 0;
  let n = 0;
  for (const name of held.get(uuid) ?? []) if (name.startsWith(`${HELD}i:`) && !boundTo.has(name)) { boundTo.set(name, eff); n++; }
  return n;
}
/** A deleted concentration effect on a held item ends only the effects of that concentration. Returns what it ended. Cheap: nothing held, nothing to read. */
export function onDeleteEffect(effect, S = globalThis.Sequencer) {
  if (!isConcentration(effect)) return 0;
  const uuid = effect?.flags?.dnd5e?.item?.uuid ?? effect?.getFlag?.("dnd5e", "item")?.uuid;
  if (uuid && held.has(uuid)) {
    const mine = effect.uuid ? `${HELD}e:${effect.uuid}` : null;
    const others = otherConcentration(effect, uuid);
    return endHeld(uuid, S, (name) => name === mine || (name.startsWith(`${HELD}i:`) && (boundTo.get(name) ? boundTo.get(name) === effect.uuid : !others)) || (name.startsWith(ZONE) && !others) || (!mine && !name.startsWith(`${HELD}e:`) && !name.startsWith(ZONE) && !others));
  }
  return endPersisted(effect, uuid, S);
}
/** After a reload nothing is held in memory: end the persisted effects Sequencer restored that are named for this concentration effect or its item. Active GM only. */
function endPersisted(effect, itemUuid, S) {
  if (!game.user?.isActiveGM) return 0;
  const em = S?.EffectManager;
  if (!em?.getEffects) return 0;
  let n = 0;
  for (const name of [effect?.uuid && `${HELD}e:${effect.uuid}`, itemUuid && !otherConcentration(effect, itemUuid) && `${HELD}i:${itemUuid}|*`].filter(Boolean)) {
    try { if (em.getEffects({ name }).length) { em.endEffects({ name }); n++; } } catch (e) { console.warn(`${ID} | held effect not ended`, e); }
  }
  return n;
}
export const heldCountFor = (uuid) => held.get(uuid)?.length ?? 0;

/* ---- download ---- */

/**
 * Copy a family's files into <root>/<id>/, skipping the ones already there. Returns how many it fetched. Throws with the
 * family's name and a readable reason. ops (for tests): have(dir), folder(dir), free(url), premium(c, kind), upload(name, blob, dir).
 */
export async function downloadFamily(c, root, ops = {}) {
  const dir = `${root}/${c.id}`;
  const o = { have: browseNames, folder: makeFolder, free: fetchFree, premium: fetchPremium, upload: uploadTo, ...ops };
  let n = 0;
  try {
    await o.folder(dir);
    const here = await o.have(dir);
    for (const f of c.files) {
      const name = baseName(f.key);
      if (here.has(name)) continue;
      const blob = c.tier > 0 ? await o.premium({ files: { file: f.key } }, "file") : await o.free(fxUrl(f.key));
      const bad = badBlob(blob, f);
      if (bad) throw new Error(bad);
      await o.upload(name, blob, dir);
      n++;
    }
  } catch (e) { throw new Error(L("Toolkit.Fx.Error", { name: c.title, reason: e.message === "relink" ? L("Patron.ErrorRelink", { name: c.title }) : e.message === "tier" ? L("Patron.ErrorTier", { name: c.title }) : e.message }), { cause: e }); }
  return n;
}
/** Why a downloaded file must not be uploaded (empty, an error page, or not the size the manifest promises); null when it is fine. Pure. */
export function badBlob(blob, f) {
  if (!blob || !blob.size) return "empty download";
  if (/^text\/html/i.test(blob.type ?? "")) return "not a media file";
  if (f?.bytes > 0 && blob.size !== f.bytes) return `size ${blob.size} does not match ${f.bytes}`;
  return null;
}
async function fetchFree(url) { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); }
async function browseNames(dir) {
  try { return new Set((await foundry.applications.apps.FilePicker.implementation.browse("data", dir)).files.map((f) => decodeURIComponent(f.split("/").pop()))); }
  catch { return new Set(); }
}
async function uploadTo(name, blob, dir) {
  const file = new File([blob], name, { type: name.endsWith(".ogg") ? "audio/ogg" : "video/webm" });
  const r = await foundry.applications.apps.FilePicker.implementation.upload("data", dir, file, {}, { notify: false });
  if (!r?.path && r?.status !== "success") throw new Error("upload failed");
}

/* ---- the Toolkit card ---- */

const mb = (c) => Math.max(0.1, c.files.reduce((a, f) => a + f.bytes, 0) / 1e6).toFixed(1);
const free = (c, patron) => c.tier === 0 || unlocked(c, patron);
export const EFFECTS_URL = "https://tavern.woodlandwilds.com/workshop/effects/";
const MACRO = 'new Sequence().effect().file("ddt-vault.bolt.ember").atLocation(token).stretchTo(target).play()';
/** The name to give Sequencer (a macro, or an Automated Animations custom entry). */
export const sequencerName = (c) => `${NAMESPACE}.${c.family}.${c.colour}`;
/** Every file's path in the GM's data folder, one per file. */
export const filePaths = (c, root) => c.files.map((f) => localPath(c, f, root));
const copyBtn = (text, label, aria) => `<button type="button" class="ddt-vault-tk-fxcopy" data-action="tk-fx-copy" data-copy="${esc(text)}" aria-label="${esc(aria)}"><i class="fa-regular fa-copy" inert></i> ${esc(label)}</button>`;

/** families: valid manifest families; have: Map id -> Set of names; patron: the patron status; sequencer: is Sequencer installed; root: the effects folder. */
export function fxCard({ families = [], have = new Map(), patron = {}, sequencer = true, missing = 0, root = "ddt-vault/fx", auto = "fill" } = {}) {
  const rows = families.map((c) => {
    const st = stateOf(c, have.get(c.id)), can = free(c, patron);
    const label = st === "all" ? L("Toolkit.Fx.Ready") : st === "part" ? L("Toolkit.Fx.Part") : !can ? L("Toolkit.Fx.Locked") : L("Toolkit.Fx.None");
    const here = c.files.filter((f) => have.get(c.id)?.has(baseName(f.key)));
    const clip = here.find((f) => f.type === "video");
    const ranged = c.files.some((f) => f.distance);
    const links = here.length ? `<span class="ddt-vault-tk-fxlinks">${copyBtn(sequencerName(c), L("Toolkit.Fx.CopyName"), L("Toolkit.Fx.CopyNameAria", { name: c.title }))}${copyBtn(filePaths({ ...c, files: here }, root).join("\n"), L("Toolkit.Fx.CopyPath"), L("Toolkit.Fx.CopyPathAria", { name: c.title }))}</span>` : "";
    const preview = clip ? `<video class="ddt-vault-tk-fxprev" data-fx-preview preload="metadata" muted loop playsinline tabindex="0" src="${esc(localPath(c, clip, root))}" aria-label="${esc(L("Toolkit.Fx.Preview", { name: c.title }))}"></video>` : "";
    return `<li class="ddt-vault-tk-fx" data-state="${st}" data-fx-row="${esc(c.id)}">${preview}<span class="ddt-vault-tk-fxinfo"><strong>${esc(c.title)}</strong> <span class="ddt-vault-tk-gate">${esc([c.tier > 0 ? L("Toolkit.Fx.Premium") : "", `${mb(c)} MB`, label].filter(Boolean).join(" \u00b7 "))}</span>
      ${here.length ? `<code class="ddt-vault-tk-fxname">${esc(sequencerName(c))}</code>${ranged ? ` <span class="ddt-vault-tk-gate">${esc(L("Toolkit.Fx.NameRange"))}</span>` : ""}` : ""}</span>
      ${links}${st !== "all" && can ? `<button type="button" data-action="tk-fx-get" data-fx="${esc(c.id)}" aria-label="${esc(L("Toolkit.Fx.GetAria", { name: c.title }))}">${esc(L("Toolkit.Fx.Get"))}</button>` : ""}</li>`;
  }).join("");
  const needed = families.some((c) => stateOf(c, have.get(c.id)) !== "all" && free(c, patron));
  return `<article class="ddt-vault-tk-card ddt-vault-tk-fxcard" aria-labelledby="ddt-tk-fx">
    <h3 id="ddt-tk-fx"><i class="fa-solid fa-wand-sparkles" inert></i> ${esc(L("Toolkit.Fx.Title"))}</h3>
    <p>${esc(L("Toolkit.Fx.Text"))}</p>
    <p class="ddt-vault-tk-gate" data-autofx="${esc(auto)}"><strong>${esc(L("Toolkit.Fx.AutoTitle"))}</strong> ${esc(L("Toolkit.Fx.AutoText", { mode: L(`Settings.AutoFx.${{ off: "Off", ours: "Ours" }[auto] ?? "Fill"}`) }))}</p>
    ${sequencer ? "" : `<p class="ddt-vault-tk-gate" data-nosequencer><i class="fa-solid fa-circle-exclamation" inert></i> ${esc(L("Toolkit.Fx.NeedsSequencer"))}</p>`}
    ${rows ? `<ul class="ddt-vault-tk-fxlist">${rows}</ul>` : `<p class="ddt-vault-tk-gate" data-empty>${esc(L("Toolkit.Fx.Empty"))}</p>`}
    ${missing ? `<button type="button" class="ddt-vault-primary" data-action="tk-fx-missing">${esc(L("Toolkit.Fx.Missing", { count: missing }))}</button>` : ""}
    ${needed ? `<button type="button" data-action="tk-fx-all">${esc(L("Toolkit.Fx.GetAll"))}</button>` : ""}
    <div class="ddt-vault-tk-fxuse"><strong>${esc(L("Toolkit.Fx.UseTitle"))}</strong>
      <p>${esc(L("Toolkit.Fx.UseMacro"))} <code>${esc(MACRO)}</code></p>
      <p>${esc(L("Toolkit.Fx.UseAA"))} <a href="${EFFECTS_URL}" target="_blank" rel="noopener noreferrer">${esc(L("Toolkit.Fx.UseSite"))}</a></p></div>
    <details class="ddt-vault-tk-fxterms"><summary>${esc(L("Toolkit.Fx.TermsTitle"))}</summary>
      ${["Free", "Premium", "Credits"].map((k) => `<p>${esc(L(`Toolkit.Fx.Terms.${k}`))}</p>`).join("")}</details>
  </article>`;
}

/** Copy text to the clipboard (a hidden text field when the clipboard API is refused); one toast. */
export async function copyText(text) {
  let ok;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    try {
      const t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); Object.assign(t.style, { position: "fixed", opacity: "0" });
      document.body.append(t); t.select(); ok = !!document.execCommand("copy"); t.remove();
    } catch { ok = false; }
  }
  if (ok) ui.notifications.info(L("Toolkit.Fx.Copied")); else ui.notifications.warn(L("Toolkit.Fx.CopyFailed"));
  return ok;
}

/** Hover or focus plays a preview; reduced motion keeps the first frame. Called once on the Toolkit's root. */
export function bindPreviews(root) {
  const reduced = () => !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const clip = (e) => e.target.closest?.("video[data-fx-preview]");
  const on = (e) => { const v = clip(e); if (v && !reduced()) v.play?.().catch?.(() => {}); };
  const off = (e) => { const v = clip(e); if (v) { v.pause?.(); v.currentTime = 0; } };
  root.addEventListener("mouseover", on); root.addEventListener("focusin", on);
  root.addEventListener("mouseout", off); root.addEventListener("focusout", off);
}
export const FX_STYLE = `
.ddt-vault-tk-fxlist { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; max-height:260px; overflow:auto; }
.ddt-vault-tk-fx { display:flex; align-items:center; justify-content:space-between; gap:8px; border-top:1px solid var(--line); padding-top:6px; }
.ddt-vault-tk-fx button { flex:none; margin:0; }
.ddt-vault-tk-fxinfo { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
.ddt-vault-tk-fxprev { flex:none; width:56px; height:56px; object-fit:contain; background:#0006; border-radius:4px; }
.ddt-vault-tk-fxlinks { display:flex; gap:4px; flex:none; }
.ddt-vault-tk-fxcopy { font-size:11px; padding:2px 6px; }
.ddt-vault-tk-fxname { font-size:11px; word-break:break-all; }
.ddt-vault-tk-fxuse code { display:block; font-size:11px; white-space:normal; overflow-wrap:anywhere; word-break:break-all; margin-top:2px; }
.ddt-vault-tk-fxterms { margin-top:6px; font-size:12px; }
.ddt-vault-tk-fxterms summary { cursor:pointer; }
.ddt-vault-tk-fxterms p { margin:0 0 6px; }
.ddt-vault-tk-fxcard { grid-column:1 / -1; }
`;

/* -------------------- Foundry side -------------------- */

let families, have = new Map();
const warned = new Set();
const manifestUrl = () => `${hostBase()}fx.json`;
const root = () => fxFolderOf(game.settings.get(ID, "folder") || "ddt-vault/tokens");

export function registerFxSettings() {
  // Per client: effects for the powers you use. "silent" skips the sound step (others still hear it: Sequencer broadcasts the sound).
  game.settings.register(ID, "fx", { name: "DDTVAULT.Settings.Fx.Name", hint: "DDTVAULT.Settings.Fx.Hint", scope: "client", config: true, type: String, default: "on",
    choices: { on: "DDTVAULT.Settings.Fx.On", silent: "DDTVAULT.Settings.Fx.Silent", off: "DDTVAULT.Settings.Fx.Off" } });
  // What the GM has downloaded, as a ready Sequencer tree (every client registers it; players cannot browse the GM's folders).
  // World: what plays for items and effects that carry no flag of ours (see auto-fx.mjs). Nothing is written to any item.
  game.settings.register(ID, "autoFx", { name: "DDTVAULT.Settings.AutoFx.Name", hint: "DDTVAULT.Settings.AutoFx.Hint", scope: "world", config: true, restricted: true, type: String, default: "fill", onChange: (v) => Hooks.callAll("ddt-vault.autoFxChanged", v),
    choices: { off: "DDTVAULT.Settings.AutoFx.Off", fill: "DDTVAULT.Settings.AutoFx.Fill", ours: "DDTVAULT.Settings.AutoFx.Ours" } });
  // Per client, Fade only: the client that played the damaging effect (else the GM's) plays the dissolve when an NPC drops to 0 HP (Auto effects, Death); off here turns it off for this client.
  // World: what happens to a hostile NPC at 0 HP (Auto effects): fall (tipped over, frozen, dead status; the active GM writes it), fade (the dissolve) or none.
  game.settings.register(ID, "foeFalls", { name: "DDTVAULT.Settings.FoeFalls.Name", hint: "DDTVAULT.Settings.FoeFalls.Hint", scope: "world", config: true, type: String,
    choices: { fall: "DDTVAULT.Settings.FoeFalls.Fall", fade: "DDTVAULT.Settings.FoeFalls.Fade", none: "DDTVAULT.Settings.FoeFalls.None" }, default: "fall" });
  game.settings.register(ID, "autoDeath", { name: "DDTVAULT.Settings.AutoDeath.Name", hint: "DDTVAULT.Settings.AutoDeath.Hint", scope: "client", config: true, type: Boolean, default: true });
  game.settings.register(ID, "fxReady", { scope: "world", config: false, type: Object, default: {}, restricted: true, onChange: () => registerReady() });
}

/** Every client: register what the GM's last refresh found. */
export function registerReady() {
  const ready = game.settings.get(ID, "fxReady");
  return registerTree(ready?.tree);
}

/** The manifest's valid families: the live file first, then the copy in the module; [] when neither can be read. */
export async function loadFx() {
  if (families) return families;
  const read = async (url, opts) => { try { const r = await fetch(url, opts); if (!r.ok) return null; const j = await r.json(); noteLiveKeys(j); return usable(j); } catch { return null; } };
  const live = game.settings.get(ID, "live") !== false && !game.modules.get(ID)?.flags?.localArt;
  const got = (live ? await read(manifestUrl(), { cache: "no-cache", signal: AbortSignal.timeout(4000) }) : null)
    ?? await read(foundry.utils.getRoute(`modules/${ID}/data/fx.json`), { cache: "no-cache" });
  // Only a manifest that was read is remembered: after a failed fetch the next call tries again.
  if (got?.length) families = got;
  return got ?? [];
}
export const resetFx = () => { families = undefined; };

/** GM: browse the family folders, remember what is there, store the ready tree for everyone and register it. */
export async function refreshFx() {
  const list = await loadFx();
  have = new Map();
  for (const c of list) have.set(c.id, await browseNames(`${root()}/${c.id}`));
  if (game.user?.isGM) { // any GM: every path here is a GM action (Toolkit, Effects tab, autoFx), never a ready-time sync on every client
    const tree = entriesOf(list, have, root()), ready = list.filter((c) => tree[c.family]?.[c.colour]), durations = durationsOf(ready), kinds = kindsOf(ready);
    const now = game.settings.get(ID, "fxReady");
    if (JSON.stringify(now?.tree ?? null) !== JSON.stringify(tree) || JSON.stringify(now?.durations ?? null) !== JSON.stringify(durations) || JSON.stringify(now?.kinds ?? null) !== JSON.stringify(kinds)) await game.settings.set(ID, "fxReady", { tree, durations, kinds });
  }
  try { registerEntries(list, have, root()); } catch (e) { console.warn(`${ID} | effects not registered`, e); }
  return have;
}

/** Every item in the world, and on world actors, that carries an fx flag. */
export const worldFxItems = () => [...game.items.contents, ...game.actors.contents.flatMap((a) => a.items.contents)].filter((i) => i.flags?.[ID]?.fx);

/** The state the Toolkit card shows; missing: how many families the world's items name that are not downloaded (and this patron may get). */
export async function fxView(patron) {
  const list = await loadFx();
  if (!have.size && list.length) await refreshFx();
  return { families: list, have, sequencer: !!globalThis.Sequencer?.Database, root: root(), auto: game.settings.get(ID, "autoFx"), missing: missingFamilies(worldFxKeys(), list, have, patron).length };
}
/** The keys the world's items name, scanned once and kept until an item or actor changes (the Toolkit re-renders often during an import). */
let keyCache = null;
export const worldFxKeys = () => (keyCache ??= keysOf(worldFxItems()));
export const resetFxKeys = () => { keyCache = null; };

/** After an import, or on the Toolkit button: fetch the effects the world's items name (GM only, needs Sequencer). Never throws. */
export function autoToast(r, quiet) { if (r && !quiet) ui.notifications.info(L("Toolkit.Fx.AutoDone", r)); }
export async function autoFx(patron, { quiet = false } = {}) {
  if (!game.user.isGM) return null;
  try {
    const list = await loadFx();
    if (!have.size && list.length) await refreshFx();
    const r = await ensureFx(worldFxItems(), { families: list, have, patron, sequencer: !!globalThis.Sequencer?.Database, download: (c) => downloadFamily(c, root()), refresh: refreshFx });
    autoToast(r, quiet);
    return r;
  } catch (e) { console.warn(`${ID} | effects not fetched`, e); return null; }
}
export async function getFamily(id) {
  const c = (await loadFx()).find((x) => x.id === id);
  if (!c) return 0;
  return downloadThenRefresh([c], (x) => downloadFamily(x, root()), refreshFx);
}
/** Every family the patron level allows and that is not complete yet. Returns the number of files fetched. */
export async function getAllFx(patron) {
  const need = (await loadFx()).filter((c) => free(c, patron) && stateOf(c, have.get(c.id)) !== "all");
  return downloadThenRefresh(need, (c) => downloadFamily(c, root()), refreshFx);
}

export function registerFx() {
  const early = () => { try { registerReady(); } catch (e) { console.warn(`${ID} | effects not registered`, e); } };
  for (const h of ["createItem", "updateItem", "deleteItem", "createActor", "deleteActor"]) Hooks.on(h, resetFxKeys);
  Hooks.on("sequencerReady", early);
  Hooks.on("deleteActiveEffect", (effect) => { onDeleteEffect(effect); });
  Hooks.on("dnd5e.beginConcentrating", (actor, item, effect) => { onBeginConcentrating(actor, item, effect); });
  Hooks.on("deleteActor", (actor) => { endHeldFor(actor?.uuid); });
  for (const h of ["deleteRegion", "deleteMeasuredTemplate"]) Hooks.on(h, (doc) => { endZone(doc?.uuid, undefined, doc?.parent?.id); });
  Hooks.on("deleteToken", (token) => { endHeldFor(token?.actor?.uuid); });
  Hooks.on("canvasReady", () => { sweepHeld(); });
  // Sequencer restores its persisted effects after canvasReady: sweep again once it has.
  Hooks.on("sequencerEffectManagerReady", () => { sweepHeld(); });
  // A client with no active scene may never get sequencerReady, but Sequencer's database exists by "ready".
  Hooks.on("ready", () => { if (globalThis.Sequencer?.Database) early(); sweepHeld(); });
  // The activity's flags are read first and nothing else runs for the many items without effects.
  Hooks.on("dnd5e.postUseActivity", (activity, _config, results) => {
    if (!activity?.item?.flags?.[ID]?.fx) return;
    if (aaConflict(activity.item) && !warned.has(activity.item.id)) { warned.add(activity.item.id); console.warn(`${ID} | ${activity.item.name} has Diamond Dice Tavern effects, and Automated Animations may also animate it if it matches the name. Rename the item, turn Automated Animations off for it in its own menu, or set flags.autoanimations to { killAnim: true, version: 5 } on the item.`); }
    playFx(activity, results).catch((e) => console.warn(`${ID} | effect failed`, e));
  });
}
