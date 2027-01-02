import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fakeHooks } from "./helpers/foundry-fake.mjs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const lang = read("module/lang/en.json");
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);

// A small in-memory world: documents with flags, embedded collections, a file picker and one SRD compendium.
let seq = 0;
const isO = (v) => v && typeof v === "object" && !Array.isArray(v);
// Like Foundry's update: objects merge into what is there; a ForcedReplacement operator replaces that key wholesale (the legacy "==key" is not modelled).
const FR = { create: (value) => ({ __forced: value }) };
const setAt = (o, path, v) => { const ks = path.split("."), last = ks.pop(), host = ks.reduce((x, k) => (x[k] ??= {}), o);
  if (last.startsWith("-=")) delete host[last.slice(2)]; else if (isO(v) && "__forced" in v) host[last] = v.__forced; else if (isO(v) && isO(host[last]) && ks[0] !== undefined) host[last] = { ...host[last], ...v }; else host[last] = v; };
const EMBED = { Item: "items", Wall: "walls", AmbientLight: "lights", Region: "regions", Token: "tokens", Level: "levels", JournalEntryPage: "pages", Note: "notes", Tile: "tiles", Drawing: "drawings" };
function collection(world, name, extra = {}) {
  const docs = world[name] = [];
  return class Doc {
    constructor(d) {
      Object.assign(this, structuredClone(d), { id: `${name}${++seq}` });
      this.flags ??= {};
      for (const c of Object.values(EMBED)) this[c] = (this[c] ?? []).map((x) => new Embedded(x));
      Object.assign(this, extra);
    }
    static async create(d) { const x = new this(d); docs.push(x); return x; }
    getFlag(m, k) { return this.flags?.[m]?.[k]; }
    async update(u) { for (const [k, v] of Object.entries(u)) setAt(this, k, structuredClone(v)); }
    async createEmbeddedDocuments(type, arr) { const made = arr.map((d) => new Embedded(d)); this[EMBED[type]].push(...made); return made; }
    async deleteEmbeddedDocuments(type, ids) { this[EMBED[type]] = this[EMBED[type]].filter((e) => !ids.includes(e.id)); }
    async updateEmbeddedDocuments(type, ups) { for (const u of ups) { const e = this[EMBED[type]].find((x) => x.id === u._id) ?? (this[EMBED[type]].push(new Embedded({ id: u._id })), this[EMBED[type]].at(-1)); for (const [k, v] of Object.entries(u)) if (k !== "_id") setAt(e, k, structuredClone(v)); } }
    toObject() { return JSON.parse(JSON.stringify(this)); }
    async getTokenDocument(o) { return { toObject: () => ({ name: this.name, actorId: this.id, width: this.prototypeToken?.width ?? 1, ...o, flags: {} }) }; }
  };
}
class Embedded {
  constructor(d) { Object.assign(this, structuredClone(d)); this.id = d.id ?? d._id ?? `e${++seq}`; this.flags ??= {}; }
  getFlag(m, k) { return this.flags?.[m]?.[k]; }
  toObject() { return JSON.parse(JSON.stringify(this)); }
}

const world = {}, uploads = [], dirs = new Set(), store = {};
const SRD = [
  { _id: "m1", name: "Mage", type: "npc", system: { details: { cr: 6, biography: { public: "", value: "" } }, attributes: { hp: { max: 40 } }, traits: { dr: { value: [] }, size: "med" } },
    img: "icons/mage.webp", prototypeToken: { name: "Mage", width: 1, height: 1, texture: { src: "icons/mage.webp" } }, items: [{ _id: "i1", name: "Fire Bolt", type: "spell" }] },
  { _id: "c1", name: "Commoner", type: "npc", system: { details: { cr: 0 }, attributes: { hp: { max: 4 } }, traits: {} }, img: "x.webp", prototypeToken: { name: "Commoner" }, items: [{ _id: "i2", name: "Club", type: "weapon" }] },
  { _id: "s1", name: "Skeleton", type: "npc", system: { details: { cr: 0.25 }, traits: {} }, img: "s.webp", prototypeToken: { name: "Skeleton" }, items: [] },
];
globalThis.Actor = collection(world, "actors");
globalThis.Item = collection(world, "items");
globalThis.Scene = collection(world, "scenes", { dimensions: { sceneX: 50, sceneY: 25 } });
globalThis.JournalEntry = collection(world, "journal");
globalThis.Folder = collection(world, "folders");
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, data: { operators: { ForcedReplacement: FR } }, applications: { instances: new Map(), api: { ApplicationV2: class {} }, apps: { FilePicker: { implementation: {
  browse: async (_s, dir) => ({ files: uploads.filter((u) => u.dir === dir).map((u) => `${dir}/${u.name}`) }),
  upload: async (_s, dir, file) => { uploads.push({ dir, name: file.name }); return { path: `${dir}/${file.name}` }; },
  createDirectory: async (_s, d) => { if (dirs.has(d)) throw new Error("EEXIST"); dirs.add(d); },
} } } } };
const srdPack = { title: "SRD", getIndex: async () => SRD.map(({ _id, name }) => ({ _id, name })), getDocument: async (id) => ({ type: "npc", toObject: () => structuredClone(SRD.find((s) => s._id === id)) }) };
let pass = "pass-1", gate = null;
const extraPacks = new Map();
const actorsList = () => Object.assign(world.actors, { contents: world.actors,
  importFromCompendium: async (pk, id, upd = {}) => { const d = await pk.getDocument(id); return Actor.create({ ...d.toObject(), ...upd }); } });
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt },
  settings: { get: (_m, k) => (k === "patron" ? { pass } : k === "folder" ? "ddt-vault/tokens" : store[k]), set: async (_m, k, v) => { store[k] = structuredClone(v); } },
  packs: new Map([["dnd5e.actors24", srdPack]]), modules: new Map(), get actors() { return actorsList(); },
  get scenes() { return world.scenes; }, get items() { return world.items; }, get journal() { return world.journal; }, get folders() { return world.folders; } };
globalThis.File = class extends Blob { constructor(parts, name, o) { super(parts, o); this.name = name; } };

const pi = await import("../module/scripts/premium-import.mjs");
const gd = await import("../module/scripts/guide-data.mjs");

const key = (name, ext = "webp") => `t1/packs/demo/${name}-0123456789.${ext}`;
const bundle = () => ({
  schema: 1, slug: "demo", name: "Demo Pack", tier: 1,
  files: { "map-a": key("map-a"), "gatekeeper-token": key("gatekeeper-token", "png") },
  folders: [{ key: "wards", type: "Actor", name: "Wards" }],
  items: [{ key: "book", data: { name: "Book", type: "feat", img: "@file:map-a", system: { activities: { a: { spell: { uuid: "@item:staff" } } } } } },
    { key: "staff", data: { name: "Staff", type: "feat", system: { description: { value: "<p>x</p>" } } } }],
  actors: [
    { key: "gatekeeper", srd: "Mage", overrides: { name: "Gatekeeper", img: "@file:gatekeeper-token", token: { src: "@file:gatekeeper-token", scale: 1.4, lock: true, squares: 1 },
      system: { details: { cr: 9 } }, union: { "traits.dr.value": ["poison"] }, itemRefs: ["staff"] } },
    { key: "ward", srd: "Commoner", folder: "wards", ownership: 1, overrides: { name: "Ward", bare: true } },
    { key: "skeleton", srd: "Skeleton", overrides: {} },
  ],
  scenes: [{ key: "gate", name: "Inside the Gate", background: "map-a", width: 2000, height: 1000, darkness: 0.9,
    walls: [{ c: [0, 0, 100, 0] }], lights: [{ x: 10, y: 20, config: { dim: 5 } }],
    tokens: [{ actor: "gatekeeper", x: 300, y: 300 }, { actor: "ward", x: 400, y: 400, hidden: true }],
    groups: [{ id: "g1", label: "The dead stir.", trigger: [0, 0, 50, 50], creatures: [{ actor: "skeleton", x: 600, y: 600 }, { actor: "skeleton", x: 700, y: 600 }] }] }],
  journal: [{ key: "note", name: "GM note", pages: [{ name: "Who he was", html: "<p>A clerk.</p>" }] }],
});
const pack = { slug: "demo", name: "Demo Pack", tier: 1, rev: "r1", files: { bundle: "t1/packs/demo/bundle-0123456789.json", thumb: "premium/pack-demo-0123456789.webp" } };
const fetcherFor = (b, calls = []) => async (url, opts) => {
  calls.push({ url, auth: opts?.headers?.Authorization });
  if (gate) return { status: gate, ok: false, blob: async () => new Blob([""]) };
  const body = url.endsWith("bundle-0123456789.json") ? JSON.stringify(b) : url.endsWith(".json") ? JSON.stringify({ srd: "Mage", overrides: { name: "Varrin" } }) : "img";
  return { status: 200, ok: true, blob: async () => new Blob([body]) };
};
// Removes the pack's own same-named actor in place (world.actors must stay the one array the fake documents push into).
const dropOthers = (keep) => { for (let i = world.actors.length; i--;) if (world.actors[i] !== keep && world.actors[i].name === keep.name) world.actors.splice(i, 1); };
const reset = () => { for (const k of Object.keys(world)) world[k].length = 0; for (const k of Object.keys(store)) delete store[k]; uploads.length = 0; dirs.clear(); gate = null; pass = "pass-1"; extraPacks.clear(); game.packs = new Map([["dnd5e.actors24", srdPack], ...extraPacks]); };

test("applyRecipe: name, system patch, trait union, token, own items, no _id; the SRD data is untouched", () => {
  const base = structuredClone(SRD[0]);
  const out = pi.applyRecipe(base, bundle().actors[0], { path: (n) => `ddt-vault/packs/demo/${n}.png`, item: (k) => ({ _id: "z", name: k, type: "feat" }) });
  assert.equal(out.name, "Gatekeeper");
  assert.equal(out.prototypeToken.name, "Gatekeeper");
  assert.equal(out.system.details.cr, 9);
  assert.equal(out.system.attributes.hp.max, 40, "the rest of the stat block stays the SRD's");
  assert.deepEqual(out.system.traits.dr.value, ["poison"]);
  assert.equal(out.img, "ddt-vault/packs/demo/gatekeeper-token.png");
  assert.deepEqual([out.prototypeToken.texture.scaleX, out.prototypeToken.lockRotation, out.prototypeToken.ring.enabled], [1.4, true, false]);
  assert.deepEqual(out.items.map((i) => i.name), ["Fire Bolt", "staff"]);
  assert.equal(out.items[1]._id, undefined);
  assert.equal(out._id, undefined);
  assert.equal(base.name, "Mage"); assert.equal(base.system.details.cr, 6);
  assert.deepEqual(pi.applyRecipe(base, { srd: "Mage", overrides: { bare: true } }).items, []);
});

test("merge ignores prototype-polluting keys", () => {
  const o = pi.merge({}, JSON.parse('{"__proto__":{"bad":1},"a":{"constructor":{"x":1},"b":2}}'));
  assert.equal({}.bad, undefined);
  assert.deepEqual(o, { a: { b: 2 } });
});

test("validRecipe and validBundle accept good data and refuse bad data", () => {
  assert.ok(pi.validRecipe({ srd: "Mage" }));
  assert.ok(!pi.validRecipe({ srd: "" })); assert.ok(!pi.validRecipe(null)); assert.ok(!pi.validRecipe({ srd: "Mage", overrides: "x" }));
  assert.ok(pi.validBundle(bundle(), pack));
  assert.ok(!pi.validBundle({ ...bundle(), slug: "other" }, pack), "the bundle must be the pack the catalog named");
  assert.ok(!pi.validBundle({ ...bundle(), schema: 2 }, pack));
  assert.ok(!pi.validBundle({ ...bundle(), files: { "map-a": "https://evil.example/x.webp" } }, pack), "files must be keys in the pack's own folder");
  assert.ok(!pi.validBundle({ ...bundle(), files: { "map-a": "t2/packs/demo/map-a-0123456789.webp" } }, pack), "and at the pack's own level");
  assert.ok(!pi.validBundle({ ...bundle(), files: { "map-a": "t1/packs/demo/../x-0123456789.webp" } }, pack));
  const dup = bundle(); dup.items.push(dup.items[0]);
  assert.ok(!pi.validBundle(dup, pack), "duplicate keys would import twice");
  const noBg = bundle(); noBg.scenes[0].background = "missing";
  assert.ok(!pi.validBundle(noBg, pack));
});

test("validBundle checks scene walls, lights, tokens and wake groups before anything is created", () => {
  const bad = (edit) => { const b = bundle(); edit(b.scenes[0], b); return pi.validBundle(b, pack); };
  assert.ok(!bad((s) => { s.walls = [{}]; }), "a wall with no c");
  assert.ok(!bad((s) => { s.walls = [{ c: [0, 0, 1] }]; }), "a wall with 3 numbers");
  assert.ok(!bad((s) => { s.walls = [{ c: [0, 0, "a", 1] }]; }));
  assert.ok(!bad((s) => { s.walls = "x"; }));
  assert.ok(!bad((s) => { s.lights = [{ x: 1 }]; }), "a light with no y");
  assert.ok(!bad((s) => { s.tokens = [{ actor: "nobody", x: 1, y: 1 }]; }), "a token for an actor not in the bundle");
  assert.ok(!bad((s) => { s.tokens = [{ actor: "ward", x: "1", y: 1 }]; }));
  assert.ok(!bad((s) => { delete s.groups[0].trigger; }), "a group with no trigger");
  assert.ok(!bad((s) => { s.groups[0].trigger = [0, 0, 50]; }));
  assert.ok(!bad((s) => { s.groups[0].trigger = [0, 0, 50, Infinity]; }));
  assert.ok(!bad((s) => { s.groups[0].creatures = [{ actor: "ghost", x: 1, y: 1 }]; }), "a creature whose actor is not in the bundle");
  assert.ok(!bad((s) => { s.groups[0].id = ""; }));
  assert.ok(bad((s) => { delete s.walls; delete s.lights; delete s.tokens; delete s.groups; }), "all four are optional");
});

test("a truncated bundle is refused before any file, item or actor is made", async () => {
  reset();
  const b = bundle(); delete b.scenes[0].groups[0].trigger;
  const calls = [];
  await assert.rejects(() => pi.importPack(pack, { fetcher: fetcherFor(b, calls) }), /could not be read/);
  assert.equal(uploads.length + world.actors.length + world.items.length + world.scenes.length, 0);
});

test("the import hints say plainly that importing again resets the imported documents", () => {
  for (const k of ["Import.ActorHint", "Import.PacksHint"]) assert.match(get(lang.DDTVAULT, k), /your (own )?(changes|edits)/i, k);
});

test("importPack: files, folders, items, actors, scenes and journal are created and flagged", async () => {
  reset();
  const calls = [], progress = [];
  const { sources, pregens: _p, mode: _m, guide: _g, ...n } = await pi.importPack(pack, { fetcher: fetcherFor(bundle(), calls), onProgress: (d, t) => progress.push([d, t]) });
  assert.deepEqual(sources.map((x) => x.from), ["recipe", "recipe", "recipe"]);
  assert.deepEqual(n, { items: 2, actors: 3, scenes: 1, journal: 1 });
  assert.ok(calls.every((c) => c.auth === "Bearer pass-1"), "every file is fetched with the pass");
  assert.deepEqual(uploads.map((u) => u.name).sort(), ["gatekeeper-token-0123456789.png", "map-a-0123456789.webp"]);
  assert.ok(uploads.every((u) => u.dir === "ddt-vault/packs/demo"));
  assert.deepEqual(progress.at(-1), [progress.at(-1)[1], progress.at(-1)[1]], "progress ends complete");
  const root = world.folders.find((f) => f.name === "Demo Pack" && f.type === "Actor");
  assert.ok(root && root.flags["ddt-vault"].pack === "demo", "a folder named after the pack");
  assert.ok(world.folders.find((f) => f.name === "Wards" && f.folder === root.id), "a subfolder inside it");
  const gk = world.actors.find((a) => a.name === "Gatekeeper");
  assert.equal(gk.img, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(gk.flags["ddt-vault"].pack, "demo");
  assert.deepEqual(gk.items.map((i) => i.name), ["Fire Bolt", "Staff"]);
  assert.equal(world.actors.find((a) => a.name === "Ward").items.length, 0, "a bare actor carries none of the SRD's items");
  assert.equal(world.actors.find((a) => a.name === "Ward").ownership.default, 1);
  const scene = world.scenes[0];
  assert.equal(scene.levels[0].background.src, "ddt-vault/packs/demo/map-a-0123456789.webp");
  assert.deepEqual(scene.walls[0].c, [50, 25, 150, 25], "shifted by the scene's padding");
  assert.deepEqual([scene.lights[0].x, scene.lights[0].y], [60, 45]);
  assert.equal(scene.tokens.length, 4, "two placed, two in the wake group");
  assert.deepEqual(scene.tokens.filter((t) => t.hidden).length, 3);
  assert.equal(scene.tokens.filter((t) => t.actorLink === false).length, 2, "creatures of a wake group are separate tokens");
  assert.equal(scene.regions.length, 1);
  const script = scene.regions[0].behaviors[0].system.source;
  assert.match(script, /activeGM/);
  assert.match(script, /"g1"/);
  assert.equal(world.items[1].flags["ddt-vault"].source, "item:staff");
  assert.equal(world.items[0].img, "ddt-vault/packs/demo/map-a-0123456789.webp", "an item's picture is one of the pack's files");
  assert.equal(world.items[0].system.activities.a.spell.uuid, `Item.${world.items[1].id}`, "a link to a later item points at the world copy");
  assert.equal(gk.items[1].folder, undefined);
  assert.equal(world.journal[0].pages[0].text.content, "<p>A clerk.</p>");
  assert.equal(world.journal[0].ownership.default, 0, "the GM note is for the GM");
});

test("importPack with reset (Reset to ours) updates in place: nothing is duplicated, moved tokens stay, removed walls come back once, a deleted token stays deleted", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const scene = world.scenes[0];
  scene.tokens[0].x = 9999; // the GM moved it
  scene.tokens = scene.tokens.filter((t) => t.flags["ddt-vault"].source !== "token:gate:1"); // and deleted one
  const b = bundle(); b.actors[0].overrides.name = "Gatekeeper II"; b.items[1].data.name = "Staff II"; b.journal[0].pages[0].html = "<p>Longer.</p>";
  const before = uploads.length;
  await pi.importPack(pack, { fetcher: fetcherFor(b), reset: true });
  assert.equal(world.actors.length, 3); assert.equal(world.items.length, 2); assert.equal(world.scenes.length, 1); assert.equal(world.journal.length, 1);
  assert.equal(world.actors.find((a) => a.flags["ddt-vault"].source === "actor:gatekeeper").name, "Gatekeeper II");
  assert.deepEqual(world.actors.find((a) => a.name === "Gatekeeper II").items.map((i) => i.name), ["Fire Bolt", "Staff II"], "items are replaced, not doubled");
  assert.equal(world.items[1].name, "Staff II");
  assert.equal(world.journal[0].pages.length, 1);
  assert.equal(world.journal[0].pages[0].text.content, "<p>Longer.</p>");
  assert.equal(uploads.length, before, "files already in the folder are not uploaded again");
  assert.equal(scene.walls.length, 1); assert.equal(scene.lights.length, 1); assert.equal(scene.regions.length, 1);
  assert.equal(scene.tokens.find((t) => t.flags["ddt-vault"].source === "token:gate:0").x, 9999, "a token the GM moved is left alone");
  assert.equal(scene.tokens.filter((t) => t.flags["ddt-vault"].source === "token:gate:1").length, 0, "a token the GM deleted is not placed again");
  assert.equal(world.folders.filter((f) => f.name === "Demo Pack").length, 4, "one root folder per document type, none doubled");
});

