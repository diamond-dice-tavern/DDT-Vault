import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const lang = read("module/lang/en.json");
const { creatures } = read("module/data/catalog.json");
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {}, off() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => "ddt-vault/tokens" }, modules: new Map(), packs: new Map(), actors: [], folders: [] };
const S = await import("../module/scripts/decks-sources.mjs");
const D = await import("../module/scripts/decks.mjs");
const data = await import("../module/scripts/decks-data.mjs");
const cat = creatures.filter((c) => !c.premium);

// ---- stand-ins -------------------------------------------------------------------------------------------------
const details = (type, cr, habitats = [], subtype = "") => ({ type: { value: type, subtype }, cr, habitat: { value: habitats.map((h) => ({ type: h })), custom: "" } });
const actor = (id, name, type, cr, habitats, extra = {}) => ({ id, name, type: "npc", img: "icons/svg/mystery-man.svg", system: { details: details(type, cr, habitats, extra.subtype) }, prototypeToken: { texture: { src: extra.src ?? "icons/svg/mystery-man.svg" } }, flags: extra.flags ?? {}, uuid: `Actor.${id}` });
const entry = (id, name, type, cr, habitats, extra = {}) => ({ _id: id, name, type: extra.actorType ?? "npc", img: "x.webp", uuid: `Compendium.p.Actor.${id}`, system: { details: details(type, cr, habitats, extra.subtype) }, flags: extra.flags ?? {} });
function pack(collection, title, entries, { packageType = "world" } = {}) {
  const log = { index: [], docs: [] };
  return {
    collection, title, locked: true, metadata: { type: "Actor", packageType, label: title }, index: { size: entries.length }, log,
    async getIndex(o) { log.index.push(o); return { contents: entries }; },
    async getDocument(id) { log.docs.push(id); const e = entries.find((x) => x._id === id); return { type: "npc", name: e.name, update() { throw new Error("read-only"); }, toObject: () => ({ _id: id, name: e.name, type: "npc", img: "x.webp", flags: { ...e.flags }, system: {} }) }; },
    configure() { throw new Error("must not unlock"); },
  };
}
const world = [
  actor("w1", "Highwayman", "humanoid", 2, ["road"], { subtype: "human" }),
  actor("w2", "Wolf", "beast", 0.25, ["forest"], { src: "worlds/x/own-wolf.webm" }),
  actor("w3", "Bandit 2", "humanoid", 0.125, ["urban"]),
  { ...actor("pc", "Hero", "humanoid", 1, []), type: "character" },
];
const mk = () => {
  const mine = pack("world.my-monsters", "My monsters", [entry("m1", "Bandit", "humanoid", 0.125, ["urban"]), entry("m2", "Skeleton (Warrior)", "undead", 0.25, [])]);
  const ddb = pack("world.ddb-monsters", "DDB Monsters", [entry("d1", "Wolf", "beast", 0.25, ["forest"], { flags: { ddbimporter: { id: 1 } } }), entry("d2", "Goblin", "humanoid", 0.25, ["forest", "underdark"]), entry("d3", "Zombie", "undead", 0.25, ["any"], { flags: { ddbimporter: { id: 2 } } })], { packageType: "world" });
  const srd = pack("dnd5e.actors24", "SRD Monsters", [entry("s1", "Wolf", "beast", 0.25, ["forest"]), entry("s2", "Skeleton", "undead", 0.25, []), entry("s3", "Ogre", "giant", 2, ["hill"]), entry("s4", "Ancient Red Dragon", "dragon", 24, ["mountain"]), entry("s5", "Giant Wolf Spider", "beast", 1, ["forest"]), entry("s6", "Scout", "humanoid", 0.5, []), entry("s7", "Tough", "humanoid", 0.5, []), entry("s8", "Spy", "humanoid", 1, []), entry("s9", "Bandit Captain", "humanoid", 2, [])], { packageType: "system" });
  return { mine, ddb, srd, packs: [srd, ddb, mine] };
};

test("details reader: v5 shape, a plain string type, a legacy environment string and a text CR", () => {
  assert.deepEqual(S.readDetails(details("beast", 0.25, ["forest"], "x")), { type: "beast", subtype: "x", cr: 0.25, habitats: ["forest"] });
  assert.deepEqual(S.readDetails({ type: "Undead", cr: "1/2", environment: "Forest, Swamp; Hill" }), { type: "undead", subtype: "", cr: 0.5, habitats: ["forest", "swamp", "hill"] });
  assert.equal(S.readDetails({ type: { value: "beast" }, cr: null }).cr, null);
  assert.deepEqual(S.readDetails(undefined), { type: "", subtype: "", cr: null, habitats: [] });
  assert.deepEqual(S.readDetails({ type: { value: "fiend" }, cr: 3, habitat: { value: ["any", { type: "planar", subtype: "x" }] } }).habitats, ["any", "planar"]);
});

test("index only: one getIndex per pack with the type, CR and habitat fields, and no document is loaded", async () => {
  const { packs } = mk();
  const raw = await S.loadSourceData({ actors: world, packs });
  for (const p of packs) { assert.equal(p.log.index.length, 1); assert.equal(p.log.docs.length, 0, p.collection); }
  const f = packs[0].log.index[0].fields;
  for (const k of ["system.details.type.value", "system.details.cr", "system.details.habitat.value", "img", "flags.ddbimporter.id"]) assert.ok(f.includes(k), k);
  assert.equal(raw.world.length, 3, "only npc actors, the hero is skipped");
});

