import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const lt = await import("../module/scripts/loot.mjs");
const it = await import("../module/scripts/item-tables.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const item = (name, type, price, extra = {}) => ({ uuid: `Compendium.dnd5e.items.Item.${name.replace(/\W/g, "")}`, name, type, price, weight: 1, rarity: "", img: "i.webp", src: "srd", pack: "SRD", ...extra });
const ITEMS = [item("Dagger", "weapon", 2), item("Shortsword", "weapon", 10), item("Chain Shirt", "equipment", 50), item("Potion of Healing", "consumable", 50), item("Torch", "loot", 0.01), item("Rations", "loot", 0.5), item("Jade", "loot", 100), item("Pearl", "loot", 100), item("Amber", "loot", 100),
  item("Potion of Climbing", "consumable", 180, { rarity: "common" }),
  item("Cloak of Protection", "equipment", 0, { rarity: "uncommon" }), item("+1 Weapon", "weapon", 0, { rarity: "uncommon" }), item("Ring of Spell Storing", "equipment", 0, { rarity: "rare" }), item("Boots of Speed", "equipment", 0, { rarity: "rare" }), item("Amulet of Health", "equipment", 0, { rarity: "rare" }),
  item("Belt of Giant Strength", "equipment", 0, { rarity: "veryRare" }), item("Robe of the Archmagi", "equipment", 0, { rarity: "legendary" }), item("Vorpal Sword", "weapon", 0, { rarity: "legendary" }), item("Cloak of Invisibility", "equipment", 0, { rarity: "legendary" })];
const MINE = [item("Moonblade Copy", "weapon", 90, { src: "mine", pack: "Mine" }), item("Guild Lockbox", "container", 20, { src: "mine", pack: "Mine" })];
const ours = () => lt.ourTables(ITEMS, it.draftFromStarter);
const base = (o = {}) => ({ container: "chest", richness: "moderate", level: 3, tables: ours(), mine: [], magic: ITEMS.filter((i) => i.rarity), seed: 5, ...o });
const coins = (o) => lt.generateLoot(base(o)).lines[0].value;
const magicOf = (o) => lt.generateLoot(base(o)).lines.filter((l) => l.kind === "magic");

test("the same seed gives the same loot; another seed another; the total is the sum of the lines", () => {
  const a = lt.generateLoot(base()), b = lt.generateLoot(base()), c = lt.generateLoot(base({ seed: 6 }));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.lines, c.lines);
  assert.equal(a.total, Math.round(a.lines.reduce((n, x) => n + x.value, 0) * 100) / 100);
  assert.equal(a.lines[0].kind, "coins");
});

test("coins scale with the container, the richness and the party's level", () => {
  assert.ok(coins({ container: "wagon" }) > coins({ container: "chest" }));
  assert.ok(coins({ container: "chest" }) > coins({ container: "crate" }));
  assert.ok(coins({ container: "crate" }) > coins({ container: "bag" }));
  assert.ok(coins({ richness: "loaded" }) > coins({ richness: "rich" }));
  assert.ok(coins({ richness: "rich" }) > coins({ richness: "moderate" }));
  assert.ok(coins({ richness: "moderate" }) > coins({ richness: "poor" }));
  assert.ok(coins({ level: 15 }) > coins({ level: 2 }) * 4);
});

test("how many lines: a bag holds fewer than a wagon", () => {
  const n = (container) => lt.generateLoot(base({ container, seed: 3 })).lines.filter((l) => l.kind !== "coins" && l.kind !== "magic").length;
  assert.ok(n("bag") <= 3 && n("crate") >= 3 && n("chest") >= 4 && n("wagon") >= 8);
});

test("magic items: none when poor or moderate; one when rich, two when loaded, one more from a wagon; rarity follows the party's level", () => {
  assert.equal(magicOf({ richness: "poor" }).length, 0);
  assert.equal(magicOf({ richness: "moderate" }).length, 0);
  assert.equal(magicOf({ richness: "rich" }).length, 1);
  assert.equal(magicOf({ richness: "loaded" }).length, 2);
  assert.equal(magicOf({ richness: "rich", container: "wagon" }).length, 2);
  for (let seed = 1; seed <= 20; seed++) {
    assert.ok(magicOf({ richness: "loaded", level: 3, seed }).every((m) => ["common", "uncommon"].includes(m.rarity)), "level 3");
    assert.ok(magicOf({ richness: "loaded", level: 8, seed }).every((m) => ["uncommon", "rare"].includes(m.rarity)), "level 8");
    assert.ok(magicOf({ richness: "loaded", level: 12, seed }).every((m) => ["rare", "veryRare"].includes(m.rarity)), "level 12");
    assert.ok(magicOf({ richness: "loaded", level: 18, seed }).every((m) => ["veryRare", "legendary"].includes(m.rarity)), "level 18");
  }
  assert.deepEqual(lt.raritiesFor(1), ["common", "uncommon"]);
  const m = magicOf({ richness: "rich" })[0];
  assert.equal(m.rough, true, "no price on the sheet: a rough value is shown");
  assert.equal(m.value, lt.ROUGH[m.rarity]);
});

test("a poor container holds nothing dear: no item is priced above the richness cap", () => {
  for (let seed = 1; seed <= 30; seed++) {
    for (const l of lt.generateLoot(base({ richness: "poor", seed })).lines.filter((x) => x.kind === "item")) assert.ok(l.unit <= lt.RICHNESS.poor.cap, `${l.name} ${l.unit}`);
    for (const l of lt.generateLoot(base({ richness: "moderate", seed })).lines.filter((x) => x.kind === "item")) assert.ok(l.unit <= lt.RICHNESS.moderate.cap, `${l.name} ${l.unit}`);
  }
});