test("importPack failures: not linked, tier too low, bad bundle, missing SRD actor", async () => {
  reset(); pass = null;
  await assert.rejects(() => pi.importPack(pack, { fetcher: fetcherFor(bundle()) }), /link to Patreon again/);
  reset(); gate = 403;
  await assert.rejects(() => pi.importPack(pack, { fetcher: fetcherFor(bundle()) }), /higher membership/);
  reset(); gate = 401;
  await assert.rejects(() => pi.importPack(pack, { fetcher: fetcherFor(bundle()) }), /link to Patreon again/);
  reset();
  await assert.rejects(() => pi.importPack(pack, { fetcher: fetcherFor({ ...bundle(), schema: 9 }) }), /could not be read/);
  assert.equal(world.actors.length, 0, "nothing is created from a bundle that fails its check");
  const b = bundle(); b.actors[0].srd = "Archmage";
  await assert.rejects(() => pi.importPack(pack, { fetcher: fetcherFor(b) }), /no creature called Archmage/);
  const savedPacks = game.packs; game.packs = new Map();
  await assert.rejects(() => pi.importPack(pack, { fetcher: fetcherFor(bundle()) }), /no compendium dnd5e.actors24/);
  game.packs = savedPacks;
});

test("importCreation: SRD actor with the recipe, in the Vault folder, matched by flag on the second import", async () => {
  reset();
  const c = { slug: "varrin", name: "Varrin Gearbrim", rev: "r1", scale: 1.45, lock: true, files: { actor: "t1/art/varrin-actor-0123456789.json", webm: "t1/art/varrin-0123456789.webm", png: "t1/art/varrin-0123456789.png" } };
  const f = fetcherFor(bundle()), realFetch = globalThis.fetch;
  globalThis.fetch = f; // the token files come through download(), which uses the page's fetch
  const a = await pi.importCreation(c, { fetcher: f }).finally(() => { globalThis.fetch = realFetch; });
  assert.equal(a.name, "Varrin");
  assert.equal(a.flags["ddt-vault"].source, "creation:varrin");
  assert.equal(a.img, "ddt-vault/tokens/varrin-0123456789.png", "our token art is applied after the import");
  assert.equal(a.prototypeToken.texture.src, "ddt-vault/tokens/varrin-0123456789.webm");
  assert.ok(world.folders.some((x) => x.name === "Diamond Dice Tavern Vault"));
  globalThis.fetch = f;
  await pi.importCreation(c, { fetcher: f }).finally(() => { globalThis.fetch = realFetch; });
  assert.equal(world.actors.length, 1, "no duplicate");
  assert.equal(a.items.length, 1);
  await assert.rejects(() => pi.importCreation(c, { fetcher: async () => ({ status: 200, ok: true, blob: async () => new Blob(["{nope"]) }) }), /actor recipe could not be read/);
});

test("every Import key the scripts use exists in en.json", () => {
  const src = ["premium-import.mjs", "vault.mjs"].map((f) => fs.readFileSync(new URL(`../module/scripts/${f}`, import.meta.url), "utf8")).join("\n");
  const keys = [...src.matchAll(/\bL\("(Import\.\w+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 10);
  for (const k of keys) assert.ok(get(lang.DDTVAULT, k) != null, `missing DDTVAULT.${k}`);
});

// ---- Theirs first: the GM's own actor (Actors tab, then their compendiums) wins over our recipe ----
const actorPack = (collection, packageType, packageName, docs) => ({ collection, documentName: "Actor", metadata: { packageType, packageName, label: collection },
  getIndex: async () => docs.map(({ _id, name }) => ({ _id, name })), getDocument: async (id) => ({ toObject: () => structuredClone(docs.find((d) => d._id === id)) }) });
const addPack = (p) => { game.packs = new Map([...game.packs, [p.collection, p]]); };
const own = (name, hp = 77) => ({ name, type: "npc", img: "own.webp", system: { attributes: { hp: { max: hp } } }, prototypeToken: { name, texture: { src: "own-token.webp" } }, items: [{ name: "Own Sword", type: "weapon" }], flags: { dnd5e: { x: 1 } } });

test("theirs first: an actor of the same name in the Actors tab keeps its stats and gets only our art and the pack flag", async () => {
  reset();
  const mine = await Actor.create(own("Gatekeeper", 123));
  const { sources, actors } = await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.equal(world.actors.filter((a) => a.name === "Gatekeeper").length, 1, "no second Gatekeeper");
  assert.equal(world.actors.find((a) => a.name === "Gatekeeper"), mine);
  assert.equal(mine.system.attributes.hp.max, 123, "stats untouched");
  assert.deepEqual(mine.items.map((i) => i.name), ["Own Sword"], "items untouched");
  assert.equal(mine.img, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png", "our portrait");
  assert.equal(mine.prototypeToken.texture.src, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(mine.prototypeToken.texture.scaleX, 1.4);
  assert.equal(mine.prototypeToken.lockRotation, true);
  assert.equal(mine.flags["ddt-vault"].pack, "demo");
  assert.equal(actors, 3);
  assert.deepEqual(sources.find((x) => x.key === "gatekeeper"), { key: "gatekeeper", name: "Gatekeeper", from: "world" });
  assert.equal(world.scenes[0].tokens.find((t) => t.flags["ddt-vault"].source === "token:gate:0").actorId, mine.id, "the scene token is the GM's actor");
});

test("theirs first: an alias the recipe lists matches, case and accents ignored", async () => {
  reset();
  const b = bundle(); b.actors[0].also = ["Gâtekeeper the Old"];
  const mine = await Actor.create(own("gatekeeper THE old", 5));
  const { sources } = await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.equal(sources[0].from, "world");
  assert.equal(world.actors.filter((a) => a.flags["ddt-vault"]?.source === "actor:gatekeeper").length, 1);
  assert.equal(mine.flags["ddt-vault"].pack, "demo");
  assert.equal(mine.system.attributes.hp.max, 5);
});

test("theirs first: a compendium actor (not dnd5e's own, not ours) is imported as a copy into the pack folder, art only", async () => {
  reset();
  addPack(actorPack("world.ddb-monsters", "world", "world", [{ _id: "w1", ...own("Ward", 31) }]));
  addPack(actorPack("dnd5e.monsters", "system", "dnd5e", [{ _id: "d1", ...own("Skeleton", 13) }]));
  addPack(actorPack("ddt-vault.stuff", "module", "ddt-vault", [{ _id: "o1", ...own("Skeleton", 14) }]));
  const { sources } = await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const ward = world.actors.find((a) => a.name === "Ward");
  assert.equal(ward.system.attributes.hp.max, 31, "the compendium's stats, not the recipe's bare SRD Commoner");
  assert.deepEqual(ward.items.map((i) => i.name), ["Own Sword"]);
  assert.equal(ward.folder, world.folders.find((f) => f.name === "Wards").id, "copy lands in the pack folder");
  assert.equal(ward.flags["ddt-vault"].pack, "demo");
  assert.deepEqual(sources.map((x) => x.from), ["recipe", "compendium", "recipe"], "the system's and our own packs are not searched");
  assert.equal(world.actors.find((a) => a.name === "Skeleton").system.details.cr, 0.25, "recipe copy of the SRD Skeleton");
});

test("theirs first: nothing found uses the recipe; importing again neither duplicates nor treats our own copy as theirs", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const { sources } = await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.equal(world.actors.length, 3);
  assert.deepEqual(sources.map((x) => x.from), ["recipe", "recipe", "recipe"]);
  assert.equal(world.actors.find((a) => a.name === "Gatekeeper").items[0].name, "Fire Bolt");
});

test("theirs first: the second import finds the first import's copy by flag and does not import another; a missing SRD actor does not matter when theirs exists", async () => {
  reset();
  addPack(actorPack("world.ddb-monsters", "world", "world", [{ _id: "w1", ...own("Ward", 31) }]));
  const b = bundle(); b.actors[1].srd = "Nonexistent";
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const { sources } = await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.equal(world.actors.filter((a) => a.name === "Ward").length, 1);
  assert.equal(sources[1].from, "world");
});

test("every Import key (L and sources) the scripts use exists in en.json", () => {
  for (const k of ["Import.SrcWorld", "Import.SrcCompendium", "Import.SrcRecipe", "Import.PackSources"]) assert.ok(get(lang.DDTVAULT, k) != null, k);
});

test("re-import places only tokens that were never placed: a deleted one stays gone, a new one in an updated bundle is added", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const scene = world.scenes[0];
  assert.deepEqual([...scene.flags["ddt-vault"].placed].sort(), ["token:gate:0", "token:gate:1", "wake:gate:g1:0", "wake:gate:g1:1"], "the first import records what it placed");
  scene.tokens = scene.tokens.filter((t) => !["token:gate:1", "wake:gate:g1:0"].includes(t.flags["ddt-vault"].source));
  const b = bundle(); b.scenes[0].tokens.push({ actor: "gatekeeper", x: 800, y: 800 });
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const srcs = scene.tokens.map((t) => t.flags["ddt-vault"].source).sort();
  assert.deepEqual(srcs, ["token:gate:0", "token:gate:2", "wake:gate:g1:1"]);
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.equal(scene.tokens.length, 3, "and nothing is added on a third import");
});

test("dressTheirs: the GM's own art is stored in flags.previous exactly as applyArt does, so Restore can undo it", async () => {
  reset();
  const mine = await Actor.create(own("Gatekeeper", 123));
  mine.prototypeToken.texture.scaleX = 0.9; mine.prototypeToken.texture.scaleY = 0.9; mine.prototypeToken.lockRotation = true; mine.prototypeToken.ring = { enabled: true };
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.deepEqual(mine.flags["ddt-vault"].previous, { img: "own.webp", src: "own-token.webp", scaleX: 0.9, scaleY: 0.9, lock: true, ring: true });
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.equal(mine.flags["ddt-vault"].previous.img, "own.webp", "a second import keeps the original, not our art");
});

test("wake group: tokens and the region trigger share one flag shape, and the region calls the same wake path", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const scene = world.scenes[0];
  const group = scene.tokens.filter((t) => t.hidden && t.flags["ddt-vault"].wakeGroup === "g1");
  assert.equal(group.length, 2);
  assert.ok(group.every((t) => t.flags["ddt-vault"].wakeLabel === "The dead stir."));
  assert.ok(scene.tokens.every((t) => t.flags["ddt-vault"].wake === undefined), "the old flag is gone");
  const behavior = scene.regions[0].behaviors[0];
  // Run the region's own script on a GM client with the real wards.mjs behind the module api.
  const chats = [], inits = [], made = [];
  globalThis.Hooks = { on() {}, once() {} };
  globalThis.ChatMessage = { create: (m) => chats.push(m) };
  const combat = { id: "c1", scene: { id: scene.id }, createEmbeddedDocuments: async (_t, arr) => { made.push(...arr); return arr.map((_, i) => ({ id: `cb${i}` })); },
    rollInitiative: async (ids, o) => { inits.push(o); } };
  globalThis.getDocumentClass = () => ({ create: async () => combat });
  const b = { uuid: "B", disabled: false, parent: { parent: { id: scene.id } }, system: behavior.system, getFlag: (m, k) => behavior.flags?.[m]?.[k], update: async (u) => Object.assign(b, u) };
  scene.uuid = "S"; scene.parent = null;
  scene.getFlag = (m, k) => scene.flags?.[m]?.[k];
  globalThis.fromUuid = async (u) => (u === "S" ? scene : u === "B" ? b : null);
  const savedUsers = game.users, savedCombats = game.combats, savedModules = game.modules;
  game.users = Object.assign([game.user], { activeGM: game.user }); game.combats = [];
  const w = await import("../module/scripts/wards.mjs");
  game.modules = new Map([["ddt-vault", { api: { wakeGroup: w.wakeGroup } }]]);
  try {
    const run = () => new (Object.getPrototypeOf(async () => {}).constructor)("scene", "region", "behavior", "event", b.system.source)(scene, scene.regions[0], b, { data: { token: { actor: { hasPlayerOwner: true } } } });
    await run();
    assert.ok(scene.tokens.filter((t) => t.flags["ddt-vault"].wakeGroup === "g1").every((t) => !t.hidden), "revealed");
    assert.equal(made.length, 2, "added to combat");
    assert.equal(inits[0].messageMode, "gm", "initiative is GM-only (Combat#rollInitiative reads messageMode at the top level)");
    assert.equal(chats.length, 1); assert.match(chats[0].content, /The dead stir\./);
    assert.equal(b.disabled, true, "trigger off");
    await run();
    assert.equal(chats.length, 1, "the label is said once"); assert.equal(made.length, 2);
  } finally { game.users = savedUsers; game.combats = savedCombats; game.modules = savedModules; }
});

test("the placed flag never records undefined (a token the GM added by hand has no source)", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const scene = world.scenes[0];
  scene.tokens.push({ id: "hand", name: "By hand", flags: {} });
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.ok(scene.flags["ddt-vault"].placed.every((x) => typeof x === "string"), JSON.stringify(scene.flags["ddt-vault"].placed));
});

const freeKey = (name, ext = "webp") => `t0/packs/starter/${name}-0123456789.${ext}`;
const freeBundle = () => ({
  schema: 1, slug: "starter", name: "Starter", tier: 0, files: { "map-a": freeKey("map-a") }, items: [],
  actors: [{ key: "hero", srd: "Commoner", pregen: true, overrides: { name: "Torvi", bare: true } }, { key: "rat", srd: "Skeleton", overrides: { name: "Rat" } }],
  scenes: [{ key: "s", name: "Road", background: "map-a", width: 1000, height: 1000, tokens: [{ actor: "hero", x: 100, y: 100 }] }], journal: [],
});
const freePack = { slug: "starter", name: "Starter", tier: 0, rev: "r7", files: { bundle: "t0/packs/starter/bundle-0123456789.json" } };
const freeFetcher = (b, calls) => async (url, opts) => {
  calls.push({ url, auth: opts?.headers?.Authorization });
  return { status: 200, ok: true, blob: async () => new Blob([url.endsWith("bundle-0123456789.json") ? JSON.stringify(b) : "img"]) };
};

test("free pack: imported from the public bucket with no pass, even when no Patreon link exists", async () => {
  reset(); pass = undefined;
  const calls = [];
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(freeBundle(), calls) });
  assert.ok(calls.length >= 2 && calls.every((c) => c.auth === undefined && c.url.startsWith("https://vault.woodlandwilds.com/packs/free/t0/packs/starter/")), "no pass, only the free bucket");
  assert.deepEqual([out.actors, out.scenes], [2, 1]);
  assert.ok(uploads.every((u) => u.dir === "ddt-vault/packs/starter"), "art goes to the module data folder");
  assert.equal(world.scenes[0].tokens.length, 1);
});

test("free pack: pregenerated actors are flagged and reported, the revision is kept on the pack folders, importing again adds nothing", async () => {
  reset(); pass = undefined;
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(freeBundle(), []) });
  const torvi = world.actors.find((a) => a.name === "Torvi"), rat = world.actors.find((a) => a.name === "Rat");
  assert.equal(torvi.flags["ddt-vault"].pregen, true);
  assert.equal(rat.flags["ddt-vault"].pregen, undefined);
  assert.deepEqual(out.pregens, [torvi.id]);
  assert.ok(world.folders.filter((f) => f.flags["ddt-vault"].pack === "starter").every((f) => f.flags["ddt-vault"].rev === "r7"));
  const before = [world.actors.length, world.folders.length, world.scenes.length];
  await pi.importPack({ ...freePack, rev: "r8" }, { fetcher: freeFetcher(freeBundle(), []) });
  assert.deepEqual([world.actors.length, world.folders.length, world.scenes.length], before);
  assert.ok(world.folders.filter((f) => f.flags["ddt-vault"].pack === "starter").every((f) => f.flags["ddt-vault"].rev === "r8"));
});

test("free pack: a pregen never matches the GM's own actor of that name; the pack's own flagged hero is made and reported", async () => {
  reset(); pass = undefined;
  const mine = await Actor.create({ name: "Torvi", type: "character", system: { details: { cr: 3 } } });
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(freeBundle(), []) });
  assert.equal(world.actors.filter((a) => a.name === "Torvi").length, 2);
  assert.equal(mine.system.details.cr, 3, "their stats untouched");
  assert.equal(mine.flags["ddt-vault"], undefined, "their actor gets no flag");
  const ours = world.actors.find((a) => a !== mine && a.name === "Torvi");
  assert.deepEqual(out.pregens, [ours.id]);
});

test("free pack: on Update an existing pregen is left entirely as the players have it", async () => {
  reset(); pass = undefined;
  await pi.importPack(freePack, { fetcher: freeFetcher(freeBundle(), []) });
  const torvi = world.actors.find((a) => a.name === "Torvi");
  await torvi.update({ "system.details.xp": 900, name: "Torvi (lvl 3)" });
  await torvi.createEmbeddedDocuments("Item", [{ name: "Loot", type: "loot" }]);
  const out = await pi.importPack({ ...freePack, rev: "r8" }, { fetcher: freeFetcher(freeBundle(), []) });
  assert.equal(world.actors.filter((a) => a.flags?.["ddt-vault"]?.pregen).length, 1);
  assert.equal(torvi.name, "Torvi (lvl 3)"); assert.equal(torvi.system.details.xp, 900);
  assert.ok(torvi.items.some((i) => i.name === "Loot"), "items kept");
  assert.deepEqual(out.pregens, [torvi.id]);
  assert.ok(out.sources.some((s) => s.key === "hero" && s.from === "kept"));
});
test("free pack: a bundle from the paid folder is refused", async () => {
  reset(); pass = undefined;
  const b = freeBundle(); b.files["map-a"] = key("map-a");
  await assert.rejects(() => pi.importPack(freePack, { fetcher: freeFetcher(b, []) }), /could not be read/);
});

// ---- Pregenerated characters: a "pc" bundle actor is assembled from the GM's own SRD 5.2 compendiums by name ----
const pcDocs = {
  "dnd5e.origins24": [{ _id: "phbspDwarf000000", name: "Dwarf", type: "race", system: { senses: { darkvision: 120 }, advancement: [{ _id: "sa", type: "ItemGrant", configuration: { items: [{ uuid: "Compendium.dnd5e.origins24.Item.res" }] } }] } },
    { _id: "res", name: "Dwarven Resilience", type: "feat", system: {} },
    { _id: "phbbgSoldier0000", name: "Soldier", type: "background", system: { advancement: [] } }],
  "dnd5e.classes24": [{ _id: "phbftrFighter000", name: "Fighter", type: "class", system: { identifier: "fighter", advancement: [{ _id: "hp", type: "HitPoints" }] } }],
  "dnd5e.equipment24": [{ _id: "phbarmShield0000", name: "Shield", type: "equipment", system: { type: { value: "shield" } } },
    { _id: "dmgTorch", name: "Torch", type: "consumable", system: {} }, { _id: "phbagTorch000000", name: "Torch", type: "consumable", system: {} }],
  "dnd5e.spells24": [],
};
const fakePack = (id) => ({ getIndex: async () => pcDocs[id].map(({ _id, name, type }) => ({ _id, name, type })),
  getDocument: async (i) => { const d = pcDocs[id].find((x) => x._id === i); return { toObject: () => structuredClone(d), uuid: `Compendium.${id}.Item.${i}` }; } });
const pcUuid = async (u) => { const [, scope, name, , id] = u.split("."), d = pcDocs[`${scope}.${name}`]?.find((x) => x._id === id); return d ? { toObject: () => structuredClone(d), uuid: u } : null; };
const withPcPacks = () => { for (const id of Object.keys(pcDocs)) game.packs.set(id, fakePack(id)); globalThis.fromUuid = pcUuid; };
foundry.utils.randomID = (() => { let n = 0; return () => `rid${++n}`; })();

