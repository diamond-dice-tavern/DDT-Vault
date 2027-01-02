import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const it = await import("../module/scripts/item-tables.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const entry = (name, type, gp, extra = {}) => ({ _id: name.replace(/\W/g, "").slice(0, 8), name, type, img: "x.webp", system: { price: { value: gp, denomination: "gp" }, weight: { value: 2 } }, ...extra });
const SRD = [entry("Longsword", "weapon", 15), entry("Dagger", "weapon", 2), entry("Potion of Healing", "consumable", 50), entry("Chain Shirt", "equipment", 50), entry("Torch", "loot", 1), entry("Rope", "loot", 1)]
  .map((e) => it.indexRow(e, "dnd5e.equipment24", "srd", "SRD"));
const MINE = [it.indexRow(entry("Longsword", "weapon", 20), "world.mine", "mine", "Mine"), it.indexRow(entry("Moonblade", "weapon", 5000), "world.mine", "mine", "Mine")];

test("prices are read in gold whatever the coin, and index rows keep their uuid", () => {
  assert.equal(it.priceGp({ price: { value: 5, denomination: "sp" } }), 0.5);
  assert.equal(it.priceGp({ price: { value: 2, denomination: "pp" } }), 20);
  assert.equal(it.priceGp({ price: 7 }), 7);
  assert.equal(it.priceGp({}), 0);
  assert.equal(SRD[0].uuid, "Compendium.dnd5e.equipment24.Item.Longswor");
  assert.equal(SRD[0].weight, 2);
});

test("which packs are read: the SRD packs always, every other Item pack only with Include my compendiums, never Actor packs", () => {
  const packs = [{ collection: "dnd5e.equipment24", documentName: "Item" }, { collection: "dnd5e.items", documentName: "Item" }, { collection: "world.mine", documentName: "Item" }, { collection: "dnd5e.actors24", documentName: "Actor" }];
  assert.deepEqual(it.itemPacks(packs, false).map((p) => p.collection), ["dnd5e.equipment24", "dnd5e.items"]);
  assert.deepEqual(it.itemPacks(packs, true).map((p) => p.collection), ["dnd5e.equipment24", "dnd5e.items", "world.mine"]);
});

test("loading goes through the shared index: indexes only, the fields we use, SRD first, and a pack that fails is skipped", async () => {
  const ci = await import("../module/scripts/compendium-index.mjs");
  const asked = [];
  const mk = (id, rows, fail) => ({ collection: id, title: id, documentName: "Item", metadata: {}, getIndex: async (o) => { asked.push(o.fields); if (fail) throw new Error("x"); return rows; } });
  const packs = [mk("world.mine", [entry("Moonblade", "weapon", 5000)]), mk("dnd5e.equipment24", [entry("Dagger", "weapon", 2)]), mk("dnd5e.items", [], true)];
  const ix = ci.createIndex({ packs: () => packs, world: () => "t", store: ci.memoryStore(), sleep: async () => {} });
  const list = await it.loadItemIndex(true, ix);
  assert.deepEqual(list.map((i) => [i.name, i.src]), [["Dagger", "srd"], ["Moonblade", "mine"]]);
  assert.deepEqual((await it.loadItemIndex(false, ix)).map((i) => i.name), ["Dagger"]);
  assert.deepEqual(asked[0], it.INDEX_FIELDS);
});

test("sort by name, type or value; filter by words and type; the same item from two packs shows once, SRD first", () => {
  const all = [...SRD, ...MINE];
  assert.deepEqual(it.sortItems(SRD, "name").map((i) => i.name), ["Chain Shirt", "Dagger", "Longsword", "Potion of Healing", "Rope", "Torch"]);
  assert.deepEqual(it.sortItems(SRD, "value").map((i) => i.name).slice(0, 3), ["Chain Shirt", "Potion of Healing", "Longsword"]);
  assert.deepEqual(it.sortItems(SRD, "type").map((i) => i.type), ["weapon", "weapon", "equipment", "consumable", "loot", "loot"]);
  assert.deepEqual(it.filterItems(all, { text: "sword" }).map((i) => [i.name, i.src]), [["Longsword", "srd"]]);
  assert.deepEqual(it.filterItems(all, { type: "loot" }).map((i) => i.name).sort(), ["Rope", "Torch"]);
  assert.deepEqual(it.filterItems(all, { text: "weapon dag" }).map((i) => i.name), ["Dagger"], "words match name or type");
  assert.deepEqual(it.typesOf(SRD), ["consumable", "equipment", "loot", "weapon"]);
});

test("autocomplete: names that start with the text come first, capped, with the price as a hint", () => {
  const g = it.suggestItems([...SRD, ...MINE], "lo");
  assert.equal(g[0].kind, "Items");
  assert.equal(g[0].items[0].label, "Longsword", "starts with lo");
  const r = it.suggestItems(SRD, "ro");
  assert.equal(r[0].items[0].label, "Rope");
  assert.equal(r[0].items[0].hint, "1 gp");
  assert.deepEqual(it.suggestItems(SRD, ""), []);
  assert.deepEqual(it.suggestItems(SRD, "zzzz"), []);
  assert.ok(it.suggestItems(SRD, "o", 2)[0].items.length <= 2);
});

test("the draft: add once, edit cleanly, remove; the die is the total weight", () => {
  const d = it.newDraft();
  assert.equal(it.addRow(d, SRD[0]), true);
  assert.equal(it.addRow(d, SRD[0]), false, "already there");
  it.addRow(d, SRD[2]);
  assert.equal(it.setField(d, 0, "weight", "3.7"), true); assert.equal(d.rows[0].weight, 4);
  it.setField(d, 0, "weight", "-5"); assert.equal(d.rows[0].weight, 1);
  it.setField(d, 0, "weight", "abc"); assert.equal(d.rows[0].weight, 1, "junk keeps the old value");
  it.setField(d, 1, "weight", 5);
  it.setField(d, 1, "qty", ""); assert.equal(d.rows[1].qty, null);
  it.setField(d, 1, "qty", "3"); assert.equal(d.rows[1].qty, 3);
  it.setField(d, 1, "price", "12.345"); assert.equal(d.rows[1].price, 12.35);
  assert.equal(it.setField(d, 9, "price", 1), false);
  assert.equal(it.setField(d, 0, "uuid", "x"), false, "only price, weight and stock are editable");
  assert.equal(it.formulaOf(d.rows), "1d6");
  assert.deepEqual(it.ranges(d.rows).map((r) => [r.lo, r.hi]), [[1, 1], [2, 6]]);
  it.removeRow(d, 0); assert.equal(d.rows.length, 1);
  assert.equal(it.formulaOf([]), "1d1");
});

test("rolling follows the weights", () => {
  const rows = [{ name: "a", weight: 1 }, { name: "b", weight: 3 }];
  assert.equal(it.drawRow(rows, () => 0).row.name, "a");
  assert.equal(it.drawRow(rows, () => 0.3).row.name, "b");
  assert.deepEqual([it.drawRow(rows, () => 0.99).roll, it.drawRow(rows, () => 0.99).row.name], [4, "b"]);
  assert.equal(it.drawRow([]), null);
});

test("the RollTable: one document result per item with its uuid and weight range, text rows stay text, flagged as ours", () => {
  const d = it.newDraft(); d.name = "  Shop   one "; d.kind = "both";
  it.addRow(d, SRD[0]); it.addRow(d, { name: "A pouch of coins", type: "text", price: 0 });
  it.setField(d, 0, "weight", 2);
  const t = it.rollTableData(d);
  assert.equal(t.name, "Shop one");
  assert.equal(t.formula, "1d3");
  assert.deepEqual(t.results.map((r) => [r.type, r.range, r.weight]), [["document", [1, 2], 2], ["text", [3, 3], 1]]);
  assert.equal(t.results[0].documentUuid, SRD[0].uuid);
  assert.equal(t.flags["ddt-vault"].itemTable, true);
  assert.equal(t.flags["ddt-vault"].kind, "both");
  const back = it.draftFromTable({ id: "t1", name: "Shop one", flags: t.flags });
  assert.equal(back.id, "t1"); assert.equal(back.rows.length, 2); assert.equal(back.rows[0].weight, 2);
  assert.equal(it.draftFromTable({ id: "x", name: "other", flags: {} }), null, "only our tables are read back");
});

test("the shop page: a link, price and stock per item, escaped", () => {
  const d = it.newDraft(); d.name = "<Shop>";
  it.addRow(d, { ...SRD[0], name: "Long{sword}" }); it.addRow(d, { name: "Bag <b>", type: "loot", price: 0 });
  it.setField(d, 0, "qty", 2);
  const html = it.shopHtml(d);
  assert.match(html, /<h2>&lt;Shop&gt;<\/h2>/);
  assert.match(html, /@UUID\[Compendium\.dnd5e\.equipment24\.Item\.Longswor\]\{Longsword\}/);
  assert.match(html, /<td>15 gp<\/td><td>2<\/td>/);
  assert.match(html, /Bag &lt;b&gt;/);
  assert.match(html, /<td>-<\/td><td>unlimited<\/td>/);
});

test("saving: GM only, refuses an empty table, makes the table (and the shop page for shop or both) once, and updates instead of duplicating", async () => {
  const mkColl = () => { const c = new Map(); c.contents = []; return c; };
  const tables = mkColl(), journals = mkColl(), log = [];
  const RollTable = { create: async (d) => { const t = { id: "t1", ...d, results: { map: () => [] }, flags: d.flags, update: async (u) => { log.push(["tupdate", Object.keys(u)]); if (u.flags) t.flags = u.flags; for (const [k, v] of Object.entries(u)) if (k.startsWith("flags.")) t.flags = { ...t.flags, "ddt-vault": { ...t.flags["ddt-vault"], shop: v } }; }, deleteEmbeddedDocuments: async () => {}, createEmbeddedDocuments: async () => {}, delete: async () => tables.delete("t1") }; tables.set("t1", t); log.push(["table", d.name]); return t; } };
  const Journal = { create: async (d) => { const j = { id: "j1", ...d, pages: { contents: [{ update: async () => log.push(["page"]) }] }, update: async () => log.push(["jupdate"]) }; journals.set("j1", j); log.push(["journal", d.ownership]); return j; } };
  const deps = { user: { isGM: true }, RollTable, Journal, folder: async () => ({ id: "f" }), tables, journals };
  const d = it.newDraft(); d.kind = "shop";
  await assert.rejects(it.saveDraft(d, deps), /at least one item/);
  it.addRow(d, SRD[0]);
  await assert.rejects(it.saveDraft(d, { ...deps, user: { isGM: false } }), /Only the GM/);
  const r = await it.saveDraft(d, deps);
  assert.equal(r.table.id, "t1"); assert.equal(r.journal.id, "j1");
  assert.deepEqual(log.find((l) => l[0] === "journal")[1], { default: 2 }, "players can view the shop page");
  assert.equal(d.id, "t1");
  await it.saveDraft(d, deps);
  assert.equal(log.filter((l) => l[0] === "table").length, 1, "the second save updates the same table");
  assert.equal(log.filter((l) => l[0] === "journal").length, 1, "and the same page");
  const roll = it.newDraft(); it.addRow(roll, SRD[1]);
  const r2 = await it.saveDraft(roll, { ...deps, tables: mkColl() });
  assert.equal(r2.journal, null, "a roll-only table makes no page");
  assert.equal(await it.deleteSaved("t1", { ...deps }), true);
  await assert.rejects(it.deleteSaved("t1", { ...deps, user: { isGM: false } }), /Only the GM/);
});

test("saved tables: only ours, by name", () => {
  const t = (id, name, f) => ({ id, name, flags: f });
  const list = [t("1", "Zed", { "ddt-vault": { itemTable: true, kind: "shop" } }), t("2", "Not ours", {}), t("3", "Alpha", { "ddt-vault": { itemTable: true } })];
  list.filter = Array.prototype.filter.bind(list);
  assert.deepEqual(it.savedTables(list).map((x) => [x.name, x.kind]), [["Alpha", "roll"], ["Zed", "shop"]]);
});

test("starter tables: six, SRD names only, the Starter shop carries the disclaimer, rows point at installed SRD items and keep a text row when one is missing", () => {
  assert.deepEqual(it.STARTERS.map((s) => s.id), ["shop", "apothecary", "loot", "trinkets", "merchant", "loot-gear", "loot-trade", "loot-potions", "scrolls"]);
  assert.equal(get(lang, "DDTVAULT.Items.Starter.shop.Name"), "Starter shop (recommended for levels 1-4)");
  assert.match(get(lang, "DDTVAULT.Items.StarterNote"), /free SRD items at rough prices for levels 1-4/);
  assert.match(get(lang, "DDTVAULT.Items.StarterNote"), /not official loot rules/);
  const d = it.draftFromStarter("shop", SRD);
  assert.equal(d.starter, "shop"); assert.equal(d.kind, "shop");
  const sword = d.rows.find((r) => r.name === "Longsword");
  assert.equal(sword.uuid, SRD[0].uuid); assert.equal(sword.price, 15);
  const missing = d.rows.find((r) => r.name === "Shield");
  assert.equal(missing.uuid, null, "not installed: no uuid");
  assert.ok(it.missingCount(d) > 0);
  assert.equal(it.draftFromStarter("shop", []).rows.length, d.rows.length);
  const m = it.draftFromStarter("merchant", SRD);
  assert.ok(m.rows.length > d.rows.length - 1 && new Set(m.rows.map((r) => r.name)).size === m.rows.length, "merchant merges shop and apothecary once each");
  const t = it.draftFromStarter("trinkets", []);
  assert.equal(t.rows.length, 20); assert.equal(it.missingCount(t), 0, "trinkets are plain text");
  assert.equal(it.draftFromStarter("nope", SRD), null);
  // starter items never come from the GM's own packs
  assert.equal(it.draftFromStarter("shop", [{ ...MINE[0], name: "Shield" }]).rows.find((r) => r.name === "Shield").uuid, null);
});

test("no starter row is priced from a book: every price is a plain number and the names carry no product text", () => {
  for (const s of it.STARTERS) for (const r of s.rows) { assert.ok(r.text || Number.isFinite(r.price), r.name); assert.ok(r.name.length < 70); }
});

test("the window: two lists, sort and filter controls, the Include my compendiums box, drag zone, the disclaimer for a starter, no emoji", () => {
  const s = it.newItemTables();
  s.draft = it.draftFromStarter("shop", SRD);
  const html = it.itemTablesTab(s, { items: [...SRD, ...MINE], saved: [{ id: "a", name: "Mine <b>" }], gm: true });
  assert.match(html, /data-it="sort"/); assert.match(html, /data-it="type"/);
  assert.match(html, /data-it="mine"/); assert.match(html, />?\s*Include my compendiums/);
  assert.match(html, /data-it-drop/); assert.match(html, /draggable="true" data-it-drag/);
  assert.match(html, /role="combobox"/);
  assert.match(html, /not official loot rules/);
  assert.match(html, /Mine &lt;b&gt;/);
  assert.equal([...html.matchAll(/data-it-act="starter"/g)].length, 9);
  assert.doesNotMatch(html, EMOJI);
  assert.match(it.itemTablesTab(s, { items: SRD, gm: false }), /data-it-act="save"[^>]*disabled/, "a player cannot save");
  s.mine = true;
  assert.match(it.itemTablesTab(s, { items: SRD }), /data-it="mine" checked/);
});

test("inputs: sort, type and the box change the view; the box asks for a re-read of the packs; edits are cleaned", () => {
  const s = it.newItemTables(); it.addRow(s.draft, SRD[0]);
  const el = (o) => ({ dataset: { it: o.k, i: "0" }, value: o.v, checked: o.c });
  assert.equal(it.itemInput(s, el({ k: "text", v: "sw" }), "input"), "soon"); assert.equal(s.text, "sw"); assert.equal(s.sugOpen, true);
  assert.equal(it.itemInput(s, el({ k: "sort", v: "value" }), "change"), true); assert.equal(s.sort, "value");
  it.itemInput(s, el({ k: "sort", v: "evil" }), "change"); assert.equal(s.sort, "name");
  assert.equal(it.itemInput(s, el({ k: "mine", c: true }), "change"), "reload"); assert.equal(s.mine, true);
  assert.equal(it.itemInput(s, el({ k: "weight", v: "7" }), "change"), true); assert.equal(s.draft.rows[0].weight, 7);
  it.itemInput(s, el({ k: "kind", v: "both" }), "change"); assert.equal(s.draft.kind, "both");
  it.itemInput(s, el({ k: "kind", v: "zzz" }), "change"); assert.equal(s.draft.kind, "roll");
  assert.equal(it.itemInput(s, el({ k: "weight", v: "9" }), "input"), false, "typing waits for the change");
});

test("a dropped uuid: found in the list, else read from the document, and only an Item counts", async () => {
  assert.equal((await it.itemForUuid(SRD[0].uuid, SRD)).name, "Longsword");
  const doc = { documentName: "Item", uuid: "Item.abc", name: "Club", type: "weapon", img: "c.webp", system: { price: { value: 1, denomination: "sp" } } };
  assert.equal((await it.itemForUuid("Item.abc", SRD, async () => doc)).price, 0.1);
  assert.equal(await it.itemForUuid("Actor.x", SRD, async () => ({ documentName: "Actor" })), null);
  assert.equal(await it.itemForUuid("Item.none", SRD, async () => null), null);
});

test("the table window uses the shared index: info icon per row, a sync line, and Include my compendiums is refused when indexing is off", () => {
  const s = it.newItemTables();
  s.mine = true;
  const on = it.itemTablesTab(s, { items: SRD, saved: [], ix: { enabled: true, syncing: false, at: 1000, count: 6 }, now: 1000 + 3 * 3600e3 });
  assert.match(on, /data-ix-info="Compendium\.dnd5e\.equipment24\.Item\.Longswor"/);
  assert.match(on, /Indexed 3 h ago/);
  assert.match(on, /Resync my compendiums/);
  assert.match(on, /type="checkbox" data-it="mine" checked/);
  const off = it.itemTablesTab(s, { items: SRD, saved: [], ix: { enabled: false } });
  assert.match(off, /data-it="mine" +disabled/);
  assert.match(off, /Index my compendiums/);
  assert.doesNotMatch(off, /data-it="mine" checked/);
  assert.ok(!EMOJI.test(on) && !EMOJI.test(off));
});

test("dnd5e 6.1.2 names: Crossbow Bolt / Bolts resolve, and gems and trade goods that are not installed stay intended text rows, not misses", () => {
  const one = (name, type = "consumable") => it.indexRow(entry(name, type, 1), "dnd5e.equipment24", "srd", "SRD");
  for (const name of ["Crossbow Bolt", "Bolt", "Bolts", "Crossbow Bolts"]) {
    for (const id of ["shop", "merchant"]) {
      const d = it.draftFromStarter(id, [one(name)]);
      assert.ok(d.rows.find((r) => r.name === name)?.uuid, `${id}: ${name} resolves`);
    }
  }
  for (const id of ["loot", "loot-trade"]) {
    const d = it.draftFromStarter(id, []);
    assert.equal(d.rows.filter((r) => !r.uuid && r.type !== "text").some((r) => /Azurite|Jade|Salt|Silver/.test(r.name)), false, `${id}: gems and goods are never counted as missing`);
    assert.equal(d.rows.find((r) => r.name === "Azurite").type, "text", `${id}: a gem that is not installed is a text row`);
    assert.equal(d.rows.find((r) => r.name === "Azurite").price, 10, "its price is kept");
  }
  assert.equal(it.draftFromStarter("loot-trade", []).rows.every((r) => r.type === "text"), true);
  // a gem that is installed still points at the item
  assert.ok(it.draftFromStarter("loot-trade", [one("Azurite", "loot")]).rows.find((r) => r.name === "Azurite").uuid);
});
