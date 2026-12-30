import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const lang = read("module/lang/en.json");
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);

// A small in-memory world: documents with flags, embedded collections, a file picker and one SRD compendium.
let seq = 0;
const setAt = (o, path, v) => { const ks = path.split("."), last = ks.pop(); ks.reduce((x, k) => (x[k] ??= {}), o)[last] = v; };
const EMBED = { Item: "items", Wall: "walls", AmbientLight: "lights", Region: "regions", Token: "tokens", Level: "levels", JournalEntryPage: "pages" };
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
    async getTokenDocument(o) { return { toObject: () => ({ name: this.name, actorId: this.id, width: this.prototypeToken?.width ?? 1, ...o, flags: {} }) }; }
  };
}
class Embedded {
  constructor(d) { Object.assign(this, structuredClone(d)); this.id = d.id ?? d._id ?? `e${++seq}`; this.flags ??= {}; }
  getFlag(m, k) { return this.flags?.[m]?.[k]; }
}

const world = {}, uploads = [], dirs = new Set();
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
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, data: { operators: {} }, applications: { instances: new Map(), api: { ApplicationV2: class {} }, apps: { FilePicker: { implementation: {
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
  settings: { get: (_m, k) => (k === "patron" ? { pass } : k === "folder" ? "ddt-vault/tokens" : undefined) },
  packs: new Map([["dnd5e.actors24", srdPack]]), modules: new Map(), get actors() { return actorsList(); },
  get scenes() { return world.scenes; }, get items() { return world.items; }, get journal() { return world.journal; }, get folders() { return world.folders; } };
globalThis.File = class extends Blob { constructor(parts, name, o) { super(parts, o); this.name = name; } };

const pi = await import("../module/scripts/premium-import.mjs");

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
const reset = () => { for (const k of Object.keys(world)) world[k].length = 0; uploads.length = 0; dirs.clear(); gate = null; pass = "pass-1"; extraPacks.clear(); game.packs = new Map([["dnd5e.actors24", srdPack], ...extraPacks]); };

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
  const { sources, pregens: _p, ...n } = await pi.importPack(pack, { fetcher: fetcherFor(bundle(), calls), onProgress: (d, t) => progress.push([d, t]) });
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

test("importPack again updates in place: nothing is duplicated, moved tokens stay, removed walls come back once, a deleted token stays deleted", async () => {
  reset();
  await pi.importPack(pack, { fetcher: fetcherFor(bundle()) });
  const scene = world.scenes[0];
  scene.tokens[0].x = 9999; // the GM moved it
  scene.tokens = scene.tokens.filter((t) => t.flags["ddt-vault"].source !== "token:gate:1"); // and deleted one
  const b = bundle(); b.actors[0].overrides.name = "Gatekeeper II"; b.items[1].data.name = "Staff II"; b.journal[0].pages[0].html = "<p>Longer.</p>";
  const before = uploads.length;
  await pi.importPack(pack, { fetcher: fetcherFor(b) });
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

test("free pack: the GM's own actor of that name is dressed, never replaced, and still counts as a pregen", async () => {
  reset(); pass = undefined;
  const mine = await Actor.create({ name: "Torvi", type: "character", system: { details: { cr: 3 } } });
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(freeBundle(), []) });
  assert.equal(world.actors.filter((a) => a.name === "Torvi").length, 1);
  assert.equal(mine.system.details.cr, 3, "their stats untouched");
  assert.deepEqual(out.pregens, [mine.id]);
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

test("pregen import: importing again keeps one character and replaces its items", async () => {
  reset(); pass = undefined; withPcPacks();
  await pi.importPack(freePack, { fetcher: freeFetcher(pcBundle(), []) });
  const first = world.actors[0];
  await first.createEmbeddedDocuments("Item", [{ name: "Junk", type: "loot" }]);
  await pi.importPack({ ...freePack, rev: "r8" }, { fetcher: freeFetcher(pcBundle(), []) });
  assert.equal(world.actors.length, 1);
  assert.deepEqual(world.actors[0].items.map((i) => i.name), ["Fighter", "Dwarf", "Dwarven Resilience", "Soldier", "Shield", "Torch"]);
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

test("pregen import: the GM's own character of that name is dressed, never rebuilt", async () => {
  reset(); pass = undefined; withPcPacks();
  const mine = await Actor.create({ name: "Torvi Ashgrip", type: "character", system: { details: { level: 7 } }, items: [{ name: "My Axe", type: "weapon" }] });
  const out = await pi.importPack(freePack, { fetcher: freeFetcher(pcBundle(), []) });
  assert.equal(world.actors.length, 1);
  assert.deepEqual(mine.items.map((i) => i.name), ["My Axe"]);
  assert.deepEqual(out.pregens, [mine.id]);
});