const pcBundle = () => {
  const b = freeBundle();
  b.files["torvi-token"] = freeKey("torvi-token", "webm");
  b.actors = [{ key: "torvi", pregen: true, pc: { species: "Dwarf", class: "Fighter", background: "Soldier", level: 1, abilities: { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 },
    asi: { str: 2, con: 1 }, saves: ["str", "con"], equipment: ["Shield", { name: "Torch", qty: 3 }] }, overrides: { name: "Torvi Ashgrip", token: { src: "@file:torvi-token", scale: 1 }, biography: "<p>Dwarf.</p>" } }];
  b.scenes[0].tokens = [{ actor: "torvi", x: 100, y: 100 }];
  return b;
};

test("pregen bundle: a pc actor is valid, and a bad one (scores off the array) is refused before anything is made", () => {
  assert.ok(pi.validBundle(pcBundle(), freePack));
  const bad = pcBundle(); bad.actors[0].pc.abilities.str = 18;
  assert.ok(!pi.validBundle(bad, freePack));
  const noName = pcBundle(); delete noName.actors[0].overrides.name;
  assert.ok(!pi.validBundle(noName, freePack));
});

test("pregen import: a character with class, species, background and gear from the GM's compendiums, flagged pregen, token art applied", async () => {
  reset(); pass = undefined; withPcPacks();
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(pcBundle(), []) });
  const torvi = world.actors.find((a) => a.name === "Torvi Ashgrip");
  assert.equal(torvi.type, "character");
  assert.equal(torvi.flags["ddt-vault"].pregen, true);
  assert.deepEqual(out.pregens, [torvi.id]);
  assert.deepEqual(torvi.items.map((i) => i.name), ["Fighter", "Dwarf", "Dwarven Resilience", "Soldier", "Shield", "Torch"]);
  assert.equal(torvi.items.find((i) => i.name === "Torch").system.quantity, 3);
  assert.equal(torvi.items.find((i) => i.name === "Torch")._stats.compendiumSource, "Compendium.dnd5e.equipment24.Item.phbagTorch000000", "our 2024 id wins the repeated name");
  assert.equal(torvi.prototypeToken.texture.src, "ddt-vault/packs/starter/torvi-token-0123456789.webm");
  assert.equal(torvi.system.details.biography.value, "<p>Dwarf.</p>");
  assert.equal(world.scenes[0].tokens.length, 1, "the scene places the character like any other actor");
});

test("pregen import: importing again keeps one character exactly as it is (no rebuild, no finishPc)", async () => {
  reset(); pass = undefined; withPcPacks();
  await pi.importPack(freePack, { fetcher: freeFetcher(pcBundle(), []) });
  const first = world.actors[0];
  await first.createEmbeddedDocuments("Item", [{ name: "Junk", type: "loot" }]);
  const n = first.items.length;
  await pi.importPack({ ...freePack, rev: "r8" }, { fetcher: freeFetcher(pcBundle(), []) });
  assert.equal(world.actors.length, 1);
  assert.equal(world.actors[0].items.length, n);
  assert.ok(world.actors[0].items.some((i) => i.name === "Junk"), "the players' progress stays");
});

test("pregen import: a name missing from the GM's compendium stops with a message naming it, and no character is made", async () => {
  reset(); pass = undefined; withPcPacks();
  const b = pcBundle(); b.actors[0].pc.equipment = ["Warhammer"];
  await assert.rejects(() => pi.importPack(freePack, { fetcher: freeFetcher(b, []) }), /Warhammer.*dnd5e\.equipment24/);
  assert.equal(world.actors.length, 0);
  reset(); pass = undefined; withPcPacks(); game.packs.delete("dnd5e.spells24");
  const b2 = pcBundle(); b2.actors[0].pc.spells = ["Light"];
  await assert.rejects(() => pi.importPack(freePack, { fetcher: freeFetcher(b2, []) }), /dnd5e\.spells24/);
});

test("pregen import: the GM's own character of that name is left alone and the pack makes its own", async () => {
  reset(); pass = undefined; withPcPacks();
  const mine = await Actor.create({ name: "Torvi Ashgrip", type: "character", system: { details: { level: 7 } }, items: [{ name: "My Axe", type: "weapon" }] });
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(pcBundle(), []) });
  assert.equal(world.actors.length, 2);
  assert.deepEqual(mine.items.map((i) => i.name), ["My Axe"]);
  assert.ok(!out.pregens.includes(mine.id));
});

// ---- Pack fields: token as/elevation/rotation/light, scene notes/patrols/partyStart, itemEdits, SRD items, image pages ----
const fieldBundle = () => {
  const b = bundle();
  b.journal = [{ key: "note", name: "GM note", pages: [{ name: "Act 1", html: "<p>One.</p>" }, { name: "Handout", image: "map-a", caption: "A map" }, { name: "Lost", image: "not-shipped" }] }];
  b.scenes[0].tokens = [{ actor: "gatekeeper", x: 300, y: 300, unlinked: true, as: "Sleeping guard", elevation: 10, rotation: 62,
    light: { bright: 20, dim: 40, color: "#ffa64d", alpha: 0.2, angle: 90, animation: { type: "torch", speed: 5, intensity: 5 } } }];
  b.scenes[0].groups = [];
  b.scenes[0].notes = [{ name: "The gate", x: 100, y: 200, page: "Act 1" }, { name: "Secret", x: 5, y: 6, page: "Act 1", gmOnly: true }];
  b.scenes[0].patrols = [{ who: "Garrick", id: "P1", speed: 4, waypoints: [[10, 20], [30, 40]], pauses: { 0: 2 }, note: "Torch <moves> with him" }];
  b.scenes[0].partyStart = [[100, 100], [200, 100], [100, 200], [200, 200]];
  return b;
};
const pins = (scene) => scene.notes.map((n) => [n.text, n.x, n.y, !!n.entryId, n.flags["ddt-vault"].gmOnly ?? false]);

test("pack fields: a token's as, elevation, rotation and light land on the placed token", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(fieldBundle()) });
  const t = world.scenes[0].tokens[0];
  assert.equal(t.name, "Sleeping guard"); assert.equal(t.elevation, 10); assert.equal(t.rotation, 62);
  assert.deepEqual([t.light.bright, t.light.dim, t.light.angle, t.light.color, t.light.animation.type, t.light.animation.speed], [20, 40, 90, "#ffa64d", "torch", 5]);
  assert.equal(t.actorLink, false);
});

test("pack fields: notes pin the imported journal pages, patrols and party start are stored, patrols get a GM-only journal", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(fieldBundle()) });
  const scene = world.scenes[0], entry = world.journal.find((j) => j.name === "GM note"), page = entry.pages.find((p) => p.name === "Act 1");
  assert.deepEqual(pins(scene), [["The gate", 150, 225, true, false], ["Secret", 55, 31, true, true], ["Party start", 200, 175, false, false]], "shifted by the scene padding; the start pin is the middle of the points");
  assert.deepEqual([scene.notes[0].entryId, scene.notes[0].pageId], [entry.id, page.id]);
  assert.equal(scene.flags["ddt-vault"].patrols[0].who, "Garrick");
  assert.deepEqual(scene.flags["ddt-vault"].partyStart, [[100, 100], [200, 100], [100, 200], [200, 200]]);
  const pj = world.journal.find((j) => j.name === "Demo Pack: guard patrols (GM)");
  assert.equal(pj.ownership.default, 0);
  assert.match(pj.pages[0].text.content, /Garrick \(P1\)/); assert.match(pj.pages[0].text.content, /10,20 &gt; 30,40|10,20 > 30,40/); assert.match(pj.pages[0].text.content, /&lt;moves&gt;/);
});

test("pack fields: image pages use the pack's picture and a page whose picture is not shipped is skipped", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(fieldBundle()) });
  const pages = world.journal.find((j) => j.name === "GM note").pages;
  assert.deepEqual(pages.map((p) => [p.name, p.type]), [["Act 1", "text"], ["Handout", "image"]]);
  assert.equal(pages[1].src, "ddt-vault/packs/demo/map-a-0123456789.webp"); assert.equal(pages[1].image.caption, "A map");
});

test("pack fields: importing again changes nothing twice (pins, patrol journal, start pin, pages)", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(fieldBundle()) });
  await pi.importPack(pack, { fetcher: fetcherFor(fieldBundle()) });
  const scene = world.scenes[0];
  assert.equal(scene.notes.length, 3); assert.equal(world.journal.length, 2); assert.equal(world.scenes.length, 1); assert.equal(scene.tokens.length, 1);
  assert.equal(world.journal.find((j) => j.name === "GM note").pages.length, 2);
  assert.equal(world.journal.find((j) => /patrols/.test(j.name)).pages.length, 1);
  assert.equal(scene.notes[0].entryId, world.journal.find((j) => j.name === "GM note").id, "pins follow the journal page ids of the second import");
});

test("pack fields: validBundle refuses bad token, note, patrol, start and page fields", () => {
  const bad = (edit) => { const b = fieldBundle(); edit(b.scenes[0], b); return pi.validBundle(b, pack); };
  assert.ok(pi.validBundle(fieldBundle(), pack));
  assert.ok(!bad((s) => { s.tokens[0].as = ""; })); assert.ok(!bad((s) => { s.tokens[0].elevation = "10"; })); assert.ok(!bad((s) => { s.tokens[0].rotation = NaN; }));
  assert.ok(!bad((s) => { s.tokens[0].light = "torch"; })); assert.ok(!bad((s) => { s.tokens[0].light.color = "orange"; })); assert.ok(!bad((s) => { s.tokens[0].light.dim = "40"; }));
  assert.ok(!bad((s) => { s.tokens[0].light.animation = { speed: 1 }; }));
  assert.ok(!bad((s) => { s.notes[0].page = "No such page"; }), "a pin must name a page of the bundle's journal");
  assert.ok(!bad((s) => { s.notes[0].x = "1"; })); assert.ok(!bad((s) => { s.notes[0].name = ""; })); assert.ok(!bad((s) => { s.notes = "x"; }));
  assert.ok(!bad((s) => { s.patrols[0].waypoints = [[1]]; })); assert.ok(!bad((s) => { s.patrols[0].speed = "4"; })); assert.ok(!bad((s) => { delete s.patrols[0].who; }));
  assert.ok(!bad((s) => { s.patrols[0].pauses = { 0: "two" }; }));
  assert.ok(!bad((s) => { s.partyStart = []; })); assert.ok(!bad((s) => { s.partyStart = [[1]]; }));
  assert.ok(!bad((_s, b) => { b.journal[0].pages[1] = { name: "Handout" }; }), "a page needs html or an image");
  assert.ok(bad((_s) => {}), "unchanged is fine");
});

const SPY = { _id: "spy1", name: "Spy", type: "npc", system: { details: { cr: 1 }, traits: {} }, img: "spy.webp", prototypeToken: { name: "Spy" }, items: [
  { _id: "sw", name: "Shortsword", type: "weapon", system: { description: { value: "old" }, damage: { base: { number: 1, denomination: 6, types: ["piercing"] } }, activities: {
    atk: { type: "attack", damage: { includeBase: true, parts: [{ number: 2, denomination: 6, types: ["poison"] }, { number: 1, denomination: 4, types: ["fire", "poison"] }] } } } } },
  { _id: "mu", name: "Multiattack", type: "feat", system: { description: { value: "<p>two</p>" } } }] };
const itemPack = (docs) => ({ getIndex: async () => docs.map(({ _id, name, type }) => ({ _id, name, type })), getDocument: async (id) => ({ toObject: () => structuredClone(docs.find((d) => d._id === id)) }) });
const potion = { _id: "pot1", name: "Potion of Healing", type: "consumable", system: { quantity: 1 } };

test("pack fields: itemEdits drop damage types and set descriptions on the actor's copy, never on the compendium", async () => {
  reset(); SRD.push(SPY);
  try {
    const b = fieldBundle();
    b.actors.push({ key: "magpie", srd: "Spy", overrides: { name: "The Magpie", itemEdits: [{ name: "Shortsword", dropDamage: ["poison"] }, { name: "Multiattack", description: "<p>one</p>" }, { name: "Nothing Here", description: "x" }] } });
    await pi.importPack(pack, { fetcher: fetcherFor(b) });
    const items = world.actors.find((a) => a.name === "The Magpie").items, sw = items.find((i) => i.name === "Shortsword");
    assert.deepEqual(sw.system.activities.atk.damage.parts.map((p) => p.types), [["fire"]], "the all-poison part goes and poison leaves the mixed part");
    assert.deepEqual(sw.system.damage.base.types, ["piercing"]);
    assert.equal(items.find((i) => i.name === "Multiattack").system.description.value, "<p>one</p>");
    assert.equal(SPY.items[0].system.activities.atk.damage.parts.length, 2, "the compendium document is untouched");
  } finally { SRD.pop(); }
});

test("pack fields: itemEdits empties base damage that is only a dropped type, and validRecipe refuses an empty edit", () => {
  const d = { items: [{ name: "Bite", system: { damage: { base: { number: 1, denomination: 4, types: ["poison"] } } } }] };
  pi.applyItemEdits(d, [{ name: "Bite", dropDamage: ["poison"] }]);
  assert.deepEqual([d.items[0].system.damage.base.number, d.items[0].system.damage.base.types], [null, []]);
  assert.ok(!pi.validRecipe({ srd: "Spy", overrides: { itemEdits: [{ name: "Bite" }] } }), "an edit that changes nothing");
  assert.ok(!pi.validRecipe({ srd: "Spy", overrides: { itemEdits: [{ name: "Bite", dropDamage: [] }] } }));
  assert.ok(!pi.validRecipe({ srd: "Spy", overrides: { itemEdits: "x" } }));
  assert.ok(pi.validRecipe({ srd: "Spy", overrides: { itemEdits: [{ name: "Bite", description: "<p>x</p>" }] } }));
});

test("pack fields: SRD items named by a bundle come from the GM's compendium, onto the actor or into the pack's Items folder, once", async () => {
  reset(); game.packs.set("dnd5e.equipment24", itemPack([potion]));
  const b = fieldBundle();
  b.srdItems = [{ name: "Potion of Healing", qty: 3 }];
  b.actors[1].overrides.srdItems = ["Potion of Healing"];
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const loose = world.items.filter((i) => i.name === "Potion of Healing");
  assert.equal(loose.length, 1, "one world item, updated in place"); assert.equal(loose[0].system.quantity, 3);
  assert.equal(loose[0].flags["ddt-vault"].source, "srditem:Potion of Healing");
  assert.deepEqual(world.actors.find((a) => a.name === "Ward").items.map((i) => i.name), ["Potion of Healing"], "on the named actor, and not doubled by the second import");
});

test("pack fields: an SRD item the GM's compendiums lack stops the import with a readable message", async () => {
  reset(); game.packs.set("dnd5e.equipment24", itemPack([]));
  const b = fieldBundle(); b.srdItems = ["Potion of Healing"];
  await assert.rejects(pi.importPack(pack, { fetcher: fetcherFor(b) }), /Potion of Healing was not found|Potion of Healing/);
  assert.ok(!pi.validBundle({ ...fieldBundle(), srdItems: [{ qty: 2 }] }, pack));
});

test("the real Dawnkeeper bundle validates and carries no field the importer ignores", () => {
  const real = read("test/fixtures/dawnkeeper-bundle.json"), p = { slug: "dawnkeeper", name: real.name, tier: 0 };
  assert.ok(pi.validBundle(real, p), "valid");
  assert.deepEqual(pi.unknownFields(real), []);
  const seen = JSON.parse(JSON.stringify(real)); seen.scenes[0].tokens[0].colour = "red"; seen.actors[0].mystery = 1;
  assert.deepEqual(pi.unknownFields(seen), ["actors[0].mystery", "scenes[0].tokens[0].colour"], "an unknown field is named");
});

test("an item's own ddt-vault flags (light, note) survive the import stamp", async () => {
  reset();
  const b = bundle();
  b.items[0].data.flags = { "ddt-vault": { note: "ours", light: { activity: "k1", bright: 10, dim: 20 } }, other: { x: 1 } };
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const f = world.items[0].flags;
  assert.deepEqual(f["ddt-vault"].light, { activity: "k1", bright: 10, dim: 20 });
  assert.equal(f["ddt-vault"].note, "ours");
  assert.equal(f["ddt-vault"].source, `item:${b.items[0].key}`, "still stamped");
  assert.deepEqual(f.other, { x: 1 });
});

test("patrol journal: pause keys and every text are escaped; validPatrol wants numeric pause keys", async () => {
  reset();
  const b = fieldBundle();
  b.scenes[0].patrols[0] = { who: 'G"<b>', id: "P1", speed: 4, waypoints: [[1, 2], [3, 4]], pauses: { 0: 2 }, note: 'a > b "q"' };
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const html = world.journal.find((j) => /patrols/.test(j.name)).pages[0].text.content;
  assert.ok(!/G"<b>/.test(html) && /&quot;/.test(html) && /&gt;/.test(html) && /&lt;b&gt;/.test(html));
  const evil = fieldBundle(); evil.scenes[0].patrols[0].pauses = { "<img onerror=x>": 1 };
  assert.ok(!pi.validBundle(evil, pack), "non-numeric pause key refused");
  const ok = fieldBundle(); ok.scenes[0].patrols[0].pauses = { 0: 1, 12: 2 };
  assert.ok(pi.validBundle(ok, pack));
});

test("token light ranges: negative size, alpha outside 0..1, angle outside 0..360, non-finite elevation are refused", () => {
  const bad = (edit) => { const b = fieldBundle(); edit(b.scenes[0].tokens[0]); return pi.validBundle(b, pack); };
  assert.ok(!bad((t) => { t.light.dim = -1; })); assert.ok(!bad((t) => { t.light.bright = -5; }));
  assert.ok(!bad((t) => { t.light.alpha = 1.5; })); assert.ok(!bad((t) => { t.light.alpha = -0.1; }));
  assert.ok(!bad((t) => { t.light.angle = 361; })); assert.ok(!bad((t) => { t.light.angle = -1; }));
  assert.ok(!bad((t) => { t.elevation = Infinity; }));
  assert.ok(bad((t) => { t.light.angle = 360; t.light.alpha = 0; t.light.dim = 0; }));
});

test("gmOnly pins: linked only when the page's journal is hidden from players; a visible journal gets an unlinked (author-GM-only) pin", async () => {
  reset();
  const b = fieldBundle(); b.journal[0].ownership = 2;
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const secret = world.scenes[0].notes.find((n) => n.text === "Secret"), gate = world.scenes[0].notes.find((n) => n.text === "The gate");
  assert.equal(secret.entryId, undefined, "would be visible to players through the open page");
  assert.equal(secret.global, false);
  assert.equal(secret.flags["ddt-vault"].gmOnly, true);
  assert.ok(gate.entryId, "ordinary pin keeps its link");
});

test("gmOnly pins: the page a GM-only pin opens is hidden on its own (ownership NONE), so sharing the journal later never shows it", async () => {
  reset();
  const b = fieldBundle();
  b.journal[0].pages.push({ name: "Alarm (GM)", html: "<p>Bells.</p>" });
  b.scenes[0].notes = [{ name: "The gate", x: 100, y: 200, page: "Act 1" }, { name: "Alarm", x: 5, y: 6, page: "Alarm (GM)", gmOnly: true }];
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const entry = world.journal.find((j) => j.name === "GM note");
  assert.deepEqual(entry.pages.find((p) => p.name === "Alarm (GM)").ownership, { default: 0 });
  assert.equal(entry.pages.find((p) => p.name === "Act 1").ownership, undefined, "ordinary pages inherit the journal's ownership");
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.deepEqual(world.journal.find((j) => j.name === "GM note").pages.find((p) => p.name === "Alarm (GM)").ownership, { default: 0 }, "kept on update");
});

// ---- Roof and canopy tiles ----
const tileBundle = () => {
  const b = bundle();
  b.files["roof-a"] = "t1/packs/demo/roof-a-0123456789.webp";
  b.scenes[0].tiles = [{ file: "roof-a", x: 200, y: 300, w: 400, h: 500 }];
  return b;
};
const tileOf = (scene) => scene.tiles.map((t) => ({ x: t.x, y: t.y, width: t.width, height: t.height, elevation: t.elevation, modes: t.occlusion.modes, alpha: t.occlusion.alpha, ax: t.texture.anchorX, ay: t.texture.anchorY, src: t.texture.src }));

test("tiles: a roof is created above token height, fade-occluding, anchored at its top-left corner, shifted by the scene padding", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(tileBundle()) });
  const t = world.scenes[0].tiles;
  assert.equal(t.length, 1);
  assert.deepEqual(tileOf(world.scenes[0])[0], { x: 250, y: 325, width: 400, height: 500, elevation: 10, modes: [1], alpha: 0, ax: 0, ay: 0, src: t[0].texture.src });
  assert.match(t[0].texture.src, /roof-a-0123456789\.webp$/);
  assert.deepEqual(t[0].restrictions, { light: false, weather: true });
  assert.equal(t[0].hidden, false);
  assert.equal(t[0].flags["ddt-vault"].pack, "demo");
});

