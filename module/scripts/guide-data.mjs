/**
 * Pack guide and delivery data. Pure: no Foundry calls except the two record helpers at the bottom (a world setting).
 * A pack bundle may carry `guide` (stages and steps, shown by the pack guide window) and `delivery` (how its art reaches
 * the world: copied into the data folder, or streamed from the Vault). Both come from the network, so every field is
 * checked here and every piece of text is cleaned before it reaches the window.
 */
import { ID, esc } from "./catalog.mjs";
import { FREE_BASE } from "./patron.mjs";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v, max = 400) => typeof v === "string" && v.length > 0 && v.length <= max;
const ID_RE = /^[a-z0-9-]{1,60}$/;
const MAX_HTML = 20000, MAX_STAGES = 40, MAX_STEPS = 80;

export const MODES = ["download", "stream"];
/** The step actions this Vault runs. Any other type is shown as plain text, so an older Vault reads a newer guide safely. */
export const ACTION_TYPES = ["openScene", "openJournal", "placeTokens", "applyArt", "assignPlayers", "toggleDelivery"];

/** delivery: { modes: ["download", "stream"], default: one of them }. */
export const validDelivery = (d) => isObj(d) && Array.isArray(d.modes) && d.modes.length > 0 && d.modes.length <= MODES.length
  && d.modes.every((m) => MODES.includes(m)) && new Set(d.modes).size === d.modes.length && MODES.includes(d.default) && d.modes.includes(d.default);

/** The mode an import uses. Stream is for free (tier 0) packs only, and only when the bundle offers it; anything else downloads. */
export function effectiveMode(bundle, wanted, tier) {
  const modes = validDelivery(bundle?.delivery) ? bundle.delivery.modes : ["download"];
  const pick = MODES.includes(wanted) ? wanted : validDelivery(bundle?.delivery) ? bundle.delivery.default : "download";
  return pick === "stream" && modes.includes("stream") && tier === 0 ? "stream" : "download";
}

/** Where each of the bundle's files is read from: the world's data folder (download) or the Vault's own address (stream). */
export function pathMap(bundle, slug, mode, root = "ddt-vault/packs") {
  return Object.fromEntries(Object.entries(bundle.files ?? {}).map(([name, key]) => [name, mode === "stream" ? `${FREE_BASE}/${key}` : `${root}/${slug}/${key.split("/").pop()}`]));
}

/** keys: { scenes, journals, actors } as Sets of the bundle's own keys. Actions name bundle keys, never ids or paths. */
function validAction(a, keys) {
  if (!isObj(a) || !str(a.type, 40) || typeof a.target !== "string" || a.target.length > 80 || !str(a.label, 120)) return false;
  switch (a.type) {
    case "openScene": case "placeTokens": return keys.scenes.has(a.target);
    case "openJournal": return keys.journals.has(a.target);
    case "applyArt": return a.target === "*" || keys.actors.has(a.target);
    case "assignPlayers": return a.target === "*";
    case "toggleDelivery": return a.target === "bundle";
    default: return true;
  }
}

/** guide: { title, intro?, stages: [{ id, title, steps: [{ id, html, required?, action?: { type, target, label } }] }] }. */
export function validGuide(g, keys) {
  if (!isObj(g) || !str(g.title, 200) || !(g.intro == null || (typeof g.intro === "string" && g.intro.length <= MAX_HTML))) return false;
  if (!Array.isArray(g.stages) || g.stages.length === 0 || g.stages.length > MAX_STAGES) return false;
  const seen = new Set();
  return g.stages.every((s) => isObj(s) && ID_RE.test(s.id ?? "") && str(s.title, 200) && Array.isArray(s.steps) && s.steps.length <= MAX_STEPS
    && s.steps.every((p) => isObj(p) && ID_RE.test(p.id ?? "") && !seen.has(p.id) && seen.add(p.id) && typeof p.html === "string" && p.html.length <= MAX_HTML
      && (p.required == null || typeof p.required === "boolean") && (p.action == null || validAction(p.action, keys))));
}

/** Every step of a guide, in order. */
export const stepsOf = (g) => (g?.stages ?? []).flatMap((s) => s.steps);

/** The parts of a guide a bundle field list may name, for unknownFields. */
export const GUIDE_FIELDS = { guide: ["title", "intro", "stages"], stage: ["id", "title", "steps"], step: ["id", "html", "required", "action"], action: ["type", "target", "label"], delivery: ["modes", "default"] };

