import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const lang = read("module/lang/en.json");
const manifest = read("module/module.json");
const { creatures } = read("module/data/catalog.json");
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);

// Minimal Foundry stand-ins.
const hooks = {}, once = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] = f), once: (n, f) => (once[n] = f) };
class ForcedDeletion {}
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, data: { operators: { ForcedDeletion } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
const settings = { folder: "ddt-vault/tokens", live: true };
globalThis.game = {
  user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt },
  settings: { get: (_m, k) => settings[k], register() {}, registerMenu() {} },
  modules: new Map([["ddt-vault", { version: "0.1.0" }]]),
  system: { id: "dnd5e", version: "6.1.2" },
};
const cat = await import("../module/scripts/catalog.mjs");
const mods = await import("../module/scripts/modules.mjs");
const vault = await import("../module/scripts/vault.mjs");

test("manifest: id, v14 only, Fan Content notice, only our script", () => {
  assert.equal(manifest.id, "ddt-vault");
  assert.equal(manifest.compatibility.minimum, "14");
  assert.equal(manifest.compatibility.maximum, "14");
  assert.match(manifest.description, /unofficial Fan Content permitted under the Fan Content Policy\. Not approved\/endorsed by Wizards\./);
  assert.deepEqual(manifest.esmodules, ["scripts/vault.mjs"]);
  for (const f of manifest.esmodules) assert.ok(fs.existsSync(new URL(`../module/${f}`, import.meta.url)), f);
});

test("catalog: every token has its art, thumbnail, names and tags, and nothing like a stat block", () => {
  assert.ok(creatures.length >= 100);
  const slugs = new Set();
  const ALLOWED = ["slug", "name", "also", "books", "adventures", "type", "size", "cr", "squares", "width", "height", "srd", "scale", "lock", "files", "thumb", "rev"];
  for (const c of creatures) {
    assert.ok(!slugs.has(c.slug), `duplicate ${c.slug}`); slugs.add(c.slug);
    assert.deepEqual(Object.keys(c).filter((k) => !ALLOWED.includes(k)), [], `${c.slug}: unexpected keys`);
    assert.ok(c.name && Array.isArray(c.also) && Array.isArray(c.books) && Array.isArray(c.adventures), c.slug);
    assert.ok(c.books.length || c.adventures.length, `${c.slug}: no book or adventure tag`);
    // The art itself is published to R2, not kept in git: check it only where the export has written it.
    if (fs.existsSync(new URL("../art", import.meta.url))) for (const k of ["webm", "png"]) assert.ok(fs.existsSync(new URL(`../${c.files[k]}`, import.meta.url)), `${c.slug}: ${c.files[k]} missing`);
    assert.ok(fs.existsSync(new URL(`../module/${c.thumb}`, import.meta.url)), `${c.slug}: thumbnail missing`);
    assert.ok(c.scale > 0 && c.squares > 0, c.slug);
  }
});

test("catalog: our campaign's spoilers and versions stay out", () => {
  for (const s of ["changeling", "ankalagon", "cryovain", "cryovain-freed", "klarg", "daran-edermath"]) assert.ok(!creatures.some((c) => c.slug === s), s);
  // The true form was repainted in clothes of its own (GM, 2027-01-01): it shows as "Changeling"; the disguise stays out.
  assert.equal(creatures.find((c) => c.slug === "changeling-true")?.name, "Changeling");
});

test("filters: text over every name, book, adventure, type, size, and only creatures in the world", () => {
  const list = [
    { slug: "a", name: "Goblin Boss", also: ["Goblin Leader"], books: ["Monster Manual (2024)"], adventures: ["Lost Mine of Phandelver"], type: "fey", size: "sm" },
    { slug: "b", name: "Owlbear", also: [], books: ["Monster Manual (2024)"], adventures: [], type: "monstrosity", size: "lg" },
  ];
  assert.deepEqual(cat.filterCreatures(list, { text: "leader" }).map((c) => c.slug), ["a"]);
  assert.deepEqual(cat.filterCreatures(list, { adventure: "Lost Mine of Phandelver" }).map((c) => c.slug), ["a"]);
  assert.deepEqual(cat.filterCreatures(list, { size: "lg", type: "monstrosity" }).map((c) => c.slug), ["b"]);
  assert.deepEqual(cat.filterCreatures(list, { inWorld: new Set(["owlbear"]) }).map((c) => c.slug), ["b"]);
  assert.deepEqual(cat.facets(list).books, ["Monster Manual (2024)"]);
  assert.deepEqual(cat.facets(list).sizes, ["lg", "sm"]);
});