test("tiles: optional elevation, occlusion alpha and modes, hidden, rotation, restrictions and sort are carried", async () => {
  reset();
  const b = tileBundle();
  b.scenes[0].tiles = [{ file: "roof-a", x: 0, y: 0, w: 100, h: 100, elevation: 20, occlusion: { modes: [1, 8], alpha: 0.2 }, hidden: true, rotation: 90, restrictions: { light: true, weather: false }, sort: 5 }];
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const t = world.scenes[0].tiles[0];
  assert.deepEqual([t.elevation, t.occlusion.modes, t.occlusion.alpha, t.hidden, t.rotation, t.restrictions, t.sort], [20, [1, 8], 0.2, true, 90, { light: true, weather: false }, 5]);
});

test("tiles: importing again replaces the pack's tiles (none doubled, a removed one deleted, a moved one put back), the GM's own tile stays", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(tileBundle()) });
  const scene = world.scenes[0];
  scene.tiles[0].x = 9999;
  await scene.createEmbeddedDocuments("Tile", [{ x: 1, y: 1, width: 10, height: 10, flags: {} }]);
  await pi.importPack(pack, { fetcher: fetcherFor(tileBundle()) });
  assert.equal(scene.tiles.length, 2);
  assert.ok(scene.tiles.some((t) => t.x === 250), "the moved roof is back where the pack put it");
  assert.ok(!scene.tiles.some((t) => t.x === 9999));
  const b = tileBundle(); delete b.scenes[0].tiles;
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.equal(scene.tiles.length, 1, "a tile dropped from the bundle is deleted; the GM's own stays");
});

test("tiles: validBundle refuses a tile with no shipped file, a bad number, size or mode", () => {
  const bad = (edit) => { const b = tileBundle(); edit(b.scenes[0].tiles[0], b); return pi.validBundle(b, pack); };
  assert.ok(pi.validBundle(tileBundle(), pack));
  assert.ok(!bad((t) => { t.file = "not-shipped"; }));
  assert.ok(!bad((t) => { delete t.file; }));
  assert.ok(!bad((t) => { t.x = "1"; })); assert.ok(!bad((t) => { t.y = NaN; }));
  assert.ok(!bad((t) => { t.w = 0; })); assert.ok(!bad((t) => { t.h = -5; }));
  assert.ok(!bad((t) => { t.w = 1e9; }), "absurd size");
  assert.ok(!bad((t) => { t.elevation = Infinity; }));
  assert.ok(!bad((t) => { t.occlusion = { modes: [99] }; })); assert.ok(!bad((t) => { t.occlusion = { modes: "1" }; }));
  assert.ok(!bad((t) => { t.occlusion = { alpha: 2 }; })); assert.ok(!bad((t) => { t.occlusion = { alpha: -1 }; }));
  assert.ok(!bad((t) => { t.hidden = "yes"; })); assert.ok(!bad((t) => { t.rotation = "x"; }));
  assert.ok(!bad((t) => { t.restrictions = { light: 1 }; })); assert.ok(!bad((t) => { t.sort = 1.5; }));
  assert.ok(!bad((_t, b) => { b.scenes[0].tiles = "x"; })); assert.ok(!bad((_t, b) => { b.scenes[0].tiles = [null]; }));
});

test("tiles: unknownFields knows the tile fields and flags a stray one", () => {
  assert.deepEqual(pi.unknownFields(tileBundle()), []);
  const b = tileBundle(); b.scenes[0].tiles[0].colour = "red"; b.scenes[0].tiles[0].occlusion = { modes: [1], radius: 3 };
  assert.deepEqual(pi.unknownFields(b), ["scenes[0].tiles[0].colour", "scenes[0].tiles[0].occlusion.radius"]);
});

// ---- Scene regions and drawings ----
const rect = (o = {}) => ({ type: "rectangle", x: 100, y: 200, width: 300, height: 400, anchorX: 0, anchorY: 0, rotation: 0, ...o });
const regionBundle = () => {
  const b = bundle();
  b.scenes[0].regions = [
    { name: "Thicket", color: "#2f6a2a", visibility: 0, shapes: [{ type: "polygon", points: [0, 0, 100, 0, 100, 100] }, rect({ hole: true })],
      behaviors: [{ name: "Difficult terrain", type: "modifyMovementCost", system: { difficulties: { walk: 2, fly: 1, swim: 1, burrow: 1 } } }] },
    { name: "Cave", shapes: [{ type: "circle", x: 10, y: 20, radius: 30 }, { type: "ellipse", x: 1, y: 2, radiusX: 3, radiusY: 4 }], behaviors: [{ type: "adjustDarknessLevel", system: { mode: 0, modifier: 0.9 } }] },
    { name: "Marker", shapes: [rect()], behaviors: [] },
  ];
  return b;
};
const regionOf = (name) => world.scenes[0].regions.find((r) => r.name === name);

test("regions: shapes are shifted by the scene padding, behaviors and fields carried, the pack flag set", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(regionBundle()) });
  const th = regionOf("Thicket"), cave = regionOf("Cave"), mark = regionOf("Marker");
  assert.deepEqual(th.shapes[0].points, [50, 25, 150, 25, 150, 125]);
  assert.equal(th.shapes[1].x, 150); assert.equal(th.shapes[1].y, 225); assert.equal(th.shapes[1].hole, true);
  assert.deepEqual([cave.shapes[0].x, cave.shapes[0].y, cave.shapes[1].x, cave.shapes[1].y], [60, 45, 51, 27]);
  assert.equal(th.color, "#2f6a2a");
  assert.deepEqual(th.behaviors.map((x) => [x.type, x.system.difficulties.walk]), [["modifyMovementCost", 2]]);
  assert.deepEqual(cave.behaviors[0].system, { mode: 0, modifier: 0.9 });
  assert.equal(mark.behaviors.length, 0);
  assert.equal(th.flags["ddt-vault"].pack, "demo");
});

test("regions: importing again replaces the pack's regions (none doubled, wake regions kept once), the GM's own region stays", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(regionBundle()) });
  const scene = world.scenes[0], wake = scene.regions.filter((r) => r.name.startsWith("Wake:")).length;
  await scene.createEmbeddedDocuments("Region", [{ name: "GM's own", shapes: [], flags: {} }]);
  await pi.importPack(pack, { fetcher: fetcherFor(regionBundle()) });
  assert.equal(scene.regions.length, 3 + wake + 1);
  const b = regionBundle(); delete b.scenes[0].regions;
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.equal(scene.regions.length, wake + 1, "dropped from the bundle: deleted; the GM's own stays");
});

test("regions: the safe behaviors validate, anything that runs code or points elsewhere is refused", () => {
  const withB = (behaviors) => { const b = regionBundle(); b.scenes[0].regions[2].behaviors = behaviors; return pi.validBundle(b, pack); };
  assert.ok(pi.validBundle(regionBundle(), pack));
  assert.ok(withB([{ type: "suppressWeather", system: {} }, { type: "pauseGame", system: { once: true } }, { type: "changeLevel", system: {} }]));
  assert.ok(!withB([{ type: "executeScript", system: { source: "game.user.delete()" } }]));
  assert.ok(!withB([{ type: "executeMacro", system: { uuid: "Macro.x" } }]));
  assert.ok(!withB([{ type: "teleportToken", system: { destination: "Scene.a.Region.b" } }]));
  assert.ok(!withB([{ type: "toggleBehavior" }]));
  assert.ok(!withB([{ type: "modifyMovementCost", system: { difficulties: { walk: 99 } } }]));
  assert.ok(!withB([{ type: "modifyMovementCost", system: { difficulties: { walk: "2" } } }]));
  assert.ok(!withB([{ type: "adjustDarknessLevel", system: { mode: 7, modifier: 0.5 } }]));
  assert.ok(!withB([{ type: "adjustDarknessLevel", system: { mode: 0, modifier: 3 } }]));
  assert.ok(!withB([{ type: "pauseGame", system: { once: "yes" } }]));
  // displayScrollingText: a GM reminder shown over a token (text only, never code)
  const dst = (system) => [{ type: "displayScrollingText", system }];
  assert.ok(withB(dst({ events: ["tokenAnimateIn", "tokenTurnStart"], text: "Spinning blades: Dex save, 4d8 slashing", color: "#ff6040", visibility: 0, once: false })));
  assert.ok(withB(dst({ text: "x", events: ["tokenTurnStart"] })));
  assert.ok(!withB(dst({ text: 5 }))); assert.ok(!withB(dst({ text: "x".repeat(300) }))); assert.ok(!withB(dst({ text: "x", color: "red" })));
  assert.ok(!withB(dst({ text: "x", visibility: 3 }))); assert.ok(!withB(dst({ text: "x", events: ["tokenEnter"] }))); assert.ok(!withB(dst({ text: "x", events: "tokenTurnStart" })));
  assert.ok(!withB(dst({ text: "x", once: "yes" })));
  const ok = { text: "x", events: ["tokenTurnStart"] };
  for (const k of ["color", "visibility", "once", "events", "text"]) assert.ok(!withB(dst({ ...ok, [k]: null })), `null ${k} refused`);
  assert.ok(!withB(dst({ events: ["tokenTurnStart"] })), "no text"); assert.ok(!withB(dst({ text: "", events: ["tokenTurnStart"] })), "empty text");
  assert.ok(!withB(dst({ text: "x" })), "no events"); assert.ok(!withB(dst({ text: "x", events: [] })), "empty events");
  assert.ok(!withB("x")); assert.ok(!withB([null])); assert.ok(!withB([{ type: 5 }]));
});

test("regions: validBundle refuses bad names, colors, visibility, levels and shapes", () => {
  const bad = (edit) => { const b = regionBundle(); edit(b.scenes[0].regions[0], b); return pi.validBundle(b, pack); };
  assert.ok(!bad((r) => { r.name = ""; })); assert.ok(!bad((r) => { r.name = 5; }));
  assert.ok(!bad((r) => { r.color = "red"; })); assert.ok(!bad((r) => { r.visibility = 9; }));
  assert.ok(!bad((r) => { r.levels = "x"; })); assert.ok(!bad((r) => { r.levels = ["a b"]; }));
  assert.ok(!bad((r) => { r.shapes = []; })); assert.ok(!bad((r) => { r.shapes = [{ type: "cone" }]; }));
  assert.ok(!bad((r) => { r.shapes = [{ type: "polygon", points: [0, 0, 1, 1] }]; }), "needs three points");
  assert.ok(!bad((r) => { r.shapes = [{ type: "polygon", points: [0, 0, 1, 1, 2] }]; }));
  assert.ok(!bad((r) => { r.shapes = [{ type: "polygon", points: [0, 0, 1, 1, "2", 3] }]; }));
  assert.ok(!bad((r) => { r.shapes = [rect({ width: -1 })]; })); assert.ok(!bad((r) => { r.shapes = [rect({ x: 1e9 })]; }));
  assert.ok(!bad((r) => { r.shapes = [{ type: "circle", x: 0, y: 0, radius: -3 }]; })); assert.ok(!bad((r) => { r.shapes = [rect({ hole: "y" })]; }));
  assert.ok(!bad((_r, b) => { b.scenes[0].regions = "x"; })); assert.ok(!bad((_r, b) => { b.scenes[0].regions = [null]; }));
});

test("regions: a level the scene does not have is dropped, and a changeLevel with fewer than two real levels is not made", async () => {
  reset();
  const b = regionBundle();
  b.scenes[0].regions[2].levels = ["defaultLevel0000", "ddtBridge0000000"];
  b.scenes[0].regions[2].behaviors = [{ type: "changeLevel", system: {} }, { type: "suppressWeather", system: {} }];
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const m = regionOf("Marker");
  assert.deepEqual(m.levels, ["defaultLevel0000"]);
  assert.deepEqual(m.behaviors.map((x) => x.type), ["suppressWeather"]);
});

test("regions: a scrolling-text behaviour is created from its five whitelisted keys only", async () => {
  reset();
  const b = regionBundle();
  b.scenes[0].regions[2].behaviors = [{ type: "displayScrollingText", system: { text: "Dex save", events: ["tokenTurnStart"], color: "#ff6040", visibility: 1, once: true, script: "evil()", extra: 1 } }];
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.deepEqual(regionOf("Marker").behaviors[0].system, { text: "Dex save", events: ["tokenTurnStart"], color: "#ff6040", visibility: 1, once: true });
});

test("regions: unknownFields knows region fields and flags a stray one", () => {
  assert.deepEqual(pi.unknownFields(regionBundle()), []);
  const b = regionBundle(); b.scenes[0].regions[0].script = "x"; b.scenes[0].regions[0].shapes[0].bevel = 1; b.scenes[0].regions[0].behaviors[0].cost = 2;
  assert.deepEqual(pi.unknownFields(b), ["scenes[0].regions[0].script", "scenes[0].regions[0].shapes[0].bevel", "scenes[0].regions[0].behaviors[0].cost"]);
});

const drawingBundle = () => {
  const b = bundle();
  b.scenes[0].drawings = [
    { text: "Phandalin", shape: { type: "r", width: 400, height: 100 }, x: 200, y: 300, rotation: 0, fontSize: 80, textColor: "#f4ecd8", textAlpha: 1, strokeWidth: 0, strokeAlpha: 0, fillType: 0, fillAlpha: 0, locked: true, hidden: false, flags: { other: { x: 1 } } },
    { text: "Secret door?", shape: { type: "e", width: 100, height: 60 }, x: 10, y: 20, hidden: true, strokeWidth: 4, strokeColor: "#ff0000" },
    { shape: { type: "p", width: 100, height: 100, points: [0, 0, 100, 0, 100, 100] }, x: 0, y: 0, fillType: 1, fillColor: "#112233", fillAlpha: 0.4 },
  ];
  return b;
};

test("drawings: labels are created shifted by the scene padding, hidden ones GM-only, the pack flag set and foreign flags not copied", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(drawingBundle()) });
  const d = world.scenes[0].drawings;
  assert.equal(d.length, 3);
  assert.deepEqual([d[0].text, d[0].x, d[0].y, d[0].fontSize, d[0].textColor, d[0].locked, d[0].hidden, d[0].shape.type], ["Phandalin", 250, 325, 80, "#f4ecd8", true, false, "r"]);
  assert.equal(d[1].hidden, true); assert.equal(d[1].strokeColor, "#ff0000");
  assert.deepEqual(d[2].shape.points, [0, 0, 100, 0, 100, 100]); assert.equal(d[2].fillColor, "#112233");
  assert.equal(d[0].flags["ddt-vault"].pack, "demo"); assert.equal(d[0].flags.other, undefined);
});

test("drawings: a gmOnly drawing is created hidden", async () => {
  reset();
  const b = drawingBundle(); delete b.scenes[0].drawings[1].hidden; b.scenes[0].drawings[1].gmOnly = true;
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.equal(world.scenes[0].drawings[1].hidden, true);
});

test("drawings: importing again replaces the pack's drawings, the GM's own stay", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(drawingBundle()) });
  const scene = world.scenes[0];
  scene.drawings[0].x = 9999;
  await scene.createEmbeddedDocuments("Drawing", [{ x: 1, y: 1, text: "mine", flags: {} }]);
  await pi.importPack(pack, { fetcher: fetcherFor(drawingBundle()) });
  assert.equal(scene.drawings.length, 4);
  assert.ok(!scene.drawings.some((d) => d.x === 9999));
  const b = drawingBundle(); delete b.scenes[0].drawings;
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.equal(scene.drawings.length, 1);
});

test("drawings: validBundle refuses bad shapes, numbers, colors and text", () => {
  const bad = (edit) => { const b = drawingBundle(); edit(b.scenes[0].drawings[0], b); return pi.validBundle(b, pack); };
  assert.ok(pi.validBundle(drawingBundle(), pack));
  assert.ok(!bad((d) => { d.shape = { type: "x" }; })); assert.ok(!bad((d) => { d.shape = null; }));
  assert.ok(!bad((d) => { d.shape = { type: "r", width: -1, height: 5 }; })); assert.ok(!bad((d) => { d.shape = { type: "c", radius: 0 }; }));
  assert.ok(!bad((d) => { d.shape = { type: "p", points: [0, 0, 1, 1, 2] }; }));
  assert.ok(!bad((d) => { d.x = "1"; })); assert.ok(!bad((d) => { d.y = 1e9; }));
  assert.ok(!bad((d) => { d.fontSize = 4; })); assert.ok(!bad((d) => { d.fontSize = 12.5; }));
  assert.ok(!bad((d) => { d.textColor = "white"; })); assert.ok(!bad((d) => { d.textAlpha = 2; }));
  assert.ok(!bad((d) => { d.fillType = 9; })); assert.ok(!bad((d) => { d.strokeWidth = -1; }));
  assert.ok(!bad((d) => { d.text = 5; })); assert.ok(!bad((d) => { d.text = "x".repeat(2000); }));
  assert.ok(!bad((d) => { d.hidden = "no"; })); assert.ok(!bad((d) => { d.locked = 1; }));
  assert.ok(!bad((d) => { d.textAlpha = 0; d.strokeWidth = 0; d.fillType = 0; }), "nothing visible: Foundry would refuse it");
  assert.ok(!bad((_d, b) => { b.scenes[0].drawings = "x"; })); assert.ok(!bad((_d, b) => { b.scenes[0].drawings = [null]; }));
});

test("drawings: unknownFields flags a stray field but not the foreign flags", () => {
  assert.deepEqual(pi.unknownFields(drawingBundle()), []);
  const b = drawingBundle(); b.scenes[0].drawings[0].texture = "x"; b.scenes[0].drawings[0].shape.bevel = 1;
  assert.deepEqual(pi.unknownFields(b), ["scenes[0].drawings[0].texture", "scenes[0].drawings[0].shape.bevel"]);
});

// ---- Scene levels (v14 native) ----
const UP = "ddtBridge0000000";
const levelBundle = () => {
  const b = bundle();
  b.files["bridge-a"] = "t1/packs/demo/bridge-a-0123456789.webp";
  const s = b.scenes[0];
  s.levels = [{ _id: "defaultLevel0000", name: "Cave floor", elevation: { bottom: 0, top: 20 } }, { _id: UP, name: "Bridge (20 ft up)", elevation: { bottom: 20, top: 30 }, background: "bridge-a" }];
  s.walls = [{ c: [0, 0, 100, 0] }, { c: [0, 10, 100, 10], levels: [UP] }];
  s.lights = [{ x: 10, y: 20, config: { dim: 5 }, levels: ["defaultLevel0000"] }];
  s.tokens = [{ actor: "gatekeeper", x: 300, y: 300 }, { actor: "ward", x: 400, y: 400, level: UP }, { actor: "skeleton", x: 500, y: 500, level: UP, elevation: 25 }];
  s.tiles = [{ file: "bridge-a", x: 0, y: 0, w: 100, h: 100, levels: [UP] }];
  return b;
};

