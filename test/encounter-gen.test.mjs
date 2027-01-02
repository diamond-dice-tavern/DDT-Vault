import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
const store = new Map();
globalThis.Hooks = { on() {}, once() {}, off() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: (_i, k) => store.get(k), set: async (_i, k, v) => { store.set(k, v); } }, modules: new Map(), packs: new Map(), actors: [], folders: [] };
const E = await import("../module/scripts/encounter-gen.mjs");
const D = await import("../module/scripts/decks.mjs");
const data = await import("../module/scripts/decks-data.mjs");
const { fold } = await import("../module/scripts/catalog.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const pc = (over = {}) => ({ type: "character", name: "PC", hasPlayerOwner: true, system: { details: { level: 5 }, attributes: { hp: { max: 38 }, ac: { value: 15 } } }, items: [], ...over });
const srdRows = (setting) => [...new Set(data.SETTINGS[setting].themes.flatMap((t) => t.pool))].map(([name, cr]) => ({ kind: "Actor", id: name.replace(/\W/g, ""), uuid: `Compendium.dnd5e.actors24.Actor.${name.replace(/\W/g, "")}`, name, cr, ctype: "beast", subtype: "", habitats: [], src: "srd", packId: "dnd5e.actors24", pack: "SRD", img: "x.webp" }));
const mineRow = { kind: "Actor", id: "Boss", uuid: "Compendium.world.mine.Actor.Boss", name: "Crypt Boss", cr: 1, ctype: "undead", subtype: "", habitats: [], src: "mine", packId: "world.mine", pack: "Mine", img: "y.webp" };
const ROWS = [...srdRows("forest"), mineRow];
const gmDeps = { user: { isGM: true } };

test("the party is read from the player characters; an empty world is four at level three", () => {
  assert.deepEqual(E.partyFrom([]), { size: 4, level: 3, pcs: [] });
  const p = E.partyFrom([pc(), pc({ system: { details: { level: 6 }, attributes: { hp: { max: 50 }, ac: { value: 16 } } } }), { type: "npc", system: {} }]);
  assert.equal(p.size, 2);
  assert.equal(p.level, 6, "5.5 rounds up");
  assert.equal(p.pcs[1].hp, 50);
  assert.equal(E.readPc(pc({ items: [{ system: { rarity: "rare", equipped: true } }, { system: { rarity: "common", equipped: true } }, { system: { rarity: "uncommon" } }] })).magic, 1, "only worn or attuned items above common count");
});

test("thresholds follow the 2024 budget x party size x strength, and the badge changes at each line", () => {
  const t = E.thresholds(5, 4, 1);
  assert.deepEqual(t, { low: 2000, moderate: 3000, high: 4400, deadly: 5500 });
  assert.deepEqual(E.thresholds(5, 4, 1.2), { low: 2400, moderate: 3600, high: 5280, deadly: 6600 });
  assert.equal(E.badgeOf(2999, t).id, "comfortable");
  assert.equal(E.badgeOf(3000, t).id, "challenging");
  assert.equal(E.badgeOf(4399, t).id, "challenging");
  assert.equal(E.badgeOf(4400, t).id, "hard");
  assert.equal(E.badgeOf(5499, t).id, "hard");
  assert.equal(E.badgeOf(5500, t).id, "deadly");
  assert.deepEqual(E.thresholds(99, 99, NaN), E.thresholds(20, 8, 1), "clamped");
});

test("party strength: a tougher, better-armed, better-equipped party stretches the lines; a weaker one shrinks them; it is bounded", () => {
  const avg = (hp, ac, magic) => [{ hp, ac, magic }];
  assert.equal(E.strengthOf([], 5).factor, 1);
  const typical = E.strengthOf(avg(E.expectedHp(5), E.expectedAc(5), E.expectedMagic(5)), 5).factor;
  assert.equal(typical, 1);
  assert.ok(E.strengthOf(avg(60, 18, 4), 5).factor > 1.1);
  assert.ok(E.strengthOf(avg(20, 12, 0), 5).factor < 0.9);
  assert.equal(E.strengthOf(avg(400, 25, 20), 5).factor, E.STRENGTH[1]);
  assert.equal(E.strengthOf(avg(1, 5, 0), 5).factor, E.STRENGTH[0]);
  // the same XP reads as an easier fight against the stronger party
  const xp = 4500, weak = E.thresholds(5, 4, 0.8), strong = E.thresholds(5, 4, 1.3);
  assert.ok(E.badgeOf(xp, weak).rank > E.badgeOf(xp, strong).rank);
});

test("a creature far above the party's level is flagged; one near it is not", () => {
  const ms = [{ name: "Ogre", cr: 2, xp: 450, count: 1 }, { name: "Ancient Dragon", cr: 20, xp: 25000, count: 1 }, { name: "Troll", cr: 5, xp: 1800, count: 1 }];
  assert.deepEqual(E.farAbove(ms, 2).map((m) => m.name), ["Ancient Dragon", "Troll"]);
  assert.deepEqual(E.farAbove(ms, 5).map((m) => m.name), ["Ancient Dragon"]);
});

test("generate: deterministic for a seed, inside the sources, within the group limits, and it finds each target badge for a mid party", () => {
  const have = new Set(srdRows("forest").map((r) => fold(r.name)));
  const args = { env: "forest", level: 5, size: 4, have, seed: 11 };
  assert.deepEqual(E.generate({ ...args, target: "hard" }), E.generate({ ...args, target: "hard" }));
  const t = E.thresholds(5, 4, 1);
  for (const target of E.TARGETS) {
    const c = E.generate({ ...args, target });
    assert.ok(c, target);
    assert.equal(E.badgeOf(c.xp, t).id, target, `${target}: ${c.xp} XP`);
    assert.ok(c.members.reduce((n, m) => n + m.count, 0) <= 12);
    assert.ok(c.hook.length > 10);
  }
});

test("generate with sources: the GM's own compendium creatures are used only when the box is ticked", () => {
  const raw = E.rawFromIndex(ROWS);
  const off = E.sourcesFor(raw, { world: true, srd: true, mine: false });
  const on = E.sourcesFor(raw, { world: true, srd: true, mine: true });
  assert.ok(!off.creatures.some((c) => c.name === "Crypt Boss"));
  assert.ok(on.creatures.some((c) => c.name === "Crypt Boss"));
  const none = E.sourcesFor(raw, { world: false, srd: false, mine: false });
  assert.equal(none.creatures.length, 0);
  const only = E.sourcesFor(raw, { world: false, srd: false, mine: true });
  assert.deepEqual(only.creatures.map((c) => c.name), ["Crypt Boss"]);
  const world = E.rawFromIndex([], [{ name: "Gorn", type: "humanoid", subtype: "", cr: 1, habitats: [], img: "", origin: { kind: "world", id: "a1" }, art: "default" }]);
  assert.equal(E.sourcesFor(world, { world: true, srd: true, mine: false }).creatures[0].name, "Gorn");
  assert.equal(E.sourcesFor(world, { world: false, srd: true, mine: false }).creatures.length, 0);
});

test("the live badge follows the group: more creatures, a swap, a new party level or size all change it, with the words and the numbers", () => {
  const gen = E.newGen(), party = { size: 4, level: 5, pcs: [] };
  gen.card = { hook: "h", tip: "", members: [{ name: "Ogre", cr: 2, xp: 450, count: 2, src: { kind: "pack", pack: "dnd5e.actors24", id: "Ogre" } }] };
  const lv = E.live(gen, party);
  assert.equal(lv.xp, 900);
  assert.equal(lv.badge.id, "comfortable");
  for (let i = 0; i < 6; i++) E.stepCount(gen.card, 0, 1);
  assert.equal(gen.card.members[0].count, 8);
  assert.equal(E.stepCount(gen.card, 0, 1), false, "eight of one kind at most");
  assert.equal(E.live(gen, party).xp, 3600);
  assert.equal(E.live(gen, party).badge.id, "challenging");
  gen.size = 2;
  assert.equal(E.live(gen, party).badge.id, "deadly", "a smaller party: the same group is deadly");
  gen.size = null; gen.level = 1;
  assert.equal(E.live(gen, party).badge.id, "deadly");
  gen.level = null;
  const html = E.genPanel(gen, { party, rows: ROWS, ix: { enabled: true }, gm: true });
  assert.match(html, /data-badge="challenging"/);
  assert.match(html, /<strong>Challenging<\/strong>/);
  assert.match(html, /3,600 XP against a Hard line of 4,400 XP/);
  assert.match(html, /Comfortable under 3,000 XP, Challenging to 4,400, Hard to 5,500, Deadly beyond\./);
  assert.ok(!EMOJI.test(html));
  gen.card.members.push({ name: "Young Red Dragon", cr: 10, xp: 5900, count: 1 });
  assert.match(E.genPanel(gen, { party, rows: ROWS, gm: true }), /far above the party(&#39;|')s level 5/);
});

test("swap keeps the count and stays near the CR; refused without other creatures; count steps stay within 1 and 12", () => {
  const sources = E.sourcesFor(E.rawFromIndex(ROWS), { world: true, srd: true, mine: true });
  const card = { members: [{ name: "Wolf", cr: 0.25, xp: 50, count: 3, src: { kind: "pack", pack: "dnd5e.actors24", id: "Wolf" } }], xp: 150 };
  const name = E.swapMember(card, 0, sources, 3);
  assert.ok(name && name !== "Wolf");
  assert.equal(card.members[0].count, 3);
  assert.ok(Math.abs(Math.log2(card.members[0].cr || 0.125) - Math.log2(0.25)) <= 2);
  assert.equal(card.xp, card.members[0].xp * 3);
  assert.equal(E.swapMember({ members: [{ name: "Wolf", cr: 0.25, xp: 50, count: 1 }] }, 0, { creatures: [] }, 1), null);
  assert.equal(E.stepCount(card, 0, -5), false);
  assert.equal(card.members[0].count, 3);
});

test("clicking Generate and Reroll fills the card for the GM only; + and - and Swap update it", async () => {
  const s = D.newDecks();
  s.gen.target = "challenging";
  const ctx = { ...gmDeps, list: [], rows: ROWS, party: { size: 4, level: 5, pcs: [] } };
  await assert.rejects(E.encClick(s, { dataset: { encAct: "generate" } }, { ...ctx, user: { isGM: false } }), /Only the GM/);
  assert.equal(await E.encClick(s, { dataset: { encAct: "generate" } }, ctx), true);
  assert.ok(s.gen.card.members.length);
  assert.ok(s.gen.card.members.every((m) => m.src), "each creature knows its pack entry");
  const before = s.gen.card.members[0].count;
  await E.encClick(s, { dataset: { encAct: "plus", i: "0" } }, ctx);
  assert.ok(s.gen.card.members[0].count === before + 1 || /at most/.test(s.gen.msg));
  await E.encClick(s, { dataset: { encAct: "swap", i: "0" } }, ctx);
  assert.ok(s.gen.msg);
  const first = JSON.stringify(s.gen.card);
  let changed = false;
  for (let i = 0; i < 5 && !changed; i++) { await E.encClick(s, { dataset: { encAct: "reroll" } }, ctx); changed = JSON.stringify(s.gen.card) !== first; }
  assert.ok(changed, "reroll gives another group");
});

test("Add to scene: GM only, imports through the Decks' path, places hidden hostile tokens near the centre of the view", async () => {
  const gen = E.newGen();
  gen.seed = 4;
  gen.card = { members: [{ name: "Ogre", cr: 2, xp: 450, count: 2 }, { name: "Goblin Warrior", cr: 0.25, xp: 50, count: 1 }] };
  const created = [];
  const scene = { id: "s1", createEmbeddedDocuments: async (_t, docs) => { created.push(...docs); return docs.map((d, i) => ({ id: `t${i}`, ...d })); } };
  const mkActor = (name, w = 1) => ({ id: name, prototypeToken: { width: w, height: w }, getTokenDocument: async (d) => ({ toObject: () => ({ name, ...d }) }) });
  const deps = { user: { isGM: true }, scene, center: { x: 1000, y: 800 }, grid: 100, snap: (p) => ({ x: Math.round(p.x / 100) * 100, y: Math.round(p.y / 100) * 100 }), resolve: async (m) => ({ actor: mkActor(m.name, m.name === "Ogre" ? 2 : 1), over: null }) };
  await assert.rejects(E.placeOnScene(gen, [], { ...deps, user: { isGM: false } }), /Only the GM/);
  await assert.rejects(E.placeOnScene(gen, [], { ...deps, scene: null, user: { isGM: true } }).catch((e) => { throw e; }), /./);
  const made = await E.placeOnScene(gen, [], deps);
  assert.equal(made.length, 3);
  assert.ok(created.every((t) => t.hidden === true && t.disposition === -1), "hidden and hostile");
  for (const t of created) assert.ok(Math.abs(t.x - 1000) <= 900 && Math.abs(t.y - 800) <= 900, "near the view centre");
  assert.equal(new Set(created.map((t) => `${t.x},${t.y}`)).size, 3, "no two on one spot");
  assert.equal(gen.placed, 3);
  await assert.rejects(E.placeOnScene({ card: { members: [] } }, [], deps), /./);
});

test("Save as Deck card: the Decks card shape, kept in the list, opened in the Encounter deck, loadable and deletable; GM only", async () => {
  store.clear();
  const s = D.newDecks();
  s.saved = [];
  s.gen.card = { hook: "A hook.", tip: "A tip.", aim: 3500, members: [{ name: "Ogre", cr: 2, xp: 450, count: 3, src: { kind: "pack", pack: "dnd5e.actors24", id: "Ogre" } }] };
  const ctx = { ...gmDeps, party: { size: 4, level: 5, pcs: [] } };
  await assert.rejects(E.encClick(s, { dataset: { encAct: "save" } }, { ...ctx, user: { isGM: false } }), /Only the GM/);
  await E.encClick(s, { dataset: { encAct: "save" } }, ctx);
  assert.equal(s.card.members[0].count, 3);
  assert.equal(s.card.xp, 1350);
  assert.equal(s.card.budget, 3500);
  assert.equal(s.saved.length, 1);
  assert.equal(store.get("deckCards").cards.length, 1, "kept in the world setting");
  s.card = null;
  await D.decksClick(s, { dataset: { deckAct: "card-load", index: "0" } }, { list: [] });
  assert.equal(s.card.members[0].name, "Ogre");
  assert.match(D.decksTab(s, { list: [], rows: [] }), /Saved Deck cards/);
  await D.decksClick(s, { dataset: { deckAct: "card-delete", index: "0" } }, { list: [] });
  assert.equal(s.saved.length, 0);
  assert.deepEqual(store.get("deckCards").cards, []);
});

test("the Decks tab has a Random encounter section with the controls and the sources; Include my compendiums is refused when indexing is off", () => {
  const s = D.newDecks();
  s.kind = "random";
  const html = D.decksTab(s, { list: [], rows: ROWS, ix: { enabled: true, syncing: false, at: 1, count: 3 }, now: 1 + 3600e3, party: { size: 4, level: 5, pcs: [pc()] } });
  for (const k of ["level", "size", "env", "target", "adjust", "world", "srd", "mine"]) assert.match(html, new RegExp(`data-enc="${k}"`));
  assert.match(html, /data-enc-act="generate"/);
  assert.match(html, /Indexed 1 h ago/);
  assert.match(html, /From your world: 4 characters, average level 5/);
  const off = D.decksTab(s, { list: [], rows: ROWS, ix: { enabled: false } });
  assert.match(off, /data-enc="mine" +disabled/);
  assert.doesNotMatch(html, /data-enc-act="scene"/, "no result yet");
  assert.equal(E.encInput(s.gen, { dataset: { enc: "target" }, value: "deadly" }), true);
  assert.equal(s.gen.target, "deadly");
  E.encInput(s.gen, { dataset: { enc: "mine" }, checked: true });
  assert.equal(s.gen.mine, true);
  E.encInput(s.gen, { dataset: { enc: "level" }, value: "40" });
  assert.equal(s.gen.level, 20);
});
