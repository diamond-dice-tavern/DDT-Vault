import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => "ddt-vault/tokens" }, modules: new Map(), packs: new Map() };
const cp = await import("../module/scripts/compendium-scan.mjs");

const list = [{ slug: "goblin", name: "Goblin", also: [], rev: "r2", files: {}, thumb: "t" }, { slug: "owlbear", name: "Owlbear", also: [], rev: "r1", files: {}, thumb: "t" }];
const mkPack = (collection, packageType, locked = false) => {
  const calls = [], docs = new Map();
  return { collection, title: collection, locked, metadata: { type: "Actor", packageType }, calls, docs,
    async configure(o) { calls.push(`locked=${o.locked}`); this.locked = o.locked; },
    async getDocument(id) { return docs.get(id) ?? { id, name: id, toObject: () => ({ _id: id, name: id }) }; } };
};
const E = (id, name, extra = {}) => ({ _id: id, uuid: `Compendium.p.Actor.${id}`, name, img: "x.png", ...extra });

test("listActorPacks: Actor packs only, world first, with editable flag", () => {
  const w = mkPack("world.mine", "world"), s = mkPack("dnd5e.actors24", "system", true), item = { ...mkPack("x.items", "world"), metadata: { type: "Item", packageType: "world" } };
  const out = cp.listActorPacks([s, item, w]);
  assert.deepEqual(out.map((p) => [p.id, p.editable]), [["world.mine", true], ["dnd5e.actors24", false]]);
});

test("scanEntries: matches names, statuses, ignores non-matches", () => {
  const pack = mkPack("world.mine", "world");
  const rows = cp.scanEntries(list, [
    E("1", "Goblin 2"), E("2", "Owlbear", { flags: { "ddt-vault": { art: "owlbear", rev: "r1" } } }),
    E("3", "Goblin (Boss)", { flags: { "ddt-vault": { art: "goblin", rev: "r1" } } }), E("4", "Commoner"), E("5", "Goblin", { img: "modules/ddt-lmop/a.png" }),
  ], pack);
  assert.deepEqual(rows.map((r) => [r.entry._id, r.status]), [["5", "pack"], ["3", "newer"], ["1", "new"], ["2", "ours"]]);
  assert.deepEqual([...cp.defaultTicks(rows)].sort(), ["Compendium.p.Actor.1", "Compendium.p.Actor.3"]);
  assert.ok(rows.every((r) => r.editable));
  assert.equal(cp.scanEntries(list, [E("1", "Goblin")], mkPack("dnd5e.actors24", "system"))[0].editable, false);
});

const deps = (log) => ({ downloaded: async () => new Set(), isDownloaded: () => true, download: async () => log.push("dl"), applyArt: async (c, doc, scenes) => { log.push(`art:${doc.name}:${scenes.length}`); return 0; } });

test("applyInPlace: unlocks a locked pack, changes, locks it again", async () => {
  const pack = mkPack("world.mine", "world", true), log = [];
  const rows = cp.scanEntries(list, [E("1", "Goblin")], pack);
  const out = await cp.applyInPlace(rows, pack, deps(log));
  assert.equal(out.done, 1);
  assert.deepEqual(pack.calls, ["locked=false", "locked=true"]);
  assert.deepEqual(log, ["art:1:0"]);
});

test("applyInPlace: a failure is kept, the rest go on, and the pack is locked again", async () => {
  const pack = mkPack("world.mine", "world", true), log = [];
  const d = deps(log); d.applyArt = async (c, doc) => { if (doc.name === "1") throw new Error("boom"); log.push(doc.name); return 0; };
  const rows = cp.scanEntries(list, [E("1", "Goblin"), E("2", "Owlbear")], pack);
  const out = await cp.applyInPlace(rows, pack, d);
  assert.equal(out.done, 1); assert.equal(out.failed.length, 1); assert.equal(out.failed[0].error.message, "boom");
  assert.deepEqual(log, ["2"]); assert.equal(pack.locked, true);
});

