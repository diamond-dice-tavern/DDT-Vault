import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const gl = await import("../module/scripts/guide-links.mjs");
const nav = await import("../module/scripts/nav.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

test("the chapter ids are the agreed set, and the base is the site's guide", () => {
  assert.deepEqual(gl.GUIDE_ANCHORS, ["start", "tokens", "adventures", "map-packs", "premium", "macros", "macro-editor", "effects", "item-tables", "forge", "names", "encounters", "loot", "scan", "modules", "settings"]);
  assert.equal(gl.GUIDE_BASE, "https://tavern.woodlandwilds.com/workshop/vault/guide/");
  assert.equal(gl.guideUrl("forge"), "https://tavern.woodlandwilds.com/workshop/vault/guide/#forge");
});

test("every main tab, every Advanced panel and every Toolkit view has a Guide link to a known chapter, opening a new tab", () => {
  const tabs = [...nav.MAIN_TABS, ...nav.ADVANCED].map((t) => t.id).concat(Object.keys(nav.SUBVIEWS));
  for (const t of tabs) {
    assert.ok(gl.GUIDE_ANCHORS.includes(gl.anchorFor(t)) && gl.TAB_ANCHOR[t], `chapter for ${t}`);
    const html = gl.guideLinkHtml(t);
    assert.match(html, /<a [^>]*href="https:\/\/tavern\.woodlandwilds\.com\/workshop\/vault\/guide\/#[a-z-]+"/, t);
    assert.match(html, /target="_blank"/, t);
    assert.match(html, /rel="noopener"/, t);
    assert.match(html, />\s*<i class="fa-solid fa-book" inert><\/i> Guide</, t);
    assert.doesNotMatch(html, EMOJI);
  }
  assert.equal(gl.anchorFor("itemtables"), "item-tables");
  assert.equal(gl.anchorFor("macros"), "macros");
  assert.equal(gl.anchorFor("macros", { editor: true }), "macro-editor");
  assert.equal(gl.anchorFor("nope"), "start");
});

test("How to use the Vault opens the start chapter in a new tab", () => {
  const html = gl.startLinkHtml();
  assert.match(html, /href="[^"]+guide\/#start"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /How to use the Vault/);
  assert.doesNotMatch(html, EMOJI);
});

test("the window puts the Guide link in the header and the start link in the footer", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /guideLinkHtml\(this\.state\.tab/);
  assert.match(src, /startLinkHtml\(\)/);
});

test("the Guide control sits in the same toolbar container as Report and Patreon, after them, styled as a toolbar button", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  const m = src.match(/<div class="ddt-vault-headbtns">(.*?)<\/div>`/s);
  assert.ok(m, "header toolbar container");
  const row = m[1];
  const at = (re) => row.search(re);
  assert.ok(at(/tk-report/) >= 0 && at(/data-tab="patron"/) > at(/tk-report/) && at(/guideLinkHtml\(/) > at(/data-tab="patron"/), "order Report, Patreon, Guide");
  assert.equal((src.match(/guideLinkHtml\(/g) || []).length, 1, "the old placement is gone");
  assert.match(gl.guideLinkHtml("browse"), /class="ddt-vault-guidelink ddt-vault-guidebtn"/);
  assert.match(gl.GUIDE_LINK_STYLE, /a\.ddt-vault-guidebtn \{[^}]*height:28px[^}]*font-size:13px/);
});

const SIBLING = new URL("../../DiamondDiceTavern/site/src/pages/workshop/vault/guide.astro", import.meta.url);
test("every chapter id exists in the site's guide page", { skip: !fs.existsSync(SIBLING) && "workshop site not found beside the Vault; skipped" }, () => {
  const page = fs.readFileSync(SIBLING, "utf8");
  for (const id of gl.GUIDE_ANCHORS) assert.match(page, new RegExp(`<h2 id="${id}"`), `guide.astro lacks id="${id}"`);
});
