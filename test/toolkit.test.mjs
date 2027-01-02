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

test("toolkitTab: ten cards with a button each, links open in a new tab safely, GM-only cards hidden for players", () => {
  const html = tk.toolkitTab({ gm: true, patron: { linked: true, level: 1, expired: false } });
  for (const a of ["tk-forge", "tk-decks", "tk-items", "tk-names", "tk-npcs", "tk-assign", "tk-wards", "tk-automation", "tk-report"]) assert.match(html, new RegExp(`data-action="${a}"`));
  assert.equal([...html.matchAll(/<article/g)].length, 9, "nine tool cards (adventures, effects, scan and the pack import moved out)");
  for (const a of ["tk-import", "tk-scan", "tk-coverage", "tk-adv-import"]) assert.doesNotMatch(html, new RegExp(`data-action="${a}"`), `${a} moved`);
  assert.match(html, /target="_blank" rel="noopener"/);
  assert.match(html, /aria-labelledby/);
  const player = tk.toolkitTab({ gm: false, patron: { linked: false, level: -1 } });
  assert.doesNotMatch(player, /data-action="tk-forge"/);
  assert.doesNotMatch(player, /data-action="tk-decks"/);
  assert.doesNotMatch(player, /data-action="tk-automation"/, "the automation check is GM only");
  assert.doesNotMatch(player, /data-action="tk-coverage"/, "the coverage list is GM only");
  assert.doesNotMatch(player, /tk-adv-import|tk-assign/, "importing and assigning are the GM's");
});

test("pack import card shows its gate and never offers a bypass", () => {
  const gate = (p) => tk.importGate(p);
  assert.equal(gate({ linked: false, level: -1 }), "NotLinked");
  assert.equal(gate({ linked: true, level: -1 }), "NotMember");
  assert.equal(gate({ linked: true, level: 0, expired: false }), "FreeMember", "a free member is not shown as ready");
  assert.match(lang.DDTVAULT.Toolkit.Gate.FreeMember, /Patron tab/, "honest wording that points to the Patron tab");
  assert.equal(gate({ linked: true, level: 1, expired: true }), "Expired");
  assert.equal(gate({ linked: true, level: 1, expired: false }), "Ready");
  // the old pack-import entry point now lands on the Adventures tab, where the same check happens per pack
  assert.equal(tk.target("tk-import").tab, "adventures");
});

