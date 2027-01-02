import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const nm = await import("../module/scripts/names.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

test("every style gives ten plausible, distinct, non-empty names, the same for the same seed", () => {
  for (const style of nm.STYLES) {
    const a = nm.generateNames({ style, seed: 42 }), b = nm.generateNames({ style, seed: 42 }), c = nm.generateNames({ style, seed: 43 });
    assert.equal(a.length, 10, style);
    assert.deepEqual(a, b, `${style} is deterministic`);
    assert.notDeepEqual(a, c, `${style} changes with the seed`);
    assert.equal(new Set(a.map((n) => n.toLowerCase())).size, 10, `${style} has no repeats`);
    for (const n of a) { assert.match(n, /^[A-Z][A-Za-z' -]{2,40}$/, `${style}: ${n}`); assert.ok(!nm.blocked(n), n); }
    assert.ok(get(lang, `DDTVAULT.Names.Style.${style}`), style);
  }
});

test("peoples have a given name and a family; places read as places", () => {
  for (const s of nm.PEOPLES) assert.ok(nm.generateNames({ style: s, seed: 5 }).every((n) => n.includes(" ")), s);
  assert.ok(nm.generateNames({ style: "tavern", seed: 1 }).every((n) => /^The /.test(n)));
  assert.ok(nm.generateNames({ style: "village", seed: 1, count: 30 }).some((n) => !n.includes(" ")), "some villages are one word");
  assert.ok(nm.generateNames({ style: "shop", seed: 2, count: 20 }).some((n) => n.includes("'s ")), "owner's shops");
});

test("gender picks the given-name list; any mixes both; unknown input falls back", () => {
  const f = nm.generateNames({ style: "elf", gender: "feminine", seed: 9, count: 20 }), m = nm.generateNames({ style: "elf", gender: "masculine", seed: 9, count: 20 });
  assert.notDeepEqual(f, m);
  assert.ok(f.every((n) => /^(Ael|Ili|Lae|Mir|Nae|Sil|Tha|Vae)/.test(n)), "feminine elves draw on their own list");
  assert.ok(m.every((n) => /^(Aer|Cal|Eld|Fae|Lor|Ryl|Tar|Val)/.test(n)));
  assert.equal(nm.generateNames({ style: "nope", gender: "zzz", seed: 1 }).length, 10);
});

test("the blocklist catches offensive and trademarked names, ignoring spaces and case, and nothing we generate matches it", () => {
  for (const bad of ["Hitler", "Mr Gan dalf", "THE NAZI INN", "Elrond Greyhale", "Fuck"]) assert.equal(nm.blocked(bad), true, bad);
  for (const ok of ["Bardiswyn Goldforge", "The Gilded Goose", "Mirabel"]) assert.equal(nm.blocked(ok), false, ok);
  let all = 0;
  for (const s of nm.STYLES) for (let seed = 1; seed <= 40; seed++) for (const n of nm.generateNames({ style: s, seed })) { all++; assert.ok(!nm.blocked(n), n); }
  assert.ok(all > 3000);
});

test("exclude keeps pinned names out of a fresh list", () => {
  const first = nm.generateNames({ style: "dwarf", seed: 1 }), next = nm.generateNames({ style: "dwarf", seed: 1, exclude: first.slice(0, 3) });
  assert.ok(first.slice(0, 3).every((n) => !next.includes(n)));
  assert.equal(next.length, 10);
});

test("the tab: style and gender controls, ten names with copy, pin and Create NPC (GM, peoples only); no emoji", () => {
  const s = nm.newNames();
  const html = nm.namesTab(s, { gm: true });
  assert.equal([...html.matchAll(/data-names-act="copy"/g)].length, 10);
  assert.equal([...html.matchAll(/data-names-act="npc"/g)].length, 10);
  assert.match(html, /data-names="gender"/); assert.match(html, /data-names-act="more"/);
  assert.doesNotMatch(html, EMOJI);
  assert.doesNotMatch(nm.namesTab(s, { gm: false }), /data-names-act="npc"/);
  s.style = "tavern"; s.list = [];
  const place = nm.namesTab(s, { gm: true });
  assert.doesNotMatch(place, /data-names-act="npc"|data-names="gender"/, "places are not NPCs and have no gender");
  assert.doesNotMatch(JSON.stringify(lang.DDTVAULT.Names), EMOJI);
});

test("generate more keeps pins; changing style redraws; pin toggles; copy reports; Create NPC is GM only and makes a blank npc", async () => {
  const s = nm.newNames(); nm.namesTab(s);
  const first = s.list.slice();
  const click = (act, name) => nm.namesClick(s, { dataset: { namesAct: act, name } }, { copy: async () => true, user: { isGM: true }, Actor: { create: async (d) => ({ name: d.name, ...d }) } });
  await click("pin", first[0]); assert.deepEqual(s.pinned, [first[0]]);
  await click("more"); assert.ok(!s.list.includes(first[0]), "a pinned name is not drawn again");
  assert.notDeepEqual(s.list, first);
  await click("pin", first[0]); assert.deepEqual(s.pinned, []);
  await click("copy", "Bardiswyn"); assert.match(s.msg, /Copied Bardiswyn/);
  let made;
  await nm.namesClick(s, { dataset: { namesAct: "npc", name: "Tovi Brookbottom" } }, { user: { isGM: true }, Actor: { create: async (d) => (made = d) } });
  assert.equal(made.type, "npc"); assert.equal(made.name, "Tovi Brookbottom"); assert.match(s.msg, /Created the NPC/);
  made = null;
  await nm.namesClick(s, { dataset: { namesAct: "npc", name: "x" } }, { user: { isGM: false }, Actor: { create: async (d) => (made = d) } });
  assert.equal(made, null); assert.match(s.msg, /Only the GM/);
  const el = { dataset: { names: "style" }, value: "dwarf" };
  assert.equal(nm.namesInput(s, el), true); assert.equal(s.style, "dwarf"); assert.deepEqual(s.list, []);
  el.value = "bogus"; nm.namesInput(s, el); assert.equal(s.style, "dwarf");
});
