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

test("veteran party (GM data point): level 4 x 5 heroes at x3 reads 5,625 / 7,500 / 9,375, two CR 8s are Hard, and CR 8 is not far above a veteran level 4", () => {
  assert.equal(E.EXPERIENCE.veteran, 3);
  const t = E.thresholds(4, 5, E.EXPERIENCE.veteran);
  assert.deepEqual([t.moderate, t.high, t.deadly], [5625, 7500, 9375]);
  assert.deepEqual(E.thresholds(3, 4, E.EXPERIENCE.seasoned), { low: 900, moderate: 1350, high: 2400, deadly: 3000 });
  const gen = E.newGen(), party = { size: 5, level: 4, pcs: [] };
  gen.card = { hook: "h", tip: "", members: [{ name: "Troll Warchief", cr: 8, xp: 3900, count: 2 }] }; // 7,800 XP
  gen.experience = "veteran";
  assert.equal(E.live(gen, party).xp, 7800);
  assert.equal(E.live(gen, party).badge.id, "hard");
  assert.deepEqual(E.live(gen, party).flags, [], "no far-above flag for veterans at CR level + 4");
  gen.experience = "seasoned";
  assert.deepEqual(E.live(gen, party).flags.map((m) => m.name), ["Troll Warchief"], "seasoned parties still get the flag");
  const ms = [{ name: "A", cr: 9, xp: 5000, count: 1 }, { name: "B", cr: 10, xp: 5900, count: 1 }];
  assert.deepEqual(E.FAR_ABOVE_BY, { new: 2, seasoned: 2, veteran: 5 });
  assert.deepEqual(E.farAbove(ms, 4, "veteran").map((m) => m.name), ["B"], "veteran: only above level + 5");
  assert.deepEqual(E.farAbove(ms, 4).map((m) => m.name), ["A", "B"], "default keeps level + 2");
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
  gen.card = { hook: "h", tip: "", members: [{ name: "Ogre", cr: 2, xp: 700, count: 2, src: { kind: "pack", pack: "dnd5e.actors24", id: "Ogre" } }] };
  const lv = E.live(gen, party);
  assert.equal(lv.xp, 1400);
  assert.equal(lv.badge.id, "comfortable");
  for (let i = 0; i < 6; i++) E.stepCount(gen.card, 0, 1);
  assert.equal(gen.card.members[0].count, 8);
  assert.equal(E.stepCount(gen.card, 0, 1), false, "eight of one kind at most");
  assert.equal(E.live(gen, party).xp, 5600);
  assert.equal(E.live(gen, party).badge.id, "challenging");
  gen.size = 2;
  assert.equal(E.live(gen, party).badge.id, "deadly", "a smaller party: the same group is deadly");
  gen.size = null; gen.level = 1;
  assert.equal(E.live(gen, party).badge.id, "deadly");
  gen.level = null;
  const html = E.genPanel(gen, { party, rows: ROWS, ix: { enabled: true }, gm: true });
  assert.match(html, /data-badge="challenging"/);
  assert.match(html, /<strong>Challenging<\/strong>/);
  assert.match(html, /5,600 XP against a Hard line of 6,600 XP/);
  assert.match(html, /Comfortable under 4,500 XP, Challenging to 6,600, Hard to 8,250, Deadly beyond\./);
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
  const html = D.decksTab(s, { list: [], rows: ROWS, ix: { enabled: true, syncing: false, at: 1, count: 3 }, now: 1 + 3600e3, party: { size: 4, level: 5, pcs: [], source: "all", roster: [{ id: "a", name: "Ada", level: 5, on: true }], actors: [], others: [] } });
  for (const k of ["level", "size", "env", "target", "adjust", "world", "srd", "mine"]) assert.match(html, new RegExp(`data-enc="${k}"`));
  assert.match(html, /data-enc-act="generate"/);
  assert.match(html, /Indexed 1 h ago/);
  assert.match(html, /All player characters/); assert.match(html, /data-enc-hero="a" checked/);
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

test("party experience shifts every XP line: New x0.8, Seasoned x1.5, Veteran x3; the badge says which party it is for", () => {
  assert.deepEqual(E.EXPERIENCE, { new: 0.8, seasoned: 1.5, veteran: 3 });
  const gen = E.newGen(), party = { size: 4, level: 5, pcs: [] };
  assert.equal(gen.experience, "seasoned", "the default");
  gen.card = { hook: "h", tip: "", members: [{ name: "Troll", cr: 5, xp: 1800, count: 2, src: { kind: "pack", pack: "dnd5e.actors24", id: "Troll" } }] }; // 3,600 XP
  const at = (experience) => { gen.experience = experience; return E.live(gen, party); };
  assert.deepEqual(at("seasoned").thresholds, { low: 3000, moderate: 4500, high: 6600, deadly: 8250 });
  assert.deepEqual(at("new").thresholds, E.thresholds(5, 4, 0.8));
  assert.deepEqual(at("veteran").thresholds, E.thresholds(5, 4, 3));
  assert.equal(at("new").badge.id, "hard", "3,600 XP is over a new party's 3,520 Hard line");
  assert.equal(at("seasoned").badge.id, "comfortable");
  assert.equal(at("veteran").badge.id, "comfortable", "under a veteran party's 9,000 Moderate line");
  gen.experience = "veteran";
  assert.match(E.genPanel(gen, { party, rows: ROWS, gm: true }), /<strong>Comfortable<\/strong> <span>for a veteran party\.<\/span>/);
  gen.experience = "new";
  assert.match(E.genPanel(gen, { party, rows: ROWS, gm: true }), /<strong>Hard<\/strong> <span>for a new party\.<\/span>/);
  assert.equal(E.encInput(gen, { dataset: { enc: "experience" }, value: "veteran" }), true);
  assert.equal(gen.experience, "veteran");
  E.encInput(gen, { dataset: { enc: "experience" }, value: "nonsense" });
  assert.equal(gen.experience, "seasoned");
});

test("recommended enemy count: half the party up to one per hero (New), three quarters up to hero plus two (Seasoned), one each up to hero plus four (Veteran)", () => {
  assert.deepEqual(E.recommendedCount(4, "new"), { min: 2, max: 4 });
  assert.deepEqual(E.recommendedCount(4, "seasoned"), { min: 3, max: 6 });
  assert.deepEqual(E.recommendedCount(4, "veteran"), { min: 4, max: 8 });
  assert.deepEqual(E.recommendedCount(1, "new"), { min: 1, max: 1 });
  assert.deepEqual(E.recommendedCount(8, "veteran"), { min: 8, max: 12 }, "a group holds at most 12");
  const mins = ["new", "seasoned", "veteran"].map((e) => E.recommendedCount(5, e).min);
  assert.ok(mins[0] < mins[1] && mins[1] <= mins[2], "the minimum rises with experience");
});

test("the swarm warning: shown for a lone creature or far fewer enemies than heroes, with what to do; not when the count fits; the range is written under the badge", () => {
  const party = { size: 4, level: 5, pcs: [] }, gen = E.newGen();
  const member = (count) => ({ name: "Troll", cr: 5, xp: 1800, count, src: { kind: "pack", pack: "dnd5e.actors24", id: "Troll" } });
  gen.card = { hook: "h", tip: "", members: [member(1)] };
  const html = E.genPanel(gen, { party, rows: ROWS, gm: true });
  assert.match(html, /Recommended: 3-6 enemies for 4 heroes\./);
  assert.match(html, /Only 1 enemies for 4 heroes: they will likely be swarmed and locked down on one target\. Add minions, split the budget across more creatures, or use a creature with legendary or lair actions\./);
  assert.equal(E.live(gen, party).swarm, "few");
  gen.card.members = [member(3)];
  assert.equal(E.live(gen, party).swarm, null);
  assert.doesNotMatch(E.genPanel(gen, { party, rows: ROWS, gm: true }), /swarmed/);
  gen.card.members = [member(8)];
  assert.equal(E.live(gen, party).swarm, "many");
  gen.card.members = [member(2)];
  gen.experience = "veteran";
  assert.equal(E.live(gen, party).swarm, "few", "a veteran party needs more enemies");
  gen.experience = "new";
  assert.equal(E.live(gen, party).swarm, null, "two is enough for a new party of four");
});

test("generate prefers a spread that meets the recommended count over one big creature", () => {
  const have = new Set(srdRows("forest").map((r) => fold(r.name)));
  let met = 0, total = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const c = E.generate({ env: "forest", level: 5, size: 4, have, seed, target: "challenging", experience: "veteran" });
    if (!c) continue;
    total++;
    if (E.countOf(c) >= E.recommendedCount(4, "veteran").min) met++;
  }
  assert.ok(total > 15 && met / total >= 0.7, `${met} of ${total} met the count`);
});

test("Solo boss: one creature, creatures with legendary actions favoured and said so; the boss loot link shows only for a solo boss", () => {
  const legend = (name, cr) => ({ kind: "Actor", id: name.replace(/\W/g, ""), uuid: `Compendium.dnd5e.actors24.Actor.${name.replace(/\W/g, "")}`, name, cr, ctype: "dragon", subtype: "", habitats: [], src: "srd", packId: "dnd5e.actors24", pack: "SRD", img: "x.webp", legendary: true });
  const rows = [...srdRows("forest").filter((r) => r.name !== "Young Green Dragon" && r.name !== "Ancient Green Dragon"), legend("Young Green Dragon", 8), legend("Ancient Green Dragon", 22)].map((r) => ({ ...r, cr: r.name === "Owlbear" ? 3 : r.cr }));
  const sources = E.sourcesFor(E.rawFromIndex(rows), { world: true, srd: true, mine: false });
  const have = new Set(rows.map((r) => fold(r.name)));
  const party = { size: 4, level: 6, pcs: [] };
  let dragons = 0, runs = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const c = E.generate({ env: "forest", level: 6, size: 4, target: "hard", sources, have, seed, structure: "solo" });
    if (!c) continue;
    runs++;
    assert.equal(E.countOf(c), 1, "a single creature");
    assert.equal(c.solo, true);
    if (/Dragon/.test(c.members[0].name)) dragons++;
  }
  assert.ok(runs >= 15);
  const plain = E.sourcesFor(E.rawFromIndex(rows.map((r) => ({ ...r, legendary: false }))), { world: true, srd: true, mine: false });
  let plainDragons = 0;
  for (let seed = 1; seed <= 20; seed++) { const c = E.generate({ env: "forest", level: 6, size: 4, target: "hard", sources: plain, have, seed, structure: "solo" }); if (c && /Dragon/.test(c.members[0].name)) plainDragons++; }
  assert.ok(dragons > plainDragons + 2, `legendary creatures favoured: ${dragons} of ${runs}, against ${plainDragons} without the flag`);
  const gen = E.newGen();
  gen.structure = "solo";
  gen.card = E.generate({ env: "forest", level: 6, size: 4, target: "hard", sources, have, seed: 2, structure: "solo" });
  const html = E.genPanel(gen, { party, rows, gm: true });
  assert.match(html, /Solo boss: creatures with legendary actions are favoured/);
  assert.match(html, /data-enc-act="boss-loot"/);
  assert.match(html, /Preview boss loot/);
  assert.doesNotMatch(html, /swarmed/, "a solo boss was asked for, so no swarm warning");
  // a group encounter: no link
  const grp = E.newGen();
  grp.card = { hook: "h", tip: "", members: [{ name: "Wolf", cr: 0.25, xp: 50, count: 4 }] };
  assert.doesNotMatch(E.genPanel(grp, { party, rows, gm: true }), /boss-loot/);
  // a rolled encounter that happens to be one creature at or above the party's level also shows it
  grp.card = { hook: "h", tip: "", members: [{ name: "Young Green Dragon", cr: 8, xp: 3900, count: 1 }] };
  assert.match(E.genPanel(grp, { party, rows, gm: true }), /data-enc-act="boss-loot"/);
  grp.card = { hook: "h", tip: "", members: [{ name: "Wolf", cr: 0.25, xp: 50, count: 1 }] };
  assert.doesNotMatch(E.genPanel(grp, { party, rows, gm: true }), /boss-loot/, "a lone wolf is not a boss");
  // the link asks for the loot preview at the party's level
  assert.deepEqual(E.bossLootRequest(E.live(gen, party)), { container: "boss", level: 6, made: true, rolls: {} });
  assert.equal(E.encInput(gen, { dataset: { enc: "structure" }, value: "group" }), true);
  assert.equal(gen.structure, "group");
});