test("art addresses: releases read the R2 bucket, a test install the module; links prefer the downloaded copy", () => {
  assert.equal(cat.artBase({ version: "0.1.0" }), "https://vault.woodlandwilds.com/");
  assert.equal(cat.artBase({ version: "0.0.1-local", flags: { localArt: true } }), "modules/ddt-vault/");
  const c = { files: { webm: "art/owlbear-1a2b3c4d5e.webm", png: "art/owlbear-6f7a8b9c0d.png" } };
  assert.equal(cat.linkOf(c, new Set()), "https://vault.woodlandwilds.com/art/owlbear-1a2b3c4d5e.webm");
  assert.equal(cat.linkOf(c, new Set(["owlbear-1a2b3c4d5e.webm", "owlbear-6f7a8b9c0d.png"])), "ddt-vault/tokens/owlbear-1a2b3c4d5e.webm");
  assert.equal(cat.isDownloaded(c, new Set(["owlbear-1a2b3c4d5e.webm"])), false, "both files are needed");
});

test("apply and restore: our art on the actor and its placed tokens, the old art kept and put back", async () => {
  const c = { slug: "owlbear", rev: "abc", scale: 1.4, lock: false, files: { webm: "art/owlbear-1a2b3c4d5e.webm", png: "art/owlbear-6f7a8b9c0d.png" } };
  const updates = [], scene = { tokens: [{ id: "t1", actorId: "A" }, { id: "t2", actorId: "B" }], updateEmbeddedDocuments: async (_t, u) => updates.push(...u) };
  const actor = { id: "A", img: "icons/svg/mystery-man.svg", flags: {}, prototypeToken: { texture: { src: "icons/svg/mystery-man.svg", scaleX: 1, scaleY: 1 }, lockRotation: true, ring: { enabled: true } },
    async update(d) { this.last = d; if (d["flags.ddt-vault.previous"]) this.flags = { "ddt-vault": { previous: d["flags.ddt-vault.previous"] } }; } };
  const have = new Set(["owlbear-1a2b3c4d5e.webm", "owlbear-6f7a8b9c0d.png"]);
  assert.equal(await cat.applyArt(c, actor, [scene], have), 1);
  assert.equal(actor.last["prototypeToken.texture.src"], "ddt-vault/tokens/owlbear-1a2b3c4d5e.webm");
  assert.equal(actor.last.img, "ddt-vault/tokens/owlbear-6f7a8b9c0d.png");
  assert.deepEqual(actor.last["flags.ddt-vault.previous"], { img: "icons/svg/mystery-man.svg", src: "icons/svg/mystery-man.svg", scaleX: 1, scaleY: 1, lock: true, ring: true });
  assert.deepEqual(updates.map((u) => u._id), ["t1"]);
  // A second application keeps the first previous art, not ours.
  await cat.applyArt(c, actor, [], have);
  assert.equal(actor.last["flags.ddt-vault.previous"].src, "icons/svg/mystery-man.svg");
  updates.length = 0;
  assert.equal(await cat.restoreArt(actor, [scene]), 1);
  assert.equal(actor.last["prototypeToken.texture.src"], "icons/svg/mystery-man.svg");
  assert.ok(actor.last["flags.ddt-vault"] instanceof ForcedDeletion);
  assert.equal(updates[0]["ring.enabled"], true);
});

test("actor choices: same-name actors first, then search hits, never twice", () => {
  const c = { slug: "owlbear", name: "Owlbear", also: [] };
  const actors = [{ name: "Owlbear", flags: {} }, { name: "Grizzled Owlbear", flags: {} }, { name: "Bear", flags: {} }, { name: "Fluffy", flags: { "ddt-vault": { art: "owlbear" } } }];
  assert.deepEqual(vault.actorChoices(c, actors, "").map((r) => [r.actor.name, r.match]), [["Owlbear", true], ["Fluffy", true]]);
  assert.deepEqual(vault.actorChoices(c, actors, "bear").map((r) => r.actor.name), ["Owlbear", "Fluffy", "Grizzled Owlbear", "Bear"]);
});

