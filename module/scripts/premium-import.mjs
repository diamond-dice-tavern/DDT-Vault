/**
 * Premium imports. A creation may carry an actor recipe, and a pack is a bundle of scenes, actors, items and a journal.
 * No stat blocks ship: a recipe names an actor of the GM's own dnd5e compendium (dnd5e.actors24) and says what to change
 * on it. Everything is fetched with the patron's pass, copied into the GM's data folder (ddt-vault/packs/<pack>/) and
 * created in folders named after the pack. Documents carry flags["ddt-vault"] { pack, source }, so importing again
 * updates them in place and never makes a second copy.
 */
import { ID, L, download, applyArt, downloaded, isDownloaded, makeFolder, vaultFolder, previousArt } from "./catalog.mjs";
import { fetchPremium, fetchPack } from "./patron.mjs";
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
/** An actor recipe: { srd, pack?, also?: [aliases the GM's own actor may go by], overrides: { name, img, token, bare, system, union, itemRefs } }. */
export const validRecipe = (r) => isObj(r) && typeof r.srd === "string" && r.srd.length > 0 && (r.overrides == null || isObj(r.overrides))
  && (r.pack == null || /^[\w-]+\.[\w-]+$/.test(r.pack));

const nums = (a, n) => Array.isArray(a) && (n == null || a.length === n) && a.every((v) => typeof v === "number" && Number.isFinite(v));
const optList = (v) => v == null || Array.isArray(v);
/** A scene's walls, lights, tokens and wake groups: the shapes makeScene reads, and actors the bundle really has. */
function validScene(s, actorKeys) {
  const has = (k) => typeof k === "string" && actorKeys.has(k);
  const placed = (t) => isObj(t) && has(t.actor) && nums([t.x, t.y]);
  if (![s.walls, s.lights, s.tokens, s.groups].every(optList)) return false;
  return (s.walls ?? []).every((w) => isObj(w) && nums(w.c, 4))
    && (s.lights ?? []).every((l) => isObj(l) && nums([l.x, l.y]))
    && (s.tokens ?? []).every(placed)
    && (s.groups ?? []).every((g) => isObj(g) && typeof g.id === "string" && SLUG.test(g.id) && nums(g.trigger, 4)
      && Array.isArray(g.creatures) && g.creatures.every(placed));
}