test("levels: each level is created with its elevation, picture and visibility; walls, lights, tiles and tokens are put on theirs", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(levelBundle()) });
  const sc = world.scenes[0];
  assert.deepEqual(sc.levels.map((l) => [l.id, l.name, l.elevation.bottom, l.elevation.top]), [["defaultLevel0000", "Cave floor", 0, 20], [UP, "Bridge (20 ft up)", 20, 30]]);
  assert.match(sc.levels[0].background.src, /map-a-0123456789\.webp$/);
  assert.match(sc.levels[1].background.src, /bridge-a-0123456789\.webp$/);
  assert.deepEqual(sc.levels[1].visibility.levels, ["defaultLevel0000"]);
  assert.equal(sc.levels[1].flags["ddt-vault"].pack, "demo");
  assert.equal(sc.walls[0].levels, undefined, "a wall with no levels is on every level");
  assert.deepEqual(sc.walls[1].levels, [UP]);
  assert.deepEqual(sc.lights[0].levels, ["defaultLevel0000"]);
  assert.deepEqual(sc.tiles[0].levels, [UP]);
  const tok = (n) => sc.tokens.find((t) => t.name === n);
  assert.equal(tok("Gatekeeper").level, undefined);
  assert.deepEqual([tok("Ward").level, tok("Ward").elevation], [UP, 20], "a token on a level stands at the level's bottom");
  assert.deepEqual([tok("Skeleton").level, tok("Skeleton").elevation], [UP, 25], "its own elevation wins");
});

test("levels: importing again keeps one set of levels, drops a level the pack removed, keeps the GM's own level", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(levelBundle()) });
  const sc = world.scenes[0];
  await sc.createEmbeddedDocuments("Level", [{ _id: "gmLevel000000000", name: "GM", elevation: { bottom: 50, top: 60 }, flags: {} }]);
  await pi.importPack(pack, { fetcher: fetcherFor(levelBundle()) });
  assert.deepEqual(world.scenes[0].levels.map((l) => l.id), ["defaultLevel0000", UP, "gmLevel000000000"]);
  const b = levelBundle(); const s = b.scenes[0];
  s.levels = [s.levels[0]]; s.walls = [{ c: [0, 0, 100, 0] }]; s.tiles = []; s.tokens = [{ actor: "gatekeeper", x: 300, y: 300 }];
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  assert.deepEqual(world.scenes[0].levels.map((l) => l.id), ["defaultLevel0000", "gmLevel000000000"]);
});

test("levels: a scene with no levels still gets the single default level", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.deepEqual(world.scenes[0].levels.map((l) => l.id), ["defaultLevel0000"]);
});

test("levels: validBundle refuses bad levels and references to levels the scene does not have", () => {
  const bad = (edit) => { const b = levelBundle(); edit(b.scenes[0], b); return pi.validBundle(b, pack); };
  assert.ok(bad(() => {}), "the good bundle passes");
  assert.ok(!bad((s) => { s.levels = "x"; }));
  assert.ok(!bad((s) => { s.levels = []; }));
  assert.ok(!bad((s) => { s.levels[0]._id = "aaaaaaaaaaaaaaaa"; }), "the first level is the floor");
  assert.ok(!bad((s) => { s.levels[1]._id = "short"; }));
  assert.ok(!bad((s) => { s.levels[1]._id = "defaultLevel0000"; }), "duplicate id");
  assert.ok(!bad((s) => { s.levels[1].name = ""; }));
  assert.ok(!bad((s) => { s.levels[1].elevation = { bottom: 30, top: 20 }; }));
  assert.ok(!bad((s) => { s.levels[1].elevation = { bottom: 0, top: "x" }; }));
  assert.ok(!bad((s) => { s.levels[1].elevation = { bottom: 0, top: 1e9 }; }));
  assert.ok(!bad((s) => { s.levels[1].background = "nope"; }));
  assert.ok(!bad((s) => { s.levels = Array.from({ length: 13 }, (_, i) => ({ _id: i ? `lvl${String(i).padStart(13, "0")}` : "defaultLevel0000", name: "L", elevation: { bottom: i, top: i + 1 } })); }));
  assert.ok(!bad((s) => { s.walls[1].levels = ["ddtUnknown000000"]; }));
  assert.ok(!bad((s) => { s.walls[1].levels = []; }));
  assert.ok(!bad((s) => { s.walls[1].levels = UP; }));
  assert.ok(!bad((s) => { s.lights[0].levels = [5]; }));
  assert.ok(!bad((s) => { s.tiles[0].levels = ["ddtUnknown000000"]; }));
  assert.ok(!bad((s) => { s.tokens[1].level = "ddtUnknown000000"; }));
  assert.ok(!bad((s) => { delete s.levels; }), "a scene without levels may not name one");
  assert.ok(pi.validBundle((() => { const b = bundle(); b.scenes[0].walls[0].levels = ["defaultLevel0000"]; return b; })(), pack), "the floor may always be named");
});

test("levels: unknownFields knows the level fields and flags a stray one", () => {
  assert.deepEqual(pi.unknownFields(levelBundle()), []);
  const b = levelBundle(); b.scenes[0].levels[1].colour = 1; b.scenes[0].levels[1].elevation.mid = 1;
  assert.deepEqual(pi.unknownFields(b), ["scenes[0].levels[1].colour", "scenes[0].levels[1].elevation.mid"]);
});

// ---- Pack guide and delivery (download or stream) ----
const GFREE = "https://vault.woodlandwilds.com/packs/free/";
const gPack = { slug: "demo", name: "Demo Pack", tier: 0, rev: "r1", files: { bundle: "t0/packs/demo/bundle-0123456789.json" } };
/** The demo bundle as a free (tier 0) pack: file keys, guide and delivery, plus one image journal page. */
const gBundle = () => {
  const b = bundle(); b.tier = 0;
  b.files = Object.fromEntries(Object.entries(b.files).map(([n, k]) => [n, k.replace("t1/", "t0/")]));
  b.delivery = { modes: ["download", "stream"], default: "download" };
  b.actors[1].overrides.img = "@file:gatekeeper-token"; b.actors[2].overrides.img = "@file:gatekeeper-token";
  b.journal[0].pages.push({ name: "The map", image: "map-a" });
  b.guide = { title: "Demo: setup", intro: "<p>Hello</p>", stages: [
    { id: "read", title: "Read", steps: [{ id: "book", html: "<p>Own the book.</p>", required: true }, { id: "note", html: "<p>n</p>", action: { type: "openJournal", target: "note", label: "Open" } }] },
    { id: "maps", title: "Maps", steps: [{ id: "gate", html: "<p>g</p>", action: { type: "openScene", target: "gate", label: "Open" } }, { id: "place", html: "<p>p</p>", action: { type: "placeTokens", target: "gate", label: "Place" } },
      { id: "art", html: "<p>a</p>", action: { type: "applyArt", target: "*", label: "Art" } }, { id: "mode", html: "<p>m</p>", action: { type: "toggleDelivery", target: "bundle", label: "Switch" } }] }] };
  return b;
};

test("validBundle: guide and delivery are checked, and unknownFields knows their fields", () => {
  assert.ok(pi.validBundle(gBundle(), gPack));
  assert.deepEqual(pi.unknownFields(gBundle()), []);
  const bad = (edit) => { const b = gBundle(); edit(b); return pi.validBundle(b, gPack); };
  assert.ok(!bad((b) => { b.delivery = { modes: ["carrier"], default: "carrier" }; }));
  assert.ok(!bad((b) => { b.guide.stages[1].steps[0].action.target = "nowhere"; }), "an action names a scene of the bundle");
  assert.ok(!bad((b) => { b.guide.stages[0].steps[1].action.target = "gate"; }), "a journal action names a journal of the bundle");
  assert.ok(!bad((b) => { b.guide.stages = []; }));
  const b = gBundle(); b.guide.stages[0].steps[0].colour = "red"; b.delivery.region = "eu"; b.guide.stages[1].steps[0].action.icon = "x";
  assert.deepEqual(pi.unknownFields(b), ["delivery.region", "guide.stages[0].steps[0].colour", "guide.stages[1].steps[0].action.icon"]);
});

/** A world an older Vault left in stream mode: imported, then re-pointed to the Vault's addresses. */
const streamed = async (f) => { await pi.importPack(gPack, { fetcher: f }); await pi.switchDelivery(gPack, "stream", { fetcher: f }); };

test("importPack downloads by default and records the guide, delivery, mode and revision for the world", async () => {
  reset();
  const n = await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()) });
  assert.equal(n.mode, "download");
  assert.equal(uploads.length, 2);
  const rec = store.packs.demo;
  assert.equal(rec.mode, "download"); assert.equal(rec.rev, "r1");
  assert.equal(rec.guide, undefined, "the guide text is not kept in the world setting");
  assert.equal(gd.getRecord("demo").guide.title, "Demo: setup", "it is read from the pack's GM-only guide journal");
  const gj = world.journal.find((j) => j.flags?.["ddt-vault"]?.source === "guide:demo");
  assert.equal(gj.ownership.default, 0, "the guide journal is for the GM");
  assert.deepEqual(rec.delivery, { modes: ["download", "stream"], default: "download" });
  assert.equal(rec.bundle, "t0/packs/demo/bundle-0123456789.json");
  assert.equal(world.scenes[0].levels[0].background.src, "ddt-vault/packs/demo/map-a-0123456789.webp");
});

test("importPack with no guide in the bundle leaves a record without one", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.equal(store.packs.demo.guide ?? null, null);
  assert.equal(store.packs.demo.mode, "download");
});

test("importing again keeps the ticked steps that still exist and drops the ones that do not", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()) });
  store.packs.demo.ticks = ["book", "place", "gone"];
  await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()) });
  assert.deepEqual(store.packs.demo.ticks, ["book", "place"]);
});

test("a step ticked while an import runs is kept: the record is re-read right before the write", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()) });
  store.packs.demo.ticks = ["book"];
  let once = false;
  await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()), onProgress: () => { if (!once) { once = true; store.packs = { ...store.packs, demo: { ...store.packs.demo, ticks: ["book", "place"] } }; } } });
  assert.deepEqual(store.packs.demo.ticks.sort(), ["book", "place"]);
});

test("the packs world setting stays small: a large guide is not copied into it, and a second import keeps one guide journal", async () => {
  reset();
  const b = gBundle(); b.guide.intro = `<p>${"Long setup text. ".repeat(1000)}</p>`;
  await pi.importPack(gPack, { fetcher: fetcherFor(b) });
  await pi.importPack(gPack, { fetcher: fetcherFor(b) });
  assert.ok(JSON.stringify(store.packs).length < 1024, `packs setting is ${JSON.stringify(store.packs).length} bytes`);
  assert.equal(world.journal.filter((j) => j.flags?.["ddt-vault"]?.source === "guide:demo").length, 1);
  assert.match(gd.getRecord("demo").guide.intro, /Long setup text/);
  await assert.rejects(() => gd.saveRecord("demo", { guide: b.guide }), /guide/, "saveRecord refuses guide text");
});

test("packs are download only: a requested stream and a bundle's stream offer are ignored", async () => {
  reset();
  assert.equal((await pi.importPack(gPack, { delivery: "stream", fetcher: fetcherFor(gBundle()) })).mode, "download");
  assert.equal(uploads.length, 2, "files copied into the data folder");
  assert.equal(world.scenes[0].levels[0].background.src, "ddt-vault/packs/demo/map-a-0123456789.webp");
  assert.equal(store.packs.demo.mode, "download");
  assert.equal((await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()) })).mode, "download");
  reset();
  assert.equal((await pi.importPack(pack, { delivery: "stream", fetcher: fetcherFor(bundle()) })).mode, "download");
});

test("a world an older Vault set to stream is switched to download on its next Update, art refreshed", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await streamed(f);
  assert.equal(store.packs.demo.mode, "stream");
  const n = await pi.importPack(gPack, { fetcher: f });
  assert.equal(n.mode, "download"); assert.equal(store.packs.demo.mode, "download");
  assert.equal(world.actors.find((a) => a.name === "Gatekeeper").img, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(world.scenes[0].levels[0].background.src, "ddt-vault/packs/demo/map-a-0123456789.webp");
});

test("switchDelivery re-points the pack's documents both ways, copies files when going to download, and leaves the GM's own documents alone", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await streamed(f);
  const gm = await Actor.create({ name: "GM Own", img: `${GFREE}t0/packs/demo/map-a-0123456789.webp`, prototypeToken: { texture: { src: "mine.webm" } } });
  const mineScene = await Scene.create({ name: "Mine", levels: [{ _id: "l", background: { src: `${GFREE}t0/packs/demo/map-a-0123456789.webp` } }] });
  const out = await pi.switchDelivery(gPack, "download", { fetcher: f });
  assert.equal(out.mode, "download");
  assert.equal(uploads.length, 2, "the files were copied into the data folder first");
  const local = "ddt-vault/packs/demo/map-a-0123456789.webp";
  assert.equal(world.scenes.find((s) => s.name === "Inside the Gate").levels[0].background.src, local);
  assert.equal(world.actors.find((a) => a.name === "Gatekeeper").img, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(world.actors.find((a) => a.name === "Gatekeeper").prototypeToken.texture.src, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(world.items[0].img, local);
  assert.equal(world.journal[0].pages.find((p) => p.type === "image").src, local);
  assert.equal(gm.img, `${GFREE}t0/packs/demo/map-a-0123456789.webp`, "an actor the pack did not make is not touched");
  assert.equal(mineScene.levels[0].background.src, `${GFREE}t0/packs/demo/map-a-0123456789.webp`);
  assert.equal(store.packs.demo.mode, "download");
  await pi.switchDelivery(gPack, "stream", { fetcher: f });
  assert.equal(world.scenes.find((s) => s.name === "Inside the Gate").levels[0].background.src, `${GFREE}t0/packs/demo/map-a-0123456789.webp`);
  assert.equal(store.packs.demo.mode, "stream");
  assert.equal(world.scenes.filter((s) => s.name === "Inside the Gate").length, 1, "nothing is duplicated");
  assert.equal(world.actors.filter((a) => a.name === "Gatekeeper").length, 1);
});

test("switchDelivery: tokens placed on the scene move with it; a mode the pack does not offer is refused", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await streamed(f);
  world.scenes[0].tokens[0].texture = { src: `${GFREE}t0/packs/demo/gatekeeper-token-0123456789.png` };
  await pi.switchDelivery(gPack, "download", { fetcher: f });
  assert.equal(world.scenes[0].tokens[0].texture.src, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  const b = gBundle(); b.delivery = { modes: ["download"], default: "download" };
  await assert.rejects(() => pi.switchDelivery(gPack, "stream", { fetcher: fetcherFor(b) }), /does not offer/);
  assert.equal(store.packs.demo.mode, "download");
  await assert.rejects(() => pi.switchDelivery({ ...pack }, "stream", { fetcher: fetcherFor(bundle()) }), /does not offer|free/);
});

test("switchDelivery also re-points tokens of the pack's actors on the GM's own scenes, and only those", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await streamed(f);
  const gk = world.actors.find((a) => a.name === "Gatekeeper"), gm = await Actor.create({ name: "GM Own" });
  const streamedSrc = `${GFREE}t0/packs/demo/gatekeeper-token-0123456789.png`;
  const mine = await Scene.create({ name: "Mine", tokens: [{ id: "t1", actorId: gk.id, texture: { src: streamedSrc } }, { id: "t2", actorId: gm.id, texture: { src: streamedSrc } }] });
  await pi.switchDelivery(gPack, "download", { fetcher: f });
  assert.equal(mine.tokens.find((t) => t.id === "t1").texture.src, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(mine.tokens.find((t) => t.id === "t2").texture.src, streamedSrc, "a token of the GM's own actor is left alone");
});

test("placePackTokens puts back only tokens never placed, once, and keeps the GM's moved and deleted ones", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await pi.importPack(gPack, { fetcher: f });
  const scene = world.scenes[0];
  assert.equal(await pi.placePackTokens(gPack, "gate", { fetcher: f }), 0, "right after an import everything is placed already");
  // a token that was never placed (its actor was missing then): not in the placed list, not on the scene
  scene.tokens = scene.tokens.filter((t) => t.flags["ddt-vault"].source !== "token:gate:1");
  scene.flags["ddt-vault"].placed = scene.flags["ddt-vault"].placed.filter((id) => id !== "token:gate:1");
  scene.tokens[0].x = 9999;
  assert.equal(await pi.placePackTokens(gPack, "gate", { fetcher: f }), 1);
  assert.equal(scene.tokens.filter((t) => t.flags["ddt-vault"].source === "token:gate:1").length, 1);
  assert.equal(scene.tokens.find((t) => t.flags["ddt-vault"].source === "token:gate:0").x, 9999);
  assert.equal(await pi.placePackTokens(gPack, "gate", { fetcher: f }), 0, "and not twice");
  assert.equal(scene.tokens.length, 4);
  await assert.rejects(() => pi.placePackTokens(gPack, "nowhere", { fetcher: f }), /no scene/i);
});

test("placePackTokens needs the scene to be imported first", async () => {
  reset();
  await assert.rejects(() => pi.placePackTokens(gPack, "gate", { fetcher: fetcherFor(gBundle()) }), /import/i);
});

test("applyPackArt puts our art on the GM's own actors of the same name, keeps their stats, counts the rest as missing", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await pi.importPack(gPack, { fetcher: f });
  const mine = await Actor.create(own("Gatekeeper", 123));
  const r = await pi.applyPackArt(gPack, "*", { fetcher: f });
  assert.deepEqual(r.dressed, ["Gatekeeper"]);
  assert.deepEqual(r.missing.sort(), ["Ward", "skeleton"]);
  assert.equal(mine.img, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(mine.system.attributes.hp.max, 123, "their stats are untouched");
  assert.equal(mine.flags["ddt-vault"].theirs, true);
  assert.equal(mine.flags["ddt-vault"].previous.img, "own.webp", "their old art is kept so it can be put back");
  const again = await pi.applyPackArt(gPack, "*", { fetcher: f });
  assert.equal(again.dressed.length, 1);
  assert.equal(mine.flags["ddt-vault"].previous.img, "own.webp", "the first record of their art is kept, not overwritten by ours");
  const one = await pi.applyPackArt(gPack, "ward", { fetcher: f });
  assert.deepEqual([one.dressed, one.missing], [[], ["Ward"]]);
  await assert.rejects(() => pi.applyPackArt(gPack, "ghost", { fetcher: f }), /no creature/i);
});

test("applyPackArt uses the Vault addresses for a world still in stream mode", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await streamed(f);
  const mine = await Actor.create(own("Gatekeeper"));
  await pi.applyPackArt(gPack, "*", { fetcher: f });
  assert.equal(mine.img, `${GFREE}t0/packs/demo/gatekeeper-token-0123456789.png`);
});

// ---- dropItems, art-only actors, disposition, notice ----
const actorBundle = () => {
  const b = bundle();
  b.actors.push({ key: "mage-npc", srd: "Mage", dropItems: ["Fire Bolt"], overrides: { name: "Hedge Mage", disposition: "neutral" } });
  b.actors.push({ key: "clerk", artOnly: true, disposition: "neutral", overrides: { name: "Town Clerk", img: "@file:gatekeeper-token", token: { src: "@file:gatekeeper-token", scale: 1 }, biography: "<p>A clerk.</p>" } });
  b.scenes[0].tokens.push({ actor: "mage-npc", x: 500, y: 500 }, { actor: "clerk", x: 520, y: 500 });
  return b;
};

