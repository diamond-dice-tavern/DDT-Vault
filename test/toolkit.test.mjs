import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const manifest = JSON.parse(fs.readFileSync(new URL("../module/module.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => "ddt-vault/tokens" }, modules: new Map(), packs: new Map() };
const tk = await import("../module/scripts/toolkit.mjs");

test("name: shown as Vault & DM Toolkit, id unchanged", () => {
  assert.equal(manifest.id, "ddt-vault");
  assert.equal(manifest.title, "Diamond Dice Tavern Vault & DM Toolkit");
  assert.equal(lang.DDTVAULT.Title, "Diamond Dice Tavern Vault & DM Toolkit");
});

test("guide links point at the real site pages", () => {
  assert.deepEqual(tk.GUIDE_LINKS.map((g) => g.url), [
    "https://tavern.woodlandwilds.com/workshop/guides/hosting/",
    "https://tavern.woodlandwilds.com/workshop/guides/players/",
    "https://tavern.woodlandwilds.com/workshop/vault/guide/",
  ]);
});

test("every toolkit string exists in en.json", () => {
  for (const c of tk.CARDS) for (const k of [c.title, c.text, c.button]) assert.ok(get(lang, `DDTVAULT.${k}`), k);
  for (const g of tk.GUIDE_LINKS) assert.ok(get(lang, `DDTVAULT.${g.label}`), g.label);
  for (const t of tk.TIPS) assert.ok(get(lang, `DDTVAULT.${t}`), t);
});

test("toolkitTab: eight cards with a button each, links open in a new tab safely, GM-only cards hidden for players", () => {
  const html = tk.toolkitTab({ gm: true, patron: { linked: true, level: 1, expired: false } });
  for (const a of ["tk-forge", "tk-decks", "tk-import", "tk-starter", "tk-assign", "tk-wards", "tk-automation", "tk-scan"]) assert.match(html, new RegExp(`data-action="${a}"`));
  assert.equal([...html.matchAll(/<article/g)].length, 8);
  assert.match(html, /target="_blank" rel="noopener"/);
  assert.match(html, /aria-labelledby/);
  const player = tk.toolkitTab({ gm: false, patron: { linked: false, level: -1 } });
  assert.doesNotMatch(player, /data-action="tk-forge"/);
  assert.doesNotMatch(player, /data-action="tk-decks"/);
  assert.doesNotMatch(player, /data-action="tk-automation"/, "the automation check is GM only");
  assert.doesNotMatch(player, /tk-starter|tk-assign/, "importing and assigning are the GM's");
});

test("pack import card shows its gate and never offers a bypass", () => {
  const gate = (p) => tk.importGate(p);
  assert.equal(gate({ linked: false, level: -1 }), "NotLinked");
  assert.equal(gate({ linked: true, level: -1 }), "NotMember");
  assert.equal(gate({ linked: true, level: 0, expired: false }), "FreeMember", "a free member is not shown as ready");
  assert.match(lang.DDTVAULT.Toolkit.Gate.FreeMember, /Patron tab/, "honest wording that points to the Patron tab");
  assert.equal(gate({ linked: true, level: 1, expired: true }), "Expired");
  assert.equal(gate({ linked: true, level: 1, expired: false }), "Ready");
  const locked = tk.toolkitTab({ gm: true, patron: { linked: false, level: -1 } });
  assert.match(locked, /Needs a linked Patreon/);
  // the button still goes to the Patron tab, where the real check happens
  assert.equal(tk.target("tk-import").tab, "patron");
});

test("targets: each card opens the existing entry point", () => {
  assert.deepEqual(tk.target("tk-automation"), { automation: true });
  assert.deepEqual(tk.target("tk-forge"), { tab: "forge" });
  assert.deepEqual(tk.target("tk-decks"), { tab: "decks" });
  assert.deepEqual(tk.target("tk-scan"), { tab: "scan", source: "packs" });
  assert.deepEqual(tk.target("tk-import"), { tab: "patron" });
  assert.equal(tk.target("tk-wards").wards, true);
  assert.equal(tk.target("nope"), null);
});

test("wardActor: picks the selected token's actor holding the book, else the player's character", () => {
  const book = { system: { identifier: "book-of-wards" } };
  const a = { id: "a", items: [book] }, b = { id: "b", items: [] };
  assert.equal(tk.wardActor([{ actor: b }, { actor: a }], null), a);
  assert.equal(tk.wardActor([], a), a);
  assert.equal(tk.wardActor([{ actor: b }], b), null);
});

test("openVault(tab): a new window starts on that tab; an open one is switched to it", async () => {
  const vault = await import("../module/scripts/vault.mjs");
  const made = [];
  const orig = vault.VaultApp.prototype.render;
  vault.VaultApp.prototype.render = function (o) { made.push(this); return Promise.resolve(o); };
  globalThis.foundry.applications.instances.clear();
  await vault.openVault("toolkit");
  assert.equal(made.at(-1).state.tab, "toolkit");
  await vault.openVault();
  assert.equal(made.at(-1).state.tab, "browse");
  globalThis.foundry.applications.instances.set("ddt-vault-vault", made.at(-1));
  await vault.openVault("toolkit");
  assert.equal(made.at(-1).state.tab, "toolkit");
  vault.VaultApp.prototype.render = orig;
  globalThis.foundry.applications.instances.clear();
});

test("the Wards card refuses on scenes that are not pack scenes", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("#openTool(tk) {"), src.indexOf("this.state.tab = tk.tab"));
  assert.match(body, /isPackScene\(canvas\.scene\)/);
  assert.match(body, /L\("Wards\.NotHere"\)/);
});

test("starter card: coming soon until the free index lists a pack, then Import, Update, or Import again", () => {
  const pack = { slug: "starter", rev: "r2" };
  assert.deepEqual(tk.starterState(null, []), { mode: "soon", label: "Toolkit.Starter.Soon", disabled: true });
  assert.equal(tk.starterState(pack, []).mode, "import");
  assert.equal(tk.starterState(pack, [{ flags: { "ddt-vault": { pack: "other", rev: "r2" } } }]).mode, "import");
  assert.equal(tk.starterState(pack, [{ flags: { "ddt-vault": { pack: "starter", rev: "r1" } } }]).mode, "update");
  assert.equal(tk.starterState(pack, [{ flags: { "ddt-vault": { pack: "starter", rev: "r2" } } }]).mode, "again");
  const busy = tk.starterState(pack, [], "Importing 3 of 9");
  assert.deepEqual([busy.mode, busy.disabled, busy.text], ["busy", true, "Importing 3 of 9"]);
  const soon = tk.toolkitTab({ gm: true, patron: { linked: false, level: -1 }, starter: {} });
  assert.match(soon, /data-action="tk-starter"[^>]*disabled/);
  assert.match(soon, /Coming soon/);
  const ready = tk.toolkitTab({ gm: true, patron: { linked: false, level: -1 }, starter: { pack, folders: [] } });
  assert.doesNotMatch(ready, /data-action="tk-starter"[^>]*disabled/);
  assert.match(ready, /Import starter adventure/);
  assert.doesNotMatch(ready, /Patreon.*starter|Needs a linked Patreon[^<]*<\/p>\s*<button[^>]*tk-starter/, "no Patreon gate on the free card");
  assert.deepEqual(tk.target("tk-starter"), { starter: true });
  assert.deepEqual(tk.target("tk-assign"), { assign: true });
});
