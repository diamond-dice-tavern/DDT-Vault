/**
 * The Vault's catalog and art. The module ships the catalog (names, book and adventure tags, type, size, CR: never a
 * stat block) and small thumbnails. The same catalog lives on our Cloudflare R2 bucket next to the thumbnails and the
 * full token files (cross-origin reads allowed), so new tokens appear without a module update. "Download" copies them
 * into the GM's own data folder, so tokens keep working after a module update or uninstall.
 */
import { fetchPremium } from "./patron.mjs";
import { hostBase } from "./channel.mjs";

export const ID = "ddt-vault";

export const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const L = (key, data) => (data ? game.i18n.format(`DDTVAULT.${key}`, data) : game.i18n.localize(`DDTVAULT.${key}`));

/** The newest catalog layout this version understands. A live catalog with a higher schema waits for a module update. */
export const SCHEMA = 1;
const LIVE_TIMEOUT = 4000, RETRY_AFTER = 60_000;

let catalog, source = "bundled", lastTry = 0, phase = "", checkedAt = 0, published = null;
const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const file = (v, slug, ext) => typeof v === "string" && new RegExp(`^art/${slug}-[0-9a-f]{10}\\.${ext}$`).test(v);
/**
 * One catalog entry that is safe to show and to write onto actors and tokens: the live file is read from the network,
 * so every field the Vault uses is checked (names and paths, a version, sane numbers).
 */
export function validEntry(c) {
  return !!c && typeof c.slug === "string" && /^[a-z0-9-]+$/.test(c.slug) && typeof c.name === "string" && typeof c.rev === "string"
    && file(c.files?.webm, c.slug, "webm") && file(c.files?.png, c.slug, "png") && file(c.files?.thumb, c.slug, "webp")
    && num(c.scale, 0.1, 10) && typeof c.lock === "boolean"
    && (c.width == null || num(c.width, 0.5, 20)) && (c.height == null || num(c.height, 0.5, 20));
}
/** Is this a usable catalog file for this module version? One bad entry refuses the whole file. */
export const usable = (j) => !!j && Array.isArray(j.creatures) && j.creatures.length > 0 && (j.schema ?? 1) <= SCHEMA && j.creatures.every(validEntry);
const liveWanted = () => game.settings.get(ID, "live") !== false && !game.modules.get(ID)?.flags?.localArt;

/**
 * The catalog's creatures (cached after the first read). The live catalog on our R2 bucket comes first, so new and
 * repainted tokens appear without a module update; the copy inside the module is the fallback when the GM is
 * offline, the bucket cannot be reached, the setting is off, or the live file needs a newer module.
 */
let loading, holdUntil = 0;
const holdPhase = async () => { const ms = holdUntil - Date.now(); if (ms > 0) await new Promise((r) => { setTimeout(r, ms); }); };
export function loadCatalog() {
  if (catalog) return Promise.resolve(catalog);
  // One read at a time: the window re-renders while a check runs, and each render asks for the catalog.
  return (loading ??= readCatalog().finally(() => { loading = undefined; }));
}
async function readCatalog() {
  if (liveWanted()) {
    lastTry = Date.now();
    try {
      setPhase("checking");
      const res = await fetch(`${ART_HOST}catalog.json`, { cache: "no-cache", signal: AbortSignal.timeout(LIVE_TIMEOUT) });
      await holdPhase();
      if (res.ok) { setPhase("downloading"); holdUntil = holdUntil && Date.now() + 500; }
      const j = res.ok ? await res.json() : null;
      await holdPhase(); holdUntil = 0;
      if (usable(j)) {
        catalog = j.creatures; source = "live"; checkedAt = Date.now();
        published = typeof j.updated === "string" && !Number.isNaN(Date.parse(j.updated)) ? j.updated : null;
        setPhase(""); return catalog;
      }
      console.warn(`${ID} | live catalog not used (${res.ok ? "needs a newer module or is malformed" : `HTTP ${res.status}`}); using the bundled copy`);
    } catch (e) { console.warn(`${ID} | live catalog unreachable (${e.message}); using the bundled copy`); }
    setPhase("");
  }
  const res = await fetch(foundry.utils.getRoute(`modules/${ID}/data/catalog.json`), { cache: "no-cache" });
  if (!res.ok) throw new Error(`${ID}: data/catalog.json could not be read (${res.status})`);
  catalog = (await res.json()).creatures ?? [];
  source = liveWanted() ? "bundled" : "off";
  return catalog;
}
export const resetCatalog = () => { catalog = undefined; };
/** On opening the Vault: try the live catalog again if the last try failed, at most once a minute. */
export const retryLive = () => { if (catalog && source === "bundled" && Date.now() - lastTry > RETRY_AFTER) catalog = undefined; };
/** Where the catalog in use came from: "live", "bundled" (the live one could not be used) or "off" (setting or test install). */
export const catalogSource = () => source;
/** For the status line: what the catalog is doing now ("checking", "downloading" or ""), when the live list was last read, and its publish date. */
export const catalogStatus = () => ({ source, phase, checkedAt, published });
const watchers = new Set();
/** Call fn on every phase change (the window re-renders); returns the function that stops it. */
export const onCatalogPhase = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
function setPhase(p) { phase = p; for (const fn of watchers) try { fn(p); } catch (e) { console.error(`${ID} |`, e); } }
/**
 * "Check again": read the live catalog now, whatever the once-a-minute limit, and count what changed since the list
 * in use: tokens new to the Vault, and tokens repainted (a new rev). Falls back to the bundled copy like loadCatalog.
 */