test("sources: world first, then other compendiums, the SRD last; a name is kept once, the GM's own copy wins", async () => {
  const { packs } = mk();
  const src = S.composeSources(await S.loadSourceData({ actors: world, packs }), cat);
  const wolf = src.creatures.filter((c) => c.name === "Wolf");
  assert.equal(wolf.length, 1);
  assert.equal(wolf[0].origin.kind, "world");
  const skel = src.creatures.find((c) => /^Skeleton/.test(c.name));
  assert.equal(skel.origin.pack, "world.my-monsters", "the GM's own pack beats the SRD copy of Skeleton");
  assert.equal(src.creatures.filter((c) => c.name === "Bandit" || c.name === "Bandit 2").length, 1, "a numbered world copy and a pack copy are the same creature");
  assert.equal(src.creatures.find((c) => c.name === "Goblin").origin.pack, "world.ddb-monsters");
  assert.equal(src.creatures.find((c) => c.name === "Ogre").origin.pack, "dnd5e.actors24");
  assert.deepEqual(src.stats, { world: 3, compendiums: 3, entries: src.creatures.length, packs: src.stats.packs });
  assert.deepEqual(src.stats.packs.map((p) => p.id), ["world.my-monsters", "world.ddb-monsters", "dnd5e.actors24"]);
  assert.equal(src.stats.packs.find((p) => p.id === "world.ddb-monsters").ddb, true);
});

test("sources: a switched-off pack or the world is left out, without reading again", async () => {
  const { packs, ddb } = mk();
  const raw = await S.loadSourceData({ actors: world, packs });
  const noDdb = S.composeSources(raw, cat, ["world.ddb-monsters"]);
  assert.ok(!noDdb.creatures.some((c) => c.origin.pack === "world.ddb-monsters"));
  assert.equal(noDdb.creatures.find((c) => c.name === "Wolf").origin.kind, "world");
  const noWorld = S.composeSources(raw, cat, ["world", "world.ddb-monsters"]);
  assert.equal(noWorld.stats.world, 0);
  assert.equal(noWorld.creatures.find((c) => c.name === "Wolf").origin.pack, "dnd5e.actors24");
  assert.equal(ddb.log.index.length, 1);
});

test("catalog matching reuses the Scan matcher: names, aliases, (Warrior) suffixes, trailing numbers", async () => {
  const { packs } = mk();
  const src = S.composeSources(await S.loadSourceData({ actors: world, packs }), cat);
  const by = (n) => src.creatures.find((c) => c.name === n);
  assert.equal(by("Bandit 2").ours.slug, "bandit", "trailing number");
  assert.equal(by("Skeleton (Warrior)").ours.slug, "skeleton", "suffix");
  assert.equal(by("Goblin").ours.slug, "goblin-warrior", "alias");
  assert.equal(by("Highwayman").ours, null, "no token of ours");
  const { matchCreature, nameIndex } = await import("../module/scripts/catalog.mjs");
  for (const c of src.creatures.filter((x) => !x.theirs)) assert.equal(c.ours?.slug ?? null, matchCreature(cat, c.name, nameIndex(cat))?.slug ?? null, c.name);
});

test("a world actor with its own art keeps it: no badge, no override; default art or our art counts as ours", async () => {
  const { packs } = mk();
  const src = S.composeSources(await S.loadSourceData({ actors: [...world, actor("w9", "Ogre", "giant", 2, [], { flags: { "ddt-vault": { art: "ogre" } }, src: "x/ogre.webm" })], packs }), cat);
  const w = src.creatures.find((c) => c.origin.id === "w2");
  assert.equal(w.ours, null);
  assert.equal(w.theirs, true);
  assert.equal(src.creatures.find((c) => c.origin.id === "w3").ours.slug, "bandit", "default art: ours may be put on the token");
  assert.equal(src.creatures.find((c) => c.origin.id === "w9").ours.slug, "ogre", "already wearing ours");
});

// ---- rules ------------------------------------------------------------------------------------------------------
const E = (name, type, habitats = [], subtype = "") => ({ name, type, subtype, habitats });

test("rule matching: type, subtype, habitat (none or any always pass), name hints, strict themes need a hint", () => {
  const r = { types: ["beast"], habitats: ["swamp"] };
  assert.ok(S.ruleMatches(r, E("Anything", "beast", ["swamp", "forest"])));
  assert.ok(S.ruleMatches(r, E("Anything", "beast", [])), "no habitat data: the type decides");
  assert.ok(S.ruleMatches(r, E("Anything", "beast", ["any"])));
  assert.ok(!S.ruleMatches(r, E("Anything", "beast", ["desert"])));
  assert.ok(!S.ruleMatches(r, E("Anything", "fiend", ["swamp"])));
  assert.ok(S.ruleMatches({ types: ["fiend"], subtypes: ["devil"] }, E("X", "fiend", [], "Devil")));
  assert.ok(!S.ruleMatches({ types: ["fiend"], subtypes: ["devil"] }, E("X", "fiend", [], "demon")));
  const h = { types: ["beast"], habitats: ["swamp"], nameHints: ["toad"] };
  assert.ok(S.ruleMatches(h, E("Giant Toad", "monstrosity", ["desert"])), "a hint wins over type and habitat");
  assert.ok(S.ruleMatches(h, E("Toads", "monstrosity")), "plural");
  assert.ok(!S.ruleMatches(h, E("Toadstool Dryad", "fey")), "whole words only");
  const strict = { types: ["humanoid"], nameHints: ["bandit"], strict: true };
  assert.ok(S.ruleMatches(strict, E("Bandit Captain", "humanoid")));
  assert.ok(!S.ruleMatches(strict, E("Priest", "humanoid")), "type alone is not enough");
});