test("the chosen tables decide where lines come from; the GM's compendiums only when given", () => {
  const only = lt.ourTables(ITEMS, it.draftFromStarter).filter((t) => t.id === "loot-potions");
  const names = new Set(lt.generateLoot(base({ tables: only })).lines.filter((l) => l.kind === "item").map((l) => l.table));
  assert.deepEqual([...names], [only[0].name]);
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) for (const l of lt.generateLoot(base({ tables: only, mine: MINE, seed, container: "wagon" })).lines) if (l.kind === "item") seen.add(l.name);
  assert.ok(seen.has("Guild Lockbox") || seen.has("Moonblade Copy"), "my compendiums add rows when supplied");
  assert.equal(lt.generateLoot(base({ tables: [], mine: [], magic: [], richness: "poor" })).lines.length, 1, "only coins when no table can give anything");
  const s = lt.newLoot();
  const saved = [{ id: "t1", name: "Mine", draft: { rows: [{ name: "Rope", price: 1, weight: 1, type: "loot" }] } }];
  assert.deepEqual(lt.chosenTables(s, ours(), saved).map((t) => t.id).sort(), ["loot-gear", "loot-potions", "loot-trade", "trinkets"], "ours by default, the GM's own only when ticked");
  s.tables.t1 = true; s.tables["loot-gear"] = false;
  assert.deepEqual(lt.chosenTables(s, ours(), saved).map((t) => t.id).sort(), ["loot-potions", "loot-trade", "t1", "trinkets"]);
});

test("our tables: free SRD names, read only, and no coin pouches (coins are their own line)", () => {
  const t = ours();
  assert.deepEqual(t.map((x) => x.id), lt.OUR_TABLES);
  assert.ok(t.find((x) => x.id === "loot-potions").rows.some((r) => r.uuid === ITEMS[3].uuid), "rows point at the installed SRD item");
  assert.ok(!t.flatMap((x) => x.rows).some((r) => /pouch|pieces/i.test(r.name)));
  const d = it.draftFromStarter("loot-gear", ITEMS);
  assert.equal(d.readonly, true);
  assert.equal(it.duplicateDraft(d).readonly, false, "Duplicate to customise gives an editable copy");
});

test("reroll one line changes only that line; reroll all changes everything", () => {
  const s = lt.newLoot();
  Object.assign(s, { container: "chest", richness: "rich", seed: 9, made: true });
  const gen = () => lt.generateLoot(base({ container: s.container, richness: s.richness, seed: s.seed, rolls: s.rolls }));
  const a = gen();
  lt.rerollLootLine(s, "m1");
  const b = gen();
  assert.equal(b.lines.length, a.lines.length);
  for (const [i, l] of a.lines.entries()) if (l.key !== "m1") assert.deepEqual(b.lines[i], l, l.key);
  lt.rerollLootAll(s);
  assert.notDeepEqual(gen().lines.map((l) => l.name), a.lines.map((l) => l.name));
  assert.deepEqual(s.rolls, {});
});

test("Boss hoard: one signature item a tier above the usual rarity for the level, free SRD only", () => {
  assert.equal(lt.signatureRarity(3), "rare", "usual is common to uncommon");
  assert.equal(lt.signatureRarity(8), "veryRare");
  assert.equal(lt.signatureRarity(12), "legendary");
  assert.equal(lt.signatureRarity(18), "legendary", "capped: artifacts are not free SRD");
  for (const [level, rarity] of [[3, "rare"], [8, "veryRare"], [12, "legendary"], [18, "legendary"]]) for (let seed = 1; seed <= 10; seed++) {
    const sig = lt.generateLoot(base({ container: "boss", level, seed })).lines.filter((l) => l.signature);
    assert.equal(sig.length, 1, `level ${level}`);
    assert.equal(sig[0].rarity, rarity);
    assert.equal(sig[0].kind, "magic");
    assert.ok(ITEMS.some((i) => i.uuid === sig[0].uuid), "from the free SRD list given");
  }
  assert.equal(lt.generateLoot(base({ container: "boss", level: 3 })).lines.filter((l) => l.kind === "magic").length, 1, "only the signature item");
});

test("Boss hoard scaling: about twice a loaded chest's coin, a higher cap for gems and art, the richness choice scales it too", () => {
  assert.equal(lt.BOSS_FACTOR, 2);
  const avg = (o) => { let n = 0; for (let seed = 1; seed <= 200; seed++) n += coins({ ...o, seed }); return n / 200; };
  for (const richness of Object.keys(lt.RICHNESS)) {
    const ratio = avg({ container: "boss", richness }) / avg({ container: "chest", richness });
    assert.ok(ratio > 1.9 && ratio < 2.1, `${richness} ratio ${ratio}`);
  }
  assert.ok(avg({ container: "boss", richness: "poor" }) * 10 < avg({ container: "boss", richness: "loaded" }), "richness scales the boss hoard");
  assert.ok(lt.generateLoot(base({ container: "boss", richness: "loaded", seed: 2 })).lines.filter((l) => l.kind === "item" || l.kind === "text").length >= 6);
  // the cap for gems and art is doubled
  const dear = [{ id: "dear", name: "Dear", rows: [{ name: "Big gem", type: "loot", price: 5000, weight: 1 }] }];
  assert.equal(lt.generateLoot(base({ tables: dear, container: "chest", richness: "loaded" })).lines.some((l) => l.name === "Big gem"), false, "5000 is over the loaded cap of 3000");
  assert.equal(lt.generateLoot(base({ tables: dear, container: "boss", richness: "loaded" })).lines.some((l) => l.name === "Big gem"), true, "but within the boss cap of 6000");
});

test("Boss hoard preview: the list with rarity and value, the total, a reroll for the whole hoard and for one line, a read-only ready table with Duplicate, and Give / Drop", () => {
  const s = lt.newLoot();
  Object.assign(s, { container: "boss", level: 8, made: true, seed: 2 });
  const loot = lt.generateLoot(base({ container: "boss", level: 8, seed: 2 }));
  const html = lt.lootTab(s, { loot, ours: ours(), saved: [], characters: [], party: { level: 8 }, gm: true });
  assert.match(html, /Boss hoard for a party of level 8/);
  assert.match(html, /Signature item \u00b7 veryRare/);
  assert.match(html, /Total value about/);
  assert.match(html, /data-loot-act="line" data-key="sig"/);
  assert.match(html, /data-loot-act="all"/);
  assert.match(html, /Duplicate to customise/);
  assert.match(html, /Duplicate a table to add your own items/);
  assert.match(html, /data-loot-act="give"/);
  assert.match(html, /data-loot-act="pile"/);
  assert.match(html, /<option value="boss" selected>Boss hoard/);
  assert.doesNotMatch(html, /data-loot="richness" disabled/, "Richness stays usable for the boss hoard");
  assert.ok(!EMOJI.test(html));
  lt.rerollLootLine(s, "sig");
  const again = lt.generateLoot(base({ container: "boss", level: 8, seed: 2, rolls: s.rolls }));
  for (const [i, l] of loot.lines.entries()) if (l.key !== "sig") assert.deepEqual(again.lines[i], l, l.key);
  assert.match(lt.lootText(loot, s), /^Boss hoard for a party of level 8\n/);
});

