/**
 * Premium imports. A creation may carry an actor recipe, and a pack is a bundle of scenes, actors, items and a journal.
 * No stat blocks ship: a recipe names an actor of the GM's own dnd5e compendium (dnd5e.actors24) and says what to change
 * on it. Everything is fetched with the patron's pass, copied into the GM's data folder (ddt-vault/packs/<pack>/) and
 * created in folders named after the pack. Documents carry flags["ddt-vault"] { pack, source }, so importing again
 * updates them in place and never makes a second copy.
 */
import { ID, L, download, applyArt, downloaded, isDownloaded, makeFolder, vaultFolder, previousArt } from "./catalog.mjs";
import { fetchPremium, fetchPack } from "./patron.mjs";
import { validFxFlag, AA_OPTOUT } from "./fx.mjs";
import { validDelivery, validGuide, effectiveMode, pathMap, swapPaths, stepsOf, GUIDE_FIELDS, GUIDE_SOURCE, getRecord, saveRecord, byId, gmOnlyDoc, recordedPregens, recordedActors, safeToAdopt } from "./guide-data.mjs";
import { validPcActor, buildPc, finishPc, pickByName, PC_PACKS, PC_TYPES } from "./pregen.mjs";

export const PACK_ROOT = "ddt-vault/packs";
const SRD_ACTORS = "dnd5e.actors24";
const BAD_KEY = new Set(["__proto__", "constructor", "prototype"]);
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const plain = (v) => JSON.parse(JSON.stringify(v));

/** Deep merge of a patch into an object (arrays and values replace). Returns the object. */
export function merge(base, patch) {
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (BAD_KEY.has(k)) continue;
    base[k] = isObj(v) ? merge(isObj(base[k]) ? base[k] : {}, v) : plain(v);
  }
  return base;
}
const getAt = (o, path) => path.split(".").reduce((v, k) => v?.[k], o);
function setAt(o, path, value) {
  const keys = path.split(".");
  if (keys.some((k) => BAD_KEY.has(k))) return;
  const last = keys.pop();
  const at = keys.reduce((v, k) => (v[k] = isObj(v[k]) ? v[k] : {}), o);
  at[last] = value;
}

const SLUG = /^[a-z0-9-]+$/;
const DISPOSITIONS = { secret: -2, hostile: -1, neutral: 0, friendly: 1 };
/** A token disposition as the number Foundry stores: a word (friendly, neutral, hostile, secret) or -2, -1, 0, 1. undefined when none is given. */
export const dispositionOf = (v) => (typeof v === "string" ? DISPOSITIONS[v] : Number.isInteger(v) && Object.values(DISPOSITIONS).includes(v) ? v : undefined);
const validDisposition = (v) => v == null || dispositionOf(v) !== undefined;
/** An actor recipe: { srd, pack?, also?: [aliases the GM's own actor may go by], disposition?, dropItems?, overrides: { name, img, token, bare, system, union, itemRefs } }. */
export const validRecipe = (r) => isObj(r) && typeof r.srd === "string" && r.srd.length > 0 && (r.overrides == null || isObj(r.overrides))
  && (r.pack == null || /^[\w-]+\.[\w-]+$/.test(r.pack)) && validActorExtras(r);

const str = (v) => typeof v === "string" && v.length > 0;
/** An art-only actor (no stat source): { artOnly: true, overrides: { name, img?, token?, biography? (html text), system? }, disposition? }. Made as a minimal npc. */
export const validArtOnly = (a) => isObj(a) && a.artOnly === true && a.srd == null && isObj(a.overrides) && str(a.overrides.name)
  && (a.overrides.biography == null || typeof a.overrides.biography === "string") && (a.overrides.system == null || isObj(a.overrides.system))
  && (a.overrides.token == null || isObj(a.overrides.token)) && (a.overrides.img == null || typeof a.overrides.img === "string") && validActorExtras(a);
/**
 * The flags an item edit may set: only our fx flag (flags["ddt-vault"].fx, checked by fx.mjs) and the Automated Animations
 * opt-out, exactly { killAnim: true, version: 5 }. Nothing else, so a recipe cannot reach any other flag.
 */
export const validItemFlags = (f) => isObj(f) && Object.keys(f).length > 0 && Object.keys(f).every((m) => m === ID || m === "autoanimations")
  && (f[ID] === undefined || (isObj(f[ID]) && Object.keys(f[ID]).length === 1 && validFxFlag(f[ID].fx)))
  && (f.autoanimations === undefined || (isObj(f.autoanimations) && Object.keys(f.autoanimations).length === Object.keys(AA_OPTOUT).length && Object.entries(AA_OPTOUT).every(([k, v]) => f.autoanimations[k] === v)));
/** itemEdits: [{ name, dropDamage?: [damage types], description?, flags? }]; srdItems: ["Name" | { name, qty? }]; dropItems: ["Name"]; disposition. All live in overrides (or on the actor). */
function validActorExtras(a) {
  for (const o of [a, a.overrides ?? {}]) {
    if (o.itemEdits != null && !(Array.isArray(o.itemEdits) && o.itemEdits.every((e) => isObj(e) && str(e.name) && (e.dropDamage != null || e.description != null || e.flags != null)
      && (e.dropDamage == null || (Array.isArray(e.dropDamage) && e.dropDamage.length > 0 && e.dropDamage.every(str))) && (e.description == null || typeof e.description === "string") && (e.flags == null || validItemFlags(e.flags))))) return false;
    if (o.srdItems != null && !validSrdItems(o.srdItems)) return false;
    if (o.dropItems != null && !(Array.isArray(o.dropItems) && o.dropItems.every(str))) return false;
    if (!validDisposition(o.disposition)) return false;
  }
  return true;
}
const validSrdItems = (l) => Array.isArray(l) && l.every((e) => str(e) || (isObj(e) && str(e.name) && (e.qty == null || (Number.isInteger(e.qty) && e.qty > 0))));
const srdItemName = (e) => (typeof e === "string" ? e : e.name);

const nums = (a, n) => Array.isArray(a) && (n == null || a.length === n) && a.every((v) => typeof v === "number" && Number.isFinite(v));
const optList = (v) => v == null || Array.isArray(v);
/** A scene's walls, lights, tokens and wake groups: the shapes makeScene reads, and actors the bundle really has. */
function validScene(s, actorKeys, pageNames, files = {}) {
  const has = (k) => typeof k === "string" && actorKeys.has(k);
  const placed = (t) => isObj(t) && has(t.actor) && nums([t.x, t.y]);
  if (![s.walls, s.lights, s.tokens, s.groups, s.notes, s.patrols, s.tiles, s.regions, s.drawings].every(optList)) return false;
  const ids = validLevels(s.levels, files);
  if (!ids) return false;
  const onLevels = (o) => o.levels == null || (Array.isArray(o.levels) && o.levels.length > 0 && o.levels.every((id) => ids.has(id)));
  return (s.walls ?? []).every((w) => isObj(w) && nums(w.c, 4) && onLevels(w))
    && (s.lights ?? []).every((l) => isObj(l) && nums([l.x, l.y]) && onLevels(l))
    && (s.tokens ?? []).every((t) => placed(t) && validTokenFields(t) && (t.level == null || ids.has(t.level)))
    && (s.notes ?? []).every((n) => isObj(n) && str(n.name) && nums([n.x, n.y]) && (n.page == null || (typeof n.page === "string" && pageNames.has(n.page))) && (n.gmOnly == null || typeof n.gmOnly === "boolean") && (n.level == null || ids.has(n.level)))
    && (s.patrols ?? []).every(validPatrol)
    && (s.tiles ?? []).every((t) => validTile(t, files) && onLevels(t))
    && (s.regions ?? []).every(validRegion)
    && (s.drawings ?? []).every(validDrawing)
    && (s.partyStart == null || (Array.isArray(s.partyStart) && s.partyStart.length > 0 && s.partyStart.every((p) => nums(p, 2))))
    && (s.groups ?? []).every((g) => isObj(g) && typeof g.id === "string" && SLUG.test(g.id) && nums(g.trigger, 4)
      && Array.isArray(g.creatures) && g.creatures.every(placed));
}

const FLOOR_LEVEL = "defaultLevel0000", MAX_LEVELS = 12, MAX_ELEVATION = 100000;
/**
 * A scene's v14 levels: [{ _id (16 letters or digits, unique), name, elevation { bottom, top }, optional background (a name in the
 * bundle's files; the first level's is the scene map) }]. The first level is the floor and must be defaultLevel0000. Returns the set
 * of level ids that walls, lights, tiles and tokens may name (just the floor when the scene has no levels), or null when invalid.
 */
function validLevels(levels, files) {
  if (levels == null) return new Set([FLOOR_LEVEL]);
  if (!Array.isArray(levels) || levels.length < 1 || levels.length > MAX_LEVELS || levels[0]?._id !== FLOOR_LEVEL) return null;
  const ids = new Set();
  for (const l of levels) {
    if (!isObj(l) || typeof l._id !== "string" || !/^[A-Za-z0-9]{16}$/.test(l._id) || ids.has(l._id)) return null;
    if (!str(l.name) || l.name.length > 100 || !isObj(l.elevation) || !nums([l.elevation.bottom, l.elevation.top])) return null;
    if (l.elevation.bottom > l.elevation.top || Math.abs(l.elevation.bottom) > MAX_ELEVATION || Math.abs(l.elevation.top) > MAX_ELEVATION) return null;
    if (l.background != null && !(typeof l.background === "string" && Object.hasOwn(files, l.background))) return null;
    ids.add(l._id);
  }
  return ids;
}

const OCCLUSION_MODES = [1, 2, 4, 8];
const MAX_TILE = 100000;
/**
 * A roof or canopy tile: { file: a name in the bundle's files, x, y, w, h in scene pixels (like walls and lights), optional elevation,
 * occlusion { modes: [1 fade, 8 vision...], alpha 0..1 }, hidden, rotation, restrictions { light, weather }, sort }.
 */
