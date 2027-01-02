import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
const settings = new Map();
globalThis.Hooks = { on() {}, once() {}, off() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: (_id, k) => settings.get(k), set: async (_id, k, v) => { settings.set(k, v); } }, modules: new Map(), packs: new Map(), actors: [], folders: [] };
const it = await import("../module/scripts/item-tables.mjs");
const D = await import("../module/scripts/decks.mjs");
const C = await import("../module/scripts/decks-custom.mjs");
const data = await import("../module/scripts/decks-data.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const SRD = [{ uuid: "Compendium.x.Item.a", name: "Dagger", type: "weapon", img: "d.webp", price: 2, weight: 1, rarity: "", src: "srd", pack: "SRD" }];

test("a ready-made item table is read only: no rows change, no save, and it says how to make it your own", () => {
  const d = it.draftFromStarter("shop", SRD);
  assert.equal(d.readonly, true);
  const n = d.rows.length;
  assert.equal(it.addRow(d, SRD[0]), false);
  it.removeRow(d, 0);
  assert.equal(it.setField(d, 0, "price", 999), false);
  assert.equal(d.rows.length, n);
  const s = it.newItemTables();
  s.draft = d;
  const html = it.itemTablesTab(s, { items: SRD, saved: [], gm: true });
  assert.match(html, /data-it-act="duplicate"/);
  assert.match(html, /Duplicate to customise/);
  assert.match(html, /Duplicate a table to add your own items/);
  assert.match(html, /data-it-act="save" disabled/);
  assert.match(html, /data-it="price"[^>]*disabled|disabled[^>]*data-it="price"/);
  assert.equal(it.itemInput(s, { dataset: { it: "price", i: "0" }, value: "999" }, "change"), true);
  assert.notEqual(d.rows[0].price, 999, "typing into a read-only row changes nothing");
  assert.ok(!EMOJI.test(html));
});

test("Duplicate to customise makes an editable copy with its own name and no link to the original", () => {
  const d = it.draftFromStarter("apothecary", SRD), copy = it.duplicateDraft(d);
  assert.equal(copy.readonly, false);
  assert.equal(copy.id, null);
  assert.equal(copy.starter, null);
  assert.match(copy.name, /\(copy\)$/);
  assert.equal(copy.rows.length, d.rows.length);
  assert.equal(it.addRow(copy, SRD[0]), true, "the copy takes new items");
  assert.equal(d.rows.length, copy.rows.length - 1, "the original is untouched");
  copy.rows[0].price = 7;
  assert.notEqual(d.rows[0].price, 7);
  assert.equal(it.setField(copy, 0, "price", 11), true);
  const s = it.newItemTables();
  s.draft = copy;
  assert.doesNotMatch(it.itemTablesTab(s, { items: SRD, saved: [], gm: true }), /data-it-act="duplicate"/);
});

test("a saved table read back is editable; a starter's copy can be saved", () => {
  const back = it.draftFromTable({ id: "t1", name: "Mine", flags: { "ddt-vault": { itemTable: true, kind: "roll", rows: [{ name: "Rope", price: 1 }] } } });
  assert.equal(back.readonly, false);
});

test("Decks: a built-in environment table is read only with Duplicate; the copy is kept, editable and drawn from exactly", async () => {
  settings.clear();
  const s = D.newDecks();
  s.setting = "forest";
  const html = D.decksTab(s, { list: [] });
  assert.match(html, /data-deck-act="table-duplicate"/);
  assert.match(html, /Duplicate to customise/);
  assert.doesNotMatch(html, /data-deck-act="table-remove"/);
  await D.decksClick(s, { dataset: { deckAct: "table-duplicate" } }, { list: [] });
  assert.ok(C.isCustom(s.setting));
  const def = s.customs[s.setting];
  assert.match(def.name, /^Copy of /);
  assert.equal(settings.get("decksCustom").tables[s.setting].name, def.name, "kept in the world setting");
  assert.ok(data.SETTINGS.forest.themes[0].pool.some(([n]) => n === "Wolf"), "the built-in table is untouched");
  const mine = D.decksTab(s, { list: [] });
  assert.match(mine, /data-deck-act="table-remove"/);
  assert.match(mine, /data-deck="tableName"/);
  assert.match(mine, /Mine: Copy of /, "listed in the setting select");
  // removing a creature
  const before = def.themes[0].pool.length;
  await D.decksClick(s, { dataset: { deckAct: "table-remove", theme: def.themes[0].id, name: "Wolf" } }, { list: [] });
  assert.equal(def.themes[0].pool.length, before - 1);
  assert.ok(data.SETTINGS.forest.themes[0].pool.some(([n]) => n === "Wolf"));
  // drawing uses only the copy's own creatures
  const allowed = new Set(def.themes.flatMap((t) => t.pool.map(([n]) => n)));
  const have = new Set(allowed);
  for (const n of allowed) have.add(n.toLowerCase());
  const card = D.drawEncounter({ setting: s.setting, level: 3, size: 4, difficulty: "medium", seed: 5, have: new Set([...allowed].map((n) => n.toLowerCase())), def });
  assert.ok(card && card.members.every((m) => allowed.has(m.name)), "only its own creatures");
  assert.ok(!card.members.some((m) => m.name === "Wolf"), "a removed creature is never drawn");
  // adding from the search
  s.rows = [{ kind: "Actor", uuid: "Compendium.dnd5e.actors24.Actor.Ogre", id: "Ogre", name: "Ogre", cr: 2, ctype: "giant", src: "srd", packId: "dnd5e.actors24", pack: "SRD" }];
  await D.decksClick(s, { dataset: { deckAct: "table-add", uuid: s.rows[0].uuid } }, { list: [] });
  assert.ok(def.themes.some((t) => t.pool.some(([n]) => n === "Ogre")));
  assert.match(s.msg, /Added Ogre/);
  await D.decksClick(s, { dataset: { deckAct: "table-add", uuid: s.rows[0].uuid } }, { list: [] });
  assert.match(s.msg, /already in/);
  // delete goes back to the built-in
  await D.decksClick(s, { dataset: { deckAct: "table-delete" } }, { list: [] });
  assert.equal(s.setting, "forest");
  assert.deepEqual(settings.get("decksCustom").tables, {});
});

test("the copy keeps a table with at least one creature, and a renamed table is saved", () => {
  const made = C.copySetting("cave", {}, 1);
  const def = made.def;
  for (const t of [...def.themes]) for (const [n] of [...t.pool]) C.removeCreature(def, t.id, n);
  assert.equal(def.themes.reduce((n, t) => n + t.pool.length, 0), 1, "the last creature stays");
  C.renameSetting(def, "  My   caves ");
  assert.equal(def.name, "My caves");
  assert.equal(C.copySetting("nope", {}), null);
});