test("targets: each card opens the existing entry point", () => {
  assert.deepEqual(tk.target("tk-automation"), { automation: true });
  assert.deepEqual(tk.target("tk-forge"), { tab: "forge" });
  assert.deepEqual(tk.target("tk-decks"), { tab: "decks" });
  assert.deepEqual(tk.target("tk-scan"), { tab: "scan", source: "packs" });
  assert.deepEqual(tk.target("tk-import"), { tab: "adventures" });
  assert.deepEqual(tk.target("tk-items"), { tab: "itemtables" });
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
  assert.equal(made.at(-1).state.tab, "browse", "no saved place: the Tokens tab");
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

const P = (slug, extra = {}) => ({ slug, name: slug.toUpperCase(), rev: "r2", tier: 0, files: { bundle: `t0/packs/${slug}/bundle-0123456789.json`, thumb: `t0/packs/${slug}/thumb-0123456789.webp` }, ...extra });
const F = (slug, rev) => [{ flags: { "ddt-vault": { pack: slug, rev } } }];
const pt = { linked: false, level: -1 };

test("packState: soon with no pack, then import, update or again", () => {
  const pack = { slug: "starter", rev: "r2" };
  assert.deepEqual(tk.packState(null, []), { mode: "soon", label: "Toolkit.Adventures.Soon2", disabled: true });
  assert.equal(tk.packState(pack, []).mode, "import");
  assert.equal(tk.packState(pack, F("other", "r2")).mode, "import");
  assert.equal(tk.packState(pack, F("starter", "r1")).mode, "update");
  assert.equal(tk.packState(pack, F("starter", "r2")).mode, "again");
  // Subfolders (Cast, Creatures...) carry the pack flag but no rev: only the root folders say which revision is in.
  const sub = { flags: { "ddt-vault": { pack: "starter", folder: "cast" } } };
  assert.equal(tk.packState(pack, [...F("starter", "r2"), sub]).mode, "again");
  assert.equal(tk.packState(pack, [...F("starter", "r1"), sub]).mode, "update");
  assert.equal(tk.packState(pack, [sub]).mode, "update");
  const busy = tk.packState(pack, [], "Importing 3 of 9");
  assert.deepEqual([busy.mode, busy.disabled, busy.text], ["busy", true, "Importing 3 of 9"]);
  assert.deepEqual(tk.target("tk-adv-import"), { adventure: true });
  assert.deepEqual(tk.target("tk-assign"), { assign: true });
});

test("adventures library: every pack of the index is listed in order, with its own state and buttons", () => {
  const packs = [P("lmop", { order: 2, category: "official", description: "Goblins and a lost mine.", sizeMB: 410 }), P("dawnkeeper", { order: 1, category: "starter", pregens: true, rev: "r5" }), P("zed")];
  const folders = [...F("dawnkeeper", "r4"), ...F("lmop", "r2")];
  const html = tk.adventuresSection({ patron: pt, packs, folders });
  assert.deepEqual([...html.matchAll(/data-action="tk-adv-import" data-pack="([a-z]+)"/g)].map((m) => m[1]), ["dawnkeeper", "lmop", "zed"], "order field first, then name");
  assert.match(html, /Update available/);
  assert.match(html, /Imported, revision r2/);
  assert.match(html, /Not imported/);
  assert.match(html, /Official adventure \u00b7 410 MB/);
  assert.match(html, /Goblins and a lost mine\./);
  assert.match(html, /src="https:\/\/vault\.woodlandwilds\.com\/packs\/free\/t0\/packs\/lmop\/thumb-0123456789\.webp"/);
  assert.match(html, />Update<\/button>/);
  assert.match(html, />Import<\/button>/);
  assert.match(html, /Import again/);
  assert.equal([...html.matchAll(/data-action="tk-adv-reset"/g)].length, 2, "a reset button on every imported pack (update or again), none on the one not imported");
  assert.deepEqual(tk.target("tk-adv-reset"), { reset: true });
  const assign = [...html.matchAll(/data-action="tk-assign"/g)].length;
  assert.equal(assign, 1, "the dawnkeeper row only (it has pregens and is imported); the Toolkit card is a separate list");
  assert.doesNotMatch(html, /Needs a linked Patreon[^<]*<\/p>\s*<button[^>]*tk-adv/, "no Patreon gate");
});

test("adventures row: Assign players carries its pack, and every row button's name says which pack (a11y)", () => {
  const packs = [P("dawnkeeper", { name: "Dawnkeeper", pregens: true, rev: "r5" })];
  const html = tk.adventuresSection({ packs, folders: F("dawnkeeper", "r5"), records: { dawnkeeper: { guide: { title: "g", stages: [] } } } });
  assert.match(html, /data-action="tk-assign" data-pack="dawnkeeper" aria-label="Assign players for Dawnkeeper"/);
  assert.match(html, /data-action="tk-adv-import" data-pack="dawnkeeper" aria-label="Import again: Dawnkeeper"/);
  assert.match(html, /data-action="tk-adv-reset" data-pack="dawnkeeper" aria-label="Reset Dawnkeeper to ours[^"]*"/, "a separate, labelled reset button");
  assert.doesNotMatch(html, /resets it to ours/);
  assert.match(html, /data-action="tk-adv-guide" data-pack="dawnkeeper" aria-label="Open the guide for Dawnkeeper"/);
  const actors = [{ id: "a1", type: "character", flags: { "ddt-vault": { pack: "dawnkeeper", pregen: true } } }, { id: "a2", type: "npc", flags: { "ddt-vault": { pack: "dawnkeeper" } } },
    { id: "a3", type: "character", flags: { "ddt-vault": { pack: "other", pregen: true } } }, { id: "a4", type: "character", flags: {} }];
  assert.deepEqual(tk.packPregenIds(actors, "dawnkeeper", ["a1"]), ["a1"], "only that pack's pregens are offered");
  assert.deepEqual(tk.packPregenIds(actors, "dawnkeeper", []), [], "SECURITY: a flagged actor the import did not record is not offered");
  assert.deepEqual(tk.packPregenIds(actors, "dawnkeeper", undefined), [], "no record: nothing offered");
});

test("adventures library: empty index says so, players do not see it, busy pack is disabled", () => {
  assert.match(tk.adventuresSection({ patron: pt, packs: [] }), /No adventures are published yet/);
  assert.doesNotMatch(tk.toolkitTab({ gm: false, patron: pt }), /tk-adv-import/, "the list lives in its own GM tab");
  const busy = tk.adventuresSection({ patron: pt, packs: [P("a"), P("b")], busy: "Importing 3 of 9", busySlug: "a" });
  assert.match(busy, /data-pack="a"[^>]*disabled/);
  assert.match(busy, />Importing 3 of 9</);
  assert.doesNotMatch(busy, /data-pack="b"[^>]*disabled/);
});

test("adventures library: LMoP module note only when that module is active", () => {
  const on = tk.adventuresSection({ patron: pt, packs: [P("lmop")], lmop: true });
  assert.match(on, /data-lmop/);
  assert.doesNotMatch(on, /do not import both/, "no warning, just a note");
  assert.doesNotMatch(tk.adventuresSection({ patron: pt, packs: [P("lmop")] }), /data-lmop/);
});

test("adventures library: the Fan Content notice shows under the description, escaped", () => {
  const html = tk.adventuresSection({ patron: pt, packs: [P("lmop", { notice: "Fan <i>Content</i> notice." }), P("zed")] });
  assert.match(html, /<p class="ddt-vault-tk-notice">Fan &lt;i&gt;Content&lt;\/i&gt; notice\.<\/p>/);
  assert.equal(html.match(/ddt-vault-tk-notice/g).length, 1, "only the pack that has one");
});

test("free index: extra optional fields stay valid", async () => {
  const { validFreePack } = await import("../module/scripts/patron.mjs");
  assert.ok(validFreePack(P("lmop", { category: "official", description: "x", sizeMB: 400, order: 2, pregens: true })));
  assert.ok(validFreePack(P("old")), "old entries without the new fields still pass");
  assert.ok(validFreePack(P("n", { notice: "Fan Content." })));
  assert.ok(!validFreePack(P("n", { notice: 5 })));
  assert.ok(!validFreePack(P("n", { notice: "x".repeat(2000) })));
});

test("SRD monster art card: GM only, shown when given, buttons go to the art order actions", () => {
  const srdArt = { status: { state: "behind" }, canUndo: false };
  assert.match(tk.toolkitTab({ gm: true, patron: {}, srdArt }), /data-action="tk-art-first"/);
  assert.doesNotMatch(tk.toolkitTab({ gm: false, patron: {}, srdArt }), /tk-art-/);
  assert.doesNotMatch(tk.toolkitTab({ gm: true, patron: {} }), /tk-art-/);
  assert.deepEqual(tk.target("tk-art-first"), { artFirst: true });
  assert.deepEqual(tk.target("tk-art-undo"), { artUndo: true });
  assert.deepEqual(tk.target("tk-art-config"), { artConfig: true });
});

const LIST = () => [
  P("dawnkeeper", { name: "Dawnkeeper", category: "starter", description: "A priory at night.", sizeMB: 21.7, order: 1, released: "2026-12-20" }),
  P("lmop", { name: "Lost Mine of Phandelver", category: "official", description: "The classic.", sizeMB: 300, order: 2, released: "2026-12-01", notice: "Unofficial Fan Content permitted under the Fan Content Policy." }),
  P("zed", { name: "Zed Crypt", category: "premium", description: "Paid pack.", sizeMB: 50, order: 3, released: "2026-12-28" }),
];

test("adventure view: search matches title, description and category, instantly and case-blind", () => {
  const ids = (v) => tk.advView(LIST(), [], v).map((p) => p.slug);
  assert.deepEqual(ids({ text: "LOST" }), ["lmop"]);
  assert.deepEqual(ids({ text: "priory" }), ["dawnkeeper"]);
  assert.deepEqual(ids({ text: "official" }), ["lmop"]);
  assert.deepEqual(ids({ text: "  " }).length, 3);
  assert.deepEqual(ids({ text: "nothing like this" }), []);
});

test("adventure view: chips All, Starter, Official, Premium, Imported", () => {
  const ids = (v, folders = []) => tk.advView(LIST(), folders, v).map((p) => p.slug);
  assert.equal(ids({ chip: "all" }).length, 3);
  assert.deepEqual(ids({ chip: "starter" }), ["dawnkeeper"]);
  assert.deepEqual(ids({ chip: "official" }), ["lmop"]);
  assert.deepEqual(ids({ chip: "premium" }), ["zed"]);
  assert.deepEqual(ids({ chip: "imported" }), [], "nothing imported yet");
  assert.deepEqual(ids({ chip: "imported" }, F("lmop", "r2")), ["lmop"]);
  assert.equal(ids({ chip: "bogus" }).length, 3, "an unknown chip falls back to All");
});

test("adventure view: sort Recommended (order), Name, Newest, Size; never mutates the list", () => {
  const list = LIST();
  const ids = (sort) => tk.advView(list, [], { sort }).map((p) => p.slug);
  assert.deepEqual(ids("recommended"), ["dawnkeeper", "lmop", "zed"]);
  assert.deepEqual(ids("name"), ["dawnkeeper", "lmop", "zed"]);
  assert.deepEqual(ids("newest"), ["dawnkeeper", "zed", "lmop"].sort((a, b) => list.find((p) => p.slug === b).released.localeCompare(list.find((p) => p.slug === a).released)));
  assert.deepEqual(ids("size"), ["lmop", "zed", "dawnkeeper"], "largest first");
  assert.deepEqual(ids("nonsense"), ["dawnkeeper", "lmop", "zed"]);
  assert.deepEqual(list.map((p) => p.slug), ["dawnkeeper", "lmop", "zed"]);
});

test("adventuresSection: toolbar, count, chips with pressed state, sort select", () => {
  const html = tk.adventuresSection({ packs: LIST(), folders: [], view: { text: "lost", chip: "official", sort: "name" } });
  assert.match(html, /<input type="search"[^>]*data-adv="text"[^>]*value="lost"/);
  assert.match(html, /data-adv-chip="official" aria-pressed="true"/);
  assert.match(html, /data-adv-chip="all" aria-pressed="false"/);
  assert.match(html, /<select[^>]*data-adv="sort"/);
  assert.match(html, /<option value="name" selected>/);
  assert.match(html, /1 of 3/);
  assert.doesNotMatch(html, /Dawnkeeper/);
  const all = tk.adventuresSection({ packs: LIST(), folders: [] });
  assert.match(all, /3 of 3/);
  assert.equal([...all.matchAll(/class="ddt-vault-tk-adv"/g)].length, 3);
});

test("adventuresSection: empty state with no match, with a way to clear; the search value is escaped", () => {
  const html = tk.adventuresSection({ packs: LIST(), folders: [], view: { text: "<b>zzz" } });
  assert.match(html, /0 of 3/);
  assert.match(html, /No adventures match/);
  assert.match(html, /data-action="tk-adv-clear"/);
  assert.doesNotMatch(html, /<b>zzz/);
  assert.match(html, /&lt;b&gt;zzz/);
  assert.doesNotMatch(html, /ddt-vault-tk-adv"/);
});

test("adventuresSection: the Fan Content notice is its own small muted line, not part of the description", () => {
  const html = tk.adventuresSection({ packs: LIST(), folders: [] });
  assert.match(html, /<p class="ddt-vault-tk-desc">The classic\.<\/p>\s*<p class="ddt-vault-tk-notice">Unofficial Fan Content permitted under the Fan Content Policy\.<\/p>/);
  assert.match(tk.TOOLKIT_STYLE, /\.ddt-vault-tk-notice\s*\{[^}]*font-size:\s*11px/);
});

test("old module warning is phrased around the retired module and the duplicate scenes", () => {
  assert.equal(lang.DDTVAULT.Toolkit.Adventures.LmopNote, "The separate Lost Mine of Phandelver module (DDT-LMoP, retired) is active in this world: importing the Vault pack too would duplicate its scenes.");
  assert.doesNotMatch(JSON.stringify(lang), /Diamond Dice Tavern Stage/);
});

test("adventure view: the saved choice is read safely", () => {
  assert.deepEqual(tk.cleanView({ text: 5, chip: "x", sort: "y" }), { text: "", chip: "all", sort: "recommended" });
  assert.deepEqual(tk.cleanView({ text: "a", chip: "premium", sort: "size" }), { text: "a", chip: "premium", sort: "size" });
  assert.deepEqual(tk.cleanView(null), { text: "", chip: "all", sort: "recommended" });
});

test("window footer: one small line, sized to its text, never stretched", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  const rule = src.match(/\.ddt-vault-notice\s*\{([^}]*)\}/)[1];
  assert.match(rule, /flex:\s*none/);
  assert.match(rule, /font-size:\s*10px/);
  assert.doesNotMatch(rule, /min-height|(?<!line-)height:\s*\d/);
  assert.match(src.match(/\.ddt-vault-main\s*\{[^}]*\}/)[0], /position:\s*relative;[^}]*overflow:\s*clip/, "an anchor or focus scroll cannot slide the root up and leave a band under the footer");
  assert.match(src, /root\.className = "ddt-vault-root ddt-vault-main"/);
});