test("every theme has a match rule: types or hints, plain words, no other publisher's creature names", () => {
  const banned = /mind flayer|illithid|beholder|elder brain|kuo-toa|githyanki|umber|displacer|drow\b|yuan-ti|duergar|gnoll|slaad|death knight/i;
  let n = 0;
  for (const [id, s] of Object.entries(data.SETTINGS)) for (const t of s.themes) {
    n++;
    const m = t.match;
    assert.ok(m && (m.types?.length || m.nameHints?.length), `${id}/${t.id}: no rule`);
    if (m.strict) assert.ok(m.nameHints?.length >= 3, `${id}/${t.id}: strict needs hints`);
    for (const w of m.nameHints ?? []) assert.match(w, /^[a-z]+$/, `${id}/${t.id}: ${w}`);
    for (const h of m.habitats ?? []) assert.ok(data.HABITATS.includes(h), `${id}/${t.id}: habitat ${h}`);
    for (const ty of m.types ?? []) assert.ok(data.CREATURE_TYPES.includes(ty), `${id}/${t.id}: type ${ty}`);
    assert.doesNotMatch(JSON.stringify(m), banned);
  }
  assert.ok(n >= 50);
});

// ---- drawing ----------------------------------------------------------------------------------------------------
const mkSources = async (extraWorld = []) => { const { packs } = mk(); return S.composeSources(await S.loadSourceData({ actors: [...world, ...extraWorld], packs }), cat); };
const draw = (o) => D.drawEncounter({ setting: "road", level: 3, size: 4, difficulty: "medium", seed: 1, ...o });

test("draw from sources: the GM's own creatures that match the theme turn up, within budget, with where they come from", async () => {
  const sources = await mkSources();
  const seen = new Set();
  for (let seed = 0; seed < 60; seed++) {
    const card = draw({ seed, sources, onlyTokens: false });
    assert.ok(card.xp <= card.budget);
    assert.equal(card.source, "sources");
    for (const m of card.members) { assert.ok(m.src?.kind, m.name); seen.add(`${m.name}:${m.src.kind}`); }
  }
  assert.ok([...seen].some((s) => s.startsWith("Highwayman:world")), "a world actor with no catalog name is drawn for the bandit theme");
});

test("draw from sources: a creature above the budget or outside every rule is never drawn", async () => {
  const sources = await mkSources();
  for (let seed = 0; seed < 40; seed++) for (const setting of ["mountains", "forest", "road"]) {
    const card = draw({ setting, seed, sources, onlyTokens: false });
    if (!card) continue;
    assert.ok(!card.members.some((m) => m.name === "Ancient Red Dragon"), "CR 24 on a level 3 table");
    assert.ok(!card.members.some((m) => m.name === "Hero"));
  }
});

test("draw from sources: creatures with our tokens are weighted heavily", async () => {
  const sources = await mkSources();
  let ours = 0, theirs = 0;
  for (let seed = 0; seed < 200; seed++) {
    const card = draw({ seed, sources, onlyTokens: false });
    for (const m of card.members) (m.slug ? (ours += m.count) : (theirs += m.count));
  }
  assert.ok(ours > theirs * 2, `ours ${ours} vs theirs ${theirs}`);
});

test("draw: 'only our tokens' keeps to creatures that have art, and says nothing when it works", async () => {
  const sources = await mkSources();
  for (let seed = 0; seed < 30; seed++) {
    const card = draw({ seed, sources, onlyTokens: true });
    assert.ok(card.members.every((m) => m.slug), `seed ${seed}`);
    assert.equal(card.note, undefined);
    assert.equal(card.onlyTokens, true);
  }
});

test("draw: 'only our tokens' falls back with a short note when too few creatures fit", async () => {
  const thin = S.composeSources({ world: [{ name: "Highwayman", type: "humanoid", subtype: "", cr: 2, habitats: [], origin: { kind: "world", id: "w1" }, img: "" }, { name: "Brigand", type: "humanoid", subtype: "", cr: 0.5, habitats: [], origin: { kind: "world", id: "w5" }, img: "" }, { name: "Bandit", type: "humanoid", subtype: "", cr: 0.125, habitats: [], origin: { kind: "world", id: "w6" }, img: "" }], packs: [] }, cat);
  const card = draw({ sources: thin, onlyTokens: true });
  assert.ok(card, "still draws");
  assert.equal(card.note, "NoTokens");
  assert.equal(card.onlyTokens, false);
  assert.match(fmt("DDTVAULT.Decks.NoTokens"), /token/i);
});

test("draw: thin or empty sources fall back to the fixed SRD pool", async () => {
  const empty = S.composeSources({ world: [], packs: [] }, cat);
  const have = new Set(["skeleton", "zombie"]);
  const card = D.drawEncounter({ setting: "crypt", level: 2, size: 4, difficulty: "medium", seed: 5, have, sources: empty, onlyTokens: true });
  assert.equal(card.source, "srd");
  assert.ok(card.members.every((m) => ["Skeleton", "Zombie"].includes(m.name) && !m.src));
  const noSources = D.drawEncounter({ setting: "crypt", level: 2, size: 4, difficulty: "medium", seed: 5, have });
  assert.deepEqual(card.members, noSources.members, "the old call shape is unchanged");
});