test("module checklist: ok, disabled, missing, old, and the JB2A edition", () => {
  const g = { system: { id: "dnd5e", version: "5.2.0" }, modules: new Map([
    ["ddb-importer", { id: "ddb-importer", active: true, version: "7.0.0" }],
    ["midi-qol", { id: "midi-qol", active: false, version: "14.0.0" }],
    ["JB2A_DnD5e", { id: "JB2A_DnD5e", active: true, version: "0.7" }],
  ]) };
  const rows = Object.fromEntries(mods.moduleStatus(g).map((r) => [[r.id].flat()[0], r]));
  assert.equal(rows.dnd5e.state, "warn"); assert.equal(rows.dnd5e.reason, "old");
  assert.equal(rows["ddb-importer"].state, "ok");
  assert.equal(rows["midi-qol"].state, "warn"); assert.equal(rows["midi-qol"].reason, "disabled");
  assert.equal(rows.dae.state, "missing");
  assert.equal(rows.jb2a_patreon.state, "ok"); assert.equal(rows.jb2a_patreon.edition, "free");
  assert.ok(mods.atLeast("6.1.2", "5.3.0")); assert.ok(!mods.atLeast("5.2.9", "5.3.0")); assert.ok(mods.atLeast("5.3.0", "5.3.0"));
});

