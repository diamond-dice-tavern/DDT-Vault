import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
globalThis.game = { i18n: { localize: (k) => get(lang, k) ?? k, format: (k) => get(lang, k) ?? k }, settings: { get: () => "ddt-vault/tokens" } };
const icons = await import("../module/scripts/icons.mjs");

const item = (animated, still, img = animated) => ({ img, flags: { "ddt-vault": { icon: { animated, still } } } });

test("iconPairs: only well-formed animated -> still pairs, keyed by normalised path", () => {
  const m = icons.iconPairs([item("ddt-vault/packs/x/a-0123456789.webp", "ddt-vault/packs/x/a-1111111111.webp"), item("b.webp", 5), item(undefined, "c.webp"), { img: "z.webp" }, null,
    item("same.webp", "same.webp"), item("/worlds/w/My Icon.webp?v=2", "worlds/w/still.webp")]);
  assert.equal(m.size, 2);
  assert.equal(m.get("ddt-vault/packs/x/a-0123456789.webp"), "ddt-vault/packs/x/a-1111111111.webp");
  assert.equal(m.get("worlds/w/My Icon.webp"), "worlds/w/still.webp");
});

test("normalise: query, leading slash, percent-encoding; junk is null", () => {
  assert.equal(icons.normalise("/worlds/w/My%20Icon.webp?x=1#y"), "worlds/w/My Icon.webp");
  assert.equal(icons.normalise("%E0%A4%A.webp"), "%E0%A4%A.webp", "a bad escape is kept as written");
  assert.equal(icons.normalise(""), null);
  assert.equal(icons.normalise(7), null);
});

const img = (src, extra = {}) => { const a = { src, swapped: undefined }; return { getAttribute: (n) => (n === "src" ? a.src : null), setAttribute: (n, v) => { a.src = v; }, dataset: extra, get a() { return a; } }; };
const root = (...imgs) => ({ querySelectorAll: (sel) => (sel.includes("[data-ddt-animated]") ? imgs.filter((i) => i.dataset.ddtAnimated !== undefined) : imgs) });
const MAP = new Map([["worlds/w/a.webp", "worlds/w/a-still.webp"]]);

test("swapIn: still swaps known images and remembers the animated path; unknown images are untouched", () => {
  const a = img("/worlds/w/a.webp"), b = img("worlds/w/other.webp");
  assert.equal(icons.swapIn(root(a, b), MAP, "still"), 1);
  assert.equal(a.a.src, "worlds/w/a-still.webp");
  assert.equal(a.dataset.ddtAnimated, "/worlds/w/a.webp");
  assert.equal(b.a.src, "worlds/w/other.webp");
});

test("swapIn: animated restores only what we swapped, and does nothing when the map is empty or the root is missing", () => {
  const a = img("worlds/w/a-still.webp", { ddtAnimated: "/worlds/w/a.webp" }), b = img("worlds/w/a-still.webp");
  assert.equal(icons.swapIn(root(a, b), MAP, "animated"), 1);
  assert.equal(a.a.src, "/worlds/w/a.webp");
  assert.equal(a.dataset.ddtAnimated, undefined);
  assert.equal(b.a.src, "worlds/w/a-still.webp", "an image we did not swap stays");
  assert.equal(icons.swapIn(root(img("worlds/w/a.webp")), new Map(), "still"), 0);
  assert.equal(icons.swapIn(null, MAP, "still"), 0);
});

test("swapIn: already-swapped images are not touched twice", () => {
  const a = img("worlds/w/a-still.webp", { ddtAnimated: "x" });
  assert.equal(icons.swapIn(root(a), MAP, "still"), 0);
});

test("defaultMode and MODES", () => {
  assert.equal(icons.defaultMode(false), "animated");
  assert.equal(icons.defaultMode(true), "still");
  assert.deepEqual(icons.MODES, ["animated", "still"]);
});

test("setting strings exist", () => {
  for (const k of ["Name", "Hint", "Animated", "Still"]) assert.ok(get(lang, `DDTVAULT.Settings.Icons.${k}`), k);
});

test("touchesIcons: only img or our flag scope in a change (nested, dotted or deleted)", () => {
  assert.equal(icons.touchesIcons({ img: "a.webp" }), true);
  assert.equal(icons.touchesIcons({ flags: { "ddt-vault": { icon: {} } } }), true);
  assert.equal(icons.touchesIcons({ flags: { "-=ddt-vault": null } }), true);
  assert.equal(icons.touchesIcons({ "flags.ddt-vault.icon": {} }), true);
  assert.equal(icons.touchesIcons({ "flags.ddt-vault.icon.still": "s.webp" }), true);
  assert.equal(icons.touchesIcons({ name: "x", system: { uses: { spent: 1 } } }), false);
  assert.equal(icons.touchesIcons({ flags: { other: { a: 1 } } }), false);
  assert.equal(icons.touchesIcons(undefined), false);
});

test("hasIcon and actorHasIcons: only documents carrying the icon flag count", () => {
  assert.equal(icons.hasIcon(item("a.webp", "b.webp")), true);
  assert.equal(icons.hasIcon({ img: "a.webp", flags: { "ddt-vault": { fx: {} } } }), false);
  assert.equal(icons.hasIcon(null), false);
  assert.equal(icons.actorHasIcons({ items: [{ flags: {} }, item("a.webp", "b.webp")] }), true);
  assert.equal(icons.actorHasIcons({ items: [{ flags: {} }] }), false);
  assert.equal(icons.actorHasIcons({}), false);
});

test("pairsFor: the rendered document's own icons are added to the world map, which is not changed", () => {
  const own = item("worlds/w/t.webp", "worlds/w/t-still.webp");
  const base = new Map([["worlds/w/a.webp", "worlds/w/a-still.webp"]]);
  const itemSheet = icons.pairsFor({ document: own }, base);
  assert.equal(itemSheet.get("worlds/w/t.webp"), "worlds/w/t-still.webp");
  assert.equal(itemSheet.get("worlds/w/a.webp"), "worlds/w/a-still.webp");
  assert.equal(base.size, 1);
  const actorSheet = icons.pairsFor({ actor: { items: [own] } }, base);
  assert.equal(actorSheet.get("worlds/w/t.webp"), "worlds/w/t-still.webp");
  assert.equal(icons.pairsFor({ item: own }, base).size, 2);
  assert.equal(icons.pairsFor({ document: { name: "plain" } }, base), base, "nothing to add: the same map comes back");
  assert.equal(icons.pairsFor({}, base), base);
  assert.equal(icons.pairsFor(null, base), base);
});

// A Foundry Collection (Map subclass): iterable, has .contents, but no flatMap, map, filter, some, every or find.
class Collection extends Map {
  constructor(list = []) { super(list.map((x, i) => [x.id ?? String(i), x])); }
  [Symbol.iterator]() { return this.values(); } // as Foundry's Collection: values, not entries
  get contents() { return Array.from(this.values()); }
}

test("worldIconItems: works on Collections that have no array methods (game.items, game.actors, actor.items)", () => {
  const a = item("a.webp", "a-s.webp"), b = item("b.webp", "b-s.webp");
  const saved = globalThis.game;
  globalThis.game = { ...saved, items: new Collection([a]), actors: new Collection([{ id: "x", items: new Collection([b]) }]) };
  try {
    assert.equal(typeof globalThis.game.actors.flatMap, "undefined");
    assert.deepEqual(icons.worldIconItems(), [a, b]);
  } finally { globalThis.game = saved; }
});