test("draw from sources: still deterministic for a seed, and a wide pool stays coherent (few kinds)", async () => {
  const sources = await mkSources();
  assert.deepEqual(draw({ seed: 9, sources, onlyTokens: false }), draw({ seed: 9, sources, onlyTokens: false }));
  const wide = S.composeSources({ world: Array.from({ length: 30 }, (_, i) => ({ name: `Brigand ${String.fromCharCode(65 + i)}`, type: "humanoid", subtype: "", cr: 0.125 + (i % 4) * 0.125, habitats: [], origin: { kind: "world", id: `b${i}` }, img: "" })), packs: [] }, cat);
  for (let seed = 0; seed < 30; seed++) assert.ok(draw({ seed, sources: wide, onlyTokens: false }).members.length <= 4, "wide pools do not scatter into a different creature each");
});

// ---- drop --------------------------------------------------------------------------------------------------------
const fakeDeps = () => {
  const made = [], arts = [];
  return {
    made, arts,
    folder: async () => ({ id: "F1" }), create: async (d) => { const a = { id: `A${made.length}`, ...d }; made.push(a); return a; },
    download: async () => {}, downloaded: async () => new Set(), isDownloaded: () => true,
    applyArt: async (c, a) => { arts.push([c.slug, a.id]); },
  };
};

test("drop: a world actor is used directly, nothing is created or changed", async () => {
  const deps = fakeDeps();
  globalThis.game.actors = { get: (id) => world.find((a) => a.id === id), find: () => undefined };
  const sources = await mkSources();
  const m = { name: "Highwayman", count: 1, src: sources.creatures.find((c) => c.name === "Highwayman").origin };
  const r = await D.resolveMember(m, cat, deps);
  assert.equal(r.actor.id, "w1");
  assert.deepEqual(deps.made, []);
  assert.deepEqual(deps.arts, []);
  assert.equal(r.over, null, "no token of ours for that name");
});

test("drop: a world actor on default art wears our token on the placed token only", async () => {
  const deps = fakeDeps();
  globalThis.game.actors = { get: (id) => world.find((a) => a.id === id), find: () => undefined };
  const b = (await mkSources()).creatures.find((c) => c.origin.id === "w3");
  const r = await D.resolveMember({ name: b.name, count: 1, slug: "bandit", src: b.origin }, cat, deps);
  assert.equal(r.actor.id, "w3");
  assert.equal(r.over.texture.src.endsWith(".webm"), true);
  assert.deepEqual(deps.arts, [], "the actor itself is not edited");
});

test("drop: a compendium entry becomes a copy in Vault Encounters wearing our art; the pack and its document are never written", async () => {
  const deps = fakeDeps(), { ddb } = mk();
  globalThis.game.packs = new Map([[ddb.collection, ddb]]);
  const m = { name: "Goblin", count: 2, slug: "goblin-warrior", src: { kind: "pack", pack: ddb.collection, id: "d2", ddb: true } };
  const r = await D.resolveMember(m, cat, deps);
  assert.equal(deps.made.length, 1);
  assert.equal(deps.made[0].folder, "F1");
  assert.equal(deps.made[0]._id, undefined);
  assert.equal(deps.made[0].flags["ddt-vault"].deck, "Goblin");
  assert.deepEqual(deps.arts, [["goblin-warrior", r.actor.id]]);
  assert.deepEqual(ddb.log.docs, ["d2"], "the source was only read");
});

test("drop: a compendium entry we have no token for is copied with its own art, and a failed read says which creature", async () => {
  const deps = fakeDeps(), { mine } = mk();
  globalThis.game.packs = new Map([[mine.collection, mine]]);
  await D.resolveMember({ name: "Bandit", count: 1, src: { kind: "pack", pack: mine.collection, id: "m1" } }, cat, deps);
  assert.equal(deps.made.length, 1);
  assert.deepEqual(deps.arts, []);
  await assert.rejects(() => D.resolveMember({ name: "Gone", count: 1, src: { kind: "pack", pack: "nope.pack", id: "z" } }, cat, deps), /Gone/);
});

// ---- the tab ----------------------------------------------------------------------------------------------------
test("the tab: sources line, rescan, the tokens toggle, a switch per source and a badge on creatures with our art", async () => {
  const sources = await mkSources();
  const s = D.newDecks();
  s.sources = sources; s.onlyTokens = true;
  s.card = draw({ seed: 3, sources, onlyTokens: true });
  const html = D.decksTab(s, { list: cat });
  assert.match(html, /Sources: 3 world, 3 compendiums/);
  assert.match(html, /data-deck-act="rescan"/);
  assert.match(html, /data-deck="onlyTokens"[^>]*checked/);
  assert.match(html, /data-deck-src="world"/);
  assert.match(html, /data-deck-src="dnd5e\.actors24"/);
  assert.match(html, /data-deck-art="[^"]+" checked/, "an auto-matched creature has its box ticked");
  assert.equal(D.decksInput(s, { dataset: { deck: "onlyTokens" }, checked: false }, "change"), true);
  assert.equal(s.onlyTokens, false);
  D.decksInput(s, { dataset: { deckSrc: "world" }, checked: false }, "change");
  assert.deepEqual(s.off, ["world"]);
  D.decksInput(s, { dataset: { deckSrc: "world" }, checked: true }, "change");
  assert.deepEqual(s.off, []);
});

test("the tab: the note when it fell back, and a card from the fixed pool shows no sources line", async () => {
  const s = D.newDecks();
  s.card = { ...draw({ seed: 3 }), note: "NoTokens" };
  const html = D.decksTab(s, { list: cat });
  assert.match(html, new RegExp(fmt("DDTVAULT.Decks.NoTokens").slice(0, 20)));
  assert.doesNotMatch(html, /Sources: /);
});

