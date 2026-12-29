/**
 * The Vault's catalog and art. The module ships the catalog (names, book and adventure tags, type, size, CR: never a
 * stat block) and small thumbnails. The full token files live in this repository and are fetched from
 * raw.githubusercontent.com, which allows cross-origin reads (GitHub's release downloads do not). "Download" copies
 * them into the GM's own data folder, so tokens keep working after a module update or uninstall.
 */
export const ID = "ddt-vault";
export const REPO = "diamond-dice-tavern/DDT-Vault";

export const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const L = (key, data) => (data ? game.i18n.format(`DDTVAULT.${key}`, data) : game.i18n.localize(`DDTVAULT.${key}`));

let catalog;
/** The catalog's creatures (cached after the first read). */
export async function loadCatalog() {
  if (catalog) return catalog;
  const res = await fetch(foundry.utils.getRoute(`modules/${ID}/data/catalog.json`), { cache: "no-cache" });
  if (!res.ok) throw new Error(`${ID}: data/catalog.json could not be read (${res.status})`);
  catalog = (await res.json()).creatures ?? [];
  return catalog;
}
export const resetCatalog = () => { catalog = undefined; };

/** Every name a creature answers to, folded (accents and case ignored). */
export const namesOf = (c) => new Set([c.name, ...(c.also ?? [])].map(fold));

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
 * Where the full art is read from. A release reads its own tag, so a GM's files never change under them; a local
 * test install (manifest flag "localArt") reads the copy inside the module.
 */
export function artBase(module = game.modules.get(ID)) {
  if (module?.flags?.localArt) return `modules/${ID}/`;
  const v = module?.version ?? "";
  const ref = /^\d+\.\d+\.\d+(-[\w.]+)?$/.test(v) && !/local/.test(v) && v !== "0.0.0" ? `v${v}` : "main";
  return `https://raw.githubusercontent.com/${REPO}/${ref}/`;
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
export const linkOf = (c, have, kind = "webm") => (isDownloaded(c, have) ? localPath(c, kind) : remoteUrl(c, kind));

/** Make each level of a folder in the data source; existing ones are fine. */
async function makeFolder(path) {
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
    const url = remoteUrl(c, kind);
    let res;
    try { res = await fetch(url, { cache: "no-cache" }); } catch (e) { throw new Error(L("Error.Network", { name: c.name, reason: e.message }), { cause: e }); }
    if (!res.ok) throw new Error(L("Error.Http", { name: c.name, status: res.status }));
    const name = c.files[kind].split("/").pop();
    const file = new File([await res.blob()], name, { type: kind === "webm" ? "video/webm" : "image/png" });
    const r = await FP.upload("data", folder(), file, {}, { notify: false });
    if (!r?.path && r?.status !== "success") throw new Error(L("Error.Upload", { name: c.name }));
  }
  forgetDownloads();
}

const srcOf = (d) => d?.prototypeToken?.texture?.src ?? d?.texture?.src ?? "";

/**
 * Our art on one actor (portrait, prototype token) and on its tokens in the given scenes. The actor's previous art is
 * kept in a flag the first time, so it can be put back. Returns the number of placed tokens changed.
 */
export async function applyArt(c, actor, scenes, have) {
  const video = linkOf(c, have, "webm"), img = linkOf(c, have, "png");
  const old = actor.flags?.[ID]?.previous;
  const previous = old ?? { img: actor.img, src: srcOf(actor), scaleX: actor.prototypeToken?.texture?.scaleX ?? 1, scaleY: actor.prototypeToken?.texture?.scaleY ?? 1,
    lock: actor.prototypeToken?.lockRotation ?? false, ring: actor.prototypeToken?.ring?.enabled ?? false };
  await actor.update({
    img, [`flags.${ID}.art`]: c.slug, [`flags.${ID}.rev`]: c.rev, [`flags.${ID}.previous`]: previous,
    "prototypeToken.texture.src": video, "prototypeToken.texture.scaleX": c.scale, "prototypeToken.texture.scaleY": c.scale,
    "prototypeToken.lockRotation": c.lock, "prototypeToken.ring.enabled": false,
  });
  let placed = 0;
  for (const scene of scenes) {
    const updates = scene.tokens.filter((t) => t.actorId === actor.id)
      .map((t) => ({ _id: t.id, "texture.src": video, "texture.scaleX": c.scale, "texture.scaleY": c.scale, lockRotation: c.lock, "ring.enabled": false }));
    if (updates.length) { await scene.updateEmbeddedDocuments("Token", updates); placed += updates.length; }
  }
  return placed;
}

/** Put an actor's art back as it was before the Vault changed it, on the actor and its placed tokens. */
export async function restoreArt(actor, scenes) {
  const p = actor.flags?.[ID]?.previous;
  if (!p) return 0;
  await actor.update({
    img: p.img, "prototypeToken.texture.src": p.src, "prototypeToken.texture.scaleX": p.scaleX, "prototypeToken.texture.scaleY": p.scaleY,
    "prototypeToken.lockRotation": p.lock, "prototypeToken.ring.enabled": p.ring,
    // v14 removes keys with the ForcedDeletion operator ("-=" keys are deprecated).
    [`flags.${ID}`]: new foundry.data.operators.ForcedDeletion(),
  });
  let placed = 0;
  for (const scene of scenes) {
    const updates = scene.tokens.filter((t) => t.actorId === actor.id)
      .map((t) => ({ _id: t.id, "texture.src": p.src, "texture.scaleX": p.scaleX, "texture.scaleY": p.scaleY, lockRotation: p.lock, "ring.enabled": p.ring }));
    if (updates.length) { await scene.updateEmbeddedDocuments("Token", updates); placed += updates.length; }
  }
  return placed;
}