function validTile(t, files) {
  if (!isObj(t) || typeof t.file !== "string" || !Object.hasOwn(files, t.file) || !nums([t.x, t.y, t.w, t.h])) return false;
  if (t.w <= 0 || t.h <= 0 || t.w > MAX_TILE || t.h > MAX_TILE || Math.abs(t.x) > MAX_TILE || Math.abs(t.y) > MAX_TILE) return false;
  if (t.elevation != null && !Number.isFinite(t.elevation)) return false;
  if (t.rotation != null && !Number.isFinite(t.rotation)) return false;
  if (t.hidden != null && typeof t.hidden !== "boolean") return false;
  if (t.sort != null && !Number.isInteger(t.sort)) return false;
  const o = t.occlusion;
  if (o != null && !(isObj(o) && (o.modes == null || (Array.isArray(o.modes) && o.modes.every((m) => OCCLUSION_MODES.includes(m)))) && (o.alpha == null || (Number.isFinite(o.alpha) && o.alpha >= 0 && o.alpha <= 1)))) return false;
  const r = t.restrictions;
  return r == null || (isObj(r) && ["light", "weather"].every((k) => r[k] == null || typeof r[k] === "boolean"));
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const MAX_POINTS = 2000;
const inRange = (...v) => v.every((n) => Number.isFinite(n) && Math.abs(n) <= MAX_TILE);
const nonNeg = (...v) => v.every((n) => Number.isFinite(n) && n >= 0 && n <= MAX_TILE);
const optBool = (v) => v == null || typeof v === "boolean";
const optNum = (v, lo, hi) => v == null || (Number.isFinite(v) && v >= lo && v <= hi);
const validPoints = (p, min) => Array.isArray(p) && p.length >= min && p.length % 2 === 0 && p.length <= MAX_POINTS && p.every((n) => inRange(n));
/** A region shape: rectangle { x, y, width, height, anchorX, anchorY, rotation }, polygon { points }, circle { x, y, radius }, ellipse { x, y, radiusX, radiusY, rotation }; each may be a hole. */
function validRegionShape(h) {
  if (!isObj(h) || !optBool(h.hole) || !optNum(h.rotation, -360, 360)) return false;
  switch (h.type) {
    case "rectangle": return inRange(h.x, h.y) && nonNeg(h.width, h.height) && optNum(h.anchorX, 0, 1) && optNum(h.anchorY, 0, 1);
    case "polygon": return validPoints(h.points, 6);
    case "circle": return inRange(h.x, h.y) && nonNeg(h.radius);
    case "ellipse": return inRange(h.x, h.y) && nonNeg(h.radiusX, h.radiusY);
    default: return false;
  }
}
/**
 * The only region behaviors a bundle may carry: data-only ones. Nothing that runs code (executeScript, executeMacro) or points
 * at another document (teleportToken, toggleBehavior) is accepted; a bundle with one is refused whole. Wake groups make their
 * own script region from `groups`, never from this list.
 */
const SCROLL_KEYS = ["events", "text", "color", "visibility", "once"];
/** Only the named keys of a plain object, copied. */
const onlyKeys = (o, keys) => plain(Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]])));
const SCROLL_EVENTS = ["tokenAnimateIn", "tokenAnimateOut", "tokenTurnStart", "tokenTurnEnd", "tokenRoundStart", "tokenRoundEnd"];
const BEHAVIORS = {
  modifyMovementCost: (s) => isObj(s.difficulties) && Object.entries(s.difficulties).every(([k, v]) => /^[a-z]{2,12}$/.test(k) && (v === null || (Number.isFinite(v) && v >= 0 && v <= 5))),
  adjustDarknessLevel: (s) => [0, 1, 2].includes(s.mode) && Number.isFinite(s.modifier) && s.modifier >= 0 && s.modifier <= 1,
  changeLevel: (s) => s.movementActions == null || (Array.isArray(s.movementActions) && s.movementActions.length <= 20 && s.movementActions.every((a) => typeof a === "string" && /^[a-z]{2,20}$/.test(a))),
  suppressWeather: () => true,
  pauseGame: (s) => optBool(s.once),
  // A GM reminder shown over a token (text only): which events, a short text, a colour, who sees it (0 GM, 1 observers, 2 anyone).
  displayScrollingText: (s) => Array.isArray(s.events) && s.events.length >= 1 && s.events.length <= 6 && s.events.every((e) => SCROLL_EVENTS.includes(e))
    && typeof s.text === "string" && s.text.length >= 1 && s.text.length <= 200 && (s.color === undefined || (typeof s.color === "string" && HEX.test(s.color)))
    && (s.visibility === undefined || [0, 1, 2].includes(s.visibility)) && (s.once === undefined || typeof s.once === "boolean"),
};
const LEVEL_ID = /^[A-Za-z0-9]{16}$/;
/** A scene region: { name, color, visibility 0-4, levels: [scene level ids], shapes: [...], behaviors: [{ type, name?, disabled?, system }] }. */
function validRegion(r) {
  if (!isObj(r) || !str(r.name) || r.name.length > 200 || (r.color != null && !HEX.test(r.color))) return false;
  if (r.visibility != null && !(Number.isInteger(r.visibility) && r.visibility >= 0 && r.visibility <= 4)) return false;
  if (r.levels != null && !(Array.isArray(r.levels) && r.levels.length <= 20 && r.levels.every((l) => typeof l === "string" && LEVEL_ID.test(l)))) return false;
  if (!Array.isArray(r.shapes) || r.shapes.length === 0 || r.shapes.length > 50 || !r.shapes.every(validRegionShape)) return false;
  const b = r.behaviors ?? [];
  return Array.isArray(b) && b.length <= 10 && b.every((x) => isObj(x) && typeof x.type === "string" && Object.hasOwn(BEHAVIORS, x.type) && (x.name == null || (typeof x.name === "string" && x.name.length <= 200))
    && (x.disabled == null || typeof x.disabled === "boolean") && (x.system == null || isObj(x.system)) && BEHAVIORS[x.type](x.system ?? {}));
}

const DRAWING_SHAPES = { r: (s) => nonNeg(s.width, s.height), e: (s) => nonNeg(s.width, s.height), c: (s) => nonNeg(s.radius) && s.radius > 0, p: (s) => validPoints(s.points, 4) && nonNeg(s.width ?? 0, s.height ?? 0) };
/** A map drawing (a label or marking): { text, shape { type r|e|c|p, width, height, radius, points }, x, y, rotation, fontSize 8-256, colors "#rrggbb", alphas 0..1, strokeWidth, fillType 0-3, hidden (GM only), gmOnly (same), locked }. */
function validDrawing(d) {
  if (!isObj(d) || !isObj(d.shape) || !Object.hasOwn(DRAWING_SHAPES, d.shape.type) || !DRAWING_SHAPES[d.shape.type](d.shape) || !inRange(d.x, d.y)) return false;
  if (d.text != null && !(typeof d.text === "string" && d.text.length <= 500)) return false;
  if (!optNum(d.rotation, -360, 360) || !(d.fontSize == null || (Number.isInteger(d.fontSize) && d.fontSize >= 8 && d.fontSize <= 256))) return false;
  if (!["textAlpha", "strokeAlpha", "fillAlpha"].every((k) => optNum(d[k], 0, 1))) return false;
  if (!["textColor", "strokeColor", "fillColor"].every((k) => d[k] == null || HEX.test(d[k]))) return false;
  if (!(d.strokeWidth == null || (Number.isInteger(d.strokeWidth) && d.strokeWidth >= 0 && d.strokeWidth <= 100)) || !(d.fillType == null || [0, 1, 2].includes(d.fillType))) return false;
  if (!["hidden", "gmOnly", "locked"].every((k) => optBool(d[k]))) return false;
  // Foundry refuses a drawing with nothing to see: text, a fill or an outline.
  const e = { text: d.text ?? "", textAlpha: d.textAlpha ?? 1, fillType: d.fillType ?? 0, fillAlpha: d.fillAlpha ?? 0.5, strokeWidth: d.strokeWidth ?? 8, strokeAlpha: d.strokeAlpha ?? 1 };
  const bounds = ["r", "e"].includes(d.shape.type) ? d.shape.width > e.strokeWidth && d.shape.height > e.strokeWidth : true;
  return bounds && ((e.text !== "" && e.textAlpha > 0) || (e.fillType !== 0 && e.fillAlpha > 0) || (e.strokeWidth > 0 && e.strokeAlpha > 0));
}