test("every sources string used exists in en.json", () => {
  const keys = ["Decks.SourcesLine", "Decks.Rescan", "Decks.OnlyTokens", "Decks.NoTokens", "Decks.SourcesPick", "Decks.SourceWorld", "Decks.Scanned", "Decks.NoActor"];
  for (const k of keys) assert.ok(get(lang, `DDTVAULT.${k}`), k);
});

test("rescan: reads the indexes again, and switching a source off recomposes without reading", async () => {
  const { packs, ddb } = mk();
  globalThis.game.actors = world; globalThis.game.packs = packs;
  const s = D.newDecks();
  await D.decksClick(s, { dataset: { deckAct: "rescan" } }, { list: cat });
  assert.equal(ddb.log.index.length, 1);
  assert.match(s.msg, /Sources scanned/);
  D.decksInput(s, { dataset: { deckSrc: "world.ddb-monsters" }, checked: false }, "change");
  D.decksTab(s, { list: cat });
  assert.ok(!s.sources.creatures.some((c) => c.origin.pack === "world.ddb-monsters"));
  assert.equal(ddb.log.index.length, 1, "no new read");
  await D.decksClick(s, { dataset: { deckAct: "rescan" } }, { list: cat });
  assert.equal(ddb.log.index.length, 2);
  assert.ok(!s.sources.creatures.some((c) => c.origin.pack === "world.ddb-monsters"), "the switch survives a rescan");
  assert.equal(ddb.log.docs.length, 0);
});

// ---- art choice per creature, picker, remembered pick, apply after the drop ----------------------------------------
const row = (over = {}) => ({ name: "Bandit", count: 1, cr: 0.125, xp: 25, slug: "bandit", src: { kind: "world", id: "w3" }, ...over });
const cardOf = (members) => ({ setting: "road", theme: "bandits", hook: "h", tip: "t", budget: 100, xp: 50, fill: 1, members });

test("art checkbox: ticked by default when matched by name, a Choose art button when not, the Scan tab's badge when already ours", () => {
  const s = D.newDecks();
  s.card = cardOf([row(), row({ name: "Highwayman", slug: null, src: { kind: "world", id: "w1" } }), row({ name: "Ogre", slug: "ogre", wears: true, src: { kind: "world", id: "w9" } })]);
  const html = D.decksTab(s, { list: cat });
  assert.match(html, /data-deck-art="Bandit" checked/);
  assert.match(html, /data-deck-act="pick-open" data-name="Highwayman"/);
  assert.doesNotMatch(html, /data-deck-art="Ogre"|data-name="Ogre"/, "already ours: no checkbox, no picker");
  assert.match(html, /ddt-deck-badge[^>]*>[^<]*<i[^>]*><\/i> Ours/);
  D.decksInput(s, { dataset: { deckArt: "Bandit" }, checked: false }, "change");
  assert.doesNotMatch(D.decksTab(s, { list: cat }), /data-deck-art="Bandit" checked/);
  assert.deepEqual(D.artFor(s, s.card.members[0]), { slug: "bandit", use: false, chosen: false, wears: false });
  assert.deepEqual(D.artFor(s, s.card.members[2]), { slug: "ogre", use: false, chosen: false, wears: true });
});

test("already ours: the flag or the Lost Mine pack art counts like the Scan tab, as a token match, and a drop leaves it alone", async () => {
  const raw = { world: [{ ...readA("Ogre", "giant", 2, { flags: { "ddt-vault": { art: "ogre" } }, src: "x/o.webm" }) }, { ...readA("Bandit", "humanoid", 0.125, { src: "modules/ddt-lmop/tokens/bandit.webm" }) }, { ...readA("Scout", "humanoid", 0.5, { src: "mine/own.webp" }) }], packs: [] };
  const src = S.composeSources(raw, cat);
  const by = (n) => src.creatures.find((c) => c.name === n);
  assert.equal(by("Ogre").wears, true);
  assert.equal(by("Bandit").wears, true, "Lost Mine pack art");
  assert.equal(by("Scout").wears, false);
  assert.ok(by("Ogre").ours && by("Bandit").ours, "counts for 'only our tokens'");
  const rows = S.poolFor({ pool: [], match: { types: ["giant"], nameHints: ["ogre"] } }, src, { onlyTokens: true });
  assert.equal(rows[0][3].wears, true);
  // drop: no override, no art step, and it is shown as ours afterwards
  const deps = fakeDeps(), got = [];
  const a = { id: "w9", name: "Ogre", prototypeToken: { width: 1, height: 1 }, getTokenDocument: async (d) => (got.push(d), { toObject: () => d }) };
  globalThis.game.actors = { get: () => a, find: () => undefined };
  fakeCanvas2();
  const s = D.newDecks(); s.card = cardOf([row({ name: "Ogre", slug: "ogre", wears: true, src: { kind: "world", id: "w9" } })]);
  assert.equal(await D.dropEncounter(s, cat, { pick: async () => ({ x: 0, y: 0 }), deps }), 1);
  assert.equal(got[0].texture, undefined);
  assert.deepEqual(deps.arts, []);
  assert.equal(s.placed[0].slug, "ogre");
  assert.doesNotMatch(D.decksTab(s, { list: cat }), /data-deck-act="pick-open" data-name="Ogre" data-target="placed"/);
});
function readA(name, type, cr, extra = {}) {
  const a = actor("x" + name, name, type, cr, [], extra);
  return { name, type, subtype: "", cr, habitats: [], img: "", origin: { kind: "world", id: a.id }, art: extra.flags ? "ours" : /lmop/.test(extra.src ?? "") ? "ours" : extra.src ? "theirs" : "default" };
}
function fakeCanvas2() {
  globalThis.canvas = { scene: { id: "sc", tokens: { filter: () => [], get: () => undefined }, createEmbeddedDocuments: async (_k, docs) => docs.map((d, i) => ({ id: `t${i}` })) }, grid: { size: 100 } };
}