test("applyInPlace: an unlocked pack stays unlocked and is not reconfigured", async () => {
  const pack = mkPack("world.mine", "world", false);
  await cp.applyInPlace(cp.scanEntries(list, [E("1", "Goblin")], pack), pack, deps([]));
  assert.deepEqual(pack.calls, []);
});

test("importCopies: copies into the folder and puts art on the copy, leaving the source alone", async () => {
  const pack = mkPack("dnd5e.actors24", "system", true), log = [];
  const d = { ...deps(log), folder: async () => ({ id: "F1" }), create: async (data) => { log.push(`create:${data.name}:${data.folder}:${"_id" in data}`); return { name: `copy-${data.name}` }; } };
  const out = await cp.importCopies(cp.scanEntries(list, [E("1", "Goblin")], pack), pack, d);
  assert.equal(out.done, 1);
  assert.deepEqual(log, ["create:1:F1:false", "art:copy-1:0"]);
  assert.deepEqual(pack.calls, []);
});

test("restoreInPlace: puts art back inside an unlock", async () => {
  const pack = mkPack("world.mine", "world", true), log = [];
  const rows = cp.scanEntries(list, [E("1", "Goblin")], pack);
  await cp.restoreInPlace(rows, pack, { restoreArt: async (doc) => { log.push(`undo:${doc.name}`); return 0; } });
  assert.deepEqual(log, ["undo:1"]); assert.deepEqual(pack.calls, ["locked=false", "locked=true"]);
});

test("compScanHtml: world pack offers apply and restore, read-only offers import; all strings exist", () => {
  const w = mkPack("world.mine", "world"), s = mkPack("dnd5e.actors24", "system", true);
  const packs = cp.listActorPacks([w, s]);
  const st = (pack) => ({ busy: false, progress: "", comp: { packId: pack.collection, rows: cp.scanEntries(list, [E("1", "Goblin")], pack), ticked: new Set(["Compendium.p.Actor.1"]) } });
  const a = cp.compScanHtml(st(w), packs), b = cp.compScanHtml(st(s), packs);
  assert.match(a, /data-action="scan-apply"/); assert.doesNotMatch(a, /scan-import/);
  assert.match(b, /data-action="scan-import"/); assert.doesNotMatch(b, /scan-apply/);
  assert.match(b, /Import 1 copies/);
  for (const html of [a, b, cp.sourceSwitch({})]) assert.doesNotMatch(html, /DDTVAULT|CompScan\./);
});

test("importCopies: a vehicle copy gets the Rideable setup when Rideable is active", async () => {
  const pack = mkPack("dnd5e.actors24", "system", true), seen = [];
  pack.getDocument = async (id) => ({ id, type: "vehicle", system: { crew: { value: 0 }, details: {} }, toObject: () => ({ _id: id, name: id, prototypeToken: {} }) });
  foundry.utils.setProperty = (o, k, v) => { const [a, b, c] = k.split("."); (o[a][b] ??= {})[c] = v; };
  game.modules.set("Rideable", { active: true });
  const d = { ...deps([]), folder: async () => ({ id: "F1" }), create: async (data) => { seen.push(data); return { name: "x" }; } };
  try { await cp.importCopies(cp.scanEntries(list, [E("1", "Goblin")], pack), pack, d); } finally { game.modules.delete("Rideable"); }
  assert.equal(seen[0].prototypeToken.flags.Rideable.issetRideableFlag, true);
});

const actionCtx = (log) => ({ list, busy: (fn) => fn(), render() {}, notify: { info: (m) => log.push(`info:${m}`), warn: (m) => log.push(`warn:${m}`) } });

test("compScanAction: a pack that vanished since selection does not throw on scan", async () => {
  game.packs = new Map();
  const log = [], s = { comp: { packId: "gone.pack", rows: null, ticked: new Set() } };
  await cp.compScanAction(s, "scan-comp", actionCtx(log));
  assert.equal(s.comp.rows, null);
});