test("copy as text and the window: read-only tables with Duplicate to customise and the hint, lines with info and reroll, GM-only buttons; Include my compendiums refused when indexing is off", async () => {
  const s = lt.newLoot();
  Object.assign(s, { made: true, richness: "loaded", seed: 2 });
  const loot = lt.generateLoot(base({ richness: "loaded", seed: 2 }));
  const ctx = { loot, ours: ours(), saved: [{ id: "t1", name: "My table" }], characters: [{ id: "a1", name: "Torvi" }], party: { level: 3 }, ix: { enabled: true, syncing: false, at: 1, count: 5 }, now: 1 + 3 * 3600e3, gm: true };
  const html = lt.lootTab(s, ctx);
  assert.equal(html.match(/data-loot-act="duplicate"/g).length, 1, "one Duplicate to customise control for the whole list");
  assert.match(html, /data-loot-act="duplicate" data-id="loot-gear"/);
  assert.match(html, /<select data-loot="dupPick">/);
  assert.equal(html.match(/ready-made, read only/g).length, 1, "the read-only note once, not per row");
  assert.equal(lt.lootInput(s, { dataset: { loot: "dupPick" }, value: "loot-trade" }), true);
  assert.match(lt.lootTab(s, ctx), /data-loot-act="duplicate" data-id="loot-trade"/);
  assert.match(html, /data-ix-info="Compendium\./);
  assert.match(html, /data-loot-act="line" data-key="coins"/);
  assert.match(html, /Indexed 3 h ago/);
  assert.match(html, /<option value="a1"/);
  assert.doesNotMatch(lt.lootTab(s, { ...ctx, gm: false }), /data-loot-act="give"|data-loot-act="pile"/);
  assert.match(lt.lootTab(s, { ...ctx, ix: { enabled: false } }), /data-loot="mine" +disabled/);
  assert.ok(!EMOJI.test(html));
  const copied = [];
  await lt.lootClick(s, { dataset: { lootAct: "copy" } }, { loot, copy: async (t) => { copied.push(t); return true; } });
  assert.match(copied[0], /^Chest, loaded\n/);
  assert.match(s.msg, /Copied/);
  assert.equal(lt.lootInput(s, { dataset: { loot: "richness" }, value: "poor" }), true);
  assert.equal(s.richness, "poor");
  assert.equal(lt.lootInput(s, { dataset: { lootTable: "loot-gear" }, checked: false }), true);
  assert.equal(s.tables["loot-gear"], false);
  assert.equal(lt.lootInput(s, { dataset: { loot: "container" }, value: "boss" }), true);
  assert.equal(s.container, "boss");
});

test("Give to: GM only; coins go on the sheet and items are made with their quantity", async () => {
  const loot = lt.generateLoot(base({ richness: "loaded", seed: 4 }));
  const made = [], updates = [];
  const actor = { name: "Torvi", system: { currency: { gp: 10, sp: 2 } }, update: async (u) => { updates.push(u); }, createEmbeddedDocuments: async (_t, docs) => { made.push(...docs); return docs; } };
  const deps = { user: { isGM: true }, fromUuid: async (u) => ({ toObject: () => ({ _id: "x", name: u, type: "loot", system: { quantity: 1 } }) }) };
  await assert.rejects(lt.giveTo(loot, actor, { ...deps, user: { isGM: false } }), /Only the GM/);
  await assert.rejects(lt.giveTo(loot, null, deps), /Select a token/);
  const r = await lt.giveTo(loot, actor, deps);
  const c = loot.lines[0];
  assert.equal(updates[0]["system.currency.gp"], 10 + c.gp);
  assert.equal(updates[0]["system.currency.sp"], 2 + c.sp);
  assert.equal(r.items, loot.lines.filter((l) => l.uuid).length);
  assert.ok(made.every((d) => d._id === undefined && d.system.quantity >= 1));
});

test("Drop as loot pile: GM only, needs a scene, makes an observable actor with the items and a token near the view centre", async () => {
  const loot = lt.generateLoot(base({ seed: 4 }));
  const created = [], tokens = [];
  const scene = { createEmbeddedDocuments: async (_t, docs) => { tokens.push(...docs); return docs; } };
  const Actor = { create: async (d) => { created.push(d); return { name: d.name, getTokenDocument: async (o) => ({ toObject: () => ({ name: d.name, ...o }) }) }; } };
  const deps = { user: { isGM: true }, scene, Actor, center: { x: 1234.4, y: 800 }, fromUuid: async () => ({ toObject: () => ({ _id: "a", name: "x", system: {} }) }) };
  const s = lt.newLoot();
  await assert.rejects(lt.dropPile(loot, s, { ...deps, user: { isGM: false } }), /Only the GM/);
  await assert.rejects(lt.dropPile(loot, s, { ...deps, scene: null, center: undefined }), /./);
  const r = await lt.dropPile(loot, s, deps);
  assert.equal(created[0].ownership.default, 2, "players observe it; Take goes through the GM");
  assert.equal(created[0].system.details.cr, 0, "CR 0, so no XP");
  assert.match(created[0].system.details.biography.value, /pile of loot, not a creature/);
  assert.match(created[0].name, /of loot$/);
  assert.equal(created[0].flags["ddt-vault"].lootPile, true);
  assert.equal(created[0].system.currency.gp, loot.lines[0].gp);
  assert.equal(created[0].items.length, loot.lines.filter((l) => l.uuid).length);
  assert.deepEqual([tokens[0].x, tokens[0].y], [1234, 800]);
  assert.equal(r.actor.name, "Chest of loot");
  await assert.rejects(lt.lootClick(s, { dataset: { lootAct: "pile" } }, { ...deps, loot, user: { isGM: false } }), /Only the GM/);
});

test("the Toolkit has a card for it, and it opens the tab", async () => {
  const tk = await import("../module/scripts/toolkit.mjs"), nav = await import("../module/scripts/nav.mjs");
  assert.deepEqual(tk.target("tk-loot"), { tab: "loot" });
  assert.ok(tk.CARDS.find((c) => c.id === "loot" && c.gm));
  assert.equal(nav.advancedOf("loot"), "toolkit");
  assert.equal(nav.allowed("loot", false), false);
});

test("coins are normalised: silver is only the remainder under 10, so text never reads 14 sp", () => {
  for (let seed = 1; seed <= 300; seed++) for (const container of ["bag", "chest", "wagon", "boss"]) for (const richness of Object.keys(lt.RICHNESS)) {
    const c = lt.generateLoot(base({ container, richness, level: 1 + (seed % 20), seed })).lines[0];
    assert.ok(Number.isInteger(c.sp) && c.sp >= 0 && c.sp < 10, `sp ${c.sp}`);
    assert.equal(c.value, Math.round((c.gp + c.sp / 10) * 100) / 100);
    assert.doesNotMatch(c.text, /\b\d{2,} sp/);
  }
});

test("Drop as loot pile with Item Piles active: the module's API makes the pile; a failure falls back to the plain pile", async () => {
  const loot = lt.generateLoot(base({ seed: 4 }));
  const calls = [], created = [];
  const scene = { id: "sc1", createEmbeddedDocuments: async (_t, docs) => docs };
  const Actor = { create: async (d) => { created.push(d); return { name: d.name, getTokenDocument: async (o) => ({ toObject: () => ({ ...o }) }) }; } };
  const fromUuid = async (u) => (u === "Actor.pile" ? { name: "Pile" } : { toObject: () => ({ _id: "a", name: "x", system: {} }) });
  const itemPiles = { createItemPile: async (o) => { calls.push(o); return { actorUuid: "Actor.pile", tokenUuid: "Scene.sc1.Token.t" }; } };
  const deps = { user: { isGM: true }, scene, Actor, center: { x: 10, y: 20 }, fromUuid, itemPiles };
  const r = await lt.dropPile(loot, lt.newLoot(), deps);
  assert.equal(r.itemPiles, true); assert.equal(created.length, 0, "no plain actor");
  assert.deepEqual(calls[0].position, { x: 10, y: 20 }); assert.equal(calls[0].sceneId, "sc1");
  assert.equal(calls[0].actorOverrides.system.currency.gp, loot.lines[0].gp);
  const bad = await lt.dropPile(loot, lt.newLoot(), { ...deps, itemPiles: { createItemPile: async () => { throw new Error("no"); } } });
  assert.equal(created.length, 1, "falls back to the plain pile"); assert.ok(!bad.itemPiles);
  await lt.dropPile(loot, lt.newLoot(), { ...deps, itemPiles: null });
  assert.equal(created.length, 2, "without the module: the plain pile");
});

test("the missing-items note is singular for one item and plural otherwise", () => {
  const mk = (n) => { const s = it.newItemTables(); s.draft = { ...it.draftFromStarter("shop", []), rows: Array.from({ length: n }, (_, i) => ({ name: `Thing ${i}`, type: "weapon", price: 1 })) }; return it.itemTablesTab(s, { items: [], saved: [], gm: true }); };
  assert.match(mk(1), /1 item was not found/);
  assert.doesNotMatch(mk(1), /1 items/);
  assert.match(mk(3), /3 items were not found/);
});

test("the Table picker label in the loot panel is styled like the other labels", () => {
  assert.match(lt.LOOT_STYLE, /\.ddt-loot-dup label[^{]*\{[^}]*font-size:11px/);
  assert.match(lt.LOOT_STYLE, /\.ddt-loot-dup label[^{]*\{[^}]*flex-direction:column/);
});

test("the plain loot pile uses the Loot pile sheet, chosen per actor and not as the default for NPCs", async () => {
  const loot = lt.generateLoot(base({ seed: 4 }));
  const created = [];
  const scene = { createEmbeddedDocuments: async (_t, docs) => docs };
  const Actor = { create: async (d) => { created.push(d); return { name: d.name, getTokenDocument: async (o) => ({ toObject: () => ({ ...o }) }) }; } };
  await lt.dropPile(loot, lt.newLoot(), { user: { isGM: true }, scene, Actor, center: { x: 1, y: 2 }, itemPiles: null, fromUuid: async () => ({ toObject: () => ({ _id: "a", name: "x", system: {} }) }) });
  assert.equal(created[0].flags.core.sheetClass, "ddt-vault.LootPileSheet");
});

test("the Loot pile sheet shows the name, picture, items and coins only: no stat block, no XP", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const actor = { name: "Chest <of> loot", img: "icons/bag.svg", system: { currency: { gp: 12, sp: 3, cp: 0 } },
    items: [{ id: "i1", name: "Dagger", img: "d.webp", system: { quantity: 2 } }, { id: "i2", name: "Rope", img: "r.webp", system: {} }] };
  const html = lp.pileHtml(actor);
  assert.match(html, /Chest &lt;of&gt; loot/); assert.match(html, /icons\/bag\.svg/);
  assert.match(html, /data-action="takeItem" data-item-id="i1"/);
  assert.doesNotMatch(html, /draggable/, "dragging copies; the rows are not draggable");
  assert.match(html, /Dagger/); assert.match(html, /2 \u00d7/); assert.match(html, /12 gp/); assert.match(html, /3 sp/);
  assert.doesNotMatch(html, /Passive|\bAC\b|\bXP\b|Hit Points|Strength/i);
  assert.equal(EMOJI.test(html), false);
  assert.match(lp.pileHtml({ ...actor, system: { currency: {} } , items: [] }), /Nothing left/);
});

test("the Loot pile sheet class is built on the real actor sheet, keeps its drag data and is registered for NPCs without becoming the default", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  class Base { static DEFAULT_OPTIONS = { window: { controls: [] }, actions: {} }; _onDragStart() { return "inherited"; } }
  const Sheet = lp.makePileSheet(Base);
  assert.equal(Sheet.name, "LootPileSheet");
  assert.equal(new Sheet()._onDragStart(), "inherited");
  const calls = [];
  lp.registerPileSheet({ Actor: class {}, DocumentSheetConfig: { registerSheet: (...a) => calls.push(a) }, Base });
  assert.equal(calls.length, 1);
  assert.deepEqual([calls[0][1], calls[0][3].types, calls[0][3].makeDefault], ["ddt-vault", ["npc"], false]);
  assert.equal(calls[0][3].canBeDefault, false);
});

test("Take coins moves the pile's coins to the taker and empties the pile", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const up = [];
  const pile = { system: { currency: { gp: 12, sp: 3 } }, update: async (d) => up.push(["pile", d]) };
  const pc = { system: { currency: { gp: 5, sp: 1 } }, update: async (d) => up.push(["pc", d]) };
  const r = await lp.takeCoins(pile, pc);
  assert.deepEqual(up.map((u) => u[0]), ["pile", "pc"], "the pile first");
  assert.deepEqual(up.find((u) => u[0] === "pc")[1], { "system.currency.gp": 17, "system.currency.sp": 4 });
  assert.deepEqual(up.find((u) => u[0] === "pile")[1], { "system.currency.gp": 0, "system.currency.sp": 0 });
  assert.equal(r.text, "12 gp, 3 sp");
  assert.equal(await lp.takeCoins({ system: { currency: { gp: 0, sp: 0 } }, update: async () => { throw new Error("no"); } }, pc), false);
});