test("drop respects the box: ticked puts our token on the placed token, unticked keeps their art; a hand-picked token is used even over their art", async () => {
  const deps = fakeDeps(), got = {};
  const mkA = (id, name, src) => ({ id, name, flags: {}, prototypeToken: { width: 1, height: 1, texture: { src } }, getTokenDocument: async (d) => (got[name] = d, { toObject: () => d }) });
  const acts = { w1: mkA("w1", "Highwayman", "icons/svg/mystery-man.svg"), w2: mkA("w2", "Wolf", "worlds/x/own.webm"), w3: mkA("w3", "Bandit", "icons/svg/mystery-man.svg"), w4: mkA("w4", "Scout", "icons/svg/mystery-man.svg") };
  globalThis.game.actors = { get: (id) => acts[id], find: () => undefined };
  fakeCanvas2();
  const s = D.newDecks();
  s.card = cardOf([row({ src: { kind: "world", id: "w3" } }), row({ name: "Wolf", slug: null, src: { kind: "world", id: "w2" } }), row({ name: "Highwayman", slug: null, src: { kind: "world", id: "w1" } }), row({ name: "Scout", slug: "scout", src: { kind: "world", id: "w4" } })]);
  s.art = { Wolf: { slug: "wolf", use: true }, Highwayman: { slug: "ogre", use: true }, Scout: { use: false } };
  assert.equal(await D.dropEncounter(s, cat, { pick: async () => ({ x: 0, y: 0 }), deps }), 4);
  assert.ok(got.Bandit.texture.src, "auto-matched and ticked");
  assert.ok(got.Wolf.texture.src, "picked by hand: used even though their actor has its own art");
  assert.ok(got.Highwayman.texture.src);
  assert.equal(got.Scout.texture, undefined, "unticked: their art stays");
  assert.deepEqual(s.placed.map((p) => [p.name, p.slug]), [["Bandit", "bandit"], ["Wolf", "wolf"], ["Highwayman", "ogre"], ["Scout", null]]);
});

test("picker: the Browse tab's suggestions find the tokens; the pick is used on the card and remembered by name", async () => {
  const seen = [];
  const suggest = (list, f, text) => { seen.push(text); return [{ kind: "Creatures", items: [{ kind: "creature", label: "Ogre", slug: "ogre" }, { kind: "creature", label: "Gone", slug: "nope" }] }]; };
  assert.deepEqual(S && D.pickChoices(cat, "ogr", suggest).map((c) => c.slug), ["ogre"], "unknown slugs are dropped");
  assert.deepEqual(D.pickChoices(cat, "   ", suggest), []);
  assert.ok(D.pickChoices(cat, "goblin").some((c) => c.slug === "goblin-warrior"), "plain filter without suggest");
  const saved = [];
  globalThis.game.settings = { get: () => "x", set: async (...a) => saved.push(a) };
  const s = D.newDecks(); s.card = cardOf([row({ name: "Highwayman", slug: null, src: { kind: "world", id: "w1" } })]);
  await D.decksClick(s, { dataset: { deckAct: "pick-open", name: "Highwayman", target: "card" } }, { list: cat, suggest });
  assert.match(D.decksTab(s, { list: cat, suggest }), /data-deck-act="pick-choose" data-slug="ogre"/);
  D.decksInput(s, { dataset: { deck: "pickText" }, value: "ogre" }, "change");
  assert.equal(s.pick.text, "ogre");
  await D.decksClick(s, { dataset: { deckAct: "pick-choose", slug: "ogre" } }, { list: cat });
  assert.deepEqual(s.art.Highwayman, { slug: "ogre", use: true });
  assert.equal(s.pick, null);
  assert.deepEqual(saved.at(-1), ["ddt-vault", "decksArt", { map: { highwayman: "ogre" } }]);
  assert.match(D.decksTab(s, { list: cat }), /data-deck-art="Highwayman" checked/);
  globalThis.game.settings = { get: () => "ddt-vault/tokens" };
});

test("remembered pick: the next draw matches the name to the chosen token (without overriding a real match)", () => {
  const raw = { world: [readA("Highwayman", "humanoid", 2), readA("Bandit", "humanoid", 0.125)], packs: [] };
  const src = S.composeSources(raw, cat, [], { highwayman: "ogre", bandit: "ogre" });
  const h = src.creatures.find((c) => c.name === "Highwayman"), b = src.creatures.find((c) => c.name === "Bandit");
  assert.equal(h.ours.slug, "ogre"); assert.equal(h.chosen, true);
  assert.equal(b.ours.slug, "bandit", "a name match stands");
  const rows = S.poolFor({ pool: [], match: { nameHints: ["highwayman"] } }, src, {});
  assert.equal(rows[0][3].slug, "ogre"); assert.equal(rows[0][3].chosen, true);
  assert.ok(S.readArtMap && typeof S.saveArtMap === "function");
});