test("compScanAction: when every entry fails there is a warning and no success toast", async () => {
  const pack = mkPack("world.mine", "world");
  pack.getIndex = async () => [E("1", "Goblin")];
  pack.getDocument = async () => null;
  game.packs = new Map([["world.mine", pack]]);
  const log = [], ctx = actionCtx(log), s = { comp: { packId: "world.mine", rows: null, ticked: new Set() } };
  const err = console.error; console.error = () => {};
  try {
    await cp.compScanAction(s, "scan-comp", ctx);
    await cp.compScanAction(s, "scan-apply", ctx);
  } finally { console.error = err; }
  assert.ok(log.some((m) => m.startsWith("warn:")));
  assert.ok(!log.some((m) => m.startsWith("info:")), log.join("|"));
});

test("D&D Beyond compendiums and entries are read-only: import copies, never edit in place", () => {
  const ddb = mkPack("world.ddb-monsters", "world"), plain = mkPack("world.mine", "world");
  assert.equal(cp.scanEntries(list, [E("1", "Goblin")], ddb)[0].editable, false, "a ddb pack");
  assert.equal(cp.scanEntries(list, [E("1", "Goblin")], mkPack("ddb-importer.monsters", "module"))[0].editable, false);
  const rows = cp.scanEntries(list, [E("1", "Goblin", { flags: { ddbimporter: { id: 1 } } }), E("2", "Owlbear")], plain);
  assert.deepEqual(rows.map((r) => [r.entry._id, r.editable]), [["1", false], ["2", true]], "an entry with flags.ddbimporter");
  assert.ok(cp.INDEX_FIELDS.includes("flags.ddbimporter"), "the index carries the flag");
  assert.equal(cp.listActorPacks([ddb])[0].editable, false);
  const packs = cp.listActorPacks([ddb]);
  const html = cp.compScanHtml({ busy: false, progress: "", comp: { packId: ddb.collection, rows: cp.scanEntries(list, [E("1", "Goblin")], ddb), ticked: new Set(["Compendium.p.Actor.1"]) } }, packs);
  assert.match(html, /scan-import/); assert.doesNotMatch(html, /scan-apply/);
  const mixed = cp.compScanHtml({ busy: false, progress: "", comp: { packId: "world.mine", rows: rows, ticked: new Set(rows.map((r) => r.id)) } }, cp.listActorPacks([plain]));
  assert.match(mixed, /scan-apply/); assert.match(mixed, /scan-import/, "a mixed pack offers both");
});

test("Import copies twice does not duplicate: imported rows are marked, unticked and skipped", async () => {
  const pack = mkPack("dnd5e.actors24", "system", true), made = [];
  pack.getIndex = async () => [E("1", "Goblin")];
  pack.getDocument = async (id) => ({ id, toObject: () => ({ _id: id, name: id }) });
  game.packs = new Map([["dnd5e.actors24", pack]]);
  const log = [], s = { comp: { packId: "dnd5e.actors24", rows: null, ticked: new Set() } };
  const ctx = { ...actionCtx(log), deps: { ...deps([]), folder: async () => ({ id: "F" }), create: async (d) => { made.push(d.name); return { name: d.name }; } } };
  await cp.compScanAction(s, "scan-comp", ctx);
  s.comp.ticked = new Set(s.comp.rows.map((r) => r.id));
  await cp.compScanAction(s, "scan-import", ctx);
  s.comp.ticked = new Set(s.comp.rows.map((r) => r.id)); // even ticked again by hand
  await cp.compScanAction(s, "scan-import", ctx);
  assert.equal(made.length, 1, "the second import made no second copy");
  assert.equal(s.comp.rows[0].status, "imported");
  assert.ok(!s.comp.ticked.has(s.comp.rows[0].id));
});