test("every DDTVAULT key the scripts use exists in en.json", () => {
  const src = ["catalog.mjs", "modules.mjs", "vault.mjs"].map((f) => fs.readFileSync(new URL(`../module/scripts/${f}`, import.meta.url), "utf8")).join("\n");
  const keys = new Set([...src.matchAll(/\bL\("([\w.]+)"/g)].map((m) => m[1]));
  for (const m of src.matchAll(/"(Modules\.Why\.\w+)"/g)) keys.add(m[1]);
  for (const m of src.matchAll(/"DDTVAULT\.([\w.]+)"/g)) keys.add(m[1]);
  for (const k of keys) assert.ok(get(lang.DDTVAULT, k) != null, `missing DDTVAULT.${k}`);
  for (const s of ["ok", "warn", "missing"]) assert.ok(lang.DDTVAULT.Modules.State[s]);
});

test("registers the settings and the menu on init, and adds the Vault and Toolkit buttons for GMs only", () => {
  const reg = [], menus = [];
  game.settings.register = (...a) => reg.push(a); game.settings.registerMenu = (...a) => menus.push(a);
  once.init();
  assert.deepEqual(reg.map((r) => r[1]), ["folder", "live", "advView", "patron", "packs", "automationBackup", "updateNotice", "updateNoticeSeen", "claims", "artOrderBackup", "fx", "autoFx", "foeFalls", "autoDeath", "fxReady", "contentChannel", "macroTestOk", "navLast"]);
  assert.deepEqual([reg[15][2].scope, reg[15][2].restricted, reg[15][2].default, reg[15][2].config], ["world", true, "release", false], "the content channel is GM-only, release, and hidden on a release build");
  assert.deepEqual([reg[12][2].scope, reg[12][2].default, Object.keys(reg[12][2].choices)], ["world", "fall", ["fall", "fade", "none"]], "When a foe falls: one choice for the world, Fall by default");
  assert.equal(reg[2][2].scope, "client"); assert.equal(reg[2][2].config, false, "the Adventures search choice stays in this browser");
  assert.equal(reg[9][2].scope, "world"); assert.equal(reg[9][2].restricted, true, "the saved art order for Undo is GM-written only");
  assert.equal(reg[10][2].scope, "client", "the effects mode is each player's own"); assert.equal(reg[11][2].scope, "world"); assert.equal(reg[11][2].restricted, true, "the ready effects tree is GM-written only");
  assert.equal(reg[8][2].scope, "world"); assert.equal(reg[8][2].restricted, true, "claim cards' state is GM-written only (players can forge chat flags, not this)");
  assert.equal(reg[3][2].scope, "client", "the Patreon pass stays in this browser, never in the world");
  assert.equal(reg[4][2].scope, "world", "the pack records (art delivery, ticked steps) belong to the world");
  assert.equal(reg[4][2].config, false); assert.equal(reg[4][2].restricted, true, "only a GM writes them");
  assert.equal(reg[5][2].scope, "world", "the automation undo record is shared by the GMs");
  assert.equal(reg[6][2].scope, "client"); assert.equal(reg[6][2].default, false, "the update notice is off by default"); assert.equal(reg[7][2].config, false);
  assert.equal(menus[0][1], "vault");
  const made = [];
  globalThis.document = { createElement: () => ({ addEventListener() {}, set innerHTML(h) { this.h = h; } }) };
  const actions = { querySelector: () => null, append: (b) => made.push(b) };
  hooks.renderActorDirectory(null, { querySelector: () => actions });
  assert.equal(made.length, 3, "a Vault button, a Toolkit button and an Adventures button");
  assert.match(made[0].h, /fa-vault/);
  assert.match(made[1].h, /fa-toolbox/);
  assert.match(made[2].h, /fa-map-location-dot/);
  game.user.isGM = false; hooks.renderActorDirectory(null, { querySelector: () => actions }); game.user.isGM = true;
  assert.equal(made.length, 3);
});

test("SRD import: copies the system's actor into the Vault folder with our art; vehicles get Rideable when it is active; long tokens keep their size", async () => {
  const created = [], folders = [];
  const galley = { type: "vehicle", system: { attributes: { capacity: { creature: 80 } } }, toObject: () => ({ _id: "g1", name: "Galley", type: "vehicle", prototypeToken: { flags: {} } }) };
  const pack = { title: "Actors (SRD)", getIndex: async () => [{ _id: "g1", name: "Galley" }], getDocument: async () => galley };
  game.packs = new Map([["dnd5e.actors24", pack]]);
  game.folders = { find: () => folders[0] };
  globalThis.Folder = { create: async (d) => { const x = { id: "F1", ...d }; folders.push(x); return x; } };
  globalThis.Actor = { create: async (d) => { const a = { ...d, id: "A1", flags: {}, img: "", prototypeToken: d.prototypeToken, async update(u) { this.last = u; } }; created.push(a); return a; } };
  globalThis.foundry.utils.setProperty = (o, k, v) => { const ks = k.split("."); let t = o; for (const p of ks.slice(0, -1)) t = t[p] ??= {}; t[ks.at(-1)] = v; };
  const c = { slug: "galley", name: "Galley", scale: 1, lock: false, width: 3, height: 5, srd: { pack: "dnd5e.actors24", name: "Galley" }, files: { webm: "art/galley-1.webm", png: "art/galley-2.png" } };
  // already downloaded: no network in the test
  const FP = { browse: async () => ({ files: ["ddt-vault/tokens/galley-1.webm", "ddt-vault/tokens/galley-2.png"] }) };
  globalThis.foundry.applications.apps = { FilePicker: { implementation: FP } };
  cat.forgetDownloads();
  game.modules.set("Rideable", { active: true });
  const a = await cat.importSrd(c);
  assert.equal(created[0].folder, "F1");
  assert.equal(created[0]._id, undefined, "a new id, never the compendium's");
  assert.deepEqual(created[0].prototypeToken.flags.Rideable, { issetRideableFlag: true, CanbePilotedFlag: true, RiderPositioningFlag: "BlockPlacement", TokenFormFlag: "TokenFormRectangle", MaxRiderFlag: 80 });
  assert.equal(a.last["prototypeToken.width"], 3); assert.equal(a.last["prototypeToken.height"], 5);
  assert.equal(a.last["prototypeToken.texture.src"], "ddt-vault/tokens/galley-1.webm");
  game.modules.delete("Rideable"); created.length = 0;
  await cat.importSrd(c);
  assert.equal(created[0].prototypeToken.flags.Rideable, undefined, "no Rideable flags without the module");
  await assert.rejects(cat.importSrd({ ...c, srd: { pack: "nope", name: "Galley" } }), /not in this world/);
});

test("live catalog: read from R2 first, bundled copy when offline, refused when it needs a newer module", async () => {
  const bundled = { creatures };
  const live = { schema: 1, creatures: [...creatures, { ...creatures[0], slug: "brand-new", name: "Brand New", files: { webm: "art/brand-new-0123456789.webm", png: "art/brand-new-0123456789.png", thumb: "art/brand-new-0123456789.webp" } }] };
  let mode = "ok";
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).startsWith(cat.ART_HOST)) {
      if (mode === "down") throw new Error("offline");
      if (mode === "newer") return { ok: true, json: async () => ({ ...live, schema: cat.SCHEMA + 1 }) };
      return { ok: true, json: async () => live };
    }
    return { ok: true, json: async () => bundled };
  };
  const warn = console.warn; console.warn = () => {};
  try {
    settings.live = true;
    cat.resetCatalog();
    assert.equal((await cat.loadCatalog()).length, creatures.length + 1);
    assert.equal(cat.catalogSource(), "live");
    assert.equal(cat.thumbOf(creatures[0]), `${cat.ART_HOST}${creatures[0].files.thumb}`);
    for (mode of ["down", "newer"]) {
      cat.resetCatalog();
      assert.equal((await cat.loadCatalog()).length, creatures.length, mode);
      assert.equal(cat.catalogSource(), "bundled", mode);
      assert.equal(cat.thumbOf(creatures[0]), `/modules/ddt-vault/${creatures[0].thumb}`);
    }
    mode = "ok"; settings.live = false; calls.length = 0;
    cat.resetCatalog();
    await cat.loadCatalog();
    assert.ok(calls.every((u) => !u.startsWith(cat.ART_HOST)), "setting off: no request to R2");
  } finally { console.warn = warn; settings.live = true; cat.resetCatalog(); delete globalThis.fetch; }
});

