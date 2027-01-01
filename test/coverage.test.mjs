import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

installFoundry({ isGM: true });
const C = await import("../module/scripts/coverage.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
const lang = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (k) => k.split(".").reduce((v, p) => v?.[p], lang.DDTVAULT);
globalThis.game.i18n = { localize: (k) => get(k.replace("DDTVAULT.", "")) ?? k, format: (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(k.replace("DDTVAULT.", "")) ?? k) };

const env = (o = {}) => ({ mode: "fill", data: DATA, user: { id: "gm" }, known: new Set(["disk.ember"]), has: (k) => k === "bolt.ember", aa: { active: false }, ...o });
const act = (id, type = "save", extra = {}) => ({ id, type, name: id, damage: { parts: [] }, target: {}, ...extra });
const item = (name, type, activities, extra = {}) => ({ name, type, uuid: `Item.${name}`, flags: {}, identifier: name.toLowerCase().replace(/ /g, "-"), system: { school: "evo", activities, identifier: name.toLowerCase().replace(/ /g, "-") }, isOwner: true, ...extra });
const SPELL = Object.keys(DATA.spells)[0];
const fb = item(SPELL, "spell", [act("a1", "attack", { attack: { type: { value: "ranged" } }, damage: { parts: [{ types: new Set(["fire"]) }] } })]);

test("own flag wins, per activity or all", () => {
  const i = item("Rod", "weapon", [act("a1")], { flags: { "ddt-vault": { fx: { a1: { cast: "disk.ember" } } } } });
  const r = C.classify(i, i.system.activities[0], env());
  assert.equal(r.state, "own");
  assert.equal(r.ready, "get"); // published, not downloaded
  const w = item("Rod", "weapon", [act("zz")], { flags: { "ddt-vault": { fx: { "*": { impact: "bolt.ember" } } } } });
  assert.deepEqual([C.classify(w, w.system.activities[0], env()).state, C.classify(w, w.system.activities[0], env()).ready], ["own", "ready"]);
});

test("a flagged item with no entry for the activity plays nothing of ours", () => {
  const i = item("Rod", "weapon", [act("a2")], { flags: { "ddt-vault": { fx: { a1: { cast: "disk.ember" } } } } });
  assert.equal(C.classify(i, i.system.activities[0], env()).state, "nothing");
});

test("auto: the table's recipe, its key source and install state", () => {
  const r = C.classify(fb, fb.system.activities[0], env());
  assert.equal(r.state, "auto");
  assert.equal(r.source, "spell"); assert.ok(r.keys.length);
  assert.ok(r.keys.length);
  assert.ok(["ready", "get", "none"].includes(r.ready));
  const ready = C.classify(fb, fb.system.activities[0], env({ has: () => true }));
  assert.equal(ready.ready, "ready");
  assert.equal(C.classify(fb, fb.system.activities[0], env({ known: new Set(), has: () => false })).ready, "none");
});

test("nothing: no recipe, no AA", () => {
  const feat = item("Quiet Thought", "feat", [act("s1")]);
  assert.equal(C.classify(feat, feat.system.activities[0], env()).state, "nothing");
});

test("autoFx off: the table is not counted", () => {
  assert.equal(C.classify(fb, fb.system.activities[0], env({ mode: "off" })).state, "nothing");
});

const AA_ENV = (labels) => ({ active: true, AA: { AutorecManager: { getAutorecEntries: () => ({ version: 5, melee: labels.map((label) => ({ label })), aefx: [{ label: "Bless" }] }) } } });
test("Automated Animations: by name in fill mode, customised in any mode, and it loses to nothing when it does not know the name", () => {
  const sword = item("Moonblade", "weapon", [act("m1", "attack")]);
  assert.equal(C.classify(sword, sword.system.activities[0], env({ aa: AA_ENV(["Moonblade"]) })).state, "aa");
  assert.equal(C.classify(sword, sword.system.activities[0], env({ aa: AA_ENV(["Other"]) })).state, "nothing");
  const fireBolt = { ...fb, flags: { autoanimations: { version: 5, isCustomized: true } } };
  assert.equal(C.classify(fireBolt, fireBolt.system.activities[0], env({ aa: AA_ENV([]) })).state, "aa");
  // fill: AA wins over our recipe when it handles the name; ours: our recipe wins
  assert.equal(C.classify(fb, fb.system.activities[0], env({ aa: AA_ENV([SPELL]) })).state, "aa");
  assert.equal(C.classify(fb, fb.system.activities[0], env({ mode: "ours", aa: AA_ENV([SPELL]) })).state, "auto");
});

test("statuses: our condition table, else AA's effect menu, else nothing", () => {
  const prone = { name: "Prone", statuses: new Set(["prone"]), disabled: false };
  const status = Object.keys(DATA.conditions)[0];
  const hit = { name: "X", statuses: new Set([status]), disabled: false };
  assert.equal(C.classifyEffect(hit, env()).state, "auto");
  assert.equal(C.classifyEffect({ name: "Zzzz", statuses: new Set(["zzzz"]) }, env()).state, "nothing");
  assert.equal(C.classifyEffect({ name: "Zork", statuses: new Set(["zzzz"]) }, env({ aa: { ...AA_ENV([]), AA: { AutorecManager: { getAutorecEntries: () => ({ version: 5, aefx: [{ label: "Zork" }] }) } } } })).state, "aa");
  assert.ok(prone);
});

test("DDB items are never editable", () => {
  const user = { id: "gm" };
  assert.equal(C.editable(item("A", "weapon", []), user), true);
  assert.equal(C.editable(item("A", "weapon", [], { flags: { ddbimporter: { id: 1 } } }), user), false);
  assert.equal(C.editable(item("A", "weapon", [], { flags: { ddbimporter: { ignoreItemImport: true } } }), user), false);
  assert.equal(C.editable(item("A", "weapon", [], { parent: { flags: { ddbimporter: {} } } }), user), false);
  assert.equal(C.editable(item("A", "weapon", [], { pack: "world.ddb-items" }), user), false);
  assert.equal(C.editable(item("A", "weapon", [], { canUserModify: () => false }), user), false);
  const rows = C.itemRows(item("A", "spell", [act("x")], { flags: { ddbimporter: { id: 1 } } }), env());
  assert.equal(rows[0].editable, false);
  assert.equal(rows[0].ddb, true);
  assert.match(C.coverageHtml({ rows, nothing: false, actor: "*", type: "", limit: 40 }), /never edited/);
  assert.doesNotMatch(C.coverageHtml({ rows, nothing: false, actor: "*", type: "", limit: 40 }), /data-cov-pick/);
});

test("rows: only attack, save, damage and heal activities; actors and effects included", async () => {
  const torvi = { id: "t", name: "Torvi", items: { contents: [item("Fire Bolt", "spell", [act("a1", "attack"), act("u1", "utility")])] }, effects: { contents: [{ name: "Prone", uuid: "E.1", statuses: new Set(["prone"]) }, { name: "Prone 2", uuid: "E.2", statuses: new Set(["prone"]) }] } };
  const rows = await C.buildRows({ items: [item("Rod", "weapon", [act("a1", "attack")])], actors: [torvi] }, env(), { every: 1, yielder: async () => {} });
  assert.deepEqual(rows.map((r) => [r.kind, r.itemName, r.actorName]), [["item", "Rod", ""], ["item", "Fire Bolt", "Torvi"], ["effect", "Prone", "Torvi"]]);
  const c = C.counts(rows);
  assert.equal(Object.values(c).reduce((a, b) => a + b, 0), 3);
});

test("filters, facets and paging", () => {
  const rows = [
    { state: "nothing", actorId: "", itemType: "weapon", actorName: "" }, { state: "auto", actorId: "t", actorName: "Torvi", itemType: "spell" },
    { state: "nothing", actorId: "t", actorName: "Torvi", itemType: "feat" },
  ];
  assert.equal(C.filterRows(rows, { nothing: true }).length, 2);
  assert.equal(C.filterRows(rows, { actor: "" }).length, 1);
  assert.equal(C.filterRows(rows, { actor: "t", type: "feat" }).length, 1);
  assert.deepEqual(C.facets(rows), { actors: [["t", "Torvi"]], types: ["feat", "spell", "weapon"] });
  const s = C.newCoverage();
  assert.equal(C.coverageInput(s, { dataset: { covAct: "more" } }), "render");
  assert.equal(s.limit, C.PAGE * 2);
  assert.equal(C.coverageInput(s, { dataset: { cov: "type" }, value: "spell" }), "render");
  assert.equal(s.limit, C.PAGE);
  assert.deepEqual(C.coverageInput(s, { dataset: { covPick: "Item.x" } }), { pick: "Item.x" });
  assert.equal(C.coverageInput(s, { dataset: { covAct: "refresh" } }), "reload");
});

test("a big world pages: thousands of rows draw one page", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({ kind: "item", uuid: `I.${i}`, itemName: `n${i}`, itemType: "weapon", activityName: "a", state: "nothing", keys: [], editable: true }));
  const html = C.coverageHtml({ rows, nothing: false, actor: "*", type: "", limit: C.PAGE }, "fill");
  assert.equal((html.match(/data-cov-pick/g) ?? []).length, C.PAGE);
  assert.match(html, /Showing 40 of 5000/);
});

test("every coverage string exists", () => {
  const src = readFileSync(new URL("../module/scripts/coverage.mjs", import.meta.url), "utf8");
  for (const [, k] of src.matchAll(/L\("(Coverage\.[\w.]+)"/g)) assert.ok(get(k), k);
  for (const k of ["Title", "Text", "Button"]) assert.ok(get(`Toolkit.Coverage.${k}`));
  for (const s of C.STATES) assert.ok(get(`Coverage.State.${s}`));
  for (const s of ["ready", "get", "none"]) assert.ok(get(`Coverage.Ready.${s}`));
  for (const s of ["spell", "weapon", "natural", "shape"]) assert.ok(get(`Coverage.Source.${s}`));
});