test("the pile shows and moves all five coins", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const cur = { pp: 1, gp: 2, ep: 3, sp: 4, cp: 5 };
  const html = lp.pileHtml({ name: "P", img: "x", system: { currency: cur }, items: [] });
  assert.match(html, /1 pp, 2 gp, 3 ep, 4 sp, 5 cp/);
  const up = [];
  const pile = { system: { currency: cur }, update: async (d) => up.push(["pile", d]) }, pc = { system: { currency: { pp: 10, cp: 1 } }, update: async (d) => up.push(["pc", d]) };
  await lp.takeCoins(pile, pc);
  assert.deepEqual(up[1][1], { "system.currency.pp": 11, "system.currency.gp": 2, "system.currency.ep": 3, "system.currency.sp": 4, "system.currency.cp": 6 });
  assert.deepEqual(Object.values(up[0][1]), [0, 0, 0, 0, 0]);
  assert.equal(await lp.takeCoins({ system: { currency: { cp: 0 } }, update: async () => { throw new Error("no"); } }, pc), false);
});

test("taking an item from the pile is a move: it is made on the taker and removed from the pile; a second take finds it gone", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const made = [], gone = [], items = [{ id: "i1", name: "Dagger", toObject: () => ({ _id: "i1", name: "Dagger", system: { quantity: 2 } }) }];
  const pile = { items: { get: (id) => items.find((i) => i.id === id), contents: items }, deleteEmbeddedDocuments: async (_k, ids) => { gone.push(...ids); items.splice(0, items.length, ...items.filter((i) => !ids.includes(i.id))); } };
  const pc = { createEmbeddedDocuments: async (_k, d) => made.push(...d) };
  assert.deepEqual(await lp.takeItem(pile, pc, "i1"), { name: "Dagger" });
  assert.deepEqual(made, [{ name: "Dagger", system: { quantity: 2 } }], "the whole stack, without the old id");
  assert.deepEqual(gone, ["i1"]);
  assert.equal(await lp.takeItem(pile, pc, "i1"), false);
  assert.equal(made.length, 1, "not made twice");
});