test("after the drop: each creature without our art offers Apply our art; the picker applies it (previous kept by applyArt) and remembers it", async () => {
  const deps = fakeDeps(), saved = [];
  globalThis.game.settings = { get: () => "x", set: async (...a) => saved.push(a) };
  const actorW = { id: "w1", name: "Highwayman" };
  globalThis.game.actors = { get: (id) => (id === "w1" ? actorW : undefined) };
  fakeCanvas2();
  const s = D.newDecks(); s.card = cardOf([]);
  s.placed = [{ name: "Highwayman", actorId: "w1", count: 2, slug: null }, { name: "Bandit", actorId: "w3", count: 1, slug: "bandit" }];
  const html = D.decksTab(s, { list: cat });
  assert.match(html, /data-deck-act="pick-open" data-name="Highwayman" data-target="placed"[^>]*aria-label="Apply our art to Highwayman"/);
  assert.doesNotMatch(html, /data-name="Bandit" data-target="placed"/);
  await D.decksClick(s, { dataset: { deckAct: "pick-open", name: "Highwayman", target: "placed" } }, { list: cat });
  const calls = [];
  await D.applyPlaced(s, "Highwayman", "ogre", cat, { ...deps, applyArt: async (c, a, scenes) => calls.push([c.slug, a.id, scenes.length]) });
  assert.deepEqual(calls, [["ogre", "w1", 1]]);
  assert.equal(s.placed[0].slug, "ogre");
  assert.deepEqual(saved.at(-1), ["ddt-vault", "decksArt", { map: { highwayman: "ogre" } }]);
  assert.doesNotMatch(D.decksTab(s, { list: cat }), /data-name="Highwayman" data-target="placed"/);
  await assert.rejects(() => D.applyPlaced(s, "Nobody", "ogre", cat, deps), /Nobody/);
  globalThis.game.settings = { get: () => "ddt-vault/tokens" };
  game.user.isGM = false;
  try { await assert.rejects(() => D.applyPlaced(s, "Highwayman", "ogre", cat, deps), /GM/); } finally { game.user.isGM = true; }
});

test("index fields: ddbimporter is indexed as a scalar, and a D&D Beyond entry is read from it", async () => {
  assert.ok(!S.SOURCE_FIELDS.includes("flags.ddbimporter"), "not the whole object");
  assert.ok(S.SOURCE_FIELDS.includes("flags.ddbimporter.id"));
  const p = { collection: "world.x", title: "X", metadata: { type: "Actor", packageType: "world" }, getIndex: async () => [{ _id: "a", type: "npc", name: "Wolf", system: { details: { cr: 1, type: { value: "beast" } } }, flags: { ddbimporter: { id: 7 } } }] };
  const raw = await S.loadSourceData({ actors: [], packs: [p] });
  assert.equal(raw.packs[0].entries[0].origin.ddb, true);
});

test("details reader: habitat.custom free text is read when the habitat list is empty", () => {
  const h = (d) => S.readDetails({ type: "beast", cr: 1, ...d }).habitats;
  assert.deepEqual(h({ habitat: { value: [], custom: "Forest, Swamp or hills" } }), ["forest", "swamp"]);
  assert.deepEqual(h({ habitat: { value: [], custom: "Underdark" } }), ["underdark"]);
  assert.deepEqual(h({ habitat: { value: [{ type: "desert" }], custom: "Forest" } }), ["desert"], "the list wins");
});

test("name hints: each is a word in an SRD name or in the small allowlist of generic words", () => {
  const names = read("test/fixtures/actors24-names.json").names.join(" ").toLowerCase();
  const generic = new Set(["orc", "arachnid", "pixie", "wyrm", "thug", "brigand", "highwayman", "robber", "outlaw", "thief", "mercenary", "raider", "warlord", "barbarian", "marauder", "zealot", "cleric", "necromancer", "warlock", "commander", "champion", "general", "drake", "ant", "slime", "automaton", "tarantula", "smuggler", "statue", "banshee", "poltergeist", "lizardfolk", "leopard", "sailor", "buccaneer", "corsair", "lobster", "eel", "squid", "cutpurse", "rogue", "courtier", "impostor", "consul", "apprentice", "revenant", "burrower"]);
  for (const [id, s] of Object.entries(data.SETTINGS)) for (const t of s.themes) for (const w of t.match.nameHints ?? []) {
    const known = new RegExp(`\\b${w}(s|es)?\\b`).test(names) || generic.has(w);
    assert.ok(known, `${id}/${t.id}: hint "${w}" is in no SRD name and not generic`);
  }
  for (const w of ["bullywug", "drider", "ettercap"]) assert.ok(!JSON.stringify(data.SETTINGS).includes(`"${w}"`), w);
});

// ---- deck UX fixes from the live check -----------------------------------------------------------------------------
test("picker search: typing asks for a debounced re-render, the text is kept; a change still re-renders at once", () => {
  const s = D.newDecks(); s.pick = { name: "Wolf", target: "card", text: "w" };
  assert.equal(D.decksInput(s, { dataset: { deck: "pickText" }, value: "og" }, "input"), "soon");
  assert.equal(s.pick.text, "og");
  assert.equal(D.decksInput(s, { dataset: { deck: "level" }, value: "5" }, "input"), false, "other controls ignore typing");
  assert.equal(D.decksInput(s, { dataset: { deck: "pickText" }, value: "ogre" }, "change"), true);
});

test("rows: an unmatched row shows a neutral placeholder, not our thumbnail; after Choose art it shows the picked token", () => {
  const s = D.newDecks();
  s.card = cardOf([row({ name: "Highwayman", slug: null, src: { kind: "world", id: "w1" } })]);
  const li = (h) => h.match(/<ul class="ddt-deck-members">(.*?)<\/ul>/s)[1];
  const before = li(D.decksTab(s, { list: cat }));
  assert.doesNotMatch(before, /<img/);
  assert.match(before, /ddt-deck-noart/);
  s.art = { Highwayman: { slug: "ogre", use: true } };
  const after = li(D.decksTab(s, { list: cat }));
  assert.match(after, /<img class="ddt-deck-art" src="[^"]*"/);
  assert.doesNotMatch(after, /ddt-deck-noart/);
});