test("a hand-set party level and size reset to the world's party when the random encounter panel is entered again", async () => {
  const s = D.newDecks();
  s.kind = "random";
  E.encInput(s.gen, { dataset: { enc: "level" }, value: "9" });
  E.encInput(s.gen, { dataset: { enc: "size" }, value: "2" });
  assert.equal(s.gen.level, 9);
  assert.deepEqual(E.resetParty(s.gen) && [s.gen.level, s.gen.size], [null, null]);
  s.gen.level = 7; s.gen.size = 6;
  await D.decksClick(s, { dataset: { deckKind: "random" } }, { list: [] });
  assert.deepEqual([s.gen.level, s.gen.size], [null, null], "switching to the panel again prefills from the world");
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /#goTab\(tab\) \{[^}]*resetParty\(s\.decks\.gen\)/s, "changing tab resets it");
  assert.match(src, /const pre = \(a\) => \{ resetParty\(a\.state\.decks\.gen\)/, "reopening the window resets it");
});

test("the party strength adjustment starts off (the factor is still shown), and ticking it applies it", () => {
  const g = E.newGen();
  assert.equal(g.adjust, false);
  const party = { level: 5, size: 4, pcs: Array.from({ length: 4 }, () => ({ hp: 400, ac: 30, magic: 10 })) };
  const st = E.strengthOf(party.pcs, 5);
  assert.ok(st.factor > 1, "a strong party");
  const off = E.live(g, party), on = E.live({ ...g, adjust: true }, party);
  assert.equal(off.factor, E.EXPERIENCE[off.experience], "no strength in the lines while off");
  assert.equal(off.strength.factor, st.factor, "the computed factor is still reported");
  assert.ok(on.factor > off.factor, "ticked, the lines stretch");
  assert.doesNotMatch(E.genPanel(g, { party }), /data-enc="adjust" checked/);
  assert.match(E.genPanel({ ...g, adjust: true }, { party }), /data-enc="adjust" checked/);
  assert.equal(E.encInput(g, { dataset: { enc: "adjust" }, checked: true }), true);
  assert.equal(g.adjust, true);
});

test("saving a card when the list is full keeps the newest MAX_CARDS and says the oldest was dropped", async () => {
  store.clear();
  const s = D.newDecks();
  s.saved = Array.from({ length: E.MAX_CARDS }, (_, i) => ({ title: `old ${i}`, card: { members: [] } }));
  s.gen.card = { hook: "h", tip: "t", aim: 100, members: [{ name: "Ogre", cr: 2, xp: 450, count: 1, src: { kind: "pack", pack: "dnd5e.actors24", id: "Ogre" } }] };
  await E.encClick(s, { dataset: { encAct: "save" } }, { ...gmDeps, party: { size: 4, level: 5, pcs: [] } });
  assert.equal(s.saved.length, E.MAX_CARDS);
  assert.equal(store.get("deckCards").cards.length, E.MAX_CARDS);
  assert.match(s.gen.msg, new RegExp(`${E.MAX_CARDS}`));
  assert.match(s.gen.msg, /oldest/);
  assert.equal(EMOJI.test(s.gen.msg), false);
  s.saved = [];
  await E.encClick(s, { dataset: { encAct: "save" } }, { ...gmDeps, party: { size: 4, level: 5, pcs: [] } });
  assert.equal(s.gen.msg, "Saved as a Deck card, and opened in the Encounter deck.", "no warning while there is room");
});

test("the strength line says it is applied when the tick box is on, and that it is not when off", () => {
  const party = { level: 5, size: 4, pcs: Array.from({ length: 4 }, () => ({ hp: 400, ac: 30, magic: 10 })) };
  const f = E.strengthOf(party.pcs, 5).factor;
  const on = E.genPanel({ ...E.newGen(), adjust: true }, { party }), off = E.genPanel(E.newGen(), { party });
  assert.match(on, new RegExp(`Party strength x${f}, applied`));
  assert.doesNotMatch(off, /, applied/);
  assert.match(off, new RegExp(`Party strength x${f}`));
  assert.match(off, /not applied/);
});

test("Add to scene: a creature with no art is left out and another of about the same CR takes its place; none to swap in means it is dropped", async () => {
  const mkActor = (name) => ({ id: name, prototypeToken: { width: 1, height: 1 }, getTokenDocument: async (d) => ({ toObject: () => ({ name, ...d }) }) });
  const created = [];
  const scene = { id: "s1", createEmbeddedDocuments: async (_t, docs) => { created.push(...docs); return docs.map((d, i) => ({ id: `t${i}`, ...d })); } };
  const resolve = async (m) => { if (m.name === "Pirate Captain") throw Object.assign(new Error("no art"), { code: "noArt" }); return { actor: mkActor(m.name), over: null }; };
  const deps = { user: { isGM: true }, scene, center: { x: 0, y: 0 }, grid: 100, snap: (p) => p, resolve };
  const mk = (sources) => ({ seed: 3, sources, card: { xp: 900, members: [{ name: "Pirate Captain", cr: 2, xp: 450, count: 2 }, { name: "Goblin Warrior", cr: 0.25, xp: 50, count: 1 }] } });
  const gen = mk({ creatures: [{ name: "Ogre", cr: 2, xp: 450, origin: { kind: "pack", pack: "p", id: "o" } }, { name: "Pirate Captain", cr: 2, xp: 450, origin: { kind: "pack", pack: "p", id: "pc" } }] });
  const made = await E.placeOnScene(gen, [], deps);
  assert.deepEqual(created.map((t) => t.name).sort(), ["Goblin Warrior", "Ogre", "Ogre"]);
  assert.equal(made.length, 3);
  created.length = 0;
  const lone = mk({ creatures: [] });
  const m2 = await E.placeOnScene(lone, [], deps);
  assert.deepEqual(created.map((t) => t.name), ["Goblin Warrior"]);
  assert.equal(m2.length, 1);
});
