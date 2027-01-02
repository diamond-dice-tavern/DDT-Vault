import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {}, off() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map(), packs: new Map(), actors: [], folders: [] };
const dm = await import("../module/scripts/decks-mine.mjs");
const D = await import("../module/scripts/decks.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const row = (name, cr, ctype, src = "srd", packId = "dnd5e.actors24") => ({ kind: "Actor", id: name.replace(/\W/g, ""), uuid: `Compendium.${packId}.Actor.${name.replace(/\W/g, "")}`, name, cr, ctype, src, packId, pack: packId });
const ROWS = [row("Wolf", 0.25, "beast"), row("Ogre", 2, "giant"), row("Goblin Warrior", 0.25, "humanoid"), row("Dire Wolf", 1, "beast", "mine", "world.mine"), row("Wolf", 0.25, "beast", "mine", "world.mine"), row("Homebrew Horror", 40, "aberration", "mine", "world.mine")];

test("sort by CR, type or name; filter by words and type; the same name from two packs shows once, SRD first", () => {
  assert.deepEqual(dm.creatureRows(ROWS, { sort: "cr" }).map((r) => r.name).slice(0, 4), ["Goblin Warrior", "Wolf", "Dire Wolf", "Ogre"]);
  assert.deepEqual(dm.creatureRows(ROWS, { sort: "name" }).map((r) => r.name), ["Dire Wolf", "Goblin Warrior", "Homebrew Horror", "Ogre", "Wolf"]);
  assert.deepEqual(dm.creatureRows(ROWS, { sort: "type" }).map((r) => r.ctype), ["aberration", "beast", "beast", "beast", "giant", "humanoid"].filter((_, i) => i !== 3));
  assert.deepEqual(dm.creatureRows(ROWS, { text: "wolf" }).map((r) => [r.name, r.src]).sort(), [["Dire Wolf", "mine"], ["Wolf", "srd"]]);
  assert.deepEqual(dm.creatureRows(ROWS, { type: "giant" }).map((r) => r.name), ["Ogre"]);
  assert.deepEqual(dm.creatureTypes(ROWS), ["aberration", "beast", "giant", "humanoid"]);
});

test("autocomplete: names that start with the text first, with CR as the hint", () => {
  const g = dm.suggestCreatures(ROWS, "wo");
  assert.equal(g[0].items[0].label, "Wolf");
  assert.equal(g[0].items[0].hint, "CR 1/4");
  assert.deepEqual(dm.suggestCreatures(ROWS, ""), []);
});

test("adding to the card: a card of our own is made, the same creature counts up, XP adds up, unknown CR and a full card are refused", () => {
  const s = D.newDecks();
  assert.equal(dm.addMember(s, ROWS[1], [], 1000), "added");
  assert.equal(s.card.theme, "custom");
  assert.equal(s.card.xp, 450);
  assert.deepEqual(s.card.members[0].src, { kind: "pack", pack: "dnd5e.actors24", id: "Ogre" });
  assert.equal(dm.addMember(s, ROWS[1], [], 1000), "added");
  assert.equal(s.card.members[0].count, 2);
  assert.equal(s.card.xp, 900);
  assert.equal(s.card.fill, 0.9);
  assert.equal(dm.addMember(s, ROWS[5], [], 1000), "noxp", "CR 40 is not in the XP table");
  assert.equal(s.card.members.length, 1);
  for (let i = 0; i < 8; i++) assert.equal(dm.addMember(s, ROWS[0], [], 1000), "added");
  assert.equal(dm.addMember(s, ROWS[0], [], 1000), "full", "at most eight of one kind");
  for (let i = 0; i < 2; i++) dm.addMember(s, ROWS[2], [], 1000);
  assert.equal(s.card.members.reduce((n, m) => n + m.count, 0), 12, "at most twelve in a group");
  assert.equal(dm.addMember(s, ROWS[2], [], 1000), "full");
});

test("the panel: tick, sync line, search box, sort, type, rows with an info icon and Add; Include my compendiums is refused when indexing is off", () => {
  const s = D.newDecks();
  s.mine = true;
  const html = dm.minePanel(s, { rows: ROWS, ix: { enabled: true, syncing: false, at: 1000, count: 6 }, now: 1000 + 3 * 3600e3 });
  assert.match(html, /data-deck="mine" checked/);
  assert.match(html, /Indexed 3 h ago/);
  assert.match(html, /data-deck="mineText"/);
  assert.match(html, /data-deck="mineSort"/);
  assert.match(html, /data-ix-info="Compendium\.world\.mine\.Actor\.DireWolf"/);
  assert.match(html, /data-deck-act="mine-add" data-uuid="Compendium\.dnd5e\.actors24\.Actor\.Ogre"/);
  const off = dm.minePanel(s, { rows: ROWS, ix: { enabled: false } });
  assert.match(off, /data-deck="mine" +disabled/);
  assert.doesNotMatch(off, /data-deck="mine" checked/);
  assert.ok(!EMOJI.test(html));
  assert.match(D.decksTab(s, { list: [], rows: ROWS, ix: { enabled: true } }), /Creatures from my compendiums/);
});

test("clicking Add puts the creature on the card; the typing and the tick change state", async () => {
  const s = D.newDecks();
  s.rows = ROWS;
  assert.equal(D.decksInput(s, { dataset: { deck: "mineText" }, value: "ogr" }, "input"), "soon");
  assert.equal(s.mineText, "ogr");
  assert.equal(D.decksInput(s, { dataset: { deck: "mine" }, checked: true }, "change"), true);
  assert.equal(s.mine, true);
  D.decksInput(s, { dataset: { deck: "mineSort" }, value: "name" }, "change");
  assert.equal(s.mineSort, "name");
  await D.decksClick(s, { dataset: { deckAct: "mine-add", uuid: ROWS[1].uuid } }, { list: [] });
  assert.equal(s.card.members[0].name, "Ogre");
  assert.match(s.msg, /Added Ogre/);
  await D.decksClick(s, { dataset: { deckSuggest: "0" } }, { list: [] });
  assert.equal(s.card.members[0].count, 2, "a suggestion click adds too");
});