test("drop message: says how many world actors were used directly and how many copies went to Vault Encounters", async () => {
  const deps = fakeDeps(), got = [];
  const w = { id: "w3", name: "Bandit", flags: {}, prototypeToken: { width: 1, height: 1, texture: { src: "icons/svg/mystery-man.svg" } }, getTokenDocument: async (d) => (got.push(d), { toObject: () => d }) };
  const cp = { id: "c1", name: "Goblin", flags: {}, prototypeToken: { width: 1, height: 1 }, getTokenDocument: async (d) => (got.push(d), { toObject: () => d }) };
  globalThis.game.actors = { get: () => w, find: () => undefined };
  fakeCanvas2();
  const s = D.newDecks();
  s.card = cardOf([row({ src: { kind: "world", id: "w3" } }), row({ name: "Goblin", slug: null, src: { kind: "pack", pack: "p", id: "g" } })]);
  const orig = deps.create;
  deps.create = async () => cp;
  globalThis.game.packs = { get: () => ({ getDocument: async () => ({ toObject: () => ({ _id: "g", name: "Goblin", flags: {} }) }) }) };
  globalThis.game.folders = [{ type: "Actor", name: D.FOLDER, id: "f1" }];
  deps.folder = async () => ({ id: "f1" }); deps.create = async () => cp;
  await D.dropEncounter(s, cat, { pick: async () => ({ x: 0, y: 0 }), deps });
  assert.deepEqual(s.dropUsed, { world: 1, copies: 1 });
  const msg = D.dropMessage(2, s.dropUsed);
  assert.match(msg, /Placed 2/);
  assert.match(msg, /1 world actor/);
  assert.match(msg, /1 .*copy|1 .*cop/);
  assert.match(msg, /Vault Encounters/);
  void orig;
});

test("sources list: keeps open/closed across re-renders and hides sources with nothing in them", () => {
  const s = D.newDecks();
  s.sources = { creatures: [], stats: { world: 1, compendiums: 2, entries: 0, packs: [{ id: "a", title: "Full pack", count: 3, used: 3 }, { id: "b", title: "Empty pack", count: 0, used: 0 }] } };
  const html = D.decksTab(s, { list: cat });
  assert.match(html, /Full pack/);
  assert.doesNotMatch(html, /Empty pack/);
  assert.doesNotMatch(html, /<details[^>]*\sopen\s*>/);
  assert.equal(D.decksInput(s, { dataset: { deckOpen: "sources" }, open: true }, "toggle"), false, "remembered without a re-render");
  assert.match(D.decksTab(s, { list: cat }), /<details[^>]*data-deck-open="sources"[^>]*\sopen\s*>/);
  D.decksInput(s, { dataset: { deckOpen: "sources" }, open: false }, "toggle");
  assert.doesNotMatch(D.decksTab(s, { list: cat }), /<details[^>]*\sopen\s*>/);
});

// ---- creatures with no art ---------------------------------------------------------------------------------------
const bare = (name, { img = null, token = null } = {}) => ({ collection: "w.bare", title: "Bare", locked: true, metadata: { type: "Actor", packageType: "world" }, async getDocument() { return { type: "npc", name, update() { throw new Error("read-only"); }, toObject: () => ({ _id: "b1", name, type: "npc", img, prototypeToken: { texture: { src: token } }, flags: {}, system: { details: { type: { value: "humanoid" }, cr: 2 }, traits: { size: "med" } } }) }; } });
const bareMember = (name) => ({ name, count: 1, cr: 2, src: { kind: "pack", pack: "w.bare", id: "b1" } });

test("drop: a compendium creature with no art at all gets our best matching catalog token, not the mystery man", async () => {
  const deps = fakeDeps();
  globalThis.game.packs = new Map([["w.bare", bare("Pirate Captain")]]);
  globalThis.game.actors = { get: () => undefined, find: () => undefined };
  const r = await D.resolveMember(bareMember("Pirate Captain"), cat, deps);
  assert.equal(deps.made.length, 1);
  assert.equal(deps.arts.length, 1, "our art was applied");
  const slug = deps.arts[0][0], c = cat.find((x) => x.slug === slug);
  assert.ok(c && c.type === "humanoid", "a free humanoid token");
  assert.equal(r.actor.id, deps.arts[0][1]);
});

test("drop: a creature with no art and no catalog token to suit says so (code noArt) and nothing is created; its own image counts as art", async () => {
  const deps = fakeDeps();
  globalThis.game.actors = { get: () => undefined, find: () => undefined };
  globalThis.game.packs = new Map([["w.bare", bare("Pirate Captain")]]);
  await assert.rejects(() => D.resolveMember(bareMember("Pirate Captain"), [], deps), (e) => e.code === "noArt" && /Pirate Captain/.test(e.message));
  assert.equal(deps.made.length, 0);
  globalThis.game.packs = new Map([["w.bare", bare("Pirate Captain", { img: "own.webp" })]]);
  await D.resolveMember(bareMember("Pirate Captain"), [], deps);
  assert.equal(deps.made.length, 1);
  assert.equal(deps.made[0].prototypeToken.texture.src, "own.webp", "its own image becomes the token");
  assert.deepEqual(deps.arts, []);
});
