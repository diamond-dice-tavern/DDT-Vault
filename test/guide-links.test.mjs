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

test("the footer has no guide link and the Fan Content notice is unchanged", () => {
  assert.equal(gl.startLinkHtml, undefined);
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  const foot = src.match(/<footer[^>]*>(.*?)<\/footer>/s)[1];
  assert.doesNotMatch(foot, /guide|startLink|<a /i);
  assert.equal(lang.DDTVAULT.Notice,
    "Diamond Dice Tavern Vault is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. \u00a9Wizards of the Coast LLC.");
  assert.equal(lang.DDTVAULT.GmGuide.Start, undefined);
});

test("the footer notice spans the full width and only wraps when the window is too narrow", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  const rule = src.match(/\.ddt-vault-notice\s*\{([^}]*)\}/)[1];
  assert.doesNotMatch(rule, /white-space:\s*nowrap/);
  assert.doesNotMatch(gl.GUIDE_LINK_STYLE, /ddt-vault-foot/);
  assert.match(src, /<footer class="ddt-vault-notice">/);
});

test("the window puts the Guide link in the header, following the tab", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /guideLinkHtml\(this\.state\.tab/);
  assert.doesNotMatch(src, /startLinkHtml/);
  assert.match(gl.guideLinkHtml("toolkit"), /guide\/#start"/);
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
  assert.match(gl.GUIDE_LINK_STYLE, /a\.ddt-vault-guidebtn \{[^}]*height:34px[^}]*font-size:13px/);
});

const SIBLING = new URL("../../DiamondDiceTavern/site/src/pages/workshop/vault/guide.astro", import.meta.url);
test("every chapter id exists in the site's guide page", { skip: !fs.existsSync(SIBLING) && "workshop site not found beside the Vault; skipped" }, () => {
  const page = fs.readFileSync(SIBLING, "utf8");
  for (const id of gl.GUIDE_ANCHORS) assert.match(page, new RegExp(`<h2 id="${id}"`), `guide.astro lacks id="${id}"`);
});

test("every action + Undo pair sits in one shared .ddt-vault-actrow row, beside its action", () => {
  const dir = new URL("../module/scripts/", import.meta.url);
  const found = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".mjs"))) {
    const lines = fs.readFileSync(new URL(f, dir), "utf8").split("\n");
    lines.forEach((ln, i) => {
      if (!/<button[^>]*(data-action|data-forge-act|data-enc-act)="(tk-art-undo|undo|place-undo)"|btn\("undo"/.test(ln)) return;
      const ctx = lines.slice(Math.max(0, i - 6), i + 1).join("\n");
      assert.match(ctx, /ddt-vault-actrow/, `${f}:${i + 1} Undo is not in an actrow`);
      found.push(f);
      if (f !== "fx-browser.mjs") assert.match(lines.slice(Math.max(0, i - 6), i).join("\n") + ln.slice(0, ln.indexOf("data-") ), /<button/, `${f}:${i + 1} Undo has no action button before it in the row`);
    });
  }
  assert.deepEqual(found.sort(), ["art-order.mjs", "automation.mjs", "encounter-gen.mjs", "forge.mjs", "fx-browser.mjs"]);
  const nav = fs.readFileSync(new URL("nav.mjs", dir), "utf8");
  assert.match(nav, /\.ddt-vault-actrow \{[^}]*display:flex[^}]*gap:8px/);
});

test("buttons inside an actrow size to their content, never full width; the Forge trio shares one row", () => {
  const nav = fs.readFileSync(new URL("../module/scripts/nav.mjs", import.meta.url), "utf8");
  const rule = nav.match(/\.ddt-vault-root \.ddt-vault-actrow > button \{([^}]*)\}/);
  assert.ok(rule, "no actrow button rule");
  assert.match(rule[1], /flex:0 1 auto/);
  assert.match(rule[1], /width:auto/);
  assert.doesNotMatch(rule[1], /(^|[ ;])width:100%/);
  const dir = new URL("../module/scripts/", import.meta.url);
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".mjs"))) {
    const src = fs.readFileSync(new URL(f, dir), "utf8");
    for (const m of src.matchAll(/<div class="[^"]*ddt-vault-actrow[^"]*"[^>]*>([\s\S]*?)<\/div>/g)) {
      for (const b of m[1].matchAll(/<button[^>]*>/g)) assert.doesNotMatch(b[0], /width:\s*100%|ddt-vault-full|\bfull\b/, `${f}: full-width button in actrow`);
    }
  }
  const forge = fs.readFileSync(new URL("forge.mjs", dir), "utf8");
  const row = forge.match(/<div class="ddt-forge-actions ddt-vault-actrow">([\s\S]*?)<\/div>/)[1];
  for (const a of ["create", "reroll", "undo"]) assert.match(row, new RegExp(`data-forge-act="${a}"`));
  assert.equal((row.match(/<button/g) || []).length, 3);
});