test("catalog: every entry has a hosted thumbnail and a schema the module understands", () => {
  const j = read("module/data/catalog.json");
  assert.ok(cat.usable(j));
  for (const c of j.creatures) assert.match(c.files.thumb, new RegExp(`^art/${c.slug}-[0-9a-f]{10}\\.webp$`), c.slug);
});

test("art updates: an actor wearing an older version is offered the new one; current and foreign art are left alone", () => {
  const c = creatures[0];
  const actor = (flags) => ({ name: "A", flags: { "ddt-vault": flags } });
  assert.equal(cat.outdated(c, actor({ art: c.slug, rev: "0000000000" })), true);
  assert.equal(cat.outdated(c, actor({ art: c.slug, rev: c.rev })), false);
  assert.equal(cat.outdated(c, actor({ art: "someone-else", rev: "0000000000" })), false);
  assert.equal(cat.outdated(c, { name: "B", flags: {} }), false);
  const stale = vault.staleActors(creatures, [actor({ art: c.slug, rev: "0000000000" }), actor({ art: c.slug, rev: c.rev }), actor({ art: "gone-slug", rev: "x" })]);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].c.slug, c.slug);
});

test("live catalog: a 404, malformed JSON or an entry with a missing or unsafe field falls back to the bundled copy", async () => {
  const good = creatures[0];
  const cases = {
    "404": { ok: false, status: 404, json: async () => ({}) },
    malformed: { ok: true, json: async () => { throw new SyntaxError("bad json"); } },
    "no rev": { ok: true, json: async () => ({ schema: 1, creatures: [{ ...good, rev: undefined }] }) },
    "no thumb": { ok: true, json: async () => ({ schema: 1, creatures: [{ ...good, files: { ...good.files, thumb: undefined } }] }) },
    "huge scale": { ok: true, json: async () => ({ schema: 1, creatures: [{ ...good, scale: 1e6 }] }) },
    "path outside art": { ok: true, json: async () => ({ schema: 1, creatures: [{ ...good, files: { ...good.files, webm: "../../evil.webm" } }] }) },
    empty: { ok: true, json: async () => ({ schema: 1, creatures: [] }) },
  };
  const warn = console.warn; console.warn = () => {};
  try {
    for (const [name, reply] of Object.entries(cases)) {
      globalThis.fetch = async (url) => (String(url).startsWith(cat.ART_HOST) ? reply : { ok: true, json: async () => ({ creatures }) });
      cat.resetCatalog();
      assert.equal((await cat.loadCatalog()).length, creatures.length, name);
      assert.equal(cat.catalogSource(), "bundled", name);
    }
    settings.live = false; cat.resetCatalog(); await cat.loadCatalog();
    assert.equal(cat.catalogSource(), "off");
  } finally { console.warn = warn; settings.live = true; cat.resetCatalog(); delete globalThis.fetch; }
});