test("the pile window is titled with the pile's name only", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  class Base { static DEFAULT_OPTIONS = { window: { controls: [] }, actions: {} }; get title() { return `Non-Player Character: ${this.document.name}`; } }
  const Sheet = lp.makePileSheet(Base), s = new Sheet();
  s.document = { name: "Chest of loot" };
  assert.equal(s.title, "Chest of loot");
  assert.ok(typeof Sheet.DEFAULT_OPTIONS.actions.takeItem === "function");
});

/* ---------------------------------------------------------------- pre-release review fixes */

const ddbActor = (extra = {}) => ({ name: "Torvi", flags: { ddbimporter: { dndbeyond: {} } }, system: { currency: { gp: 1 } }, update: async () => {}, createEmbeddedDocuments: async () => [], ...extra });
const docFrom = () => ({ toObject: () => ({ _id: "a", name: "x", system: {} }) });

test("items made on a D&D Beyond-linked character carry ignoreItemImport and ignoreItemUpdate (give to and take)", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const loot = lt.generateLoot(base({ seed: 4 })), made = [];
  const actor = ddbActor({ createEmbeddedDocuments: async (_t, d) => { made.push(...d); return d; } });
  await lt.giveTo(loot, actor, { user: { isGM: true }, fromUuid: async () => docFrom() });
  assert.ok(made.length && made.every((d) => d.flags.ddbimporter.ignoreItemImport === true && d.flags.ddbimporter.ignoreItemUpdate === true));
  const plain = [], pc = { name: "P", system: {}, update: async () => {}, createEmbeddedDocuments: async (_t, d) => { plain.push(...d); } };
  await lt.giveTo(loot, pc, { user: { isGM: true }, fromUuid: async () => docFrom() });
  assert.ok(plain.every((d) => !d.flags?.ddbimporter), "an unlinked character is left alone");
  const got = [], items = [{ id: "i1", name: "Dagger", toObject: () => ({ _id: "i1", name: "Dagger", system: { quantity: 1 } }) }];
  const pile = { uuid: "Actor.pile", items: { get: (id) => items.find((i) => i.id === id), contents: items }, deleteEmbeddedDocuments: async () => {} };
  await lp.takeItem(pile, ddbActor({ createEmbeddedDocuments: async (_t, d) => { got.push(...d); } }), "i1");
  assert.deepEqual(got[0].flags.ddbimporter, { ignoreItemImport: true, ignoreItemUpdate: true });
});