export async function checkCatalogNow() {
  const before = new Map((catalog ?? []).map((c) => [c.slug, c.rev]));
  holdUntil = Date.now() + 600; // a check started by a click shows each step long enough to read
  // The list in use stays on screen while the new one is read (the window re-renders to show each step).
  const list = await (loading ??= readCatalog().finally(() => { loading = undefined; }));
  holdUntil = 0;
  let added = 0, changed = 0;
  if (before.size) for (const c of list) { if (!before.has(c.slug)) added++; else if (before.get(c.slug) !== c.rev) changed++; }
  return { list, added, changed, source };
}

/** A creature's grid picture: the hosted thumbnail with the live catalog, else the one shipped in the module. */
export const thumbOf = (c) => (c.premium ? `${hostBase(undefined, c.files.thumb)}${c.files.thumb}` : source === "live" && c.files?.thumb ? `${ART_HOST}${c.files.thumb}` : foundry.utils.getRoute(`modules/${ID}/${c.thumb}`));

/** An actor wears an older version of our art for this creature (the art was repainted since it was applied). */
export const outdated = (c, actor) => actor?.flags?.[ID]?.art === c.slug && !!actor.flags[ID].rev && actor.flags[ID].rev !== c.rev;

/** Every name a creature answers to, folded (accents and case ignored). */
export const namesOf = (c) => new Set([c.name, ...(c.also ?? [])].map(fold));

/** Folded name -> creature for the whole catalog (the first creature wins a shared name). */
export function nameIndex(list) {
  const index = new Map();
  for (const c of list) for (const n of namesOf(c)) if (!index.has(n)) index.set(n, c);
  return index;
}

/**
 * The catalog creature an actor name stands for, or null. Accents and case are ignored; a name or alias matches, and so
 * does the name with a trailing "(Warrior)" style suffix and/or a trailing number ("Goblin 2", "Goblin #2") removed.
 * Pass a prebuilt `index` (nameIndex) when matching many names.
 */
