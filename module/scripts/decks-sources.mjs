/**
 * The Encounter deck's creature sources: the GM's own world actors first, then every Actor compendium they have (D&D Beyond
 * monster packs, other modules), then the SRD pack dnd5e.actors24. Read once per deck window from the pack INDEXES only
 * (type, CR, habitat, art), never from full documents; a document is loaded only when a creature is dropped. Entries are
 * matched to our catalog with the Scan tab's matcher so creatures we hold a token for can be preferred or required.
 * Nothing here writes to a compendium, and D&D Beyond packs are read-only: a drop only ever copies.
 */
import { ID, fold, nameIndex, matchCreature } from "./catalog.mjs";
import { listActorPacks, isDdbPack } from "./compendium-scan.mjs";
import { XP_BY_CR, HABITATS } from "./decks-data.mjs";

export const SRD_PACK = "dnd5e.actors24";
export const SETTING_KEY = "decksSources";
export const ART_KEY = "decksArt";
/** Weight of a creature we hold a token for, against one we do not (a plain match weighs 2, a hand-picked SRD row 1 to 6). */
export const TOKEN_WEIGHT = 6;
/** A theme needs at least this many different creatures to be drawn from. */
export const MIN_POOL = 3;

/** Index fields: the type, CR, habitat (5.x) and the legacy environment, plus what tells us whose art an entry wears. */
export const SOURCE_FIELDS = ["system.details.type.value", "system.details.type.subtype", "system.details.cr", "system.details.habitat.value", "system.details.environment", "img", "prototypeToken.texture.src", "flags.ddbimporter.id", `flags.${ID}.art`];

const lower = (v) => String(v ?? "").trim().toLowerCase();