/** A pack bundle, checked against its catalog entry before anything is fetched or created. */
export function validBundle(b, pack) {
  if (!isObj(b) || b.schema !== 1 || b.slug !== pack?.slug) return false;
  const fileKey = new RegExp(`^t${pack.tier}/packs/${pack.slug}/[a-z0-9-]+-[0-9a-f]{10}\\.(webp|png|webm)$`);
  const list = (k) => Array.isArray(b[k]) && b[k].every((x) => isObj(x) && typeof x.key === "string" && SLUG.test(x.key));
  const unique = (k) => new Set(b[k].map((x) => x.key)).size === b[k].length;
  if (!isObj(b.files) || !Object.entries(b.files).every(([n, key]) => SLUG.test(n.replace(/\./g, "-")) && fileKey.test(key))) return false;
  if (!["scenes", "actors", "items", "journal"].every((k) => list(k) && unique(k))) return false;
  if (b.folders != null && !(Array.isArray(b.folders) && b.folders.every((f) => isObj(f) && SLUG.test(f.key ?? "") && ["Scene", "Actor", "Item", "JournalEntry"].includes(f.type) && typeof f.name === "string"))) return false;
  const actorKeys = new Set(b.actors.map((a) => a.key));
  return b.actors.every((a) => validRecipe(a) || validPcActor(a)) && b.scenes.every((s) => validScene(s, actorKeys)) && b.scenes.every((s) => typeof s.name === "string" && typeof s.background === "string" && s.background in b.files
    && Number.isFinite(s.width) && Number.isFinite(s.height)) && b.items.every((i) => isObj(i.data)) && b.journal.every((j) => Array.isArray(j.pages));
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

const mine = (d, pack, source) => d.flags?.[ID]?.source === source && (d.flags?.[ID]?.pack ?? null) === (pack ?? null);
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const stamp = (pack, source, rev) => ({ [ID]: { ...(pack ? { pack } : {}), source, ...(rev ? { rev } : {}) } });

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
async function makeActor(data, { pack, source, rev, pregen }) {
  const flags = { ...(data.flags ?? {}), [ID]: { ...(data.flags?.[ID] ?? {}), ...stamp(pack, source, rev)[ID], ...(pregen ? { pregen: true } : {}) } };
  const old = game.actors.find((a) => mine(a, pack, source) && !a.flags?.[ID]?.theirs);
  if (!old) return Actor.create({ ...data, flags });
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
  return actor;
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

async function makeScene(def, ctx) {
  const { pack, folder, paths, actorOf } = ctx, source = `scene:${def.key}`, bg = paths[def.background];
  const tag = { [ID]: { pack, source } };
  let scene = game.scenes.find((s) => mine(s, pack, source));
  const fields = { name: def.name, folder, width: def.width, height: def.height, padding: 0.25, navigation: false, tokenVision: true, fog: { mode: 1 },
    grid: { type: 1, size: 100, distance: def.grid?.distance ?? 5, units: def.grid?.units ?? "ft" },
    environment: { darknessLevel: def.darkness ?? 0.9, globalLight: { enabled: !!def.globalLight, darkness: { min: 0, max: 1 } } } };
  if (!scene) {
    scene = await Scene.create({ ...fields, flags: tag, levels: [{ _id: "defaultLevel0000", name: "Level", background: { src: bg, color: "#000000" }, textures: { fit: "fill" } }] });
  } else {
    await scene.update({ name: def.name, "environment.darknessLevel": fields.environment.darknessLevel });
    await scene.updateEmbeddedDocuments("Level", [{ _id: "defaultLevel0000", background: { src: bg } }]);
  }
  // Walls, lights and wake regions are ours to replace; tokens the GM moved or deleted are left alone.
  const ours = (d) => d.flags?.[ID]?.pack === pack;
  await scene.deleteEmbeddedDocuments("Wall", scene.walls.filter(ours).map((w) => w.id));
  await scene.deleteEmbeddedDocuments("AmbientLight", scene.lights.filter(ours).map((l) => l.id));
  await scene.deleteEmbeddedDocuments("Region", scene.regions.filter(ours).map((r) => r.id));
  const { sceneX: dx, sceneY: dy } = scene.dimensions ?? { sceneX: 0, sceneY: 0 };
  await scene.createEmbeddedDocuments("Wall", (def.walls ?? []).map((w) => ({ ...w, c: [w.c[0] + dx, w.c[1] + dy, w.c[2] + dx, w.c[3] + dy], flags: tag })));
  // KNOWN, NOT PREVENTED (first import logged 19 x "Cannot read properties of undefined (reading 'between')"): AmbientLight
  // _isLightSourceDisabled() calls canvas.darknessLevel.between(...), and darknessLevel is still undefined while the canvas
  // is drawing the scene that was just made (Foundry draws a new scene when it is the viewed one, e.g. after the previous
  // scene's draw was interrupted). The lights are created with their final data and the error is harmless: the next draw
  // is clean. Not reproducible without a live world, and we never activate or view the scenes, so nothing here avoids it.
  await scene.createEmbeddedDocuments("AmbientLight", (def.lights ?? []).map((l) => ({ ...l, x: l.x + dx, y: l.y + dy, flags: tag })));
  // Tokens the GM deleted stay deleted: every source id ever placed is recorded in a scene flag, and only ids never placed are added.
  const have = new Set(scene.tokens.map((t) => t.flags?.[ID]?.source).filter(Boolean));
  const before = scene.flags?.[ID]?.placed ?? [], seen = new Set([...have, ...before]);
  const tokens = [];
  const place = async (actorKey, x, y, hidden, source2, extra = {}, unlinked = false) => {
    if (seen.has(source2)) return;
    const actor = actorOf(actorKey);
    if (!actor) return;
    const td = (await actor.getTokenDocument({ hidden })).toObject(), size = (td.width ?? 1) * 100;
    seen.add(source2);
    tokens.push({ ...td, ...(unlinked ? { actorLink: false } : {}), x: x + dx - size / 2, y: y + dy - size / 2, hidden, flags: { ...td.flags, [ID]: { pack, source: source2, ...extra } } });
  };
  for (const [i, t] of (def.tokens ?? []).entries()) await place(t.actor, t.x, t.y, !!t.hidden, `token:${def.key}:${i}`, {}, !!t.unlinked);
  const regions = [];
  for (const g of def.groups ?? []) {
    for (const [i, c] of g.creatures.entries()) await place(c.actor, c.x, c.y, true, `wake:${def.key}:${g.id}:${i}`, { wakeGroup: g.id, wakeLabel: String(g.label ?? "") }, true);
    const [x, y, w, h] = g.trigger;
    regions.push({ name: `Wake: ${g.id}`, color: "#6b3fa0", visibility: 0, flags: tag,
      shapes: [{ type: "rectangle", x: x + dx, y: y + dy, width: w, height: h, anchorX: 0, anchorY: 0, rotation: 0 }],
      behaviors: [{ name: "Wake the group", type: "executeScript", flags: { [ID]: { wakeGroup: g.id } }, system: { events: ["tokenEnter"], source: wakeScript(g.id) } }] });
  }
  if (tokens.length) await scene.createEmbeddedDocuments("Token", tokens);
  await scene.update({ [`flags.${ID}.placed`]: [...seen].filter(Boolean) });
  if (regions.length) await scene.createEmbeddedDocuments("Region", regions);
  return scene;
}

/**
 * Import a whole pack: images first, then folders, items, actors, scenes and the journal. onProgress(done, total) after
 * each step. Returns the counts made or updated.
 */
export async function importPack(pack, { fetcher, onProgress } = {}) {
  let blob;
  try { blob = await fetchPack(pack, "bundle", { fetcher }); }
  catch (e) { throw new Error(L(e.message === "relink" ? "Import.Relink" : e.message === "tier" ? "Import.Tier" : "Import.Network", { name: pack.name, reason: e.message }), { cause: e }); }
  let bundle;
  try { bundle = JSON.parse(await blob.text()); } catch { bundle = null; }
  if (!validBundle(bundle, pack)) throw new Error(L("Import.BadBundle", { name: pack.name }));

  const names = Object.keys(bundle.files), total = names.length + 1 + bundle.items.length + bundle.actors.length + bundle.scenes.length + bundle.journal.length;
  let done = 0;
  const step = () => onProgress?.(++done, total);
  const FP = foundry.applications.apps.FilePicker.implementation, dir = `${PACK_ROOT}/${pack.slug}`;
  await makeFolder(dir);
  let present;
  try { present = new Set((await FP.browse("data", dir)).files.map((f) => decodeURIComponent(f.split("/").pop()))); } catch { present = new Set(); }
  const paths = {};
  for (const name of names) {
    const key = bundle.files[name], file = key.split("/").pop();
    paths[name] = `${dir}/${file}`;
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

  const roots = {}, subs = {};
  const rootOf = async (type) => (roots[type] ??= (await ensureFolder(type, pack.name, null, { pack: pack.slug })).id);
  const folderOf = async (type, key) => {
    if (!key) return rootOf(type);
    const f = (bundle.folders ?? []).find((x) => x.key === key && x.type === type);
    if (!f) return rootOf(type);
    return (subs[`${type}/${key}`] ??= (await ensureFolder(type, f.name, await rootOf(type), { pack: pack.slug, folder: key })).id);
  };
  step();

  const count = { items: 0, actors: 0, scenes: 0, journal: 0 }, itemData = {}, ids = {};
  // "@file:<name>" is one of the pack's images; "@item:<key>" links to another of its items (known once that item exists).
  const resolve = (v) => (typeof v === "string" ? (v.startsWith("@file:") ? paths[v.slice(6)] ?? "" : v.startsWith("@item:") ? (ids[v.slice(6)] ? `Item.${ids[v.slice(6)]}` : "") : v)
    : Array.isArray(v) ? v.map(resolve) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v);
  const itemDoc = async (it) => {
    const data = { ...resolve(plain(it.data)), folder: await folderOf("Item", it.folder), flags: { ...(it.data.flags ?? {}), ...stamp(pack.slug, `item:${it.key}`) } };
    delete data._id;
    itemData[it.key] = data;
    return data;
  };
  for (const it of bundle.items) {
    const data = await itemDoc(it), old = game.items.find((d) => mine(d, pack.slug, `item:${it.key}`));
    ids[it.key] = (old ? (await old.update(data), old) : await Item.create(data)).id;
    count.items++; step();
  }
  for (const it of bundle.items.filter((x) => JSON.stringify(x.data).includes("@item:"))) {
    await game.items.find((d) => d.id === ids[it.key]).update(await itemDoc(it));
  }
  const actors = {};
  const ctx = { path: (n) => paths[n], item: (k) => { const { folder: _f, ...x } = itemData[k] ?? {}; return itemData[k] ? x : null; } };
  const sources = [];
  for (const r of bundle.actors) {
    const name = r.overrides?.name ?? r.key, folder = await folderOf("Actor", r.folder);
    const theirs = await findTheirs(r, r.key, pack.slug, folder);
    if (theirs) {
      actors[r.key] = await dressTheirs(theirs.actor, r, ctx, pack.slug, r.key);
      sources.push({ key: r.key, name: theirs.actor.name, from: theirs.from });
    } else {
      const data = r.pc ? await buildPc(r, pcContext(name, ctx)) : applyRecipe(await srdData(r, name), r, ctx);
      data.folder = folder;
      if (r.ownership != null) data.ownership = { default: r.ownership };
      actors[r.key] = await makeActor(data, { pack: pack.slug, source: `actor:${r.key}`, pregen: !!r.pregen });
      if (r.pc) await finishPc(actors[r.key]);
      sources.push({ key: r.key, name, from: "recipe" });
    }
    count.actors++; step();
  }
  for (const s of bundle.scenes) {
    await makeScene(s, { pack: pack.slug, folder: await folderOf("Scene", s.folder), paths, actorOf: (k) => actors[k] });
    count.scenes++; step();
  }
  for (const j of bundle.journal) {
    const pages = j.pages.map((p, i) => ({ name: p.name, type: "text", sort: i * 100, text: { content: p.html, format: 1 } }));
    const old = game.journal.find((d) => mine(d, pack.slug, `journal:${j.key}`));
    const folder = await folderOf("JournalEntry", j.folder), ownership = { default: j.ownership ?? 0 };
    if (old) {
      await old.deleteEmbeddedDocuments("JournalEntryPage", old.pages.map((p) => p.id));
      await old.update({ name: j.name, folder, ownership });
      await old.createEmbeddedDocuments("JournalEntryPage", pages);
    } else await JournalEntry.create({ name: j.name, folder, ownership, pages, flags: stamp(pack.slug, `journal:${j.key}`) });
    count.journal++; step();
  }
  // The installed revision is kept on the pack's root folders, so a card can tell Import from Update.
  for (const id of Object.values(roots)) await game.folders.find((f) => f.id === id)?.update({ [`flags.${ID}.rev`]: pack.rev });
  const pregens = bundle.actors.filter((r) => r.pregen && actors[r.key]).map((r) => actors[r.key].id);
  return { ...count, sources, pregens };
}