test("a taken item is made outside any container, and the pile gets it back if making it fails", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const orig = { _id: "i1", name: "Coin purse", system: { quantity: 1, container: "boxId" } };
  const items = [{ id: "i1", name: "Coin purse", toObject: () => structuredClone(orig) }], log = [];
  const pile = { uuid: "Actor.p2", items: { get: (id) => items.find((i) => i.id === id), contents: items },
    deleteEmbeddedDocuments: async (_k, ids) => { log.push(["delete", ids]); }, createEmbeddedDocuments: async (_k, d, o) => { log.push(["restore", d[0]._id, o]); } };
  const made = [];
  await lp.takeItem(pile, { createEmbeddedDocuments: async (_k, d) => { made.push(...d); } }, "i1");
  assert.equal("container" in made[0].system, false);
  assert.deepEqual(log.map((l) => l[0]), ["delete"], "removed from the pile first");
  log.length = 0;
  await assert.rejects(lp.takeItem(pile, { createEmbeddedDocuments: async () => { throw new Error("no room"); } }, "i1"), /no room/);
  assert.deepEqual(log.map((l) => l[0]), ["delete", "restore"]);
  assert.deepEqual(log[1].slice(1), ["i1", { keepId: true }], "restored with its id");
});

test("the plain pile is made observable, not owned, so players cannot drag or delete items from it", async () => {
  const loot = lt.generateLoot(base({ seed: 4 })), created = [];
  const Actor = { create: async (d) => { created.push(d); return { name: d.name, getTokenDocument: async (o) => ({ toObject: () => ({ ...o }) }) }; } };
  await lt.dropPile(loot, lt.newLoot(), { user: { isGM: true }, scene: { createEmbeddedDocuments: async (_t, d) => d }, Actor, center: { x: 1, y: 2 }, itemPiles: null, fromUuid: async () => docFrom() });
  assert.equal(created[0].ownership.default, 2, "OBSERVER");
});

const mkPile = (id, gp = 0) => {
  const items = [{ id: "i1", name: "Dagger", toObject: () => ({ _id: "i1", name: "Dagger", system: { quantity: 1 } }) }];
  const pile = { uuid: `Actor.${id}`, testUserPermission: (u) => !pile.hidden?.includes(u.id), flags: { "ddt-vault": { lootPile: true } }, system: { currency: { gp } }, items: { get: (i) => items.find((x) => x.id === i), contents: items }, log: [],
    update: async (d) => { pile.log.push(["update", d]); await Promise.resolve(); for (const [k, v] of Object.entries(d)) pile.system.currency[k.split(".").pop()] = v; },
    deleteEmbeddedDocuments: async (_k, ids) => { pile.log.push(["delete", ids]); await Promise.resolve(); items.splice(0, items.length, ...items.filter((i) => !ids.includes(i.id))); } };
  return pile;
};
const mkTaker = (id, owners = []) => ({ uuid: `Actor.${id}`, name: id, system: { currency: { gp: 5 } }, made: [], testUserPermission: (u) => owners.includes(u.id),
  update: async function (d) { for (const [k, v] of Object.entries(d)) this.system.currency[k.split(".").pop()] = v; }, createEmbeddedDocuments: async function (_k, d) { this.made.push(...d); } });

test("handleTake (the GM's client): checks the asker owns the character and the pile is a Vault pile, then moves; a second take finds it gone", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const pile = mkPile("p3", 7), taker = mkTaker("t1", ["u1"]), other = mkTaker("t2", []), plain = { ...mkPile("p4"), flags: {} };
  const docs = { "Actor.p3": pile, "Actor.t1": taker, "Actor.t2": other, "Actor.p4": plain };
  const deps = { fromUuid: async (u) => docs[u] ?? null };
  const sender = { id: "u1", isGM: false };
  const req = (o) => ({ kind: "item", pile: "Actor.p3", actor: "Actor.t1", itemId: "i1", ...o });
  assert.equal((await lp.handleTake(req({ actor: "Actor.t2" }), sender, deps)).reason, "denied");
  assert.equal((await lp.handleTake(req({ pile: "Actor.p4" }), sender, deps)).reason, "invalid");
  assert.equal((await lp.handleTake(req({ kind: "nuke" }), sender, deps)).reason, "invalid");
  assert.equal((await lp.handleTake(req(), null, deps)).reason, "invalid");
  assert.equal(taker.made.length + other.made.length, 0, "nothing moved by refused requests");
  const [a, b] = await Promise.all([lp.handleTake(req(), sender, deps), lp.handleTake(req(), sender, deps)]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true], "two at once: one wins");
  assert.equal(taker.made.length, 1, "not duplicated");
  assert.equal([a, b].find((r) => !r.ok).reason, "gone");
  const [c, d] = await Promise.all([lp.handleTake(req({ kind: "coins" }), sender, deps), lp.handleTake(req({ kind: "coins" }), sender, deps)]);
  assert.deepEqual([c.ok, d.ok].sort(), [false, true]);
  assert.equal(taker.system.currency.gp, 12, "credited once");
});

test("Take coins zeroes the pile first, then credits; a failed credit puts the coins back", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const order = [];
  const pile = { uuid: "Actor.p5", system: { currency: { gp: 4 } }, update: async (d) => { order.push(["pile", d]); } };
  await lp.takeCoins(pile, { system: { currency: { gp: 1 } }, update: async (d) => { order.push(["pc", d]); } });
  assert.deepEqual(order.map((o) => o[0]), ["pile", "pc"]);
  order.length = 0;
  await assert.rejects(lp.takeCoins(pile, { system: { currency: {} }, update: async () => { throw new Error("locked"); } }), /locked/);
  assert.deepEqual(order.map((o) => o[1]["system.currency.gp"]), [0, 4], "zeroed, then restored");
});