test("check again: reads the live catalog now, counts new and repainted tokens, shows its phases, one read at a time", async () => {
  const live1 = { schema: 1, updated: "2026-12-29T22:00:00Z", creatures };
  const live2 = { schema: 1, updated: "2026-12-30T01:00:00Z", creatures: [{ ...creatures[0], rev: "zz99" }, ...creatures.slice(1), { ...creatures[0], slug: "brand-new", name: "Brand New", files: { webm: "art/brand-new-0123456789.webm", png: "art/brand-new-0123456789.png", thumb: "art/brand-new-0123456789.webp" } }] };
  let served = live1, reads = 0;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith(cat.ART_HOST)) { reads++; return { ok: true, json: async () => served }; }
    return { ok: true, json: async () => ({ creatures }) };
  };
  settings.live = true;
  cat.resetCatalog();
  await Promise.all([cat.loadCatalog(), cat.loadCatalog(), cat.loadCatalog()]);
  assert.equal(reads, 1, "renders during a read share it");
  const st = cat.catalogStatus();
  assert.equal(st.source, "live"); assert.equal(st.phase, ""); assert.ok(st.checkedAt > 0); assert.equal(st.published, live1.updated);
  const phases = [];
  const stop = cat.onCatalogPhase((p) => phases.push(p));
  served = live2;
  const r = await cat.checkCatalogNow();
  stop();
  assert.deepEqual({ added: r.added, changed: r.changed, source: r.source }, { added: 1, changed: 1, source: "live" });
  assert.deepEqual(phases, ["checking", "downloading", ""]);
  assert.equal(cat.catalogStatus().published, live2.updated);
  served = live2;
  assert.deepEqual([(await cat.checkCatalogNow()).added, (await cat.checkCatalogNow()).changed], [0, 0]);
});

test("scan matcher: names, aliases, accents, bracket suffixes and trailing numbers; anything else is no match", () => {
  const list = [{ slug: "goblin", name: "Goblin", also: ["Gobelin Éclaireur"] }, { slug: "owlbear", name: "Owlbear", also: [] }];
  const m = (n) => cat.matchCreature(list, n)?.slug ?? null;
  assert.equal(m("goblin"), "goblin");
  assert.equal(m("GOBELIN eclaireur"), "goblin", "alias, accents and case ignored");
  assert.equal(m("Goblin (Warrior)"), "goblin");
  assert.equal(m("Goblin 2"), "goblin");
  assert.equal(m("Goblin (Warrior) 12"), "goblin");
  assert.equal(m("Owlbear #3"), "owlbear");
  assert.equal(m("Goblin Boss"), null);
  assert.equal(m("Goblins"), null);
  assert.equal(m(""), null);
});

test("scan: ours is shown but unticked; new and newer-art rows start ticked", () => {
  const list = [{ slug: "goblin", name: "Goblin", also: [], rev: "r2" }, { slug: "owlbear", name: "Owlbear", also: [], rev: "r1" }];
  const mk = (id, name, flags = {}) => ({ id, name, flags: { "ddt-vault": flags } });
  const actors = [mk("1", "Owlbear 2"), mk("2", "Goblin", { art: "goblin", rev: "r1" }), mk("3", "Goblin (Archer)", { art: "goblin", rev: "r2" }), mk("4", "Bob")];
  const scene = { tokens: [{ actorId: "1" }, { actorId: "1" }, { actorId: "3" }] };
  const rows = vault.scanActors(list, actors, [scene]);
  assert.deepEqual(rows.map((r) => [r.actor.id, r.status, r.placed]), [["2", "newer", 0], ["3", "ours", 1], ["1", "new", 2]]);
  assert.deepEqual([...vault.defaultTicks(rows)].sort(), ["1", "2"]);
  // Art from our Lost Mine pack counts as ours: shown, not ticked.
  const packActor = { id: "9", name: rows[0].c.name, img: "modules/ddt-lmop/assets/tokens/x-token.png", prototypeToken: { texture: { src: "modules/ddt-lmop/assets/tokens/x-token.webm" } }, flags: {} };
  const packRows = vault.scanActors(list, [packActor], []);
  assert.equal(packRows[0].status, "pack");
  assert.equal(vault.defaultTicks(packRows).size, 0);
});