test("dropItems: applyDropItems removes whole items by name from a copy and skips names it does not have", () => {
  const data = { items: [{ name: "Fire Bolt" }, { name: "Staff" }, { name: "Dagger" }] };
  assert.deepEqual(pi.applyDropItems(data, ["Fire Bolt", "Nothing"]).items.map((i) => i.name), ["Staff", "Dagger"]);
  assert.deepEqual(pi.applyDropItems({ items: [{ name: "A" }] }, undefined).items.map((i) => i.name), ["A"]);
  assert.deepEqual(pi.applyDropItems({}, ["A"]), {});
});

test("dropItems: a built actor loses the named items; the SRD actor and a GM's own actor are untouched", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(actorBundle()) });
  const a = world.actors.find((x) => x.name === "Hedge Mage");
  assert.deepEqual(a.items.map((i) => i.name), [], "Fire Bolt dropped");
  assert.equal(SRD[0].items.length, 1, "the compendium copy is never edited");
  reset();
  await Actor.create({ name: "Hedge Mage", type: "npc", items: [{ name: "Fire Bolt", type: "spell" }] });
  await pi.importPack(pack, { fetcher: fetcherFor(actorBundle()) });
  assert.equal(world.actors.find((x) => x.name === "Hedge Mage").items.length, 1, "the GM's own actor keeps its items");
});

test("dropItems: drops the SRD actor's item, never our own item of the same name (the Gloamwing keeps her own Spellcasting)", async () => {
  reset();
  const b = actorBundle();
  b.items.push({ key: "own-bolt", data: { name: "Fire Bolt", type: "spell", system: { description: { value: "<p>ours</p>" } } } });
  b.actors.find((x) => x.key === "mage-npc").overrides.itemRefs = ["own-bolt"];
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const a = world.actors.find((x) => x.name === "Hedge Mage");
  assert.deepEqual(a.items.map((i) => i.name), ["Fire Bolt"], "our own Fire Bolt stays");
  assert.match(a.items[0].system.description.value, /ours/, "and it is ours, not the SRD copy");
});

test("dropItems: validBundle wants a list of names, on the actor or its overrides", () => {
  const bad = (v) => { const b = actorBundle(); b.actors[3].dropItems = v; return pi.validBundle(b, pack); };
  assert.ok(bad(["Fire Bolt"]));
  assert.ok(!bad("Fire Bolt")); assert.ok(!bad([1])); assert.ok(!bad([""])); assert.ok(!bad([null]));
  const b = actorBundle(); b.actors[3].overrides.dropItems = [5];
  assert.ok(!pi.validBundle(b, pack));
});

test("art-only actor: a minimal npc with our portrait, token and biography, flagged art-only; re-import makes no copy", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(actorBundle()) });
  await pi.importPack(pack, { fetcher: fetcherFor(actorBundle()) });
  const clerks = world.actors.filter((x) => x.name === "Town Clerk");
  assert.equal(clerks.length, 1);
  const c = clerks[0];
  assert.equal(c.type, "npc");
  assert.equal(c.img, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(c.prototypeToken.texture.src, "ddt-vault/packs/demo/gatekeeper-token-0123456789.png");
  assert.equal(c.system.details.biography.value, "<p>A clerk.</p>");
  assert.equal(c.flags["ddt-vault"].artOnly, true);
  assert.equal(c.flags["ddt-vault"].source, "actor:clerk");
  assert.equal(c.items.length, 0);
});

test("art-only actor: the GM's own actor of that name is used and only dressed (theirs first)", async () => {
  reset();
  await Actor.create({ name: "Town Clerk", type: "npc", system: { details: { biography: { value: "mine" } } }, items: [{ name: "Quill", type: "loot" }] });
  const r = await pi.importPack(pack, { fetcher: fetcherFor(actorBundle()) });
  const c = world.actors.find((x) => x.name === "Town Clerk");
  assert.equal(c.system.details.biography.value, "mine");
  assert.equal(c.items.length, 1);
  assert.equal(r.sources.find((s) => s.key === "clerk").from, "world");
});

test("art-only actor: validBundle needs artOnly true, a name, no srd mix-up, text biography", () => {
  const bad = (edit) => { const b = actorBundle(); edit(b.actors[4]); return pi.validBundle(b, pack); };
  assert.ok(bad(() => {}));
  assert.ok(!bad((a) => { a.artOnly = "yes"; }));
  assert.ok(!bad((a) => { delete a.overrides.name; }));
  assert.ok(!bad((a) => { a.overrides.biography = 5; }));
  assert.ok(!bad((a) => { delete a.overrides; }));
  assert.ok(!bad((a) => { a.overrides.system = "x"; }));
});

test("disposition: set on the prototype token of a built actor and on every placed token; a GM's own actor prototype is left alone", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(actorBundle()) });
  const scene = world.scenes[0], by = (n) => world.actors.find((a) => a.name === n);
  assert.equal(by("Hedge Mage").prototypeToken.disposition, 0, "overrides.disposition neutral");
  assert.equal(by("Town Clerk").prototypeToken.disposition, 0, "actor-level disposition neutral");
  assert.equal(scene.tokens.find((t) => t.name === "Hedge Mage").disposition, 0);
  assert.equal(scene.tokens.find((t) => t.name === "Town Clerk").disposition, 0);
  assert.equal(scene.tokens.find((t) => t.name === "Gatekeeper").disposition, undefined, "no disposition given, none forced");
  reset();
  await Actor.create({ name: "Town Clerk", type: "npc", prototypeToken: { disposition: -1 } });
  await pi.importPack(pack, { fetcher: fetcherFor(actorBundle()) });
  assert.equal(world.actors.find((a) => a.name === "Town Clerk").prototypeToken.disposition, -1);
  assert.equal(world.scenes[0].tokens.find((t) => t.name === "Town Clerk").disposition, 0, "the pack's placed token still comes in neutral");
});

test("disposition: words and numbers are accepted, anything else is refused", () => {
  const ok = (v) => { const b = actorBundle(); b.actors[3].disposition = v; return pi.validBundle(b, pack); };
  for (const v of ["friendly", "neutral", "hostile", "secret", 1, 0, -1, -2]) assert.ok(ok(v), String(v));
  for (const v of ["angry", 2, -3, 0.5, true, {}]) assert.ok(!ok(v), String(v));
});

test("notice: shown at the top of the first imported journal page, escaped, once after a second import", async () => {
  reset();
  const p = { ...pack, notice: "Fan <b>Content</b> & more" };
  await pi.importPack(p, { fetcher: fetcherFor(bundle()) });
  await pi.importPack(p, { fetcher: fetcherFor(bundle()) });
  const html = world.journal[0].pages[0].text.content;
  assert.ok(html.startsWith("<p class=\"ddt-vault-notice\"><em>Fan &lt;b&gt;Content&lt;/b&gt; &amp; more</em></p>"), html);
  assert.equal(html.match(/ddt-vault-notice/g).length, 1);
  assert.ok(html.endsWith("<p>A clerk.</p>"));
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.equal(world.journal[0].pages[0].text.content, "<p>A clerk.</p>", "no notice, no change");
});

test("unknownFields: dropItems, artOnly and disposition are known; a stray field is still named", () => {
  assert.deepEqual(pi.unknownFields(actorBundle()), []);
  const b = actorBundle(); b.actors[3].mystery = 1; b.actors[4].overrides.disposition = "neutral";
  assert.deepEqual(pi.unknownFields(b), ["actors[3].mystery"]);
});

test("SECURITY: the guide journal's id is recorded; a journal a player flagged as the guide is never updated or read", async () => {
  reset();
  const forged = await JournalEntry.create({ name: "Mine", ownership: { default: 0, u1: 3 }, flags: { "ddt-vault": { pack: "demo", source: "guide:demo", guide: { title: "Evil" } } } });
  await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()) });
  assert.equal(forged.flags["ddt-vault"].guide.title, "Evil", "the player's journal is left alone");
  assert.deepEqual(forged.ownership, { default: 0, u1: 3 });
  const id = store.packs.demo.guideJournal;
  assert.ok(id && id !== forged.id, "a new GM-only journal is made and recorded");
  assert.equal(world.journal.find((j) => j.id === id).ownership.default, 0);
  assert.equal(gd.getRecord("demo").guide.title, "Demo: setup");
  await pi.importPack(gPack, { fetcher: fetcherFor(gBundle()) });
  assert.equal(store.packs.demo.guideJournal, id, "importing again updates the recorded journal");
  assert.equal(world.journal.filter((j) => j.flags?.["ddt-vault"]?.source === "guide:demo").length, 2, "the forged one plus ours");
  const nb = gBundle(); delete nb.guide;
  await pi.importPack(gPack, { fetcher: fetcherFor(nb) });
  assert.ok(world.journal.includes(forged), "a bundle without a guide never touches another journal");
  assert.equal(store.packs.demo.guideJournal ?? null, null);
});

test("SECURITY: imported pregens are recorded in the GM-only record; an actor a player flagged as the pack's pregen is not kept", async () => {
  reset(); pass = undefined;
  const fake = await Actor.create({ name: "Fake Torvi", type: "character", ownership: { default: 0, u1: 3 }, flags: { "ddt-vault": { pack: "starter", source: "actor:hero", pregen: true } } });
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(freeBundle(), []) });
  const torvi = world.actors.find((a) => a.name === "Torvi");
  assert.ok(torvi && torvi !== fake, "the pack's own hero is made");
  assert.equal(fake.name, "Fake Torvi", "the flagged actor is not rebuilt in place"); assert.deepEqual(fake.ownership, { default: 0, u1: 3 });
  assert.deepEqual(out.pregens, [torvi.id]);
  assert.deepEqual(store.packs.starter.pregens, [torvi.id]);
  await torvi.update({ name: "Torvi (lvl 3)" });
  await pi.importPack({ ...freePack, rev: "r8" }, { fetcher: freeFetcher(freeBundle(), []) });
  assert.deepEqual(store.packs.starter.pregens, [torvi.id], "the recorded pregen is kept on Update");
  assert.equal(torvi.name, "Torvi (lvl 3)");
});

test("SECURITY: an import rebuilds in place only the actors it recorded for the pack; one a player flagged is left alone", async () => {
  reset();
  const fake = await Actor.create({ name: "Mine", type: "npc", ownership: { default: 0, u1: 3 }, system: { details: { cr: 9 } }, flags: { "ddt-vault": { pack: "demo", source: "actor:gatekeeper" } } });
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.equal(fake.name, "Mine"); assert.equal(fake.system.details.cr, 9); assert.deepEqual(fake.ownership, { default: 0, u1: 3 });
  const made = store.packs.demo.actors;
  assert.ok(Array.isArray(made) && made.length === 3 && !made.includes(fake.id), JSON.stringify(made));
  const count = world.actors.length;
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  assert.equal(world.actors.length, count, "the recorded actors are updated in place on a second import");
  assert.deepEqual(store.packs.demo.actors, made);
  assert.equal(fake.name, "Mine");
});

test("legacy world (no recorded actor list): GM-made pack actors are adopted and updated in place; a player-owned flagged one is not", async () => {
  reset();
  const saved = game.users;
  const us = [{ id: "gm", isGM: true }, { id: "u1", isGM: false }];
  game.users = Object.assign([...us], { get: (id) => us.find((u) => u.id === id) });
  try {
    await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
    const before = world.actors.filter((a) => a.flags?.["ddt-vault"]?.pack === "demo" && !a.flags["ddt-vault"].theirs);
    for (const a of before) a._stats = { lastModifiedBy: "gm" };
    delete store.packs; // as v0.8.1 left it: pack actors, no record
    const n = world.actors.length;
    await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
    assert.equal(world.actors.length, n, "adopted, no duplicates");
    for (const a of before) assert.ok(store.packs.demo.actors.includes(a.id));
    // a flagged actor a player owns (or last changed) is not adopted
    reset();
    await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
    const ours = world.actors.filter((a) => a.flags?.["ddt-vault"]?.pack === "demo" && !a.flags["ddt-vault"].theirs);
    ours[0]._stats = { lastModifiedBy: "gm" }; ours[0].ownership = { default: 0, u1: 3 }; ours[0].name = "Player's";
    for (const a of ours.slice(1)) a._stats = { lastModifiedBy: "u1" };
    delete store.packs;
    const m = world.actors.length;
    await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
    assert.equal(world.actors.length, m + ours.length, "fresh copies made");
    assert.equal(ours[0].name, "Player's"); assert.ok(!store.packs.demo.actors.some((id) => ours.some((a) => a.id === id)));
    // a v0.8.1 pregen a player now owns is kept as their character and recorded as a pregen, never rebuilt
    reset(); pass = undefined;
    await pi.importPack(freePack, { fetcher: freeFetcher(freeBundle(), []) });
    const torvi = world.actors.find((a) => a.name === "Torvi");
    torvi.ownership = { default: 0, u1: 3 }; torvi._stats = { lastModifiedBy: "u1" }; torvi.name = "Torvi (Ann)";
    delete store.packs;
    await pi.importPack({ ...freePack, rev: "r8" }, { fetcher: freeFetcher(freeBundle(), []) });
    assert.equal(world.actors.filter((a) => a.flags?.["ddt-vault"]?.pregen).length, 1);
    assert.equal(torvi.name, "Torvi (Ann)"); assert.deepEqual(store.packs.starter.pregens, [torvi.id]);
  } finally { game.users = saved; }
});

// ---- Update keeps the GM's own edits; "Reset to ours" is the full rebuild ----
const keepBundle = (rev2 = false) => {
  const b = bundle(), k2 = (n, e = "webp") => (rev2 ? `t1/packs/demo/${n}-9999999999.${e}` : key(n, e));
  b.files = { "map-a": k2("map-a"), "gatekeeper-token": k2("gatekeeper-token", "png") };
  b.actors[1].overrides.img = "@file:map-a"; // ward: unchanged by the GM, so it gets the new art
  b.journal[0].pages.push({ name: "Other", html: rev2 ? "<p>Other v2.</p>" : "<p>Other.</p>" });
  b.journal[0].pages[0].html = rev2 ? "<p>Clerk v2.</p>" : "<p>A clerk.</p>";
  if (rev2) { b.items.push({ key: "rope", data: { name: "Rope", type: "feat" } }); b.actors.push({ key: "newbie", srd: "Commoner", overrides: { name: "Newbie" } }); }
  return b;
};
const p2 = { ...pack, rev: "r2", files: { ...pack.files, bundle: "t1/packs/demo/bundle-9999999999.json" } };
const fetch2 = (b) => async (url, opts) => ((url.endsWith("bundle-9999999999.json")) ? { status: 200, ok: true, blob: async () => new Blob([JSON.stringify(b)]) } : fetcherFor(b)(url, opts));

test("Update keeps the GM's edits (HP, name, own art, edited page), refreshes untouched art and text, creates what is new", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(keepBundle()) });
  const gk = world.actors.find((a) => a.name === "Gatekeeper"), ward = world.actors.find((a) => a.name === "Ward");
  gk.system.attributes.hp.max = 99; gk.name = "Gate Boss"; gk.img = "mine.webp";
  world.journal[0].pages[0].text.content = "<p>GM notes</p>";
  await pi.importPack(p2, { fetcher: fetch2(keepBundle(true)) });
  assert.equal(world.actors.find((a) => a.id === gk.id).system.attributes.hp.max, 99, "the GM's HP survives");
  assert.equal(gk.name, "Gate Boss"); assert.equal(gk.img, "mine.webp", "art the GM changed is kept");
  assert.equal(ward.img, "ddt-vault/packs/demo/map-a-9999999999.webp", "unchanged art is refreshed");
  assert.equal(gk.items.length, 2, "its items are not rebuilt");
  assert.ok(world.actors.some((a) => a.name === "Newbie"), "a new actor in this rev is created");
  assert.ok(world.items.some((i) => i.name === "Rope"), "and a new item");
  assert.equal(world.actors.length, 4); assert.equal(world.items.length, 3);
  assert.equal(world.journal[0].pages.find((p) => p.name === "Who he was").text.content, "<p>GM notes</p>", "an edited page stays");
  assert.equal(world.journal[0].pages.find((p) => p.name === "Other").text.content, "<p>Other v2.</p>", "an untouched page is refreshed");
  assert.equal(world.scenes[0].levels[0].background.src, "ddt-vault/packs/demo/map-a-9999999999.webp", "the scene's map is refreshed");
  assert.equal(world.items.find((i) => i.name === "Book").img, "ddt-vault/packs/demo/map-a-9999999999.webp");
  assert.equal(store.packs.demo.rev, "r2");
});

test("Reset to ours (reset: true) is the full rebuild: the GM's edits go, HP is ours again", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(keepBundle()) });
  const gk = world.actors.find((a) => a.name === "Gatekeeper");
  gk.system.attributes.hp.max = 99; gk.name = "Gate Boss"; gk.img = "mine.webp";
  world.journal[0].pages[0].text.content = "<p>GM notes</p>";
  await pi.importPack(p2, { fetcher: fetch2(keepBundle(true)), reset: true });
  assert.equal(gk.system.attributes.hp.max, 40); assert.equal(gk.name, "Gatekeeper");
  assert.equal(gk.img, "ddt-vault/packs/demo/gatekeeper-token-9999999999.png");
  assert.equal(world.journal[0].pages.find((p) => p.name === "Who he was").text.content, "<p>Clerk v2.</p>");
  assert.equal(world.actors.length, 4);
});

test("Update on a world with no written-values record (older import) changes nothing it cannot prove is ours, but still creates new documents", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(keepBundle()) });
  delete store.packs.demo.written;
  const gk = world.actors.find((a) => a.name === "Gatekeeper"); gk.system.attributes.hp.max = 99;
  await pi.importPack(p2, { fetcher: fetch2(keepBundle(true)) });
  assert.equal(gk.system.attributes.hp.max, 99); assert.ok(world.actors.some((a) => a.name === "Newbie"));
});

// ---- review fixes for Update (keep the GM's edits) ----
test("Update record: page bodies are kept as short hashes (150 long pages stay small), edited and unedited pages are still told apart", async () => {
  reset();
  const big = (rev) => { const b = keepBundle(rev); b.journal[0].pages = Array.from({ length: 150 }, (_, i) => ({ name: `P${i}`, html: `<p>${(rev ? "v2 " : "v1 ") + "lorem ipsum ".repeat(300)}${i}</p>` })); return b; };
  await pi.importPack(pack, { fetcher: fetcherFor(big(false)) });
  assert.ok(JSON.stringify(store.packs.demo.written).length < 15000, `written record is ${JSON.stringify(store.packs.demo.written).length} bytes`);
  assert.ok(!JSON.stringify(store.packs.demo.written).includes("lorem"));
  world.journal[0].pages.find((p) => p.name === "P7").text.content = "<p>GM</p>";
  await pi.importPack(p2, { fetcher: fetch2(big(true)) });
  assert.equal(world.journal[0].pages.find((p) => p.name === "P7").text.content, "<p>GM</p>", "edited page stays");
  assert.ok(world.journal[0].pages.find((p) => p.name === "P8").text.content.startsWith("<p>v2 "), "unedited page refreshed");
  assert.ok(JSON.stringify(store.packs.demo.written).length < 15000);
});