test("requestTake: a GM runs it at once; a player asks over the socket and reads the GM's answer; no GM online says so", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const pile = mkPile("p6", 3), taker = mkTaker("t6", ["u6"]);
  const docs = { [pile.uuid]: pile, [taker.uuid]: taker };
  const deps = { fromUuid: async (u) => docs[u] };
  assert.deepEqual(await lp.requestTake("coins", pile, taker, null, { ...deps, game: { user: { id: "gm", isGM: true } } }), { ok: true, pp: 0, gp: 3, ep: 0, sp: 0, cp: 0, text: "3 gp" });
  assert.deepEqual(await lp.requestTake("item", pile, taker, "i1", { game: { user: { id: "u6", isGM: false }, users: { activeGM: null } } }), { ok: false, reason: "nogm" });
  // player and GM clients wired through one fake socket
  const listeners = [], playerGame = { user: { id: "u6", isGM: false }, users: { activeGM: { id: "gm" }, get: (id) => ({ id, isGM: id === "gm" }) } };
  const gmGame = { user: { id: "gm", isGM: true }, users: { activeGM: { id: "gm" }, get: (id) => ({ id, isGM: false }) } };
  const socket = { emit: (ch, msg) => { assert.equal(ch, lp.CHANNEL); for (const [g, d] of listeners) setTimeout(() => lp.onSocket(msg, g.user.id === "gm" ? "u6" : "gm", { ...d, game: g }), 0); } };
  listeners.push([gmGame, { ...deps, socket }], [playerGame, { socket }]);
  const r = await lp.requestTake("item", pile, taker, "i1", { game: playerGame, socket, waitMs: 2000 });
  assert.deepEqual(r, { ok: true, name: "Dagger" });
  assert.equal(taker.made.length, 1);
  assert.equal(await lp.onSocket({ action: "lootTake", args: [{}] }, "u6", { game: playerGame }), false, "a player's client never acts on a request");
  assert.deepEqual(await lp.requestTake("item", pile, taker, "i1", { game: { ...playerGame }, socket: { emit() {} }, waitMs: 20 }), { ok: false, reason: "nogm" }, "no answer in time");
});

test("the module asks for a socket and the pile sheet routes Take through requestTake", async () => {
  assert.equal(JSON.parse(fs.readFileSync(new URL("../module/module.json", import.meta.url), "utf8")).socket, true);
  const src = fs.readFileSync(new URL("../module/scripts/loot-pile.mjs", import.meta.url), "utf8");
  assert.match(src, /requestTake\("item"/); assert.match(src, /requestTake\("coins"/);
  assert.equal(get(lang, "DDTVAULT.Loot.NoGm"), "A GM must be online to take loot.");
});

/* ---- re-review findings ---- */
const users = (gms = ["gm"]) => ({ activeGM: { id: gms[0] }, get: (id) => ({ id, isGM: gms.includes(id) }) });

test("a reply that arrives after the wait is shown as the real result, once, and changes nothing twice", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const pile = mkPile("p20"), taker = mkTaker("t20", ["u20"]);
  const sent = [], game = { user: { id: "u20", isGM: false }, users: users() };
  const r = await lp.requestTake("item", pile, taker, "i1", { game, socket: { emit: (_c, m) => sent.push(m) }, waitMs: 5 });
  assert.equal(r.reason, "nogm");
  const late = [], reply = { action: "lootTaken", args: [{ id: sent[0].args[0].id, to: "u20", result: { ok: true, name: "Dagger" } }] };
  assert.equal(await lp.onSocket(reply, "gm", { game, onLate: (res, rec) => late.push([res, rec.who]) }), true);
  assert.deepEqual(late, [[{ ok: true, name: "Dagger" }, "t20"]]);
  assert.equal(await lp.onSocket(reply, "gm", { game, onLate: (res) => late.push(res) }), false, "a second copy is ignored");
  assert.equal(late.length, 1);
});

test("a taken message only counts when a GM sent it", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const pile = mkPile("p21"), taker = mkTaker("t21", ["u21"]);
  const sent = [], game = { user: { id: "u21", isGM: false }, users: users(["gm"]) };
  const p = lp.requestTake("item", pile, taker, "i1", { game, socket: { emit: (_c, m) => sent.push(m) }, waitMs: 200 });
  const id = sent[0].args[0].id;
  const fake = { action: "lootTaken", args: [{ id, to: "u21", result: { ok: true, name: "Gold crown" } }] };
  assert.equal(await lp.onSocket(fake, "u99", { game }), false, "a player's fake is dropped");
  assert.equal(await lp.onSocket(fake, "gm", { game }), true);
  assert.equal((await p).name, "Gold crown");
});

test("a GM who is not the active GM asks the active GM, so two GMs cannot both credit the coins", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const pile = mkPile("p22", 3), taker = mkTaker("t22", []);
  const sent = [], game = { user: { id: "gm2", isGM: true }, users: users(["gm1", "gm2"]) };
  const p = lp.requestTake("coins", pile, taker, null, { game, socket: { emit: (_c, m) => sent.push(m) }, waitMs: 20 });
  assert.equal(sent.length, 1, "sent over the socket");
  assert.equal(pile.system.currency.gp, 3, "nothing moved locally");
  assert.equal((await p).reason, "nogm");
});

test("a player who cannot even see the pile cannot take from it", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const pile = mkPile("p23"), taker = mkTaker("t23", ["u23"]);
  pile.hidden = ["u23"];
  const deps = { fromUuid: async (u) => ({ [pile.uuid]: pile, [taker.uuid]: taker })[u] };
  const r = await lp.handleTake({ kind: "item", pile: pile.uuid, actor: taker.uuid, itemId: "i1" }, { id: "u23", isGM: false }, deps);
  assert.equal(r.reason, "denied");
  assert.equal(taker.made.length, 0);
});

test("a container with things inside is not taken on its own: the pile keeps it and says why", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const items = [{ id: "bag", name: "Bag", system: {}, toObject: () => ({ _id: "bag", name: "Bag", system: {} }) }, { id: "gem", name: "Gem", system: { container: "bag" }, toObject: () => ({ _id: "gem", system: { container: "bag" } }) }];
  const pile = { uuid: "Actor.p24", items: { get: (i) => items.find((x) => x.id === i), contents: items }, deleteEmbeddedDocuments: async () => { throw new Error("must not delete"); } };
  const taker = mkTaker("t24", ["u24"]);
  assert.deepEqual(await lp.takeItem(pile, taker, "bag"), { reason: "container" });
  assert.equal(taker.made.length, 0);
  assert.equal(lp.failKey("container", "x"), "Loot.PileContainer");
  assert.match(JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8")).DDTVAULT.Loot.PileContainer, /inside/);
});