/** Parse a CR: a number, "1/2" style text, or null. */
export function crNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(String(v ?? ""));
  if (m) return Number(m[2]) ? Number(m[1]) / Number(m[2]) : null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * What an actor's details say, tolerant of the shapes dnd5e has used: details.type { value, subtype } (5.x) or a string,
 * details.habitat.value [{ type, subtype }] (5.x; D&D Beyond Importer fills it from the book's environments) or strings,
 * and the older details.environment text.
 */
export function readDetails(d) {
  const t = d?.type;
  const habitats = [];
  const add = (h) => { const x = lower(typeof h === "string" ? h : h?.type); if (x && !habitats.includes(x)) habitats.push(x); };
  const vals = d?.habitat?.value;
  if (vals) for (const h of (typeof vals[Symbol.iterator] === "function" ? vals : [])) add(h);
  if (typeof d?.environment === "string") for (const h of d.environment.split(/[,;/]/)) add(h);
  // Free text ("Forest, swamp or hills") only when no habitat was picked from the list.
  if (!habitats.length && typeof d?.habitat?.custom === "string") for (const h of HABITATS) if (new RegExp(`\\b${h}\\b`, "i").test(d.habitat.custom)) habitats.push(h);
  return { type: lower(typeof t === "string" ? t : t?.value), subtype: typeof t === "object" ? String(t?.subtype ?? "") : "", cr: crNum(d?.cr), habitats };
}

export const defaultArt = (src) => !src || /^icons\//.test(src) || /mystery-man/.test(src);
/** Whether a world actor still wears Foundry's default token art (ours may then be put on its placed tokens). */
export const wearsDefaultArt = (a) => defaultArt(a.prototypeToken?.texture?.src);

/** Art from our Lost Mine of Phandelver pack is the same painting: the Scan tab counts it as ours, so do we. */
const fromLmop = (...paths) => paths.some((p) => typeof p === "string" && p.startsWith("modules/ddt-lmop/"));

/** A world actor, read cheaply from its data (no document work). `art`: "default" | "ours" | "theirs". */
function readActor(a) {
  const src = a.prototypeToken?.texture?.src ?? "";
  return { name: a.name, ...readDetails(a.system?.details), img: a.img ?? "", origin: { kind: "world", id: a.id },
    art: a.flags?.[ID]?.art || fromLmop(a.img, src) ? "ours" : defaultArt(src) ? "default" : "theirs" };
}

function readEntry(e, pack) {
  return { name: e.name, ...readDetails(e.system?.details), img: e.img ?? "", origin: { kind: "pack", pack: pack.collection, id: e._id, ddb: isDdbPack(pack) || e.flags?.ddbimporter?.id != null },
    art: e.flags?.[ID]?.art || fromLmop(e.img, e.prototypeToken?.texture?.src) ? "ours" : "pack" };
}

/**
 * Read every source once: { world: [creature], packs: [{ id, title, ddb, srd, entries: [creature] , failed? }] }. Pack order: the GM's own
 * (world) compendiums, then other modules', then dnd5e.actors24 last. `env`: { actors, packs } (game.actors, game.packs).
 */
export const readWorld = (actors) => [...actors].filter((a) => a.type === "npc").map(readActor);
export async function loadSourceData({ actors, packs }) {
  const world = readWorld(actors);
  const all = [...packs];
  const infos = listActorPacks(all).sort((a, b) => (a.id === SRD_PACK) - (b.id === SRD_PACK));
  const out = [];
  for (const info of infos) {
    const pack = all.find((p) => p.collection === info.id);
    const row = { id: info.id, title: info.title, ddb: isDdbPack(pack), srd: info.id === SRD_PACK, entries: [] };
    try {
      const index = await pack.getIndex({ fields: SOURCE_FIELDS });
      row.entries = [...(index.contents ?? index)].filter((e) => e.type === "npc").map((e) => readEntry(e, pack));
    } catch (error) { console.error(`${ID} | decks source ${info.id}`, error); row.failed = true; }
    out.push(row);
  }
  return { world, packs: out };
}

/** The name two sources agree is the same creature: accents, case, a trailing "(Warrior)" and a trailing number ignored. */
const keyOf = (name) => fold(name).replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+#?\d+$/, "").trim();

/**
 * The creatures the deck can draw, in priority order with one per name (the GM's own copy wins), each matched to the catalog:
 * { name, key, type, subtype, cr, xp, habitats, origin, img, ours: catalog creature | null, theirs }.
 * `off`: ids switched off ("world" or a pack id). A creature without a CR in our table cannot be budgeted and is left out.
 * Returns { creatures, stats: { world, compendiums, entries, packs } }.
 */
export function composeSources(raw, list, off = [], map = {}) {
  const idx = nameIndex(list), bySlug = new Map(list.map((c) => [c.slug, c])), seen = new Set(), creatures = [], skip = new Set(off);
  const take = (c) => {
    const key = keyOf(c.name), xp = XP_BY_CR[c.cr];
    if (!key || xp == null || seen.has(key)) return false;
    seen.add(key);
    const match = matchCreature(list, c.name, idx);
    const theirs = c.art === "theirs";
    // A token the GM chose for this name once (remembered) is used where nothing matched by name, or where they keep their own art.
    const mapped = (!match || theirs) ? bySlug.get(map?.[key]) : null;
    // Already wearing our art: what the Scan tab calls "ours" (flag art, or the Lost Mine pack's painting). It counts as a token match.
    creatures.push({ ...c, key, xp, ours: mapped ?? (theirs ? null : match), theirs, chosen: !!mapped, wears: c.art === "ours" && !!match && !mapped });
    return true;
  };
  if (!skip.has("world")) for (const c of raw.world) take(c);
  const packs = [];
  for (const p of raw.packs) {
    const off1 = skip.has(p.id);
    let n = 0;
    if (!off1) for (const c of p.entries) if (take(c)) n++;
    packs.push({ id: p.id, title: p.title, ddb: p.ddb, srd: p.srd, off: off1, count: p.entries.length, used: n });
  }
  return { creatures, stats: { world: skip.has("world") ? 0 : raw.world.length, compendiums: packs.filter((p) => !p.off).length, entries: creatures.length, packs } };
}

const words = (name) => fold(name).split(/[^a-z]+/).filter(Boolean);

/** Whether a creature belongs to a theme: a name hint (a whole word, or its plural), or the type (and subtype and habitat when its sheet gives them). Strict rules need the hint. */
export function ruleMatches(rule, e) {
  if (!rule) return false;
  const w = words(e.name);
  if (rule.nameHints?.some((h) => w.some((x) => x === h || x === `${h}s` || x === `${h}es`))) return true;
  if (rule.strict) return false;
  if (!rule.types?.includes(e.type)) return false;
  if (rule.subtypes?.length && !rule.subtypes.some((s) => lower(e.subtype).includes(s))) return false;
  if (rule.habitats?.length && e.habitats?.length && !e.habitats.includes("any") && !e.habitats.some((h) => rule.habitats.includes(h))) return false;
  return true;
}

/** Pool rows ([name, cr, weight, extra]) of one theme from the sources: rule matches plus the hand-picked SRD rows that exist there. */
export function poolFor(theme, sources, { onlyTokens = false } = {}) {
  const curated = new Map(theme.pool.map(([n, , w]) => [keyOf(n), w]));
  const rows = [];
  for (const c of sources.creatures) {
    const cur = curated.get(c.key);
    if (cur == null && !ruleMatches(theme.match, c)) continue;
    if (onlyTokens && !c.ours) continue;
    rows.push([c.name, c.cr, (cur ?? 2) * (c.ours ? TOKEN_WEIGHT : 1), { src: c.origin, slug: c.ours?.slug ?? null, chosen: !!c.chosen, wears: !!c.wears, legendary: !!c.legendary }]);
  }
  return rows;
}

export { keyOf };

/** The tokens the GM picked by hand, remembered by creature name: { "<folded name>": "<slug>" }. */
export const readArtMap = () => { try { const v = game.settings.get(ID, ART_KEY); return v?.map && typeof v.map === "object" ? { ...v.map } : {}; } catch { return {}; } };
export const saveArtMap = (map) => { try { return game.settings.set(ID, ART_KEY, { map }); } catch { return undefined; } };

/** The sources the GM switched off ("world" or pack ids), from the world setting. */
export const readOff = () => { try { const v = game.settings.get(ID, SETTING_KEY); return Array.isArray(v?.off) ? v.off.map(String) : []; } catch { return []; } };
export const saveOff = (off) => { try { return game.settings.set(ID, SETTING_KEY, { off }); } catch { return undefined; } };

Hooks.once("init", () => {
  game.settings.register(ID, ART_KEY, { scope: "world", config: false, type: Object, default: { map: {} }, restricted: true });
  game.settings.register(ID, SETTING_KEY, { scope: "world", config: false, type: Object, default: { off: [] }, restricted: true });
});