/** A token's optional as (its name on the map), elevation, rotation and light (dim, bright, angle, alpha, color, animation). */
function validTokenFields(t) {
  if (t.as != null && !str(t.as)) return false;
  if (t.elevation != null && !Number.isFinite(t.elevation)) return false;
  if (t.rotation != null && !Number.isFinite(t.rotation)) return false;
  const l = t.light;
  if (l == null) return true;
  if (!isObj(l) || !["dim", "bright", "angle", "alpha"].every((k) => l[k] == null || Number.isFinite(l[k]))) return false;
  if ((l.dim ?? 0) < 0 || (l.bright ?? 0) < 0 || (l.alpha ?? 0) < 0 || (l.alpha ?? 0) > 1 || (l.angle ?? 0) < 0 || (l.angle ?? 0) > 360) return false;
  if (l.color != null && !/^#[0-9a-fA-F]{6}$/.test(l.color)) return false;
  const a = l.animation;
  return a == null || (isObj(a) && str(a.type) && ["speed", "intensity"].every((k) => a[k] == null || Number.isFinite(a[k])));
}
/** A guard route: who, id, speed, waypoints [[x, y]...], optional pauses { index: rounds }, rotations and a note. Stored and shown, never run. */
const validPatrol = (p) => isObj(p) && str(p.who) && str(p.id) && Number.isFinite(p.speed) && Array.isArray(p.waypoints) && p.waypoints.every((w) => nums(w, 2))
  && (p.pauses == null || (isObj(p.pauses) && Object.keys(p.pauses).every((k) => /^\d+$/.test(k)) && Object.values(p.pauses).every(Number.isFinite))) && (p.rotations == null || Array.isArray(p.rotations)) && (p.note == null || typeof p.note === "string");
/** A journal page is html text, or an image page: { name, image: <file name of the bundle>, caption? }. */
const validPage = (p) => isObj(p) && typeof p.name === "string" && (typeof p.html === "string" || str(p.image)) && (p.caption == null || typeof p.caption === "string");

/** An item's animated icon flag, when it has one: both paths are "@file:<name>" of the pack's own files. */
const validIcon = (i, files) => { const ic = i.data?.flags?.[ID]?.icon; return ic === undefined || (isObj(ic) && [ic.animated, ic.still].every((v) => typeof v === "string" && v.startsWith("@file:") && Object.hasOwn(files, v.slice(6)))); };

/** A pack bundle, checked against its catalog entry before anything is fetched or created. */
/**
 * An item or journal entry may name the pack it belongs to ("owner": a pack slug). The pack's own catalog entry must declare that
 * pack in its "owners" list (and patron.mjs keeps only real catalog slugs there), or the bundle is refused; its own slug is ignored. A document two packs share (the full pack and the
 * one-shot's own items pack) is stamped with its owner's slug whichever pack brings it, so importing both, in any order, updates
 * the one copy instead of making a second.
 */
const validOwner = (d, pack) => d.owner == null || d.owner === pack.slug || (typeof d.owner === "string" && SLUG.test(d.owner) && Array.isArray(pack.owners) && pack.owners.includes(d.owner));
export function validBundle(b, pack) {
  if (!isObj(b) || b.schema !== 1 || b.slug !== pack?.slug) return false;
  const fileKey = new RegExp(`^t${pack.tier}/packs/${pack.slug}/[a-z0-9-]+-[0-9a-f]{10}\\.(webp|png|webm)$`);
  const list = (k) => Array.isArray(b[k]) && b[k].every((x) => isObj(x) && typeof x.key === "string" && SLUG.test(x.key));
  const unique = (k) => new Set(b[k].map((x) => x.key)).size === b[k].length;
  if (!isObj(b.files) || !Object.entries(b.files).every(([n, key]) => SLUG.test(n.replace(/\./g, "-")) && fileKey.test(key))) return false;
  if (!["scenes", "actors", "items", "journal"].every((k) => list(k) && unique(k))) return false;
  if (b.folders != null && !(Array.isArray(b.folders) && b.folders.every((f) => isObj(f) && SLUG.test(f.key ?? "") && ["Scene", "Actor", "Item", "JournalEntry"].includes(f.type) && typeof f.name === "string"))) return false;
  const actorKeys = new Set(b.actors.map((a) => a.key));
  if (b.srdItems != null && !validSrdItems(b.srdItems)) return false;
  if (!b.actors.every(validActorExtras)) return false;
  const pageNames = new Set(b.journal.flatMap((j) => (Array.isArray(j.pages) ? j.pages : []).map((p) => p?.name)));
  if (b.delivery != null && !validDelivery(b.delivery)) return false;
  if (b.guide != null && !validGuide(b.guide, { scenes: new Set(b.scenes.map((s) => s?.key)), journals: new Set(b.journal.map((j) => j.key)), actors: new Set(b.actors.map((a) => a.key)) })) return false;
  return b.actors.every((a) => validRecipe(a) || validPcActor(a) || validArtOnly(a)) && b.scenes.every((s) => validScene(s, actorKeys, pageNames, b.files)) && b.scenes.every((s) => typeof s.name === "string" && typeof s.background === "string" && Object.hasOwn(b.files, s.background)
    && Number.isFinite(s.width) && Number.isFinite(s.height)) && b.items.every((i) => isObj(i.data) && validIcon(i, b.files) && validOwner(i, pack)) && b.journal.every((j) => Array.isArray(j.pages) && j.pages.every(validPage) && validOwner(j, pack));
}

/**
 * Every field of a bundle that the importer does not read, as paths ("scenes[0].tokens[2].colour"). Empty for a bundle the
 * importer handles in full. Free-form parts (item data, actor system patches, light and wall settings) are not listed.
 */
export function unknownFields(b) {
  const out = [], K = (o, known, at) => { for (const k of Object.keys(o ?? {})) if (!known.includes(k)) out.push(`${at}.${k}`); };
  K(b, ["schema", "slug", "name", "tier", "files", "folders", "items", "actors", "scenes", "journal", "srdItems", "guide", "delivery"], "bundle");
  K(b.delivery, GUIDE_FIELDS.delivery, "delivery");
  K(b.guide, GUIDE_FIELDS.guide, "guide");
  (b.guide?.stages ?? []).forEach((st, i) => { K(st, GUIDE_FIELDS.stage, `guide.stages[${i}]`); (st.steps ?? []).forEach((p, j) => { K(p, GUIDE_FIELDS.step, `guide.stages[${i}].steps[${j}]`); K(p.action, GUIDE_FIELDS.action, `guide.stages[${i}].steps[${j}].action`); }); });
  (b.folders ?? []).forEach((f, i) => K(f, ["key", "type", "name"], `folders[${i}]`));
  (b.items ?? []).forEach((x, i) => K(x, ["key", "data", "folder", "owner"], `items[${i}]`));
  (b.actors ?? []).forEach((a, i) => {
    K(a, ["key", "srd", "pack", "also", "folder", "overrides", "pregen", "pc", "ownership", "itemEdits", "srdItems", "dropItems", "artOnly", "disposition"], `actors[${i}]`);
    K(a.overrides, ["name", "tokenName", "img", "token", "bare", "system", "union", "itemRefs", "itemEdits", "srdItems", "dropItems", "disposition", "biography"], `actors[${i}].overrides`);
    K(a.overrides?.token, ["src", "scale", "squares", "lock"], `actors[${i}].overrides.token`);
    for (const [at, list] of [[`actors[${i}]`, a.itemEdits], [`actors[${i}].overrides`, a.overrides?.itemEdits]]) (Array.isArray(list) ? list : []).forEach((e, j) => K(e, ["name", "dropDamage", "description", "flags"], `${at}.itemEdits[${j}]`));
  });
  (b.scenes ?? []).forEach((s, i) => {
    const at = `scenes[${i}]`;
    K(s, ["key", "name", "folder", "background", "width", "height", "grid", "darkness", "globalLight", "walls", "lights", "tokens", "groups", "notes", "patrols", "partyStart", "tiles", "levels", "regions", "drawings"], at);
    K(s.grid, ["distance", "units"], `${at}.grid`);
    (s.levels ?? []).forEach((l, j) => { K(l, ["_id", "name", "elevation", "background"], `${at}.levels[${j}]`); K(l.elevation, ["bottom", "top"], `${at}.levels[${j}].elevation`); });
    (s.walls ?? []).forEach((w, j) => K(w, ["c", "door", "ds", "move", "sight", "light", "sound", "dir", "threshold", "levels"], `${at}.walls[${j}]`));
    (s.lights ?? []).forEach((l, j) => K(l, ["x", "y", "walls", "hidden", "config", "levels"], `${at}.lights[${j}]`));
    (s.tokens ?? []).forEach((t, j) => { K(t, ["actor", "x", "y", "hidden", "unlinked", "as", "elevation", "rotation", "light", "level"], `${at}.tokens[${j}]`); K(t.light, ["dim", "bright", "angle", "alpha", "color", "animation"], `${at}.tokens[${j}].light`); });
    (s.groups ?? []).forEach((g, j) => K(g, ["id", "label", "trigger", "creatures"], `${at}.groups[${j}]`));
    (s.notes ?? []).forEach((n, j) => K(n, ["name", "x", "y", "page", "gmOnly", "level"], `${at}.notes[${j}]`));
    (s.tiles ?? []).forEach((t, j) => { K(t, ["file", "x", "y", "w", "h", "elevation", "occlusion", "hidden", "rotation", "restrictions", "sort", "levels"], `${at}.tiles[${j}]`); K(t.occlusion, ["modes", "alpha"], `${at}.tiles[${j}].occlusion`); K(t.restrictions, ["light", "weather"], `${at}.tiles[${j}].restrictions`); });
    (s.regions ?? []).forEach((r, j) => {
      const rat = `${at}.regions[${j}]`;
      K(r, ["name", "color", "visibility", "levels", "shapes", "behaviors"], rat);
      (r.shapes ?? []).forEach((h, m) => K(h, ["type", "hole", "rotation", "x", "y", "width", "height", "anchorX", "anchorY", "points", "radius", "radiusX", "radiusY"], `${rat}.shapes[${m}]`));
      (r.behaviors ?? []).forEach((x, m) => K(x, ["type", "name", "disabled", "system"], `${rat}.behaviors[${m}]`));
    });
    // A drawing's own `flags` are not copied (the pack's flag is set by the importer), so they are known, not unread.
    (s.drawings ?? []).forEach((d, j) => { K(d, ["text", "shape", "x", "y", "rotation", "fontSize", "textColor", "textAlpha", "strokeWidth", "strokeColor", "strokeAlpha", "fillType", "fillColor", "fillAlpha", "hidden", "gmOnly", "locked", "flags"], `${at}.drawings[${j}]`); K(d.shape, ["type", "width", "height", "radius", "points"], `${at}.drawings[${j}].shape`); });
    (s.patrols ?? []).forEach((p, j) => K(p, ["who", "id", "speed", "waypoints", "rotations", "pauses", "note"], `${at}.patrols[${j}]`));
  });
  (b.journal ?? []).forEach((j, i) => { K(j, ["key", "name", "folder", "ownership", "pages", "owner"], `journal[${i}]`); (j.pages ?? []).forEach((p, k) => K(p, ["name", "html", "image", "caption"], `journal[${i}].pages[${k}]`)); });
  return out;
}

/**
 * The recipe applied to an SRD actor's data. ctx: { path(ref) -> local file path for "@file:<name>", item(key) -> item data }.
 * Returns new actor data with no _id; the actor's own items are kept unless overrides.bare.
 */
export function applyRecipe(data, recipe, ctx = {}) {
  const o = recipe.overrides ?? {}, out = plain(data);
  delete out._id;
  const path = (v) => (typeof v === "string" && v.startsWith("@file:") ? ctx.path?.(v.slice(6)) ?? "" : v);
  if (o.name) { out.name = o.name; out.prototypeToken = merge(out.prototypeToken ?? {}, { name: o.tokenName ?? o.name }); }
  out.system = merge(out.system ?? {}, o.system);
  for (const [p, add] of Object.entries(o.union ?? {})) setAt(out.system, p, [...new Set([...(getAt(out.system, p) ?? []), ...add])]);
  if (o.img) out.img = path(o.img);
  if (o.token) {
    const t = o.token, tex = { scaleX: t.scale ?? 1, scaleY: t.scale ?? 1, ...(t.src ? { src: path(t.src) } : {}) };
    out.prototypeToken = merge(out.prototypeToken ?? {}, { texture: tex, ring: { enabled: false },
      ...(t.squares ? { width: t.squares, height: t.squares } : {}), ...(t.lock != null ? { lockRotation: !!t.lock } : {}) });
  }
  const own = (o.itemRefs ?? []).map((k) => ctx.item?.(k)).filter(Boolean).map((i) => { const x = plain(i); delete x._id; return x; });
  out.items = [...(o.bare ? [] : out.items ?? []), ...own];
  return out;
}

/**
 * overrides.itemEdits on actor data (a copy, never a compendium document): the embedded item with that name loses the
 * listed damage types (an activity's damage part made only of them goes; the item's base damage is emptied when it is
 * only them), gets a new description and/or our fx flag and the AA opt-out (edit.flags, validated again here). An edit
 * naming no item is skipped. Returns the data.
 */
export function applyItemEdits(data, edits, slug) {
  for (const e of edits ?? []) {
    const drop = new Set(e.dropDamage ?? []);
    for (const it of (data.items ?? []).filter((x) => x.name === e.name)) {
      if (e.description != null) it.system = merge(it.system ?? {}, { description: { value: e.description } });
      if (e.flags != null && validItemFlags(e.flags)) it.flags = { ...(it.flags ?? {}), ...itemFlagUpdate(it.flags, e.flags, slug) };
      if (!drop.size) continue;
      const only = (types) => (types ?? []).length > 0 && types.every((t) => drop.has(t));
      const base = it.system?.damage?.base;
      if (base) { if (only(base.types)) Object.assign(base, { number: null, denomination: 0, bonus: "", types: [], custom: { enabled: false, formula: "" } }); else base.types = (base.types ?? []).filter((t) => !drop.has(t)); }
      for (const a of Object.values(it.system?.activities ?? {})) {
        const d = a?.damage;
        if (!Array.isArray(d?.parts)) continue;
        d.parts = d.parts.filter((p) => !only(p.types));
        for (const p of d.parts) p.types = (p.types ?? []).filter((t) => !drop.has(t));
      }
    }
  }
  return data;
}

/** The flags of an item after an edit's flags: the module's own flag keeps its other keys, fx and the AA opt-out are replaced (a copy). */
const itemFlagUpdate = (have, f, slug) => structuredClone(Object.fromEntries(Object.entries(f).map(([m, v]) => [m, m === ID ? { ...(have?.[m] ?? {}), ...v, ...(v.fx !== undefined && slug ? { fxFromPack: slug, fxPackHash: fxHash(v.fx) } : {}) } : v])));

/** A stable hash of an fx object (keys sorted, so key order never matters): tells a pack-written flag from one the GM edited since. */
export function fxHash(fx) {
  const canon = (v) => Array.isArray(v) ? `[${v.map(canon)}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)}}` : JSON.stringify(v) ?? "null";
  let h = 0x811c9dc5;
  for (const c of canon(fx)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(16);
}

/** Whole embedded items removed by name from actor data (a copy, never a compendium document). Names it does not have are skipped. Returns the data. */
export function applyDropItems(data, names) {
  const drop = new Set(names ?? []);
  if (drop.size && Array.isArray(data.items)) data.items = data.items.filter((i) => !drop.has(i.name));
  return data;
}

/** A minimal npc for a character with no stat source: our portrait, token and biography, nothing else. */
export function artOnlyData(r, ctx = {}) {
  const o = r.overrides, base = { name: o.name, type: "npc", img: "icons/svg/mystery-man.svg", system: {}, prototypeToken: { name: o.tokenName ?? o.name, actorLink: false }, items: [] };
  const out = applyRecipe(base, { overrides: { ...o, biography: undefined, itemRefs: undefined, bare: true } }, ctx);
  if (typeof o.biography === "string") out.system = merge(out.system ?? {}, { details: { biography: { value: o.biography } } });
  return out;
}

/** The GM's own SRD item of this name (first of these compendiums that has it), as plain data with no _id; null when none has it. */
export const SRD_ITEM_PACKS = ["dnd5e.equipment24", "dnd5e.items"];
async function srdItemData(name, qty) {
  for (const id of SRD_ITEM_PACKS) {
    const pack = game.packs.get(id);
    if (!pack) continue;
    const hit = pickByName(await pack.getIndex(), name);
    if (!hit) continue;
    const x = plain((await pack.getDocument(hit._id)).toObject());
    delete x._id;
    if (qty) x.system = { ...(x.system ?? {}), quantity: qty };
    return x;
  }
  return null;
}

const mine = (d, pack, source) => d.flags?.[ID]?.source === source && (d.flags?.[ID]?.pack ?? null) === (pack ?? null);
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const stamp = (pack, source, rev) => ({ [ID]: { ...(pack ? { pack } : {}), source, ...(rev ? { rev } : {}) } });
/** flags with our stamp added inside the ddt-vault namespace, keeping the document's own ddt-vault flags (an item light, a note). */
const stamped = (flags, pack, source) => ({ ...(flags ?? {}), [ID]: { ...(flags?.[ID] ?? {}), ...stamp(pack, source)[ID],
  // an item the bundle gives an fx flag is marked as pack-written (what an Update compares against), and so is the AA opt-out that came with it
  ...(flags?.[ID]?.fx !== undefined ? { fxFromPack: pack, fxPackHash: fxHash(flags[ID].fx), ...(flags.autoanimations !== undefined ? { aaFromPack: true } : {}) } : {}) } });

/** The SRD actor's data from the GM's compendium. Throws a readable error when the pack or the actor is missing. */
async function srdData(recipe, name) {
  const pack = game.packs.get(recipe.pack ?? SRD_ACTORS);
  if (!pack) throw new Error(L("Import.NoPack", { name, pack: recipe.pack ?? SRD_ACTORS }));
  const entry = (await pack.getIndex()).find((e) => e.name === recipe.srd);
  if (!entry) throw new Error(L("Import.NoSrd", { name, srd: recipe.srd }));
  return (await pack.getDocument(entry._id)).toObject();
}

/** What buildPc reads from: items of the GM's own SRD compendiums, found by name. A missing pack or name stops the import with a readable message. */
const pcContext = (name, ctx) => ({
  path: ctx.path, randomID: () => foundry.utils.randomID(),
  uuid: async (u) => fromUuid(u),
  doc: async (kind, item) => {
    const id = PC_PACKS[kind], pack = game.packs.get(id);
    if (!pack) throw new Error(L("Import.NoPack", { name, pack: id }));
    const entry = pickByName(await pack.getIndex(), item, PC_TYPES[kind]);
    if (!entry) throw new Error(L("Import.NoPcItem", { name, item, pack: id }));
    return pack.getDocument(entry._id);
  },
});

/** Create the actor, or update the one this recipe made before (matched by flag), replacing its items. */
// What an Update may still refresh on a document the GM has not touched: only these fields, and only while the document still
// holds exactly what the previous import wrote (kept in the pack's GM-only record, `written`). Nothing else is ever changed.
const ART = { actor: ["name", "img", "prototypeToken.texture.src"], item: ["name", "img"], scene: ["name"] };
const dig = (o, path) => path.split(".").reduce((v, k) => v?.[k], o);
const pick = (o, fields) => Object.fromEntries(fields.map((f) => [f, dig(o, f)]).filter(([, v]) => v !== undefined));
/**
 * Update (keep): the update for one existing item so its fx flag and AA opt-out follow the bundle's copy `want` (null: nothing
 * to change). Pack-written fx (fxFromPack names this pack, fxPackHash still matches what is there) is replaced wholesale, or
 * removed when the bundle no longer has it; fx the GM set (no fxFromPack) or edited (hash differs) is left and logged once per
 * item name (a GM-set one silently). A flag from before the stamp whose fx equals the bundle's is adopted. Nothing else of the item is touched.
 */
function fxRefreshUp(doc, want, slug, warned) {
  const w = want?.flags?.[ID], c = doc.flags?.[ID], FR = globalThis.foundry?.data?.operators?.ForcedReplacement;
  if (!want || (w?.fx === undefined && c?.fx === undefined)) return null;
  const mineFx = c?.fx !== undefined && c.fxFromPack === slug;
  if (mineFx && c.fxPackHash !== undefined && c.fxPackHash !== fxHash(c.fx)) {
    if (!warned.has(doc.name)) { warned.add(doc.name); console.info(`${ID} | ${doc.name}: fx flag was edited by hand, left as it is`); }
    return null;
  }
  const u = {};
  if (w?.fx !== undefined) {
    const h = fxHash(w.fx);
    if (c?.fx !== undefined && !mineFx) {
      if (c.fxFromPack || fxHash(c.fx) !== h) return null; // the GM's own (or another pack's)
      u[`flags.${ID}.fxFromPack`] = slug; u[`flags.${ID}.fxPackHash`] = h; // from before the stamp and identical: adopted
    } else if (!mineFx || c.fxPackHash !== h || (c.fxPackHash === undefined && fxHash(c.fx) !== h)) {
      if (FR?.create) u[`flags.${ID}.fx`] = FR.create(structuredClone(w.fx)); else u[`flags.${ID}.==fx`] = structuredClone(w.fx);
      u[`flags.${ID}.fxFromPack`] = slug; u[`flags.${ID}.fxPackHash`] = h;
    }
    if (want.flags.autoanimations !== undefined) {
      if ((c?.fx === undefined || mineFx) && JSON.stringify(doc.flags?.autoanimations) !== JSON.stringify(want.flags.autoanimations)) { u["flags.autoanimations"] = structuredClone(want.flags.autoanimations); u[`flags.${ID}.aaFromPack`] = true; }
    } else if (c?.aaFromPack) { u["flags.-=autoanimations"] = null; u[`flags.${ID}.-=aaFromPack`] = null; }
  } else if (mineFx) { // the bundle's item no longer has fx: unedited pack fx goes, with the opt-out only if the pack set it
    u[`flags.${ID}.-=fx`] = null; u[`flags.${ID}.-=fxFromPack`] = null; u[`flags.${ID}.-=fxPackHash`] = null;
    if (c.aaFromPack) { u["flags.-=autoanimations"] = null; u[`flags.${ID}.-=aaFromPack`] = null; }
  }
  return Object.keys(u).length ? u : null;
}

/** keep mode, build actors: each of the actor's items whose name a bundle item (`wanted`, the new actor data's items) shares gets fxRefreshUp. */
async function refreshOwnFx(actor, wanted, slug) {
  const ups = [], warned = new Set(), seen = new Map();
  for (const it of actor.items) {
    // Same-named items pair off one to one, in order: the nth world item takes the nth bundle item of that name.
    const n = seen.get(it.name) ?? 0; seen.set(it.name, n + 1);
    const u = fxRefreshUp(it, (wanted ?? []).filter((x) => x.name === it.name)[n], slug, warned);
    if (u) ups.push({ _id: it.id, ...u });
  }
  if (ups.length) await actor.updateEmbeddedDocuments("Item", ups);
}

/** A short content hash (53-bit, hex) so the world setting keeps a fingerprint of a page, never its text. */
export function hashText(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}
/** keep mode: { up } is what to write on `doc`, { w } the values now known to be ours. No baseline (older import): nothing is written. */
function refreshed(doc, fields, want, prev) {
  if (!prev) return { up: {}, w: undefined };
  const up = {}, w = { ...prev };
  for (const f of fields) {
    const next = dig(want, f);
    if (next === undefined || dig(doc, f) !== prev[f]) continue;
    if (next !== prev[f]) up[f] = next;
    w[f] = next;
  }
  return { up, w };
}

async function makeActor(data, { pack, source, rev, pregen, recorded = null, keep = false, prev, written, seed = false, edits = [] }) {
  const flags = { ...(data.flags ?? {}), [ID]: { ...(data.flags?.[ID] ?? {}), ...stamp(pack, source, rev)[ID], ...(pregen ? { pregen: true } : {}) } };
  // A pregen is always made new here: one this pack recorded was kept before this point, and any other actor with its flags
  // (an owner can set them) is never rebuilt in place.
  // A pack actor is rebuilt in place only when this pack's import recorded its id (recorded: the GM-only list); one that
  // merely carries the pack's flags, which an owner can set, is left alone and a new actor is made. recorded null: no list
  // yet (a world an older Vault imported into), so a flagged actor is adopted only if a GM last changed it and no player
  // owns it. A creation (pack null) is not a pack actor and keeps the old rule.
  const ok = (a) => (pack == null ? true : recorded ? recorded.includes(a.id) : safeToAdopt(a));
  const old = pregen ? null : game.actors.find((a) => mine(a, pack, source) && !a.flags?.[ID]?.theirs && ok(a));
  if (!old) { const made = await Actor.create({ ...data, flags }); written?.(pick(data, ART.actor)); return made; }
  if (keep && pack) await refreshOwnFx(old, data.items, pack); // the pack's own items follow the new bundle's effects, the GM's never overwritten
  if (keep && !prev && seed) { written?.(pick(old, ART.actor)); return old; } // first Update after an older import: the current values become the baseline, nothing is overwritten
  if (keep) { // Update: the GM's actor keeps its stats, items, name, biography and ownership; only art it still has as we wrote it is refreshed
    const { up, w } = refreshed(old, ART.actor, data, prev);
    if (Object.keys(up).length) await old.update(up);
    if (w) written?.(w);
    await dressItemFlags(old, edits, pack); // our own effect flags on the items they name are refreshed; the rest of the item stays the GM's
    return old;
  }
  written?.(pick(data, ART.actor));
  const { items, ...rest } = data;
  await old.deleteEmbeddedDocuments("Item", old.items.map((i) => i.id));
  await old.update({ ...rest, flags });
  if (items?.length) await old.createEmbeddedDocuments("Item", items);
  return old;
}

/**
 * THEIRS FIRST, the standard rule for every adventure pack. The GM's own actor with the recipe's name (or an alias in
 * recipe.also) is used instead of our build: first the Actors tab, then Actor compendiums of the world and of other
 * modules (never the game system's SRD pack, never ours). A compendium hit is imported as a copy into the pack folder.
 * Actors our own recipes made (flagged, not "theirs") never count as the GM's. Returns { actor, from } or null.
 */
async function findTheirs(r, key, packSlug, folder) {
  const names = new Set([r.overrides?.name ?? key, ...(r.also ?? [])].map(fold));
  const flagged = (a) => a.flags?.[ID]?.source === `actor:${key}` && a.flags?.[ID]?.pack === packSlug && a.flags?.[ID]?.theirs;
  const ours = (a) => a.flags?.[ID]?.source && !a.flags?.[ID]?.theirs;
  const world = game.actors.find(flagged) ?? game.actors.find((a) => names.has(fold(a.name)) && !ours(a));
  if (world) return { actor: world, from: "world" };
  const packs = [...game.packs.values()].filter((p) => p.documentName === "Actor" && p.metadata?.packageType !== "system" && p.metadata?.packageName !== ID)
    .sort((a, b) => (b.metadata?.packageType === "world") - (a.metadata?.packageType === "world"));
  for (const p of packs) {
    const hit = (await p.getIndex()).find((e) => names.has(fold(e.name)));
    if (hit) return { actor: await game.actors.importFromCompendium(p, hit._id, { folder }), from: "compendium" };
  }
  return null;
}

/** Only our portrait, prototype token and pack flag go onto the GM's actor; its stats, items and sheet are never touched. */
async function dressTheirs(actor, r, ctx, packSlug, key) {
  const o = r.overrides ?? {}, t = o.token ?? {}, path = (v) => (typeof v === "string" && v.startsWith("@file:") ? ctx.path?.(v.slice(6)) ?? "" : v);
  // The GM's own art is kept in flags.previous first (the same record applyArt keeps), so Scan > Restore can undo this.
  const up = { [`flags.${ID}`]: { ...(actor.flags?.[ID] ?? {}), pack: packSlug, source: `actor:${key}`, theirs: true, ...(r.pregen ? { pregen: true } : {}), previous: actor.flags?.[ID]?.previous ?? previousArt(actor) } };
  if (o.img) up.img = path(o.img);
  if (t.src) up["prototypeToken.texture.src"] = path(t.src);
  if (t.src || t.scale) { up["prototypeToken.texture.scaleX"] = t.scale ?? 1; up["prototypeToken.texture.scaleY"] = t.scale ?? 1; }
  if (t.lock != null) up["prototypeToken.lockRotation"] = !!t.lock;
  if (t.src) up["prototypeToken.ring.enabled"] = false;
  await actor.update(up);
  await dressItemFlags(actor, [...(r.itemEdits ?? []), ...(o.itemEdits ?? [])], packSlug);
  return actor;
}

/**
 * Only the flags of an item edit (our fx flag, the AA opt-out) go onto the GM's own actor's matching items; nothing else of
 * the item changes. An item whose fx flag the GM set themselves (no flags["ddt-vault"].fxFromPack) is left alone; one with
 * none, or whose fx a pack wrote and the GM has not changed since (fxFromPack names the pack, fxPackHash is the hash of what it
 * wrote; a flag with no hash predates it and counts as unchanged), gets the recipe's. A hand-edited pack fx flag is left
 * alone and logged once. The fx object is replaced wholesale (a ForcedReplacement operator; the legacy "==" key only where
 * the core has no operator), so steps the recipe dropped do not linger.
 *
 * Note: an AA-opt-out-only edit (flags.autoanimations with no ddt-vault fx) overwrites flags.autoanimations on every item
 * of that name whose fx the GM did not set, so a GM's own Automated Animations setup on such an item is replaced.
 */
async function dressItemFlags(actor, edits, slug) {
  const ups = [], warned = new Set();
  const FR = globalThis.foundry?.data?.operators?.ForcedReplacement;
  for (const e of edits.filter((x) => x.flags != null && validItemFlags(x.flags)))
    for (const it of actor.items.filter((x) => x.name === e.name)) {
      const cur = it.flags?.[ID];
      if (cur?.fx !== undefined && (!cur.fxFromPack || (cur.fxPackHash !== undefined && cur.fxPackHash !== fxHash(cur.fx)))) {
        if (!warned.has(it.name)) { warned.add(it.name); console.info(`${ID} | ${it.name}: fx flag was edited by hand, left as it is`); }
        continue;
      }
      const u = { _id: it.id };
      for (const [m, v] of Object.entries(structuredClone(e.flags))) {
        if (m !== ID) { u[`flags.${m}`] = v; continue; }
        if (v.fx !== undefined) {
          if (FR?.create) u[`flags.${ID}.fx`] = FR.create(v.fx); else u[`flags.${ID}.==fx`] = v.fx;
          if (slug) { u[`flags.${ID}.fxFromPack`] = slug; u[`flags.${ID}.fxPackHash`] = fxHash(v.fx); }
        }
      }
      ups.push(u);
    }
  if (ups.length) await actor.updateEmbeddedDocuments("Item", ups);
}

/** Import one premium creation that has an actor recipe: its SRD actor with the recipe applied, then our token art. */
export async function importCreation(c, { fetcher } = {}) {
  const blob = await fetchPremium(c, "actor", { fetcher });
  let recipe;
  try { recipe = JSON.parse(await blob.text()); } catch { recipe = null; }
  if (!validRecipe(recipe)) throw new Error(L("Import.BadRecipe", { name: c.name }));
  const data = applyRecipe(await srdData(recipe, c.name), { ...recipe, overrides: { ...recipe.overrides, name: recipe.overrides?.name ?? c.name } });
  data.folder = (await vaultFolder()).id;
  const actor = await makeActor(data, { pack: null, source: `creation:${c.slug}`, rev: c.rev });
  if (!isDownloaded(c, await downloaded())) await download(c);
  await applyArt(c, actor, [], await downloaded());
  return actor;
}

async function ensureFolder(type, name, parent, flag) {
  const found = game.folders.find((f) => f.type === type && f.name === name && (f.folder?.id ?? f.folder ?? null) === (parent ?? null));
  return found ?? Folder.create({ name, type, ...(parent ? { folder: parent } : {}), flags: { [ID]: flag } });
}

/**
 * Wake group trigger. The region's script runs on GM clients only (its source is GM-only), so the active GM's client runs
 * it. It hands over to the module's own wake path (wards.mjs wakeGroup): reveal, add to combat, GM-only initiative, the
 * group's chat label once, trigger switched off. The tokens carry flags.ddt-vault.wakeGroup and .wakeLabel.
 */
const wakeScript = (group) => `if (!game.user.isGM || game.users.activeGM !== game.user) return;
if (!event.data?.token?.actor?.hasPlayerOwner) return;
await game.modules.get("${ID}")?.api?.wakeGroup?.(scene.uuid, behavior.uuid, ${JSON.stringify(group)});`;

/**
 * v14 shows a pin to a player only when they can see its linked page (LIMITED or better); with no link, only when the
 * pin's author is not a GM. So a GM-only pin keeps its link only while the page's journal is hidden from players
 * (default ownership below LIMITED); otherwise it is left unlinked, which our GM-created pin keeps GM-only.
 */
function pinLink(page, gmOnly) {
  if (!page) return false;
  if (!gmOnly) return true;
  const entry = game.journal.find((j) => j.id === page.entryId);
  return (entry?.ownership?.default ?? 0) < 1;
}

const shiftShape = (h, dx, dy) => {
  const { type, hole, rotation } = h, base = { type, ...(hole != null ? { hole } : {}), ...(rotation != null ? { rotation } : {}) };
  if (type === "polygon") return { ...base, points: h.points.map((n, i) => n + (i % 2 ? dy : dx)) };
  if (type === "rectangle") return { ...base, x: h.x + dx, y: h.y + dy, width: h.width, height: h.height, anchorX: h.anchorX ?? 0, anchorY: h.anchorY ?? 0 };
  if (type === "circle") return { ...base, x: h.x + dx, y: h.y + dy, radius: h.radius };
  return { ...base, x: h.x + dx, y: h.y + dy, radiusX: h.radiusX, radiusY: h.radiusY };
};
/** A pack region: shapes shifted by the scene padding, only the whitelisted behaviors, and only the levels the scene really has (changeLevel needs two). */
function makeRegion(r, scene, tag, dx, dy) {
  const have = new Set([...(scene.levels ?? [])].map((l) => l.id)), levels = (r.levels ?? []).filter((l) => have.has(l));
  const behaviors = (r.behaviors ?? []).filter((b) => b.type !== "changeLevel" || levels.length >= 2)
    .map((b) => ({ name: b.name ?? "", type: b.type, ...(b.disabled === true ? { disabled: true } : {}), system: b.type === "displayScrollingText" ? onlyKeys(b.system, SCROLL_KEYS) : plain(b.system ?? {}) }));
  return { name: r.name, ...(r.color ? { color: r.color } : {}), visibility: r.visibility ?? 0, ...(levels.length ? { levels } : {}), flags: tag, shapes: r.shapes.map((h) => shiftShape(h, dx, dy)), behaviors };
}
/** A pack drawing. Hidden (or gmOnly) drawings are GM-only. The bundle's own flags are never copied. */
function makeDrawing(d, tag, dx, dy) {
  const { gmOnly, flags: _foreign, shape, x, y, ...rest } = d;
  return { ...plain(rest), shape: plain(shape), x: x + dx, y: y + dy, hidden: !!(d.hidden || gmOnly), flags: tag };
}

/**
 * Create a scene's tokens and the creatures of its wake groups that were never placed. Tokens the GM deleted stay deleted:
 * every source id ever placed is recorded in a scene flag, and only ids never placed are added. A token whose actor is
 * not in the world yet is skipped and not recorded, so it can be placed later. Returns how many tokens were made.
 */
async function placeSceneTokens(scene, def, { pack, actorOf, dispositionFor = () => undefined }) {
  const { sceneX: dx, sceneY: dy } = scene.dimensions ?? { sceneX: 0, sceneY: 0 };
  const have = new Set(scene.tokens.map((t) => t.flags?.[ID]?.source).filter(Boolean));
  const before = scene.flags?.[ID]?.placed ?? [], seen = new Set([...have, ...before]);
  const tokens = [];
  const place = async (actorKey, x, y, hidden, source2, extra = {}, unlinked = false, t = {}) => {
    if (seen.has(source2)) return;
    const actor = actorOf(actorKey), disp = dispositionFor(actorKey);
    if (!actor) return;
    const td = (await actor.getTokenDocument({ hidden })).toObject(), size = (td.width ?? 1) * 100;
    seen.add(source2);
    tokens.push({ ...td, ...(disp !== undefined ? { disposition: disp } : {}), ...(unlinked ? { actorLink: false } : {}), ...(t.as ? { name: t.as } : {}), ...(t.level ? { level: t.level, elevation: t.elevation ?? (def.levels ?? []).find((l) => l._id === t.level)?.elevation.bottom ?? 0 } : t.elevation != null ? { elevation: t.elevation } : {}),
      ...(t.rotation != null ? { rotation: t.rotation } : {}), ...(t.light ? { light: { ...(td.light ?? {}), ...plain(t.light), ...(t.light.animation ? { animation: { ...(td.light?.animation ?? {}), ...t.light.animation } } : {}) } } : {}), x: x + dx - size / 2, y: y + dy - size / 2, hidden, flags: { ...td.flags, [ID]: { pack, source: source2, ...extra } } });
  };
  for (const [i, t] of (def.tokens ?? []).entries()) await place(t.actor, t.x, t.y, !!t.hidden, `token:${def.key}:${i}`, {}, !!t.unlinked, t);
  for (const g of def.groups ?? []) {
    for (const [i, c] of g.creatures.entries()) await place(c.actor, c.x, c.y, true, `wake:${def.key}:${g.id}:${i}`, { wakeGroup: g.id, wakeLabel: String(g.label ?? "") }, true);
  }
  if (tokens.length) await scene.createEmbeddedDocuments("Token", tokens);
  await scene.update({ [`flags.${ID}.placed`]: [...seen].filter(Boolean) });
  return tokens.length;
}

/**
 * Run fn (which makes a scene's walls, lights, tiles and tokens) once the canvas may draw them. A document made in the viewed scene
 * gets its placeable at once, and a light's source reads the canvas environment (darkness level, ambient colours), which is empty
 * until the canvas has finished drawing that scene: lights made then threw "reading 'between'" or "reading 'applyRGB'", one
 * uncaught error per light. So while the canvas is still drawing the viewed scene (the first draw after a page load, or a redraw
 * an update of the scene started) this waits for canvasReady, at most `wait` ms. A scene nobody views has no placeables and goes
 * straight on, as does everything when the canvas is drawn or absent.
 */
export async function whenSceneDrawn(scene, fn, { wait = 30000 } = {}) {
  const c = globalThis.canvas;
  if (c && scene?.isView && !c.ready) {
    await new Promise((resolve) => {
      const id = Hooks.once("canvasReady", () => { clearTimeout(timer); resolve(); });
      const timer = setTimeout(() => { Hooks.off("canvasReady", id); resolve(); }, wait);
    });
  }
  return fn();
}

/**
 * The level ids a level shows when it is viewed (v14 Level#isVisible reads viewedLevel.visibility.levels). By elevation, never by
 * list order: a level sees only levels with a lower elevation.bottom (ties: the earlier in the list is the lower one). The base level
 * (first, carries the map) sees nothing, and levels sunk below the base (cellars, pits) are not shown from above: they are entered
 * through a changeLevel region. Same rule as the workshop scene builder.
 */
export function levelsSeen(defs, i) {
  if (i === 0) return [];
  const at = (k) => defs[k].elevation?.bottom ?? 0, base = at(0);
  return defs.map((_, k) => k).filter((k) => k !== i && (at(k) < at(i) || (at(k) === at(i) && k < i)) && !(at(k) < base && at(i) >= base)).map((k) => defs[k]._id);
}

async function makeScene(def, ctx) {
  const { pack, folder, paths, actorOf, dispositionFor, pages = {}, keep = false, seed = false, prev, written } = ctx, source = `scene:${def.key}`, bg = paths[def.background];
  const tag = { [ID]: { pack, source } };
  let scene = game.scenes.find((s) => mine(s, pack, source));
  const fields = { name: def.name, folder, width: def.width, height: def.height, padding: 0.25, navigation: false, tokenVision: true, fog: { mode: 1 },
    grid: { type: 1, size: 100, distance: def.grid?.distance ?? 5, units: def.grid?.units ?? "ft" },
    environment: { darknessLevel: def.darkness ?? 0.9, globalLight: { enabled: !!def.globalLight, darkness: { min: 0, max: 1 } } } };
  // v14 levels: the floor carries the map; each other level may carry its own picture and sees the levels below it.
  const defs = def.levels ?? [], levelIds = defs.map((l) => l._id);
  const levelData = (l, i) => ({ _id: l._id, name: l.name, elevation: { bottom: l.elevation.bottom, top: l.elevation.top }, flags: tag,
    background: { src: i === 0 ? bg : (l.background ? paths[l.background] ?? null : null), color: "#000000" }, textures: { fit: "fill" },
    ...(i > 0 ? { visibility: { levels: levelsSeen(defs, i) } } : {}) });
  if (!scene) {
    scene = await Scene.create({ ...fields, flags: tag, levels: defs.length ? defs.map(levelData)
      : [{ _id: FLOOR_LEVEL, name: "Level", background: { src: bg, color: "#000000" }, textures: { fit: "fill" } }] });
    written?.({ name: def.name, bg: Object.fromEntries((defs.length ? defs.map(levelData) : [{ _id: FLOOR_LEVEL, background: { src: bg } }]).map((l) => [l._id, l.background.src])) });
  } else if (keep) {
    // Update: the scene's name and each level's picture are refreshed only while the GM has not changed them; darkness, grid and
    // the GM's own levels stay. The pack's own walls, lights, tiles, regions and pins below are pack geometry and are still replaced;
    // tokens are never touched.
    const seeding = !prev && seed; // older import: today's name and pictures become the baseline; nothing is overwritten this run
    const { up, w } = refreshed(scene, ART.scene, { name: def.name }, prev && { name: prev.name });
    if (Object.keys(up).length) await scene.update(up);
    const rows = defs.length ? defs.map(levelData) : [{ _id: FLOOR_LEVEL, background: { src: bg } }], have = new Set((scene.levels ?? []).map((l) => l.id));
    const gone = defs.length ? (scene.levels ?? []).filter((l) => l.flags?.[ID]?.pack === pack && l.id !== FLOOR_LEVEL && !levelIds.includes(l.id)).map((l) => l.id) : [];
    if (gone.length) await scene.deleteEmbeddedDocuments("Level", gone); // levels the pack made and no longer lists
    const bgs = { ...(prev?.bg ?? {}) }, ups = [];
    for (const r of rows.filter((x) => have.has(x._id))) {
      const cur = (scene.levels ?? []).find((l) => l.id === r._id)?.background?.src;
      if (seeding) bgs[r._id] = cur;
      else if (prev?.bg && cur === prev.bg[r._id]) { bgs[r._id] = r.background.src; if (cur !== r.background.src) ups.push({ _id: r._id, background: { src: r.background.src } }); }
    }
    if (ups.length) await scene.updateEmbeddedDocuments("Level", ups);
    const fresh = rows.filter((r) => !have.has(r._id));
    if (fresh.length) { await scene.createEmbeddedDocuments("Level", fresh); for (const r of fresh) bgs[r._id] = r.background.src; }
    if (prev) written?.({ name: w.name, bg: bgs });
    else if (seeding) written?.({ name: scene.name, bg: bgs });
  } else {
    await scene.update({ name: def.name, "environment.darknessLevel": fields.environment.darknessLevel });
    written?.({ name: def.name, bg: Object.fromEntries((defs.length ? defs.map(levelData) : [{ _id: FLOOR_LEVEL, background: { src: bg } }]).map((l) => [l._id, l.background.src])) });
    if (!defs.length) await scene.updateEmbeddedDocuments("Level", [{ _id: FLOOR_LEVEL, background: { src: bg } }]);
    else {
      // Levels the pack made and no longer lists go; the GM's own levels (no pack flag) stay.
      const have = new Set((scene.levels ?? []).map((l) => l.id));
      const gone = (scene.levels ?? []).filter((l) => l.flags?.[ID]?.pack === pack && l.id !== FLOOR_LEVEL && !levelIds.includes(l.id)).map((l) => l.id);
      if (gone.length) await scene.deleteEmbeddedDocuments("Level", gone);
      const rows = defs.map(levelData);
      await scene.updateEmbeddedDocuments("Level", rows.filter((r) => have.has(r._id)));
      const fresh = rows.filter((r) => !have.has(r._id));
      if (fresh.length) await scene.createEmbeddedDocuments("Level", fresh);
    }
  }
  // The viewed scene's geometry is rebuilt only once the canvas has drawn it (see whenSceneDrawn).
  await whenSceneDrawn(scene, () => {});
  // Walls, lights and wake regions are ours to replace; tokens the GM moved or deleted are left alone.
  const ours = (d) => d.flags?.[ID]?.pack === pack;
  // An Update rebuilds this geometry (that is how a fix reaches a world) but keeps the live play state: a door's open/closed/locked
  // state for a wall at the same coordinates, and whether a light at the same spot is switched off.
  const doorState = new Map(), lightState = new Map();
  if (keep) {
    for (const w of scene.walls.filter(ours)) if (w.door && w.ds) doorState.set(w.c.join(","), w.ds);
    for (const l of scene.lights.filter(ours)) lightState.set(`${l.x},${l.y}`, !!l.hidden);
  }
  await scene.deleteEmbeddedDocuments("Wall", scene.walls.filter(ours).map((w) => w.id));
  await scene.deleteEmbeddedDocuments("AmbientLight", scene.lights.filter(ours).map((l) => l.id));
  await scene.deleteEmbeddedDocuments("Region", scene.regions.filter(ours).map((r) => r.id));
  await scene.deleteEmbeddedDocuments("Drawing", (scene.drawings ?? []).filter(ours).map((d) => d.id));
  await scene.deleteEmbeddedDocuments("Note", (scene.notes ?? []).filter(ours).map((n) => n.id));
  // Roofs are replaced like walls: a tile the GM moved goes back; the GM's own tiles (no pack flag) stay.
  await scene.deleteEmbeddedDocuments("Tile", (scene.tiles ?? []).filter(ours).map((t) => t.id));
  const { sceneX: dx, sceneY: dy } = scene.dimensions ?? { sceneX: 0, sceneY: 0 };
  await scene.createEmbeddedDocuments("Wall", (def.walls ?? []).map((w) => ({ ...w, c: [w.c[0] + dx, w.c[1] + dy, w.c[2] + dx, w.c[3] + dy], flags: tag, ...(doorState.has([w.c[0] + dx, w.c[1] + dy, w.c[2] + dx, w.c[3] + dy].join(",")) && w.door ? { ds: doorState.get([w.c[0] + dx, w.c[1] + dy, w.c[2] + dx, w.c[3] + dy].join(",")) } : {}) })));
  // v14 draws a tile around texture.anchorX/Y (default 0.5, the centre): 0 makes x, y the top-left corner.
  await scene.createEmbeddedDocuments("Tile", (def.tiles ?? []).filter((t) => paths[t.file]).map((t) => ({ texture: { src: paths[t.file], anchorX: 0, anchorY: 0 }, x: t.x + dx, y: t.y + dy, width: t.w, height: t.h,
    elevation: t.elevation ?? 10, occlusion: { modes: t.occlusion?.modes ?? [1], alpha: t.occlusion?.alpha ?? 0 }, restrictions: { light: t.restrictions?.light ?? false, weather: t.restrictions?.weather ?? true },
    hidden: !!t.hidden, rotation: t.rotation ?? 0, ...(t.sort != null ? { sort: t.sort } : {}), ...(t.levels ? { levels: t.levels } : {}), alpha: 1, flags: tag })));
  await scene.createEmbeddedDocuments("AmbientLight", (def.lights ?? []).map((l) => ({ ...l, x: l.x + dx, y: l.y + dy, flags: tag, ...(lightState.has(`${l.x + dx},${l.y + dy}`) ? { hidden: lightState.get(`${l.x + dx},${l.y + dy}`) } : {}) })));
  await placeSceneTokens(scene, def, { pack, actorOf, dispositionFor });
  const regions = (def.regions ?? []).map((r) => makeRegion(r, scene, tag, dx, dy));
  for (const g of def.groups ?? []) {
    const [x, y, w, h] = g.trigger;
    regions.push({ name: `Wake: ${g.id}`, color: "#6b3fa0", visibility: 0, flags: tag,
      shapes: [{ type: "rectangle", x: x + dx, y: y + dy, width: w, height: h, anchorX: 0, anchorY: 0, rotation: 0 }],
      behaviors: [{ name: "Wake the group", type: "executeScript", flags: { [ID]: { wakeGroup: g.id } }, system: { events: ["tokenEnter"], source: wakeScript(g.id) } }] });
  }
  // Map pins: a note per entry, linked to the imported journal page of that name (a pin whose page is missing is a text pin).
  const pins = (def.notes ?? []).map((n) => ({ x: n.x + dx, y: n.y + dy, text: n.name, fontSize: 32, iconSize: 40, texture: { src: "icons/svg/book.svg" },
    // A pin on a level of its own: shown on that level only, at its elevation (else the viewed level shows it as "-10 ft").
    ...(n.level && levelIds.includes(n.level) ? { levels: [n.level], elevation: defs.find((l) => l._id === n.level).elevation.bottom } : {}),
    ...(pinLink(pages[n.page], n.gmOnly) ? { entryId: pages[n.page].entryId, pageId: pages[n.page].pageId } : {}), global: false, flags: { [ID]: { pack, source: `note:${def.key}`, ...(n.gmOnly ? { gmOnly: true } : {}) } } }));
  const start = def.partyStart ?? [];
  if (start.length) {
    const cx = start.reduce((a, p) => a + p[0], 0) / start.length, cy = start.reduce((a, p) => a + p[1], 0) / start.length;
    pins.push({ x: Math.round(cx) + dx, y: Math.round(cy) + dy, text: "Party start", fontSize: 32, iconSize: 40, texture: { src: "icons/svg/door-exit.svg" }, flags: { [ID]: { pack, source: `start:${def.key}` } } });
  }
  if (pins.length) await scene.createEmbeddedDocuments("Note", pins);
  // Patrols and the party's start are stored on the scene for a GM to read; nothing here runs them.
  await scene.update({ [`flags.${ID}.patrols`]: plain(def.patrols ?? []), [`flags.${ID}.partyStart`]: plain(start) });
  if (regions.length) await scene.createEmbeddedDocuments("Region", regions);
  if (def.drawings?.length) await scene.createEmbeddedDocuments("Drawing", def.drawings.map((d) => makeDrawing(d, tag, dx, dy)));
  return scene;
}

const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** One GM-only journal listing every guard route of the pack (who, speed, waypoints, pauses, note), a page per scene. Reading only: nothing moves by itself. */
async function patrolJournal(pack, bundle, folder) {
  const source = `patrols:${pack.slug}`, old = game.journal.find((d) => mine(d, pack.slug, source));
  const pages = bundle.scenes.filter((s) => s.patrols?.length).map((s, i) => ({ name: s.name, type: "text", sort: i * 100,
    text: { format: 1, content: s.patrols.map((p) => `<h3>${esc(p.who)} (${esc(p.id)})</h3><p>Speed ${p.speed} squares a round. Route (scene pixels): ${p.waypoints.map((w) => `${w[0]},${w[1]}`).join(" > ")}.`
      + (p.pauses ? ` Pauses: ${Object.entries(p.pauses).map(([k, v]) => `${esc(v)} round(s) at stop ${esc(k)}`).join("; ")}.` : "") + `</p>${p.note ? `<p>${esc(p.note)}</p>` : ""}`).join("") } }));
  if (!pages.length) return;
  const name = `${pack.name}: guard patrols (GM)`;
  if (old) {
    await old.deleteEmbeddedDocuments("JournalEntryPage", old.pages.map((p) => p.id));
    await old.update({ name, folder });
    await old.createEmbeddedDocuments("JournalEntryPage", pages);
  } else await JournalEntry.create({ name, folder, ownership: { default: 0 }, pages, flags: stamp(pack.slug, source) });
}

/**
 * The pack's guide, kept in the flags of one GM-only journal (not in the world setting, which every client receives on each
 * change). Updated in place on a new import; removed when the bundle no longer has a guide.
 */
async function guideJournal(pack, guide, folder, recordedId) {
  // Only the journal this pack's import recorded, still GM-only, is ever changed or deleted: a journal someone else made
  // with the same flags is left alone, and a new GM-only one is made instead. Returns the id to record.
  const source = GUIDE_SOURCE(pack.slug), found = byId(game.journal, recordedId);
  const old = found && mine(found, pack.slug, source) && gmOnlyDoc(found) ? found : null;
  if (!guide) { if (old) await old.delete?.(); return null; }
  const name = `${pack.name}: setup guide (GM)`, data = plain(guide);
  const pages = [{ name: "Setup guide", type: "text", sort: 0, text: { format: 1, content: "<p>The Vault keeps this pack's setup guide here. Open it from the Vault's Adventures card.</p>" } }];
  if (old) { await old.update({ name, folder, ownership: { default: 0 }, [`flags.${ID}.guide`]: data }); return old.id; }
  return (await JournalEntry.create({ name, folder, ownership: { default: 0 }, pages, flags: { [ID]: { ...stamp(pack.slug, source)[ID], guide: data } } }))?.id ?? null;
}

/** The pack's bundle, fetched and checked. Throws a readable error. */
async function loadBundle(pack, fetcher) {
  let blob;
  try { blob = await fetchPack(pack, "bundle", { fetcher }); }
  catch (e) { throw new Error(L(e.message === "relink" ? "Import.Relink" : e.message === "tier" ? "Import.Tier" : "Import.Network", { name: pack.name, reason: e.message }), { cause: e }); }
  let bundle;
  try { bundle = JSON.parse(await blob.text()); } catch { bundle = null; }
  if (!validBundle(bundle, pack)) throw new Error(L("Import.BadBundle", { name: pack.name }));
  return bundle;
}

/** Copy the bundle's files into the world's data folder (the ones already there are skipped). step() after each file. */
async function copyFiles(pack, bundle, { fetcher, step = () => {} } = {}) {
  const FP = foundry.applications.apps.FilePicker.implementation, dir = `${PACK_ROOT}/${pack.slug}`;
  await makeFolder(dir);
  let present;
  try { present = new Set((await FP.browse("data", dir)).files.map((f) => decodeURIComponent(f.split("/").pop()))); } catch { present = new Set(); }
  for (const key of Object.values(bundle.files)) {
    const file = key.split("/").pop();
    if (!present.has(file)) {
      let data;
      try { data = await fetchPack({ tier: pack.tier, files: { f: key } }, "f", { fetcher }); }
      catch (e) { throw new Error(L("Import.Network", { name: pack.name, reason: e.message }), { cause: e }); }
      const type = /\.webm$/.test(file) ? "video/webm" : /\.png$/.test(file) ? "image/png" : "image/webp";
      const r = await FP.upload("data", dir, new File([data], file, { type }), {}, { notify: false });
      if (!r?.path && r?.status !== "success") throw new Error(L("Import.Upload", { name: pack.name, file }));
    }
    step();
  }
}

/**
 * Import a whole pack: images first, then folders, items, actors, scenes and the journal. onProgress(done, total) after
 * each step. delivery "download" copies the art into the world's data folder; "stream" copies nothing and points every
 * document at the Vault's own address (free packs whose bundle offers it; anything else downloads). Without a choice the
 * mode this world used last is kept, else the bundle's default. Returns the counts made or updated, and the mode.
 */
export async function importPack(pack, { fetcher, onProgress, reset = false } = {}) {
  const bundle = await loadBundle(pack, fetcher);
  // Update (the default) keeps the GM's edits to the pack's documents; reset: true is "Reset to ours", the full rebuild.
  const rec0 = getRecord(pack.slug), keep = !reset, wprev = keep ? rec0?.written ?? {} : {}, wnext = { ...wprev };
  const seed = keep && !!rec0 && !rec0.written; // a record an older Vault wrote: no baseline yet, this run makes one
  const wset = (k) => (w) => { if (w) wnext[k] = w; };
  // Packs are download only: a requested mode or a bundle's streaming offer is ignored. A world an older Vault set to stream is
  // switched to download first (its documents are re-pointed and the files copied), so the Update below sees its own paths.
  if (rec0?.mode === "stream") await switchDelivery(pack, "download", { fetcher });
  const mode = "download";

  const names = Object.keys(bundle.files), total = names.length + 1 + bundle.items.length + bundle.actors.length + bundle.scenes.length + bundle.journal.length;
  let done = 0;
  const step = () => onProgress?.(++done, total);
  const paths = pathMap(bundle, pack.slug, mode, PACK_ROOT);
  if (mode === "download") await copyFiles(pack, bundle, { fetcher, step });
  else for (const _n of names) step();

  // A world an older Vault imported this pack into: its Actor folder is there (only a GM can make folders) but no actor list
  // was recorded. Only then are pack-flagged actors adopted (see makeActor) and flagged pregens kept.
  const imported = game.folders.some((f) => f.type === "Actor" && f.flags?.[ID]?.pack === pack.slug);
  const roots = {}, subs = {};
  const rootOf = async (type) => (roots[type] ??= (await ensureFolder(type, pack.name, null, { pack: pack.slug })).id);
  const folderOf = async (type, key) => {
    if (!key) return rootOf(type);
    const f = (bundle.folders ?? []).find((x) => x.key === key && x.type === type);
    if (!f) return rootOf(type);
    return (subs[`${type}/${key}`] ??= (await ensureFolder(type, f.name, await rootOf(type), { pack: pack.slug, folder: key })).id);
  };
  step();

  const count = { items: 0, actors: 0, scenes: 0, journal: 0 }, itemData = {}, ids = {}, fresh = new Set();
  // "@file:<name>" is one of the pack's images; "@item:<key>" links to another of its items (known once that item exists).
  const resolve = (v) => (typeof v === "string" ? (v.startsWith("@file:") ? paths[v.slice(6)] ?? "" : v.startsWith("@item:") ? (ids[v.slice(6)] ? `Item.${ids[v.slice(6)]}` : "") : v)
    : Array.isArray(v) ? v.map(resolve) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v);
  // A document another pack owns is stamped and found under that pack's slug, and keeps the folder it was first made in.
  const homeOf = (d) => d.owner ?? pack.slug;
  // Only the owning pack writes a shared item's art; a borrower's writes leave it (and its folder) alone.
  const borrows = (d) => !!d.owner && d.owner !== pack.slug;
  const noArt = (data) => { delete data.img; if (data.flags?.[ID]) delete data.flags[ID].icon; return data; };
  const itemDoc = async (it) => {
    const data = { ...resolve(plain(it.data)), folder: await folderOf("Item", it.folder), flags: stamped(resolve(plain(it.data.flags ?? {})), homeOf(it), `item:${it.key}`) };
    delete data._id;
    itemData[it.key] = data;
    return data;
  };
  for (const it of bundle.items) {
    const data = await itemDoc(it), old = game.items.find((d) => mine(d, homeOf(it), `item:${it.key}`)), wk = `item:${it.key}`;
    if (old && borrows(it)) {
      // Another pack's document: this pack never writes its art, flags or folder (only its owner does); a Reset refreshes the rest of its data.
      delete data.folder; noArt(data); delete data.flags;
      if (!keep) await old.update(data);
      else if (!wprev[wk]) wset(wk)(pick(plain(old.toObject?.() ?? old), ART.item)); // the baseline is what is there
      ids[it.key] = old.id;
    } else if (!old && borrows(it)) {
      data.flags[ID].borrowed = true; // made with our art until the owning pack's import writes its own
      ids[it.key] = (fresh.add(it.key), await Item.create(data)).id;
      wnext[wk] = pick(data, ART.item);
    } else if (old?.flags?.[ID]?.borrowed) {
      // The owning pack meets a copy a borrower made first: its art goes on now, and the copy is no longer borrowed.
      await old.update({ ...(keep ? pick(data, ["img"]) : data), ...(data.flags[ID].icon ? { [`flags.${ID}.icon`]: data.flags[ID].icon } : {}) });
      await old.update({ [`flags.${ID}.-=borrowed`]: null });
      wnext[wk] = pick(data, ART.item); ids[it.key] = old.id;
    } else if (old && keep) {
      const { up, w } = refreshed(old, ART.item, data, wprev[wk]);
      if ("img" in up && data.flags[ID].icon) up[`flags.${ID}.icon`] = data.flags[ID].icon; // a refreshed animated img keeps its still beside it
      Object.assign(up, fxRefreshUp(old, data, homeOf(it), new Set()) ?? {});
      if (Object.keys(up).length) await old.update(up);
      wset(wk)(w); ids[it.key] = old.id;
    } else {
      ids[it.key] = (old ? (await old.update(data), old) : (fresh.add(it.key), await Item.create(data))).id;
      wnext[wk] = pick(data, ART.item);
    }
    count.items++; step();
  }
  for (const it of bundle.items.filter((x) => (!keep || fresh.has(x.key)) && JSON.stringify(x.data).includes("@item:"))) {
    const d = await itemDoc(it);
    if (borrows(it)) { delete d.folder; noArt(d); delete d.flags; }
    await game.items.find((x) => x.id === ids[it.key]).update(d);
  }
  // SRD items the bundle names: the GM's own copy of each, in the pack's Items folder (one per name, updated in place).
  for (const e of bundle.srdItems ?? []) {
    const name = srdItemName(e), data = await srdItemData(name, e.qty);
    if (!data) throw new Error(L("Import.NoSrdItem", { name: pack.name, item: name }));
    const source = `srditem:${name}`, old = game.items.find((d) => mine(d, pack.slug, source));
    const doc = { ...data, folder: await folderOf("Item", null), flags: stamped(data.flags, pack.slug, source) };
    if (!old) await Item.create(doc); else if (!keep) await old.update(doc);
    count.items++;
  }
  const actors = {}, dispositions = Object.fromEntries(bundle.actors.map((r) => [r.key, dispositionOf(r.disposition ?? r.overrides?.disposition)]));
  const ctx = { path: (n) => paths[n], item: (k) => { const { folder: _f, ...x } = itemData[k] ?? {}; return itemData[k] ? x : null; } };
  const prior = getRecord(pack.slug), priorPregens = recordedPregens(pack.slug), legacy = imported && !Array.isArray(prior?.actors);
  const priorActors = recordedActors(pack.slug) ?? (legacy ? null : []), legacyPregens = legacy && !Array.isArray(prior?.pregens);
  const sources = [], had = new Set(game.actors.map((a) => a.id)); // actors that existed before this import (an Update never refills a kept character)
  for (const r of bundle.actors) {
    const name = r.overrides?.name ?? r.key, folder = await folderOf("Actor", r.folder);
    // A pack's own pregen already in the world is the players' character by now: left entirely as it is (no rebuild, no art
    // or flag change). A GM's own actor of the same name never stands in for a pregen: the pack's flagged hero is always used.
    // Kept only if this pack's import recorded it (an owner can set flags); a record from an older Vault has no list, so
    // there the flagged hero is kept once and recorded now.
    const kept = r.pregen ? game.actors.find((a) => mine(a, pack.slug, `actor:${r.key}`) && a.flags?.[ID]?.pregen && (legacyPregens || priorPregens.includes(a.id))) : null;
    if (kept) {
      actors[r.key] = kept;
      sources.push({ key: r.key, name: kept.name, from: "kept" });
      count.actors++; step();
      continue;
    }
    const theirs = r.pregen ? null : await findTheirs(r, r.key, pack.slug, folder);
    if (theirs) {
      actors[r.key] = await dressTheirs(theirs.actor, r, ctx, pack.slug, r.key);
      sources.push({ key: r.key, name: theirs.actor.name, from: theirs.from });
    } else {
      const drops = [...(r.dropItems ?? []), ...(r.overrides?.dropItems ?? [])];
      // dropItems names the SRD actor's items: it is applied to the base before the recipe adds our own (itemRefs), so our own
      // item of the same name (the Gloamwing's Spellcasting) is never dropped with it. A character or art-only actor has no base.
      const data = r.pc ? await buildPc(r, pcContext(name, ctx)) : r.artOnly ? artOnlyData(r, ctx) : applyRecipe(applyDropItems(await srdData(r, name), drops), r, ctx);
      applyItemEdits(data, [...(r.itemEdits ?? []), ...(r.overrides?.itemEdits ?? [])], pack.slug);
      if (r.pc || r.artOnly) applyDropItems(data, drops);
      const disp = dispositionOf(r.disposition ?? r.overrides?.disposition);
      if (disp !== undefined) data.prototypeToken = { ...(data.prototypeToken ?? {}), disposition: disp };
      for (const e of [...(r.srdItems ?? []), ...(r.overrides?.srdItems ?? [])]) {
        const item = await srdItemData(srdItemName(e), e.qty);
        if (!item) throw new Error(L("Import.NoSrdItem", { name, item: srdItemName(e) }));
        data.items = [...(data.items ?? []), item];
      }
      data.folder = folder;
      if (r.ownership != null) data.ownership = { default: r.ownership };
      if (r.artOnly) data.flags = { ...(data.flags ?? {}), [ID]: { artOnly: true } };
      actors[r.key] = await makeActor(data, { pack: pack.slug, source: `actor:${r.key}`, pregen: !!r.pregen, recorded: priorActors, keep, seed, prev: wprev[`actor:${r.key}`], written: wset(`actor:${r.key}`), edits: [...(r.itemEdits ?? []), ...(r.overrides?.itemEdits ?? [])] });
      if (r.pc && (!keep || !had.has(actors[r.key].id))) await finishPc(actors[r.key]); // an Update never refills a kept character
      sources.push({ key: r.key, name, from: "recipe" });
    }
    count.actors++; step();
  }
  const pageIds = {};
  // A page a GM-only pin opens is hidden on its own (NONE beats the journal's ownership), so sharing the journal later never shows it.
  const gmPages = new Set(bundle.scenes.flatMap((s) => (s.notes ?? []).filter((n) => n.gmOnly && n.page).map((n) => n.page)));
  const notice = typeof pack.notice === "string" && pack.notice ? `<p class="ddt-vault-notice"><em>${esc(pack.notice)}</em></p>` : "";
  let noticeDone = !notice;
  for (const j of bundle.journal) {
    // An image page shows one of the pack's pictures; when that picture is not in the pack (art may be left out), the page is skipped.
    const pages = j.pages.flatMap((p, i) => (p.image
      ? (paths[p.image] ? [{ name: p.name, type: "image", sort: i * 100, src: paths[p.image], image: { caption: p.caption ?? "" } }] : [])
      : [{ name: p.name, type: "text", sort: i * 100, text: { content: noticeDone || gmPages.has(p.name) ? p.html : (noticeDone = true, notice + p.html), format: 1 }, ...(gmPages.has(p.name) ? { ownership: { default: 0 } } : {}) }]));
    const old = game.journal.find((d) => mine(d, homeOf(j), `journal:${j.key}`)), wk = `journal:${j.key}`;
    const folder = await folderOf("JournalEntry", j.folder), ownership = { default: j.ownership ?? 0 };
    const body = (p) => (p.type === "image" ? p.src : p.text?.content), fp = (p) => hashText(String(body(p) ?? ""));
    let entry = old;
    if (old && keep) {
      // Update: a page is refreshed only while it still holds what the last import wrote (compared by hash; the setting never
      // holds page text); the GM's edited pages, the entry's name, folder and ownership stay as they are. A page new in this rev
      // is added to an entry with a baseline; an entry with none (older import) gets its baseline from what is there now and no
      // page is added back (the GM may have renamed or deleted it).
      const prev = wprev[wk], w = { name: prev?.name, pages: { ...(prev?.pages ?? {}) } };
      if (prev) {
        const { up, w: nw } = refreshed(old, ["name"], { name: j.name }, { name: prev.name });
        if (Object.keys(up).length) await old.update(up);
        w.name = nw.name;
      } else if (seed) {
        w.name = old.name;
        for (const p of old.pages) w.pages[p.name] = fp(p);
        wnext[wk] = w;
      }
      const ups = [], adds = [];
      if (prev) for (const p of pages) {
        const have = old.pages.find((x) => x.name === p.name), now = fp(p);
        if (!have) { if (!(p.name in w.pages)) { adds.push(p); w.pages[p.name] = now; } continue; }
        if (fp(have) === prev.pages?.[p.name] && now !== fp(have)) {
          ups.push(p.type === "image" ? { _id: have.id, src: body(p) } : { _id: have.id, "text.content": body(p) });
          w.pages[p.name] = now;
        }
      }
      if (ups.length) await old.updateEmbeddedDocuments("JournalEntryPage", ups);
      if (adds.length) await old.createEmbeddedDocuments("JournalEntryPage", adds);
      if (prev) wnext[wk] = w;
    } else {
      if (old) {
        await old.deleteEmbeddedDocuments("JournalEntryPage", old.pages.map((p) => p.id));
        await old.update({ name: j.name, ...(j.owner ? {} : { folder }), ownership });
        await old.createEmbeddedDocuments("JournalEntryPage", pages);
      } else entry = await JournalEntry.create({ name: j.name, folder, ownership, pages, flags: stamp(homeOf(j), wk) });
      wnext[wk] = { name: j.name, pages: Object.fromEntries(pages.map((p) => [p.name, fp(p)])) };
    }
    for (const p of entry.pages) pageIds[p.name] ??= { entryId: entry.id, pageId: p.id };
    count.journal++; step();
  }
  for (const s of bundle.scenes) {
    await makeScene(s, { pack: pack.slug, folder: await folderOf("Scene", s.folder), paths, actorOf: (k) => actors[k], dispositionFor: (k) => dispositions[k], pages: pageIds,
      keep, seed, prev: wprev[`scene:${s.key}`], written: wset(`scene:${s.key}`) });
    count.scenes++; step();
  }
  await patrolJournal(pack, bundle, await folderOf("JournalEntry", null));
  // The installed revision is kept on the pack's root folders, so a card can tell Import from Update.
  for (const id of Object.values(roots)) await game.folders.find((f) => f.id === id)?.update({ [`flags.${ID}.rev`]: pack.rev });
  const pregens = bundle.actors.filter((r) => r.pregen && actors[r.key]).map((r) => actors[r.key].id);
  // What the guide window needs later, kept for this world: the guide in its GM-only journal; in the world setting only the
  // delivery choice, the revision and the ticks. Ticks are read at write time (a GM may tick a step while the import runs).
  const guideJournalId = await guideJournal(pack, bundle.guide ?? null, await folderOf("JournalEntry", null), prior?.guideJournal);
  const stepIds = new Set(stepsOf(bundle.guide).map((x) => x.id));
  await saveRecord(pack.slug, (cur) => ({ guide: null, name: pack.name, guideJournal: guideJournalId, pregens, actors: Object.values(actors).map((a) => a.id), delivery: bundle.delivery ?? null, mode, rev: pack.rev, bundle: pack.files?.bundle ?? null, ticks: (cur.ticks ?? []).filter((id) => stepIds.has(id)), written: wnext }));
  return { ...count, sources, pregens, mode, guide: !!bundle.guide, ...(seed ? { baselineSeeded: true } : {}) };
}

/** The world's actor for a bundle actor key: the GM's own one our art was put on, else the one the pack built. */
const packActor = (slug) => (key) => game.actors.find((a) => mine(a, slug, `actor:${key}`) && a.flags?.[ID]?.theirs) ?? game.actors.find((a) => mine(a, slug, `actor:${key}`));

/**
 * Guide action placeTokens: put back the tokens of one imported scene that were never placed (their actor was not in the
 * world then). Tokens the GM moved or deleted are left as they are. Returns how many tokens were made.
 */
export async function placePackTokens(pack, sceneKey, { fetcher } = {}) {
  const bundle = await loadBundle(pack, fetcher);
  const def = bundle.scenes.find((s) => s.key === sceneKey);
  if (!def) throw new Error(L("Guide.NoScene", { name: pack.name, key: sceneKey }));
  const scene = game.scenes.find((s) => mine(s, pack.slug, `scene:${sceneKey}`));
  if (!scene) throw new Error(L("Guide.NotImported", { name: pack.name, scene: def.name }));
  const disp = Object.fromEntries(bundle.actors.map((r) => [r.key, dispositionOf(r.disposition ?? r.overrides?.disposition)]));
  return placeSceneTokens(scene, def, { pack: pack.slug, actorOf: packActor(pack.slug), dispositionFor: (k) => disp[k] });
}

/**
 * Guide action applyArt: our portrait and token on the GM's own actors that match the pack's creatures (theirs first, the
 * same rule as the import). Their stats and items are never touched; their old art is kept so it can be put back. Pregens
 * are the players' characters and are skipped. target: "*" or one actor key. Returns { dressed: [actor names], missing: [recipe names] }.
 */
export async function applyPackArt(pack, target, { fetcher } = {}) {
  const bundle = await loadBundle(pack, fetcher);
  const list = (target === "*" ? bundle.actors : bundle.actors.filter((a) => a.key === target));
  if (!list.length) throw new Error(L("Guide.NoActor", { name: pack.name, key: target }));
  const paths = pathMap(bundle, pack.slug, getRecord(pack.slug)?.mode ?? "download", PACK_ROOT), ctx = { path: (n) => paths[n] };
  const folder = (await ensureFolder("Actor", pack.name, null, { pack: pack.slug })).id;
  const out = { dressed: [], missing: [] };
  for (const r of list.filter((x) => !x.pregen && validRecipe(x) && (x.overrides?.img || x.overrides?.token?.src || [...(x.itemEdits ?? []), ...(x.overrides?.itemEdits ?? [])].some((e) => e.flags)))) {
    const theirs = await findTheirs(r, r.key, pack.slug, folder);
    if (!theirs) { out.missing.push(r.overrides?.name ?? r.key); continue; }
    await dressTheirs(theirs.actor, r, ctx, pack.slug, r.key);
    out.dressed.push(theirs.actor.name);
  }
  return out;
}

/** Re-point the pack's documents: every image path that is exactly a key of `map` becomes its value. Only documents flagged as the pack's, and tokens of the pack's actors, are touched. Returns how many documents changed. */
async function repoint(slug, map) {
  const own = (d) => d.flags?.[ID]?.pack === slug;
  let n = 0;
  const swapOf = (doc, fields) => {
    const o = doc.toObject(), up = {};
    for (const f of fields) { const r = swapPaths(o[f], map); if (r.changed) up[f] = r.value; }
    return Object.keys(up).length ? up : null;
  };
  const embedded = async (doc, type, coll, fields, only = () => true) => {
    const ups = coll.filter(only).map((e) => { const up = swapOf(e, fields); return up && { _id: e.id, ...up }; }).filter(Boolean);
    if (ups.length) { await doc.updateEmbeddedDocuments(type, ups); n++; }
  };
  // Tokens follow their actor: a token of one of the pack's actors is re-pointed on any scene, the GM's own included
  // (only its exact old path changes, so a token the GM gave other art keeps it). Other tokens on the GM's scenes are left alone.
  const packActors = new Set(game.actors.filter(own).map((a) => a.id));
  const packToken = (t) => own(t) || packActors.has(t.actorId);
  for (const a of game.actors.filter(own)) {
    const up = swapOf(a, ["img", "prototypeToken"]);
    if (up) { await a.update(up); n++; }
    await embedded(a, "Item", a.items, ["img"]);
  }
  for (const i of game.items.filter(own)) { const up = swapOf(i, ["img"]); if (up) { await i.update(up); n++; } }
  for (const s of game.scenes) {
    if (own(s)) {
      await embedded(s, "Level", s.levels, ["background"]);
      await embedded(s, "Tile", s.tiles, ["texture"], own);
    }
    await embedded(s, "Token", s.tokens ?? [], ["texture"], packToken);
  }
  for (const j of game.journal.filter(own)) await embedded(j, "JournalEntryPage", j.pages, ["src"], (p) => p.type === "image");
  return n;
}

/**
 * Switch an imported pack between download and stream. Going to download copies the files first; either way every image
 * path of the pack's own documents is re-pointed (nothing is made twice). Local copies are left in place when going to
 * stream. Returns { mode, changed }.
 */
export async function switchDelivery(pack, to, { fetcher } = {}) {
  const bundle = await loadBundle(pack, fetcher);
  if (effectiveMode(bundle, to, pack.tier) !== to) throw new Error(L("Guide.NoMode", { name: pack.name, mode: to }));
  const from = getRecord(pack.slug)?.mode ?? "download";
  if (from === to) return { mode: to, changed: 0 };
  if (to === "download") await copyFiles(pack, bundle, { fetcher });
  const a = pathMap(bundle, pack.slug, from, PACK_ROOT), b = pathMap(bundle, pack.slug, to, PACK_ROOT);
  const changed = await repoint(pack.slug, Object.fromEntries(Object.keys(a).map((k) => [a[k], b[k]])));
  // The baseline of what the last import wrote follows the paths (page fingerprints are swapped through their own hashes),
  // so a later Update still sees art the GM has not touched as ours.
  const swap = Object.fromEntries(Object.keys(a).map((k) => [a[k], b[k]])), hashes = Object.fromEntries(Object.entries(swap).map(([x, y]) => [hashText(x), hashText(y)]));
  const written = getRecord(pack.slug)?.written;
  await saveRecord(pack.slug, { mode: to, ...(written ? { written: swapPaths(written, { ...swap, ...hashes }).value } : {}) });
  return { mode: to, changed };
}