test("the shared root class never clips: Report, Automation and Wards windows reuse it and must scroll while the Vault is open", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  const rule = src.match(/\.ddt-vault-root\s*\{([^}]*)\}/)[1];
  assert.doesNotMatch(rule, /overflow|(?<![\w-])height\s*:/);
  for (const f of ["report", "automation", "wards"]) {
    const other = fs.readFileSync(new URL(`../module/scripts/${f}.mjs`, import.meta.url), "utf8");
    assert.match(other, /class="ddt-vault-root/, `${f} still shares the root class`);
    assert.doesNotMatch(other, /ddt-vault-main/, `${f} is not held to its window's height`);
  }
});

test("packs tab: free and premium packs share one list; map packs have their own tab", () => {
  const prem = [P("highway", { tier: 1, files: { bundle: "t1/packs/highway/bundle-0123456789.json", thumb: "premium/pack-highway-0123456789.webp" } }), P("dungeon-map", { tier: 2, kind: "map", files: { bundle: "t2/packs/dungeon-map/bundle-0123456789.json", thumb: "premium/pack-dungeon-map-0123456789.webp" } })];
  const free = [P("lmop"), P("free-map", { kind: "map" })];
  assert.deepEqual(tk.packsFor("adventures", free, prem).map((p) => p.slug), ["lmop", "highway"]);
  assert.deepEqual(tk.packsFor("maps", free, prem).map((p) => p.slug), ["free-map", "dungeon-map"]);
  assert.equal(tk.packsFor("adventures", free, prem).find((p) => p.slug === "highway").category, "premium");
  assert.equal(tk.isMapPack({ category: "map" }), true);
});