export function matchCreature(list, name, index = nameIndex(list)) {
  const n = fold(name);
  const noParen = (x) => x.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const noNum = (x) => x.replace(/\s+#?\d+$/, "").trim();
  for (const cand of [n, noParen(n), noNum(n), noNum(noParen(n)), noParen(noNum(n))]) {
    if (cand && index.has(cand)) return index.get(cand);
  }
  return null;
}

/**
 * Filter the catalog. `f`: { text, book, adventure, type, size, inWorld } where inWorld is a Set of folded world actor
 * names (or null). Text matches any of the creature's names.
 */
export function filterCreatures(list, f = {}) {
  const text = fold(f.text);
  return list.filter((c) => (!text || [...namesOf(c)].some((n) => n.includes(text)))
    && (!f.book || c.books?.includes(f.book))
    && (!f.adventure || c.adventures?.includes(f.adventure))
    && (!f.type || c.type === f.type)
    && (!f.size || c.size === f.size)
    && (!f.inWorld || [...namesOf(c)].some((n) => f.inWorld.has(n))));
}

/** The choices for the filter menus, sorted. */
export function facets(list) {
  const set = (fn) => [...new Set(list.flatMap(fn).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { books: set((c) => c.books ?? []), adventures: set((c) => c.adventures ?? []), types: set((c) => [c.type]), sizes: set((c) => [c.size]) };
}

/**
 * Where the full art is read from: our Cloudflare R2 bucket, whose files are named by their content, so a GM's links
 * never change under them. A local test install (manifest flag "localArt") reads the copy inside the module.
 */
export const ART_HOST = "https://vault.woodlandwilds.com/";
export function artBase(module = game.modules.get(ID)) {
  return module?.flags?.localArt ? `modules/${ID}/` : ART_HOST;
}
export const remoteUrl = (c, kind, base = artBase()) => `${base}${c.files[kind]}`;

/** The GM's data folder for downloads (a setting; default "ddt-vault/tokens"). */
export const folder = () => (game.settings.get(ID, "folder") || "ddt-vault/tokens").replace(/^\/+|\/+$/g, "");
export const localPath = (c, kind) => `${folder()}/${c.files[kind].split("/").pop()}`;

/** Which files are already in the download folder (one browse, cached until the next download). */
let present;
export async function downloaded() {
  if (present) return present;
  const FP = foundry.applications.apps.FilePicker.implementation;
  try { present = new Set((await FP.browse("data", folder())).files.map((f) => decodeURIComponent(f.split("/").pop()))); }
  catch { present = new Set(); } // the folder does not exist yet
  return present;
}
export const forgetDownloads = () => { present = undefined; };
export const isDownloaded = (c, have) => have.has(c.files.webm.split("/").pop()) && have.has(c.files.png.split("/").pop());

/** The path to paste into a token's image field: the downloaded copy when there is one, else the hosted file. */
export const linkOf = (c, have, kind = "webm") => (isDownloaded(c, have) ? localPath(c, kind) : c.premium ? "" : remoteUrl(c, kind));

/** Make each level of a folder in the data source; existing ones are fine. */
export async function makeFolder(path) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  let at = "";
  for (const part of path.split("/")) {
    at = at ? `${at}/${part}` : part;
    try { await FP.createDirectory("data", at, {}); } catch (e) { if (!/EEXIST|already exists/i.test(e?.message ?? String(e))) throw e; }
  }
}

/** Copy a creature's token files into the GM's data folder. Throws with a readable reason on failure. */
export async function download(c) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  await makeFolder(folder());
  for (const kind of ["png", "webm"]) {
    let blob;
    if (c.premium) {
      // Premium files come from our sign-in service, with the patron's pass.
      try { blob = await fetchPremium(c, kind); }
      catch (e) { throw new Error(L(e.message === "relink" ? "Patron.ErrorRelink" : e.message === "tier" ? "Patron.ErrorTier" : "Error.Network", { name: c.name, reason: e.message }), { cause: e }); }
    } else {
      const url = remoteUrl(c, kind);
      let res;
      // Content-named files never change, so normal caching is right.
      try { res = await fetch(url); } catch (e) { throw new Error(L("Error.Network", { name: c.name, reason: e.message }), { cause: e }); }
      if (!res.ok) throw new Error(L("Error.Http", { name: c.name, status: res.status }));
      blob = await res.blob();
    }
    const name = c.files[kind].split("/").pop();
    const file = new File([blob], name, { type: kind === "webm" ? "video/webm" : "image/png" });
    const r = await FP.upload("data", folder(), file, {}, { notify: false });
    if (!r?.path && r?.status !== "success") throw new Error(L("Error.Upload", { name: c.name }));
  }
  forgetDownloads();
}

const srcOf = (d) => d?.prototypeToken?.texture?.src ?? d?.texture?.src ?? "";

/** The art an actor has now, in the shape flags.previous keeps it. */
export const previousArt = (actor) => ({ img: actor.img, src: srcOf(actor), scaleX: actor.prototypeToken?.texture?.scaleX ?? 1, scaleY: actor.prototypeToken?.texture?.scaleY ?? 1,
  lock: actor.prototypeToken?.lockRotation ?? false, ring: actor.prototypeToken?.ring?.enabled ?? false });
/**
 * Our art on one actor (portrait, prototype token) and on its tokens in the given scenes. The actor's previous art is
 * kept in a flag the first time, so it can be put back. Returns the number of placed tokens changed.
 */
export async function applyArt(c, actor, scenes, have) {
  const video = linkOf(c, have, "webm"), img = linkOf(c, have, "png");
  const previous = actor.flags?.[ID]?.previous ?? previousArt(actor);
  await actor.update({
    img, [`flags.${ID}.art`]: c.slug, [`flags.${ID}.rev`]: c.rev, [`flags.${ID}.previous`]: previous,
    "prototypeToken.texture.src": video, "prototypeToken.texture.scaleX": c.scale, "prototypeToken.texture.scaleY": c.scale,
    "prototypeToken.lockRotation": c.lock, "prototypeToken.ring.enabled": false,
    // Long tokens (ships) carry their own size in squares; creatures keep the size the GM's actor has.
    ...(c.width && c.height ? { "prototypeToken.width": c.width, "prototypeToken.height": c.height } : {}),
  });
  let placed = 0;
  for (const scene of scenes) {
    const updates = scene.tokens.filter((t) => t.actorId === actor.id)
      .map((t) => ({ _id: t.id, "texture.src": video, "texture.scaleX": c.scale, "texture.scaleY": c.scale, lockRotation: c.lock, "ring.enabled": false, ...(c.width && c.height ? { width: c.width, height: c.height } : {}) }));
    if (updates.length) { await scene.updateEmbeddedDocuments("Token", updates); placed += updates.length; }
  }
  return placed;
}

/** Put an actor's art back as it was before the Vault changed it, on the actor and its placed tokens. */
export async function restoreArt(actor, scenes) {
  const p = actor.flags?.[ID]?.previous;
  if (!p) return 0;
  // An actor that had no art gets Foundry's default back, not an empty path.
  const blank = "icons/svg/mystery-man.svg";
  await actor.update({
    img: p.img || blank, "prototypeToken.texture.src": p.src || blank, "prototypeToken.texture.scaleX": p.scaleX, "prototypeToken.texture.scaleY": p.scaleY,
    "prototypeToken.lockRotation": p.lock, "prototypeToken.ring.enabled": p.ring,
    // v14 removes keys with the ForcedDeletion operator ("-=" keys are deprecated).
    [`flags.${ID}`]: new foundry.data.operators.ForcedDeletion(),
  });
  let placed = 0;
  for (const scene of scenes) {
    const updates = scene.tokens.filter((t) => t.actorId === actor.id)
      .map((t) => ({ _id: t.id, "texture.src": p.src || blank, "texture.scaleX": p.scaleX, "texture.scaleY": p.scaleY, lockRotation: p.lock, "ring.enabled": p.ring }));
    if (updates.length) { await scene.updateEmbeddedDocuments("Token", updates); placed += updates.length; }
  }
  return placed;
}

/** The world folder the Vault imports into (created on first use). */
export async function vaultFolder(name = "Diamond Dice Tavern Vault") {
  return game.folders.find((x) => x.type === "Actor" && x.name === name) ?? Folder.create({ name, type: "Actor" });
}

/**
 * Rideable's settings for a vehicle (prototype token flags, as Rideable 5.0.24 reads them): riders sit on the deck,
 * a driver may pilot it, at most as many riders as the vehicle carries creatures.
 */
export function rideableFlags(actor) {
  const riders = Number(actor.system?.attributes?.capacity?.creature) || 0;
  return { issetRideableFlag: true, CanbePilotedFlag: true, RiderPositioningFlag: "BlockPlacement", TokenFormFlag: "TokenFormRectangle", ...(riders ? { MaxRiderFlag: riders } : {}) };
}

/**
 * Copy an SRD actor (the GM's own dnd5e compendium, e.g. dnd5e.actors24) into the world's Vault folder and put our art
 * on it. Its statistics come from the GM's system, not from us. Vehicles come ready for Rideable when it is active.
 */
export async function importSrd(c, folderName) {
  const pack = game.packs.get(c.srd?.pack);
  if (!pack) throw new Error(L("Error.NoPack", { name: c.name, pack: c.srd?.pack ?? "?" }));
  const entry = (await pack.getIndex()).find((e) => e.name === c.srd.name);
  if (!entry) throw new Error(L("Error.NoSrd", { name: c.srd.name, pack: pack.title ?? pack.collection }));
  const doc = await pack.getDocument(entry._id);
  const data = doc.toObject();
  delete data._id;
  data.folder = (await vaultFolder(folderName)).id;
  if (doc.type === "vehicle" && game.modules.get("Rideable")?.active) foundry.utils.setProperty(data, "prototypeToken.flags.Rideable", rideableFlags(doc));
  const actor = await Actor.create(data);
  if (!isDownloaded(c, await downloaded())) await download(c);
  await applyArt(c, actor, [], await downloaded());
  return actor;
}