const ALLOWED = new Set(["p", "br", "b", "strong", "i", "em", "u", "ul", "ol", "li", "h3", "h4", "code", "blockquote", "a"]);
const VOID = new Set(["br"]);
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " })[e]);
/**
 * Text from a bundle as safe HTML: only simple formatting tags survive, with no attributes; a link keeps an https address
 * and opens in a new tab. Scripts, styles, comments, images and every other tag are dropped; text is escaped; tags the
 * text left open are closed.
 */
export function cleanHtml(html) {
  const src = String(html ?? "").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
  const stack = [];
  let out = "", at = 0;
  for (const m of src.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g)) {
    out += esc(decode(src.slice(at, m.index)));
    at = m.index + m[0].length;
    const [, close, raw, attrs] = m, tag = raw.toLowerCase();
    if (!ALLOWED.has(tag)) continue;
    if (close) {
      const i = stack.lastIndexOf(tag);
      if (i < 0) continue;
      while (stack.length > i) out += `</${stack.pop()}>`;
    } else if (tag === "a") {
      const href = decode((/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs) ?? []).slice(1).find((x) => x != null) ?? "").trim();
      if (!/^https:\/\/[^\s"'<>]+$/i.test(href)) continue;
      out += `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">`;
      stack.push("a");
    } else {
      out += `<${tag}>`;
      if (!VOID.has(tag)) stack.push(tag);
    }
  }
  out += esc(decode(src.slice(at)));
  while (stack.length) out += `</${stack.pop()}>`;
  return out;
}

/**
 * Replace image paths in any value: strings equal to a key of `map` become its value. Returns { value, changed }; the
 * input is never changed. Only exact matches change, so a path the GM wrote by hand is never touched.
 */
export function swapPaths(value, map) {
  if (typeof value === "string") return Object.hasOwn(map, value) ? { value: map[value], changed: true } : { value, changed: false };
  if (Array.isArray(value) || isObj(value)) {
    let changed = false;
    const out = Array.isArray(value) ? [] : {};
    for (const [k, v] of Object.entries(value)) { const r = swapPaths(v, map); out[k] = r.value; changed ||= r.changed; }
    return changed ? { value: out, changed } : { value, changed };
  }
  return { value, changed: false };
}

/** { done, total, required, requiredDone } for a guide and the ticked step ids. Ticks of steps that no longer exist are ignored. */
export function progress(guide, ticks = []) {
  const steps = stepsOf(guide), ticked = new Set(ticks);
  const req = steps.filter((s) => s.required);
  return { done: steps.filter((s) => ticked.has(s.id)).length, total: steps.length, required: req.length, requiredDone: req.filter((s) => ticked.has(s.id)).length };
}

/** The ticked ids after one box changes. Unknown ids are refused. */
export function toggled(guide, ticks, id, on) {
  if (!stepsOf(guide).some((s) => s.id === id)) return ticks;
  const set = new Set(ticks);
  if (on) set.add(id); else set.delete(id);
  return [...set];
}

/**
 * Per-world pack records live in one world setting: { <slug>: { delivery, mode, ticks, rev, bundle, guideJournal, pregens } }.
 * GM writes only. The setting is sent to every client on each change (each tick), so it holds no bulky text: a pack's
 * guide is kept in the flags of the pack's GM-only guide journal, whose id the import records (guideJournal), and is
 * joined in when a record is read. A record written by an older Vault may still hold its guide; it is used until the next
 * import moves it. pregens: the ids of the actors the import made as the pack's ready-made heroes.
 */
export const GUIDE_SOURCE = (slug) => `guide:${slug}`;
/** A document from a world collection by id (a stand-in list without get is searched). */
export const byId = (coll, id) => (typeof id !== "string" ? null : coll?.get?.(id) ?? coll?.find?.((d) => d.id === id) ?? null);
/**
 * Trust: flags are written by whoever can edit a document, so a trusted player could make a journal that looks like a
 * guide journal. A guide journal counts only when it is the one the GM's import recorded (its id is in the GM-only
 * `packs` setting), it still carries the pack's guide flags, no player has any permission on it (default NONE, and every
 * user named in its ownership with a level above NONE is a GM) and, when Foundry knows who last changed it, that was a GM.
 */