test("the plain pile is linked: the token and the Actors directory entry are the same actor", async () => {
  const loot = lt.generateLoot(base({ seed: 4 })), created = [];
  const Actor = { create: async (d) => { created.push(d); return { name: d.name, getTokenDocument: async (o) => ({ toObject: () => ({ ...o }) }) }; } };
  await lt.dropPile(loot, lt.newLoot(), { user: { isGM: true }, scene: { createEmbeddedDocuments: async (_t, d) => d }, Actor, center: { x: 1, y: 2 }, itemPiles: null, fromUuid: async () => docFrom() });
  assert.equal(created[0].prototypeToken.actorLink, true);
});

test("a take addressed to a token's copy of the pile moves from the world actor, so a second take from the directory finds it gone", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const pile = mkPile("w1", 0), taker = mkTaker("t9", ["u1"]);
  const tokenActor = { isToken: true, baseActor: pile, uuid: "Scene.s.Token.k.Actor.w1" };
  const docs = { "Scene.s.Token.k.Actor.w1": tokenActor, "Actor.w1": pile, "Actor.t9": taker };
  const deps = { fromUuid: async (u) => docs[u] ?? null }, sender = { id: "u1", isGM: false };
  const first = await lp.handleTake({ kind: "item", pile: "Scene.s.Token.k.Actor.w1", actor: "Actor.t9", itemId: "i1" }, sender, deps);
  assert.equal(first.ok, true);
  assert.equal(pile.items.contents.length, 0, "the world actor lost the item");
  const second = await lp.handleTake({ kind: "item", pile: "Actor.w1", actor: "Actor.t9", itemId: "i1" }, sender, deps);
  assert.deepEqual([second.ok, second.reason], [false, "gone"]);
  assert.equal(taker.made.length, 1);
});

test("an observer's pile sheet: Foundry disables every form control, the Take buttons are re-enabled and nothing else", async () => {
  const lp = await import("../module/scripts/loot-pile.mjs");
  const mk = (disabled = true) => ({ disabled, dataset: {} });
  const take = [mk(), mk()], other = [mk()];
  class Base { static DEFAULT_OPTIONS = { window: { controls: [] }, actions: {} };
    _toggleDisabled(d) { for (const b of [...take, ...other]) b.disabled = d; } }
  const Sheet = lp.makePileSheet(Base), s = new Sheet();
  s.element = { querySelectorAll: (sel) => (/takeItem/.test(sel) ? take : []) };
  globalThis.game = { user: { id: "u5" } };
  s.document = { testUserPermission: (u, lvl) => lvl === "OBSERVER" };
  s._toggleDisabled(true);
  assert.deepEqual(take.map((b) => b.disabled), [false, false], "Take is usable");
  assert.equal(other[0].disabled, true, "anything else stays disabled");
  s.document = { testUserPermission: () => false };
  s._toggleDisabled(true);
  assert.deepEqual(take.map((b) => b.disabled), [true, true], "a user who cannot see the pile gets nothing");
  delete globalThis.game;
});

test("Boss hoard header shows the level the roll used: the party level when the field was never typed, in the tab and in the copied text", () => {
  globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
  const s = lt.newLoot();
  Object.assign(s, { container: "boss", made: true, seed: 2 });
  assert.equal(s.level, null);
  const loot = lt.generateLoot(base({ container: "boss", level: 5, seed: 2 }));
  const html = lt.lootTab(s, { loot, ours: ours(), saved: [], characters: [], party: { level: 5 }, gm: true });
  assert.match(html, /value="5"/, "the field shows 5");
  assert.match(html, /Boss hoard for a party of level 5/);
  assert.doesNotMatch(html, /level 3/);
  assert.match(lt.lootText(loot, s), /^Boss hoard for a party of level 5\n/);
});

test("each container has our painted pile art, and the dropped pile's portrait and token use it", async () => {
  const root = new URL("../module/", import.meta.url);
  for (const c of Object.keys(lt.CONTAINERS)) {
    const a = lt.pileArt(c);
    assert.match(a.img, /^modules\/ddt-vault\/assets\/loot\/[a-z]+\.webp$/, c);
    assert.match(a.token, /^modules\/ddt-vault\/assets\/loot\/[a-z]+\.webm$/, c);
    for (const p of [a.img, a.token]) assert.ok(fs.existsSync(new URL(p.replace("modules/ddt-vault/", ""), root)), `${c}: ${p} ships`);
  }
  assert.equal(lt.pileArt("boss").img, lt.pileArt("wagon").img, "the Boss hoard and the wagon share the double chest");
  assert.equal(lt.pileArt("nope").img, lt.pileArt("chest").img, "an unknown container falls back to the chest");
  const loot = lt.generateLoot({ container: "boss", level: 5, seed: 3 });
  const created = [], calls = [];
  const Actor = { create: async (d) => { created.push(d); return { ...d, getTokenDocument: async (pos) => ({ toObject: () => ({ ...pos, texture: d.prototypeToken.texture }) }) }; } };
  const deps = { user: { isGM: true }, scene: { id: "sc1", createEmbeddedDocuments: async (_t, d) => d }, Actor, center: { x: 1, y: 2 }, fromUuid: async () => null };
  for (const container of ["bag", "boss"]) {
    const s = { ...lt.newLoot(), container };
    const r = await lt.dropPile(loot, s, { ...deps, itemPiles: null });
    assert.equal(created.at(-1).img, lt.pileArt(container).img);
    assert.equal(created.at(-1).prototypeToken.texture.src, lt.pileArt(container).token);
    assert.deepEqual([created.at(-1).prototypeToken.width, created.at(-1).prototypeToken.height], [1, 1]);
    assert.equal(r.token.texture.src, lt.pileArt(container).token);
    assert.notEqual(created.at(-1).img, "icons/svg/item-bag.svg");
  }
  await lt.dropPile(loot, { ...lt.newLoot(), container: "crate" }, { ...deps, itemPiles: { createItemPile: async (o) => { calls.push(o); return {}; } } });
  assert.equal(calls[0].actorOverrides.img, lt.pileArt("crate").img, "Item Piles gets the portrait too");
  assert.equal(calls[0].tokenOverrides.texture.src, lt.pileArt("crate").token);
});
