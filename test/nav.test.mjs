import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const nav = await import("../module/scripts/nav.mjs");
const sb = await import("../module/scripts/search-box.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

test("3A: four content tabs on the first row, five entries under Advanced", () => {
  assert.deepEqual(nav.mainTabs(true).map((t) => t.id), ["browse", "adventures", "maps", "patron"]);
  assert.deepEqual(nav.advancedTabs(true).map((t) => t.id), ["toolkit", "fx", "macros", "scan", "modules"]);
  for (const t of [...nav.MAIN_TABS, ...nav.ADVANCED]) { assert.ok(get(lang, `DDTVAULT.${t.label}`), t.label); assert.match(t.icon, /^fa-/); }
  for (const a of nav.ADVANCED) assert.ok(get(lang, `DDTVAULT.${a.text}`), a.text);
  assert.equal(fmt("DDTVAULT.Tab.Tokens"), "Tokens");
});

test("players see Tokens and Premium, and Advanced holds only what they could use before (Toolkit, Scan, Your modules)", () => {
  assert.deepEqual(nav.mainTabs(false).map((t) => t.id), ["browse", "patron"]);
  assert.deepEqual(nav.advancedTabs(false).map((t) => t.id), ["toolkit", "scan", "modules"]);
  assert.equal(nav.allowed("macros", false), false);
  assert.equal(nav.allowed("forge", false), false);
  assert.equal(nav.allowed("forge", true), true);
  assert.equal(nav.allowed("itemtables", true), true);
  assert.equal(nav.allowed("nope", true), false);
});

test("Forge, Decks and Item tables belong to the Toolkit entry; first-row tabs belong to none", () => {
  for (const t of ["forge", "decks", "itemtables", "toolkit"]) assert.equal(nav.advancedOf(t), "toolkit");
  assert.equal(nav.advancedOf("fx"), "fx");
  assert.equal(nav.advancedOf("browse"), null);
});

test("the last place is kept per client, made safe, and remembers the last Advanced entry", () => {
  assert.deepEqual(nav.cleanNav(undefined), { tab: "browse", adv: "toolkit" });
  assert.deepEqual(nav.cleanNav("ddt-vault/tokens"), { tab: "browse", adv: "toolkit" });
  assert.deepEqual(nav.cleanNav({ tab: "macros", adv: "macros" }, false), { tab: "browse", adv: "toolkit" }, "a player cannot be put on a GM tab");
  let at = nav.remember({}, "fx");
  assert.deepEqual(at, { tab: "fx", adv: "fx" });
  at = nav.remember(at, "maps");
  assert.deepEqual(at, { tab: "maps", adv: "fx" }, "a first-row tab keeps the last Advanced entry");
  at = nav.remember(at, "forge");
  assert.deepEqual(at, { tab: "forge", adv: "toolkit" });
  assert.deepEqual(nav.remember(at, "bogus"), at);
});

test("navHtml: tabs, a menu button that says it opens a menu, entries only when open, current entry marked, no emoji", () => {
  const closed = nav.navHtml({ tab: "browse", gm: true });
  assert.match(closed, /role="tablist"/);
  assert.equal([...closed.matchAll(/role="tab"/g)].length, 4);
  assert.match(closed, /data-action="nav-adv" aria-haspopup="menu" aria-expanded="false"/);
  assert.doesNotMatch(closed, /role="menu"/);
  const open = nav.navHtml({ tab: "decks", gm: true, open: true, last: "fx" });
  assert.match(open, /aria-expanded="true"/);
  assert.equal([...open.matchAll(/role="menuitemradio"/g)].length, 5);
  assert.match(open, /data-tab="toolkit" aria-checked="true"/, "Decks sits inside the Toolkit entry");
  assert.match(open, /data-tab="fx" aria-checked="false" data-last="1"/);
  assert.doesNotMatch(open, EMOJI);
  assert.equal([...nav.navHtml({ tab: "browse", gm: false, open: true }).matchAll(/role="menuitemradio"/g)].length, 3);
});

test("the search box: the same markup and keys for tokens and items", () => {
  const groups = [{ kind: "Items", items: [{ kind: "item", label: "Longsword", hint: "15 gp" }, { kind: "item", label: "Longbow", count: 2 }] }];
  const html = sb.searchBoxHtml({ id: "q", value: "lo", placeholder: "p", label: "Search", data: { key: "data-it", value: "text" }, focus: "x", groups, active: 1, listLabel: "Items" });
  assert.match(html, /role="combobox"[^>]*aria-expanded="true"[^>]*aria-activedescendant="q-sugg-1"/);
  assert.match(html, /data-it="text"/);
  assert.equal([...html.matchAll(/data-suggest="\d"/g)].length, 2);
  assert.match(html, /id="q-sugg-1" role="option" aria-selected="true"|role="option" id="q-sugg-1" aria-selected="true"/);
  assert.match(sb.searchBoxHtml({ id: "q", label: "S", placeholder: "p", data: { key: "a", value: "b" }, focus: "x" }), /aria-expanded="false"/);
  const s = { sugOpen: false, sugIndex: 0 };
  assert.equal(sb.sugKey(s, "ArrowDown", 3), "render"); assert.equal(s.sugOpen, true);
  assert.equal(sb.sugKey(s, "ArrowDown", 3), "render"); assert.equal(s.sugIndex, 1);
  assert.equal(sb.sugKey(s, "ArrowUp", 3), "render"); assert.equal(sb.sugKey(s, "ArrowUp", 3), "render"); assert.equal(s.sugIndex, 2, "wraps");
  assert.deepEqual(sb.sugKey(s, "Enter", 3), { pick: 2 });
  assert.equal(sb.sugKey(s, "Escape", 3), "close"); assert.equal(s.sugOpen, false);
  assert.equal(sb.sugKey(s, "Enter", 3), null);
  assert.equal(sb.sugKey(s, "a", 3), null);
});