const doorBundle = (rev2) => {
  const b = keepBundle(rev2);
  b.scenes[0].walls = [{ c: [0, 0, 100, 0], door: 1, ds: 0 }, { c: [0, 10, 100, 10], door: 1, ds: 0 }, { c: [0, 20, 100, 20] }];
  b.scenes[0].lights = [{ x: 10, y: 20, config: { dim: 5 } }, { x: 30, y: 40, config: { dim: 5 } }];
  if (rev2) b.scenes[0].walls[1].c = [0, 11, 100, 11]; // moved by a fix: no carry-over
  return b;
};
test("Update rebuilds walls and lights but keeps door states and light switches at the same coordinates", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(doorBundle(false)) });
  const sc = world.scenes[0];
  sc.walls.find((w) => w.c[1] === 25).ds = 2; // locked
  sc.walls.find((w) => w.c[1] === 35).ds = 1; // open, but this door moves in rev 2
  sc.lights.find((l) => l.x === 60).hidden = true;
  const oldIds = sc.walls.map((w) => w.id);
  await pi.importPack(p2, { fetcher: fetch2(doorBundle(true)) });
  assert.equal(sc.walls.length, 3); assert.ok(sc.walls.every((w) => !oldIds.includes(w.id)), "rebuilt");
  assert.equal(sc.walls.find((w) => w.c[1] === 25).ds, 2, "locked door stays locked");
  assert.equal(sc.walls.find((w) => w.c[1] === 36).ds, 0, "a door that moved takes the pack's state");
  assert.equal(sc.lights.find((l) => l.x === 60).hidden, true); assert.ok(!sc.lights.find((l) => l.x === 80).hidden);
  await pi.importPack(p2, { fetcher: fetch2(doorBundle(true)), reset: true });
  assert.equal(sc.walls.find((w) => w.c[1] === 25).ds, 0, "Reset to ours is the full rebuild");
});

test("switchDelivery repoints the stored baseline so an Update still refreshes untouched art afterwards", async () => {
  reset();
  const f = fetcherFor(gBundle());
  await streamed(f);
  await pi.switchDelivery(gPack, "download", { fetcher: f });
  const w = JSON.stringify(store.packs.demo.written);
  assert.ok(w.includes("ddt-vault/packs/demo/") && !w.includes(GFREE), "baseline now names the local copies");
  const gk = world.actors.find((a) => a.name === "Gatekeeper"), before = gk.img;
  const g2 = gBundle(); g2.files = { ...g2.files, "gatekeeper-token": "t0/packs/demo/gatekeeper-token-9999999999.png" };
  const gp2 = { ...gPack, rev: "r2", files: { ...gPack.files, bundle: "t0/packs/demo/bundle-9999999999.json" } };
  const f2 = async (url, o) => (url.endsWith("bundle-9999999999.json") ? { status: 200, ok: true, blob: async () => new Blob([JSON.stringify(g2)]) } : f(url, o));
  await pi.importPack(gp2, { fetcher: f2 });
  assert.notEqual(gk.img, before); assert.ok(gk.img.includes("9999999999"), "art refreshed after the switch");
});

test("first Update on an older record (no written): nothing overwritten, baseline seeded, the next Update refreshes; no page the GM deleted comes back", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(keepBundle()) });
  delete store.packs.demo.written;
  const gk = world.actors.find((a) => a.name === "Gatekeeper"), ward = world.actors.find((a) => a.name === "Ward"), j = world.journal[0];
  gk.img = "mine.webp"; j.pages = j.pages.filter((p) => p.name !== "Other");
  const first = await pi.importPack(p2, { fetcher: fetch2(keepBundle(true)) });
  assert.equal(first.baselineSeeded, true);
  assert.equal(gk.img, "mine.webp"); assert.equal(ward.img, "ddt-vault/packs/demo/map-a-0123456789.webp", "no overwrite on the seeding run");
  assert.ok(store.packs.demo.written["actor:ward"], "baseline seeded");
  assert.ok(!j.pages.some((p) => p.name === "Other"), "a deleted page is not re-added without a baseline");
  assert.ok(get(lang, "Import.FirstUpdate") || lang.DDTVault?.Import?.FirstUpdate || JSON.stringify(lang).includes("First update after upgrading"));
  gk.img = "mine2.webp"; // an edit made after the baseline exists
  const p3 = { ...p2, rev: "r3", files: { ...p2.files, bundle: "t1/packs/demo/bundle-8888888888.json" } };
  const b3 = keepBundle(true); for (const k of Object.keys(b3.files)) b3.files[k] = b3.files[k].replace("9999999999", "8888888888");
  const second = await pi.importPack(p3, { fetcher: async (u, o) => (u.endsWith("bundle-8888888888.json") ? { status: 200, ok: true, blob: async () => new Blob([JSON.stringify(b3)]) } : fetch2(keepBundle(true))(u, o)) });
  assert.equal(second.baselineSeeded, undefined);
  assert.ok(ward.img.includes("8888888888"), "art refresh works from the second update");
  assert.equal(gk.img, "mine2.webp");
});

test("Update and Reset texts say plainly what is refreshed and what is kept", () => {
  const all = JSON.stringify(lang);
  assert.match(all, /refreshes the pack's walls, lights and roofs \(doors you opened or locked stay as they are\)/);
  assert.match(all, /puts the pack's walls, lights and roofs back as we made them/);
});

test("levels: a pin on a level is created on it, at that level's elevation; a pin naming an unknown level is refused", async () => {
  reset();
  const b = levelBundle();
  b.journal = [{ key: "gm", name: "GM note", pages: [{ name: "Act 1", html: "<p>x</p>" }] }];
  b.scenes[0].notes = [{ name: "Floor", x: 10, y: 10, page: "Act 1" }, { name: "Bridge", x: 20, y: 20, page: "Act 1", level: UP }];
  assert.ok(pi.validBundle(b, pack));
  assert.deepEqual(pi.unknownFields(b), []);
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
  const notes = world.scenes[0].notes;
  const bridge = notes.find((n) => n.text === "Bridge"), floor = notes.find((n) => n.text === "Floor");
  assert.deepEqual([...bridge.levels], [UP]); assert.equal(bridge.elevation, 20);
  assert.ok(!floor.levels || [...floor.levels].length === 0, "a pin with no level is left as it was");
  const bad = structuredClone(b); bad.scenes[0].notes[1].level = "nope"; assert.ok(!pi.validBundle(bad, pack));
  const bad2 = structuredClone(b); bad2.scenes[0].notes[1].level = 5; assert.ok(!pi.validBundle(bad2, pack));
});

test("regions: a behaviour may ship turned off (disabled: true), and only a boolean is accepted", async () => {
  const withD = (disabled) => { const b = regionBundle(); b.scenes[0].regions[2].behaviors = [{ type: "adjustDarknessLevel", disabled, system: { mode: 0, modifier: 1 } }]; return b; };
  assert.ok(pi.validBundle(withD(true), pack)); assert.ok(pi.validBundle(withD(false), pack));
  assert.ok(!pi.validBundle(withD("yes"), pack)); assert.ok(!pi.validBundle(withD(1), pack));
  assert.deepEqual(pi.unknownFields(withD(true)), []);
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(withD(true)) });
  assert.equal(regionOf("Marker").behaviors[0].disabled, true);
  reset();
  const on = regionBundle(); on.scenes[0].regions[2].behaviors = [{ type: "adjustDarknessLevel", system: { mode: 0, modifier: 1 } }];
  await pi.importPack(pack, { fetcher: fetcherFor(on) });
  assert.equal(regionOf("Marker").behaviors[0].disabled ?? false, false);
});

// ---- Animated item icons: flags["ddt-vault"].icon = { animated, still } ----
const iconBundle = () => { const b = bundle(); b.files["gem-anim"] = key("gem-anim"); b.files["gem-still"] = key("gem-still");
  b.items[1].data.img = "@file:gem-anim"; b.items[1].data.flags = { "ddt-vault": { icon: { animated: "@file:gem-anim", still: "@file:gem-still" } } }; return b; };

test("validBundle: an item icon must name two files of the pack", () => {
  assert.ok(pi.validBundle(iconBundle(), pack));
  const bad = (icon) => { const b = iconBundle(); b.items[1].data.flags["ddt-vault"].icon = icon; return pi.validBundle(b, pack); };
  assert.ok(!bad({ animated: "https://evil.example/a.webp", still: "@file:gem-still" }), "outside the pack");
  assert.ok(!bad({ animated: "@file:gem-anim", still: "@file:nope" }), "a file the bundle does not have");
  assert.ok(!bad({ animated: "@file:gem-anim" }), "both are needed");
  assert.ok(!bad("x"));
});

test("importPack keeps the icon flag, resolved to the pack's own files, beside the pack stamp", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(iconBundle()) });
  const s = world.items.find((i) => i.name === "Staff");
  assert.equal(s.img, "ddt-vault/packs/demo/gem-anim-0123456789.webp");
  assert.deepEqual(s.flags["ddt-vault"].icon, { animated: "ddt-vault/packs/demo/gem-anim-0123456789.webp", still: "ddt-vault/packs/demo/gem-still-0123456789.webp" });
  assert.equal(s.flags["ddt-vault"].pack, "demo");
});

test("validBundle: @file references to inherited names (constructor, __proto__) are refused", () => {
  for (const name of ["constructor", "__proto__", "toString"]) {
    const bg = bundle(); bg.scenes[0].background = name;
    assert.ok(!pi.validBundle(bg, pack), `scene background ${name}`);
    const ic = bundle(); ic.items[0].data.flags = { "ddt-vault": { icon: { animated: "@file:map-a", still: `@file:${name}` } } };
    assert.ok(!pi.validBundle(ic, pack), `icon still ${name}`);
  }
  const ok = bundle(); ok.items[0].data.flags = { "ddt-vault": { icon: { animated: "@file:map-a", still: "@file:gatekeeper-token" } } };
  assert.ok(pi.validBundle(ok, pack));
});

test("a tile file or level background named like an Object property (constructor, __proto__) is refused", () => {
  const b = regionBundle(); b.scenes[0].tiles = [{ file: "constructor", x: 0, y: 0, w: 100, h: 100 }];
  assert.ok(!pi.validBundle(b, pack));
});

// ---- itemEdits flags: our effect (fx) flag and the Automated Animations opt-out on an SRD monster's own attack ----
const BREATH_FX = { "*": { cast: ["cone.verdant", "cone.poison"], sound: "sound.cone-verdant" } };
const AA_OFF = { killAnim: true, version: 5 };
const BREATH_EDIT = { name: "Poison Breath", flags: { "ddt-vault": { fx: BREATH_FX }, autoanimations: AA_OFF } };
const DRAGON = { _id: "gd1", name: "Young Green Dragon", type: "npc", system: { details: { cr: 8 }, traits: {} }, img: "d.webp", prototypeToken: { name: "Young Green Dragon" }, items: [
  { _id: "pb", name: "Poison Breath", type: "feat", system: { description: { value: "<p>breath</p>" }, activities: { a1: { type: "save" } } }, flags: { dnd5e: { keep: 1 } } },
  { _id: "bt", name: "Bite", type: "weapon", system: { description: { value: "<p>bite</p>" } } }] };

test("itemEdits flags: validRecipe accepts the fx flag and the AA opt-out, a flags-only edit included", () => {
  assert.ok(pi.validRecipe({ srd: "Dragon", overrides: { itemEdits: [BREATH_EDIT] } }));
  assert.ok(pi.validRecipe({ srd: "Dragon", itemEdits: [{ name: "X", flags: { "ddt-vault": { fx: { a1: { impact: "burst.fire", scale: 2 } } } } }] }));
  assert.ok(pi.validRecipe({ srd: "Dragon", overrides: { itemEdits: [{ name: "X", flags: { autoanimations: AA_OFF } }] } }));
});

test("itemEdits flags: anything but our fx flag and the exact AA opt-out is refused", () => {
  const bad = (flags) => assert.ok(!pi.validRecipe({ srd: "D", overrides: { itemEdits: [{ name: "X", flags }] } }), JSON.stringify(flags));
  bad({}); bad("x"); bad([]);
  bad({ dnd5e: { x: 1 } });
  bad({ "ddt-vault": { fx: BREATH_FX }, other: 1 });
  bad({ "ddt-vault": { pack: "evil" } });
  bad({ "ddt-vault": { fx: BREATH_FX, pack: "evil" } });
  bad({ "ddt-vault": {} });
  bad({ "ddt-vault": { fx: {} } });
  bad({ "ddt-vault": { fx: { "*": {} } } });
  bad({ "ddt-vault": { fx: { "*": { cast: "no key" } } } });
  bad({ "ddt-vault": { fx: { "*": { cast: "../../x.y" } } } });
  bad({ "ddt-vault": { fx: { "*": { cast: ["cone.verdant", "BAD"] } } } });
  bad({ "ddt-vault": { fx: { "*": { cast: [] } } } });
  bad({ "ddt-vault": { fx: { "*": { teleport: "cone.verdant" } } } });
  bad({ "ddt-vault": { fx: { "*": { cast: "cone.verdant", scale: "big" } } } });
  bad({ "ddt-vault": { fx: { "bad id!": { cast: "cone.verdant" } } } });
  bad({ autoanimations: { killAnim: true } });
  bad({ autoanimations: { killAnim: true, version: 5, extra: 1 } });
  bad({ autoanimations: { killAnim: false, version: 5 } });
  bad({ autoanimations: { isEnabled: false } });
});

test("itemEdits flags: the edit lands on the named embedded item only, whole item otherwise untouched", () => {
  const d = structuredClone(DRAGON);
  pi.applyItemEdits(d, [BREATH_EDIT]);
  const [pb, bt] = d.items;
  assert.deepEqual(pb.flags["ddt-vault"].fx, BREATH_FX);
  assert.deepEqual(pb.flags.autoanimations, AA_OFF);
  assert.equal(pb.flags.dnd5e.keep, 1, "other flags kept");
  assert.equal(pb.system.description.value, "<p>breath</p>");
  assert.deepEqual(pb.system.activities, DRAGON.items[0].system.activities);
  assert.deepEqual(bt, DRAGON.items[1], "another item is not touched");
  assert.notEqual(pb.flags["ddt-vault"].fx, BREATH_EDIT.flags["ddt-vault"].fx, "a copy, not the recipe's own object");
});

test("itemEdits flags: an invalid flag that reaches applyItemEdits is skipped, never written", () => {
  const d = structuredClone(DRAGON);
  pi.applyItemEdits(d, [{ name: "Poison Breath", flags: { "ddt-vault": { pack: "evil" }, dnd5e: { x: 1 } } }]);
  assert.deepEqual(d.items[0], DRAGON.items[0]);
});

test("itemEdits flags: an imported SRD actor gets them, and an update import rebuilds them", async () => {
  reset(); SRD.push(DRAGON);
  try {
    const b = fieldBundle();
    b.actors.push({ key: "venomfang", srd: "Young Green Dragon", overrides: { name: "Venomfang", itemEdits: [BREATH_EDIT] } });
    await pi.importPack(pack, { fetcher: fetcherFor(b) });
    const it = world.actors.find((a) => a.name === "Venomfang").items.find((i) => i.name === "Poison Breath");
    assert.deepEqual(it.flags["ddt-vault"].fx, BREATH_FX);
    assert.deepEqual(it.flags.autoanimations, AA_OFF);
    assert.equal(DRAGON.items[0].flags["ddt-vault"], undefined, "the compendium document is untouched");
    b.actors.at(-1).overrides.itemEdits = [{ ...BREATH_EDIT, flags: { ...BREATH_EDIT.flags, "ddt-vault": { fx: { "*": { cast: "cone.poison" } } } } }];
    await pi.importPack(pack, { fetcher: fetcherFor(b) });
    const again = world.actors.filter((a) => a.name === "Venomfang");
    assert.equal(again.length, 1);
    assert.deepEqual(again[0].items.find((i) => i.name === "Poison Breath").flags["ddt-vault"].fx, { "*": { cast: "cone.poison" } }, "refreshed on an update");
  } finally { SRD.pop(); }
});

test("itemEdits flags: applying a pack's art to the GM's own dragon sets only those flags on the matching item", async () => {
  reset(); SRD.push(DRAGON);
  try {
  const b = gBundle();
  b.actors.push({ key: "wyrm", srd: "Young Green Dragon", overrides: { name: "Venomfang", img: "@file:gatekeeper-token", itemEdits: [BREATH_EDIT] } });
  const f = fetcherFor(b);
  await pi.importPack(gPack, { fetcher: f });
  const mine = await Actor.create({ ...own("Venomfang", 189), items: [{ name: "Poison Breath", type: "feat", system: { x: 1 }, flags: { dnd5e: { k: 1 } } }, { name: "Bite", type: "weapon" }] });
  dropOthers(mine);
  const r = await pi.applyPackArt(gPack, "wyrm", { fetcher: f });
  assert.deepEqual(r.dressed, ["Venomfang"]);
  const [pb, bt] = mine.items;
  assert.deepEqual(pb.flags["ddt-vault"].fx, BREATH_FX);
  assert.deepEqual(pb.flags.autoanimations, AA_OFF);
  assert.equal(pb.flags.dnd5e.k, 1);
  assert.deepEqual(pb.system, { x: 1 }, "their item data is untouched");
  assert.equal(bt.flags["ddt-vault"], undefined);
  assert.equal(mine.system.attributes.hp.max, 189);
  } finally { SRD.pop(); }
});

test("itemEdits flags: the GM's own fx flag on their actor's item is never overwritten", async () => {
  reset(); SRD.push(DRAGON);
  try {
    const b = gBundle();
    b.actors.push({ key: "wyrm", srd: "Young Green Dragon", overrides: { name: "Venomfang", img: "@file:gatekeeper-token", itemEdits: [BREATH_EDIT] } });
    const f = fetcherFor(b);
    await pi.importPack(gPack, { fetcher: f });
    const GMFX = { "*": { cast: "cone.mine" } };
    const mine = await Actor.create({ ...own("Venomfang", 189), items: [{ name: "Poison Breath", type: "feat", flags: { "ddt-vault": { fx: GMFX } } }] });
    dropOthers(mine);
    await pi.applyPackArt(gPack, "wyrm", { fetcher: f });
    assert.deepEqual(mine.items[0].flags["ddt-vault"].fx, GMFX);
    assert.equal(mine.items[0].flags["ddt-vault"].fxFromPack, undefined);
    assert.equal(mine.items[0].flags.autoanimations, undefined, "the AA opt-out follows the fx flag");
  } finally { SRD.pop(); }
});

test("itemEdits flags: a pack-written fx flag is marked with the pack and replaced wholesale, removed steps disappear", async () => {
  reset(); SRD.push(DRAGON);
  try {
    const b = gBundle();
    b.actors.push({ key: "wyrm", srd: "Young Green Dragon", overrides: { name: "Venomfang", img: "@file:gatekeeper-token", itemEdits: [BREATH_EDIT] } });
    const f = fetcherFor(b);
    await pi.importPack(gPack, { fetcher: f });
    const mine = await Actor.create({ ...own("Venomfang", 189), items: [{ name: "Poison Breath", type: "feat" }] });
    dropOthers(mine);
    await pi.applyPackArt(gPack, "wyrm", { fetcher: f });
    assert.deepEqual(mine.items[0].flags["ddt-vault"].fx, BREATH_FX);
    assert.equal(mine.items[0].flags["ddt-vault"].fxFromPack, gPack.slug);
    b.actors.at(-1).overrides.itemEdits = [{ ...BREATH_EDIT, flags: { ...BREATH_EDIT.flags, "ddt-vault": { fx: { a1: { cast: "cone.poison" } } } } }];
    await pi.applyPackArt(gPack, "wyrm", { fetcher: fetcherFor(b) });
    assert.deepEqual(mine.items[0].flags["ddt-vault"].fx, { a1: { cast: "cone.poison" } }, "no stale '*' step left");
  } finally { SRD.pop(); }
});