test("scan apply: downloads what is missing, and one failure does not stop the rest", async () => {
  const c = (slug) => ({ slug, name: slug });
  const rows = ["a", "b", "c"].map((id) => ({ actor: { id, name: id }, c: c(id) }));
  const downloads = [], progress = [];
  const out = await vault.applyRows(rows, [], {
    isDownloaded: (x) => x.slug === "c", downloaded: async () => new Set(),
    download: async (x) => { downloads.push(x.slug); },
    applyArt: async (x) => { if (x.slug === "b") throw new Error("boom"); return 2; },
    onProgress: (n, total) => progress.push([n, total]),
  });
  assert.deepEqual(downloads, ["a", "b"]);
  assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
  assert.deepEqual({ actors: out.actors, placed: out.placed, failed: out.failed.map((f) => f.actor.id) }, { actors: 2, placed: 4, failed: ["b"] });
});

test("search suggestions: creatures by any name (prefix first), then books and adventures with counts; nothing for an empty box", () => {
  const list = [
    { slug: "storm-giant", name: "Storm Giant", books: ["Monster Manual (2024)"], adventures: ["Storm King's Thunder"] },
    { slug: "stone-giant", name: "Stone Giant", books: ["Monster Manual (2024)"], adventures: ["Storm King's Thunder"] },
    { slug: "giant-storm-crow", name: "Giant Storm Crow", books: [], adventures: [] },
    { slug: "wolf", name: "Wolf", also: ["Storm Wolf"], books: [], adventures: [] },
  ];
  const f = cat.facets(list);
  assert.deepEqual(vault.suggestions(list, f, ""), []);
  const g = vault.suggestions(list, f, "sto");
  assert.deepEqual(g.map((x) => x.kind), ["Creatures", "Adventures"]);
  assert.deepEqual(g[0].items.map((i) => i.label), ["Stone Giant", "Storm Giant", "Giant Storm Crow", "Wolf"], "names that start with it come first; aliases count");
  assert.deepEqual(g[1].items[0], { kind: "adventure", label: "Storm King's Thunder", count: 2 });
  assert.equal(vault.suggestions(list, f, "monster")[0].items[0].count, 2);
});

test("window input path: the deck's art checkbox and source toggles reach decksInput and re-render", async () => {
  const app = new vault.VaultApp();
  const handlers = {};
  let renders = 0;
  app.render = () => { renders++; return Promise.resolve(); };
  app.element = { dataset: {}, addEventListener: (n, f) => (handlers[n] = f), querySelector: () => null };
  app._onRender({}, {});
  const s = app.state.decks;
  const el = (dataset, extra = {}) => ({ dataset, checked: true, value: "", ...extra });
  const fire = (t, type = "change") => handlers[type]({ target: t, type });
  fire(el({ deckArt: "Wolf" }));
  assert.equal(s.art.Wolf.use, true, "art checkbox");
  fire(el({ deckSrc: "world.my-monsters" }, { checked: false }));
  assert.deepEqual(s.off, ["world.my-monsters"], "source toggle");
  assert.ok(renders >= 2, "each re-rendered");
});

test("window click path: opening the picker puts focus on its search input", async () => {
  const app = new vault.VaultApp();
  const handlers = {}, focused = [];
  app.render = async () => {};
  app.element = { dataset: {}, addEventListener: (n, f) => (handlers[n] = f), querySelector: (q) => ({ focus: () => focused.push(q) }) };
  app._onRender({}, {});
  const b = { dataset: { deckAct: "pick-open", name: "Wolf", target: "card" }, disabled: false };
  await handlers.click({ target: { closest: () => b } });
  assert.deepEqual(focused, ['input[data-deck="pickText"]']);
});

test("window input path: typing in the picker re-renders after a pause, not per keystroke", async () => {
  const app = new vault.VaultApp(), handlers = {};
  let renders = 0;
  app.render = () => { renders++; return Promise.resolve(); };
  app.element = { dataset: {}, addEventListener: (n, f) => (handlers[n] = f), querySelector: () => null };
  app._onRender({}, {});
  app.state.decks.pick = { name: "Wolf", target: "card", text: "" };
  for (const v of ["o", "og", "ogr"]) handlers.input({ target: { dataset: { deck: "pickText" }, value: v }, type: "input" });
  assert.equal(renders, 0, "nothing yet");
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(renders, 1, "one render after the pause");
  assert.equal(app.state.decks.pick.text, "ogr");
});