test("premium rows: locked shows the tier and a Link Patreon button (no import); unlocked imports in place with the premium flag", () => {
  const prem = [{ ...P("highway", { tier: 1, files: { bundle: "t1/packs/highway/bundle-0123456789.json", thumb: "premium/pack-highway-0123456789.webp" } }), category: "premium" }];
  const tiers = [{ level: 1, title: "Regular" }];
  const off = tk.adventuresSection({ packs: prem, tiers, patron: { linked: false, level: -1 } });
  assert.match(off, /data-action="patron-link"/);
  assert.doesNotMatch(off, /tk-adv-import/);
  assert.match(off, /Needs the Regular tier/);
  const linkedLow = tk.adventuresSection({ packs: prem, tiers, patron: { linked: true, level: 0, expired: false } });
  assert.doesNotMatch(linkedLow, /tk-adv-import|patron-link/);
  const on = tk.adventuresSection({ packs: prem, tiers, patron: { linked: true, level: 1, expired: false } });
  assert.match(on, /data-action="tk-adv-import" data-pack="highway" data-premium="1"/);
  assert.doesNotMatch(on, /patron-link/);
  const maps = tk.adventuresSection({ packs: [], kind: "maps" });
  assert.match(maps, /No map packs are published yet/);
  assert.doesNotMatch(on + maps, /\p{Extended_Pictographic}/u);
});