export function gmOnlyDoc(doc) {
  const users = globalThis.game?.users, isGM = (id) => byId(users, id)?.isGM === true;
  const own = doc?.ownership ?? {};
  if ((own.default ?? 0) > 0) return false;
  if (Object.entries(own).some(([k, lvl]) => k !== "default" && lvl > 0 && !isGM(k))) return false;
  const by = doc?._stats?.lastModifiedBy, who = by ? byId(users, by) : null;
  return !(who && !who.isGM);
}
/**
 * A pack-flagged document an older Vault made (before imports recorded their ids) may be adopted only when a GM last
 * changed it and no player owns it. An actor a player owns or last changed is never taken over.
 */
export function safeToAdopt(doc) {
  const users = globalThis.game?.users, isGM = (id) => byId(users, id)?.isGM === true;
  if (!isGM(doc?._stats?.lastModifiedBy)) return false;
  const own = doc?.ownership ?? {};
  return (own.default ?? 0) < 3 && !Object.entries(own).some(([k, lvl]) => k !== "default" && lvl >= 3 && !isGM(k));
}
/** Any target is accepted: the guide's shape is checked when it is read back (its targets were checked at import). */
const ANY_KEYS = { scenes: { has: () => true }, journals: { has: () => true }, actors: { has: () => true } };
/** The stored guide of a record: from the recorded journal only; a legacy record (no journal id) keeps its own copy. */
function guideOf(slug, rec) {
  if (rec.guideJournal == null) return rec.guide ?? null;
  const j = byId(globalThis.game?.journal, rec.guideJournal), f = j?.flags?.[ID];
  return j && f?.pack === slug && f?.source === GUIDE_SOURCE(slug) && gmOnlyDoc(j) ? f.guide ?? null : null;
}
/** The record with its guide joined in. A guide that fails the shape check is left out and marked guideBad, so the window explains instead of breaking. */
const withGuide = (slug, rec) => {
  const guide = guideOf(slug, rec), { guide: _g, guideBad: _b, ...rest } = rec;
  if (guide == null) return rest;
  let ok;
  try { ok = validGuide(guide, ANY_KEYS); } catch { ok = false; }
  return ok ? { ...rest, guide } : { ...rest, guideBad: true };
};
const stored = () => game.settings.get(ID, "packs") ?? {};
/** The actor ids the GM's import made for one pack (record field actors), the only ones an import may rebuild in place; null when no list was recorded yet. */
export const recordedActors = (slug) => { const p = stored()[slug]?.actors; return Array.isArray(p) ? p.filter((x) => typeof x === "string") : null; };
/** The pregens the GM's import made for one pack (actor ids in the GM-only record). The pregen flag on an actor is never trusted on its own. */
export const recordedPregens = (slug) => { const p = stored()[slug]?.pregens; return Array.isArray(p) ? p.filter((x) => typeof x === "string") : []; };
/** Every pregen id any pack's import recorded. */
export const allRecordedPregens = () => Object.keys(stored()).flatMap(recordedPregens);
/** True when an actor is a pregen some pack's import recorded. */
export const isRecordedPregen = (actor) => !!actor?.id && Object.keys(stored()).some((slug) => recordedPregens(slug).includes(actor.id));
export const getRecords = () => Object.fromEntries(Object.entries(stored()).map(([slug, rec]) => [slug, withGuide(slug, rec ?? {})]));
export const getRecord = (slug) => { const rec = stored()[slug]; return rec ? withGuide(slug, rec) : null; };
/**
 * Merge a patch into one pack's record. patch may be a function of the record as it is at write time (re-read from the
 * setting right before the write, with nothing awaited between), so a tick saved by another GM meanwhile is kept.
 * Guide text is refused: it belongs in the guide journal.
 */
export async function saveRecord(slug, patch) {
  const all = { ...stored() }, cur = all[slug] ?? {};
  const p = typeof patch === "function" ? patch(cur) : patch;
  if (p && Object.hasOwn(p, "guide") && p.guide != null) throw new Error("saveRecord: guide text belongs in the pack's guide journal");
  const next = { ...cur, ...p };
  if (next.guide == null) delete next.guide;
  all[slug] = next;
  await game.settings.set(ID, "packs", all);
  return next;
}