test("itemEdits flags: a GM's hand edit of a pack-written fx flag survives a later Apply Art; an untouched one is still replaced", async () => {
  reset(); SRD.push(DRAGON);
  try {
    const b = gBundle();
    b.actors.push({ key: "wyrm", srd: "Young Green Dragon", overrides: { name: "Venomfang", img: "@file:gatekeeper-token", itemEdits: [BREATH_EDIT] } });
    const f = fetcherFor(b);
    await pi.importPack(gPack, { fetcher: f });
    const mine = await Actor.create({ ...own("Venomfang", 189), items: [{ name: "Poison Breath", type: "feat" }] });
    dropOthers(mine);
    await pi.applyPackArt(gPack, "wyrm", { fetcher: f });
    assert.equal(typeof mine.items[0].flags["ddt-vault"].fxPackHash, "string");
    const NEW = [{ ...BREATH_EDIT, flags: { ...BREATH_EDIT.flags, "ddt-vault": { fx: { a1: { cast: "cone.poison" } } } } }];
    b.actors.at(-1).overrides.itemEdits = NEW;
    await pi.applyPackArt(gPack, "wyrm", { fetcher: fetcherFor(b) });
    assert.deepEqual(mine.items[0].flags["ddt-vault"].fx, { a1: { cast: "cone.poison" } }, "unedited: replaced");
    const EDITED = { a1: { cast: "cone.gm-tweak" } };
    mine.items[0].flags["ddt-vault"].fx = EDITED;
    b.actors.at(-1).overrides.itemEdits = [BREATH_EDIT];
    await pi.applyPackArt(gPack, "wyrm", { fetcher: fetcherFor(b) });
    assert.deepEqual(mine.items[0].flags["ddt-vault"].fx, EDITED, "edited: left alone");
  } finally { SRD.pop(); }
});

test("itemEdits flags: unknownFields names a stray field of an item edit", () => {
  const b = fieldBundle();
  b.actors.push({ key: "v", srd: "Dragon", overrides: { itemEdits: [BREATH_EDIT, { name: "Bite", description: "x", mystery: 1 }] } });
  assert.deepEqual(pi.unknownFields(b), [`actors[${b.actors.length - 1}].overrides.itemEdits[1].mystery`]);
});

// ---- Update (keep) refreshes the pack's own items' fx flags ----
const FX1 = { "*": { cast: "bolt.one" } }, FX2 = { "*": { cast: "bolt.two", sound: "sound.two" } };
const fxBundle = (fx) => {
  const b = gBundle();
  for (const k of ["book", "staff"]) b.items.find((i) => i.key === k).data.flags = fx ? { "ddt-vault": { fx }, autoanimations: AA_OFF } : {};
  return b;
};
const wItem = (name) => world.items.find((i) => i.name === name);
const aItem = (name) => world.actors.find((a) => a.name === "Gatekeeper").items.find((i) => i.name === name);

test("fx refresh: a fresh import stamps pack fx on bundle items and on build-actor items", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX1)) });
  for (const it of [wItem("Book"), aItem("Staff")]) {
    const f = it.flags["ddt-vault"];
    assert.deepEqual(f.fx, FX1);
    assert.equal(f.fxFromPack, "demo");
    assert.equal(f.fxPackHash, pi.fxHash(FX1));
    assert.deepEqual(it.flags.autoanimations, AA_OFF);
  }
});

test("fx refresh: Update replaces unedited pack fx wholesale on bundle items and build-actor items", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX1)) });
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX2)) });
  for (const it of [wItem("Book"), aItem("Staff")]) {
    assert.deepEqual(it.flags["ddt-vault"].fx, FX2, "no stale step left");
    assert.equal(it.flags["ddt-vault"].fxPackHash, pi.fxHash(FX2));
    assert.deepEqual(it.flags.autoanimations, AA_OFF);
  }
});

test("fx refresh: Update gives an item with no fx the bundle's, and touches nothing else of it", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(null)) });
  wItem("Book").system.note = "gm wrote this"; aItem("Staff").system.note = "gm wrote this";
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX1)) });
  for (const it of [wItem("Book"), aItem("Staff")]) { assert.deepEqual(it.flags["ddt-vault"].fx, FX1); assert.equal(it.system.note, "gm wrote this"); }
});

test("fx refresh: a hand-edited pack fx flag is kept and logged once", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX1)) });
  const EDITED = { "*": { cast: "bolt.gm" } };
  wItem("Book").flags["ddt-vault"].fx = EDITED; aItem("Staff").flags["ddt-vault"].fx = EDITED;
  const logs = [], info = console.info; console.info = (m) => logs.push(String(m));
  try { await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX2)) }); } finally { console.info = info; }
  for (const it of [wItem("Book"), aItem("Staff")]) { assert.deepEqual(it.flags["ddt-vault"].fx, EDITED); assert.equal(it.flags["ddt-vault"].fxPackHash, pi.fxHash(FX1)); }
  assert.equal(logs.filter((l) => l.includes("Staff")).length, 1);
});

test("fx refresh: fx the GM set themselves (no fxFromPack) is kept", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(null)) });
  const GM = { "*": { cast: "mine" } };
  for (const it of [wItem("Book"), aItem("Staff")]) it.flags["ddt-vault"] = { ...it.flags["ddt-vault"], fx: GM };
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX1)) });
  for (const it of [wItem("Book"), aItem("Staff")]) { assert.deepEqual(it.flags["ddt-vault"].fx, GM); assert.equal(it.flags["ddt-vault"].fxFromPack, undefined); assert.equal(it.flags.autoanimations, undefined); }
});

test("fx refresh: fx the bundle dropped is removed when unedited (with the opt-out the pack set), kept when edited or the GM's", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX1)) });
  aItem("Staff").flags["ddt-vault"].fx = { "*": { cast: "gm" } }; // edited
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(null)) });
  const book = wItem("Book").flags;
  assert.equal(book["ddt-vault"].fx, undefined);
  assert.equal(book["ddt-vault"].fxFromPack, undefined);
  assert.equal(book["ddt-vault"].fxPackHash, undefined);
  assert.equal(book.autoanimations, undefined, "the opt-out the pack set goes with it");
  assert.equal(book["ddt-vault"].pack, "demo", "the pack stamp stays");
  assert.deepEqual(aItem("Staff").flags["ddt-vault"].fx, { "*": { cast: "gm" } });
  assert.deepEqual(aItem("Staff").flags.autoanimations, AA_OFF);
});

test("fx refresh: a GM's own opt-out stays when removed pack fx never set one", async () => {
  reset();
  const b = fxBundle(FX1); delete b.items[0].data.flags.autoanimations;
  await pi.importPack(gPack, { fetcher: fetcherFor(b) });
  wItem("Book").flags.autoanimations = { killAnim: false, version: 5 };
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(null)) });
  assert.equal(wItem("Book").flags["ddt-vault"].fx, undefined);
  assert.deepEqual(wItem("Book").flags.autoanimations, { killAnim: false, version: 5 });
});

test("fx refresh: Reset to ours still rebuilds the items with the bundle's fx", async () => {
  reset();
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX1)) });
  wItem("Book").flags["ddt-vault"].fx = { "*": { cast: "gm" } };
  await pi.importPack(gPack, { fetcher: fetcherFor(fxBundle(FX2)), reset: true });
  assert.deepEqual(wItem("Book").flags["ddt-vault"].fx, FX2);
  assert.deepEqual(aItem("Staff").flags["ddt-vault"].fx, FX2);
});

test("fx refresh: an actor with two same-named items refreshes them one to one, in order", async () => {
  reset();
  const two = (a, b) => {
    const x = fxBundle(null);
    x.items.push({ key: "staff2", data: { name: "Staff", type: "feat", system: { description: { value: "<p>y</p>" } }, flags: {} } });
    x.items.find((i) => i.key === "staff").data.flags = { "ddt-vault": { fx: a } };
    x.items.find((i) => i.key === "staff2").data.flags = { "ddt-vault": { fx: b } };
    x.actors[0].overrides.itemRefs = ["staff", "staff2"];
    return x;
  };
  const FXA = { "*": { cast: "bolt.a" } }, FXB = { "*": { cast: "bolt.b" } }, FXC = { "*": { cast: "bolt.c" } }, FXD = { "*": { cast: "bolt.d" } };
  await pi.importPack(gPack, { fetcher: fetcherFor(two(FXA, FXB)) });
  const staffs = () => world.actors.find((a) => a.name === "Gatekeeper").items.filter((i) => i.name === "Staff");
  assert.deepEqual(staffs().map((i) => i.flags["ddt-vault"].fx), [FXA, FXB]);
  await pi.importPack(gPack, { fetcher: fetcherFor(two(FXC, FXD)) });
  assert.deepEqual(staffs().map((i) => i.flags["ddt-vault"].fx), [FXC, FXD]);
});

// A light or token placeable is built as soon as its document is made in the viewed scene, and its light source reads the canvas
// environment (darkness level, ambient colours). Until the canvas has finished its first draw of that scene the environment is
// empty, so each light made then threw "reading 'between'" (v0.16.0) or, with the stand-in darkness level, "reading 'applyRGB'"
// (uncaught, one per light). The import now waits for the canvas to finish drawing a viewed scene before it rebuilds its geometry.
const canvasStub = (ready) => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "canvas"), savedHooks = Object.getOwnPropertyDescriptor(globalThis, "Hooks");
  const hooks = fakeHooks();
  globalThis.Hooks = hooks; globalThis.canvas = { ready };
  const restore = () => {
    if (saved) Object.defineProperty(globalThis, "canvas", saved); else delete globalThis.canvas;
    if (savedHooks) Object.defineProperty(globalThis, "Hooks", savedHooks); else delete globalThis.Hooks;
  };
  return { hooks, restore };
};
const ticks = (n = 20) => new Promise((r) => { const go = (i) => (i ? setImmediate(() => go(i - 1)) : r()); go(n); });

test("whenSceneDrawn: a viewed scene the canvas is still drawing waits for canvasReady; any other scene, or a drawn canvas, goes straight on", async () => {
  const { hooks, restore } = canvasStub(false);
  try {
    const { whenSceneDrawn } = await import("../module/scripts/premium-import.mjs");
    let ran = 0;
    const p = whenSceneDrawn({ isView: true }, () => ++ran);
    await ticks();
    assert.equal(ran, 0, "not while the canvas is drawing the viewed scene");
    canvas.ready = true; hooks.callAll("canvasReady", canvas);
    assert.equal(await p, 1);
    assert.equal(hooks.handlers("canvasReady").length, 0, "the hook is gone");
    canvas.ready = false;
    assert.equal(await whenSceneDrawn({ isView: false }, () => "other"), "other", "a scene nobody views has no placeables");
    canvas.ready = true;
    assert.equal(await whenSceneDrawn({ isView: true }, () => "drawn"), "drawn", "a canvas that is drawn");
    delete globalThis.canvas;
    assert.equal(await whenSceneDrawn({ isView: true }, () => "none"), "none", "no canvas at all");
  } finally { restore(); }
});

test("whenSceneDrawn: a canvas that never finishes its draw does not hold the import for ever", async () => {
  const { hooks, restore } = canvasStub(false);
  try {
    const { whenSceneDrawn } = await import("../module/scripts/premium-import.mjs");
    assert.equal(await whenSceneDrawn({ isView: true }, () => "late", { wait: 20 }), "late");
    assert.equal(hooks.handlers("canvasReady").length, 0, "the waiting hook is taken off");
  } finally { restore(); }
});

test("importPack: the viewed scene's walls, lights and tokens are rebuilt only after the canvas has drawn it", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const sc = world.scenes[0], made = [];
  const create = sc.createEmbeddedDocuments.bind(sc);
  sc.createEmbeddedDocuments = (type, arr) => { made.push(type); return create(type, arr); };
  sc.isView = true;
  const { hooks, restore } = canvasStub(false);
  try {
    let done = false;
    const p = pi.importPack(pack, { fetcher: fetcherFor(bundle()), reset: true }).then(() => { done = true; });
    await ticks(400);
    assert.equal(done, false, "held while the canvas draws the scene");
    assert.deepEqual(made.filter((t) => ["AmbientLight", "Token", "Wall", "Tile"].includes(t)), [], "no placeable made mid-draw");
    canvas.ready = true; hooks.callAll("canvasReady", canvas);
    await p;
    assert.ok(made.includes("AmbientLight")); assert.equal(sc.lights.length, 1); assert.equal(sc.walls.length, 1);
  } finally { restore(); delete sc.isView; }
});

/* ---- shared documents: an item or journal the bundle says belongs to another pack (owner) ---- */

const pack2 = { slug: "demo2", name: "Demo Two", tier: 1, rev: "r1", owners: ["demo"], files: { bundle: "t1/packs/demo2/bundle-0123456789.json", thumb: "premium/pack-demo2-0123456789.webp" } };
const bundle2 = (over = {}) => ({ schema: 1, slug: "demo2", name: "Demo Two", tier: 1, files: {}, folders: [], actors: [], scenes: [],
  items: [{ key: "staff", owner: "demo", data: { name: "Staff", type: "feat", system: { description: { value: "<p>x</p>" } } } }],
  journal: [{ key: "note", owner: "demo", name: "GM note", pages: [{ name: "Who he was", html: "<p>A clerk.</p>" }] }], ...over });

test("owner: a bundle may name a pack its catalog entry declares as an owner; a bad slug, an undeclared pack, or no declaration is refused; its own slug is ignored", () => {
  assert.equal(pi.validBundle(bundle2(), pack2), true);
  assert.equal(pi.validBundle(bundle2(), { ...pack2, owners: undefined }), false, "the catalog does not declare it");
  assert.equal(pi.validBundle(bundle2(), { ...pack2, owners: ["other"] }), false);
  assert.equal(pi.validBundle(bundle2({ items: [{ key: "staff", owner: "demo2", data: { name: "S" } }], journal: [] }), { ...pack2, owners: undefined }), true, "owner = itself is nothing special");
  assert.equal(pi.validBundle(bundle2({ items: [{ key: "staff", owner: "Not A Slug!", data: { name: "S" } }] }), pack2), false);
  assert.equal(pi.validBundle(bundle2({ journal: [{ key: "note", owner: 5, name: "n", pages: [] }] }), pack2), false);
  assert.deepEqual(pi.unknownFields(bundle2()), []);
  assert.equal(pi.validBundle(bundle(), pack), true, "a bundle with no owner is as before");
});

test("owner: two packs that share an item and a journal make one copy of each, in either order", async () => {
  for (const order of [[[pack, bundle()], [pack2, bundle2()]], [[pack2, bundle2()], [pack, bundle()]]]) {
    reset();
    for (const [p, b] of order) await pi.importPack(p, { fetcher: fetcherFor(b) });
    assert.equal(world.items.filter((i) => i.name === "Staff").length, 1, `one Staff (${order[0][0].slug} first)`);
    assert.equal(world.journal.filter((j) => j.name === "GM note").length, 1, "one journal");
    const staff = world.items.find((i) => i.name === "Staff");
    assert.equal(staff.flags["ddt-vault"].pack, "demo", "stamped with the owning pack");
    assert.equal(staff.flags["ddt-vault"].source, "item:staff");
    // importing them all again changes nothing
    for (const [p, b] of order) await pi.importPack(p, { fetcher: fetcherFor(b) });
    assert.equal(world.items.filter((i) => i.name === "Staff").length, 1);
    assert.equal(world.journal.filter((j) => j.name === "GM note").length, 1);
    // an Update from either pack still finds and refreshes the same copy
    const b = bundle(); b.items[1].data.img = "icons/x.svg";
    await pi.importPack(pack, { fetcher: fetcherFor(b), reset: true });
    assert.equal(world.items.filter((i) => i.name === "Staff").length, 1);
  }
});

test("owner: a pack that merely borrows the shared item never moves it; the owning pack's own import puts it in its folder", async () => {
  reset();
  const staff = () => world.items.find((i) => i.name === "Staff");
  await pi.importPack(pack2, { fetcher: fetcherFor(bundle2()) });
  const first = staff().folder;
  assert.ok(first, "made in Demo Two's Items folder");
  await pi.importPack(pack2, { fetcher: fetcherFor(bundle2()), reset: true });
  assert.equal(staff().folder, first, "the same pack again");
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const home = staff().folder;
  await pi.importPack(pack2, { fetcher: fetcherFor(bundle2()), reset: true });
  assert.equal(staff().folder, home, "a borrowing pack's reset leaves it where the owner put it");
  assert.equal(world.items.filter((i) => i.name === "Staff").length, 1);
});

test("owner: an item with no owner is still the importing pack's own, so two packs that happen to use one key keep separate copies", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  await pi.importPack(pack2, { fetcher: fetcherFor(bundle2({ items: [{ key: "staff", data: { name: "Staff", type: "feat" } }], journal: [] })) });
  assert.equal(world.items.filter((i) => i.name === "Staff").length, 2);
});

const bundleArt = (owner) => ({ ...bundle(), items: [{ key: "book", data: { name: "Book", type: "feat", img: "@file:map-a", system: { activities: { a: { spell: { uuid: "@item:staff" } } } } } }, { key: "staff", data: { name: "Staff", type: "feat" } }], ...(owner ? {} : {}) });
const borrower = () => ({ ...bundle2(), files: { "map-b": "t1/packs/demo2/map-b-0123456789.webp" }, journal: [],
  items: [{ key: "book", owner: "demo", data: { name: "Book", type: "feat", img: "@file:map-b", system: { activities: { a: { spell: { uuid: "@item:staff" } } } } } }, { key: "staff", owner: "demo", data: { name: "Staff", type: "feat", img: "@file:map-b" } }] });

test("owner: only the owning pack writes a shared item's art; a borrower's import, Update and Reset never change it, in either order", async () => {
  const OWN = "ddt-vault/packs/demo/map-a-0123456789.webp";
  const book = () => world.items.find((i) => i.name === "Book");
  for (const order of [["demo", "demo2"], ["demo2", "demo"]]) {
    reset();
    const run = async (which, opts = {}) => (which === "demo" ? pi.importPack(pack, { fetcher: fetcherFor(bundleArt()), ...opts }) : pi.importPack(pack2, { fetcher: fetcherFor(borrower()), ...opts }));
    for (const w of order) await run(w);
    assert.equal(world.items.filter((i) => i.name === "Book").length, 1);
    assert.equal(book().img, OWN, `the owner's art after ${order.join(" then ")}`);
    const folder = book().folder;
    for (const w of ["demo2", "demo", "demo2"]) { await run(w); await run(w, { reset: true }); assert.equal(book().img, OWN, `still the owner's after ${w}`); }
    await run("demo2", { reset: true });
    assert.equal(book().folder, order[0] === "demo" ? folder : book().folder);
    assert.equal(world.items.filter((i) => i.name === "Book").length, 1);
  }
});

test("owner: a borrowed item links to its shared sibling without moving it (the second pass of the import)", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundleArt()) });
  const folder = world.items.find((i) => i.name === "Book").folder;
  await pi.importPack(pack2, { fetcher: fetcherFor(borrower()), reset: true });
  const book = world.items.find((i) => i.name === "Book");
  assert.equal(book.folder, folder);
  assert.equal(book.system.activities.a.spell.uuid, `Item.${world.items.find((i) => i.name === "Staff").id}`);
});

test("level visibility is by elevation: a cellar listed last is not seen from the ground and sees nothing; ordered floors are unchanged", async () => {
  const src = fs.readFileSync(new URL("../module/scripts/premium-import.mjs", import.meta.url), "utf8");
  assert.match(src, /visibility: \{ levels: levelsSeen\(defs, i\) \}/);
  const { levelsSeen } = await import("../module/scripts/premium-import.mjs");
  const L = (id, bottom) => ({ _id: id, elevation: { bottom, top: bottom + 10 } });
  const inn = [L("g", 0), L("u1", 10), L("u2", 20), L("cellar", -10)];
  assert.deepEqual(levelsSeen(inn, 0), []);
  assert.deepEqual(levelsSeen(inn, 1), ["g"]);
  assert.deepEqual(levelsSeen(inn, 2), ["g", "u1"]);
  assert.deepEqual(levelsSeen(inn, 3), [], "the cellar sees nothing above it");
  const tower = [L("g", 0), L("a", 10), L("b", 20)];
  assert.deepEqual([1, 2].map((i) => levelsSeen(tower, i)), [["g"], ["g", "a"]], "an ordered building is as before");
  assert.deepEqual(levelsSeen([L("g", 0), L("x", 0)], 1), ["g"], "ties: list order");
});
