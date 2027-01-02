import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// Phase C batch 4: dedicated creature attacks, divination, curses and prismatic spells, items, traps and monk strikes. A
// specific match beats the general effect by damage type; spells whose damage type is chosen at the damage roll (Chromatic
// Orb, Sorcerous Burst, Glyph of Warding) play on that roll in the chosen colour.
const KNOWN = ["bolt.violet", "disk.violet", "impact.violet", "bolt.ember", "disk.ember", "impact.ember", "bolt.frost", "disk.frost", "impact.frost", "glyph.ember"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "ours", "ddt-vault.folder": "t",
  "ddt-vault.fxReady": { tree: {}, durations: { "bolt.ember": 1300, "bolt.frost": 1300, "bolt.violet": 1300 }, kinds: { "bolt.ember": "projectile", "bolt.frost": "projectile", "bolt.violet": "projectile" } } } });
const A = await import("../module/scripts/auto-fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
const LIVE = JSON.parse(readFileSync(new URL("./fixtures/fx-live.json", import.meta.url), "utf8"));
A.setAutoData(DATA);
const live = new Set(LIVE.families.map((x) => `${x.family}.${x.colour}`));

const src = { id: "src", center: { x: 0, y: 0 }, x: 0, y: 0, actor: {}, document: { id: "src" } };
const dmg = (...types) => ({ parts: types.map((t) => ({ types: new Set([t]) })) });
const feat = (name, o = {}) => ({ type: "feat", name, uuid: `Actor.x.Item.${name}`, flags: {}, system: { identifier: "" }, ...o });
const onActor = (name, actor) => feat(name, { actor: { name: actor } });
const attack = (item, types, range = "melee", o = {}) => ({ id: "a1", name: "", type: "attack", item, attack: { type: { value: range } }, damage: dmg(...types), target: {}, actor: { getActiveTokens: () => [src] }, ...o });
const save = (item, types, o = {}) => ({ id: "a1", name: "", type: "save", item, damage: dmg(...types), target: {}, actor: { getActiveTokens: () => [src] }, ...o });
const spell = (id) => ({ type: "spell", name: id, uuid: `Item.${id}`, flags: {}, identifier: id, system: { identifier: id, school: "evo" } });
const R = (item, activity, o) => A.resolveRecipe(item, activity, DATA, o);

test("group A: creature attacks that fell back now take their own effect", () => {
  const t = (name, a) => R(feat(name), a(feat(name)));
  assert.deepEqual(t("Draining Swipe", (i) => attack(i, ["necrotic"])).flag.travel, ["rake.shadow", "rake.steel"], "a shadow claws, before the grave touch rule");
  assert.deepEqual(t("Pincer", (i) => attack(i, ["bludgeoning"])).flag.impact, ["pincer.steel", "impact.steel"]);
  assert.deepEqual(t("Proboscis", (i) => attack(i, ["piercing"])).flag.travel, ["sting.steel", "sting.verdant", "punch.steel"]);
  assert.deepEqual(t("Poison Jab", (i) => attack(i, ["piercing", "poison"])).flag.travel, ["sting.verdant", "punch.steel"]);
  assert.deepEqual(t("Grab", (i) => attack(i, ["bludgeoning"])).flag.impact, ["grasp.steel", "impact.steel"]);
  assert.deepEqual(t("Crush", (i) => attack(i, ["bludgeoning"])).flag.impact, ["grasp.steel", "impact.steel"]);
  assert.deepEqual(t("Maddening Touch", (i) => attack(i, ["psychic"])).flag.impact, ["grasp.rose", "impact.rose"]);
  assert.deepEqual(t("Verdant Wisp", (i) => attack(i, ["poison"], "ranged")).flag.travel, ["wisp.verdant", "bolt.verdant"]);
  assert.deepEqual(t("Hurl Flame", (i) => attack(i, ["fire"], "ranged")).flag.travel, ["hurl.ember", "bolt.ember"]);
  assert.deepEqual(t("Fiery Bolt", (i) => attack(i, ["fire"], "ranged")).flag.travel, ["bolt.ember"], "the narrowed batch 3 rule still holds");
  assert.deepEqual(t("Vortex", (i) => save(i, ["bludgeoning"])).flag.impact, ["vortex.wind", "impact.steel"]);
  assert.deepEqual(t("Whirlwind", (i) => save(i, ["bludgeoning"])).flag.impact, ["vortex.wind", "impact.steel"]);
  assert.deepEqual(t("Wind Swipe", (i) => attack(i, ["force"])).flag.travel, ["gust.wind", "sweep.steel"]);
  const sword = { type: "weapon", name: "Necrotic Sword", flags: {}, system: { identifier: "", type: { baseItem: "longsword" } } };
  assert.deepEqual(R(sword, attack(sword, ["slashing", "necrotic"])).flag.travel, ["slash.grave", "slash.steel"]);
  const staff = { type: "weapon", name: "Storm-Carved Staff", flags: {}, system: { identifier: "" } };
  assert.equal(R(staff, attack(staff, ["bludgeoning", "lightning"])).flag.travel[0], "smash.verdant");
});

test("group A: swarm bites and crab claws match by the actor's name; the same attack elsewhere keeps its own rule", () => {
  const bites = onActor("Bites", "Swarm of Rats");
  assert.deepEqual(R(bites, attack(bites, ["piercing"])).flag.impact, ["swarm.steel", "impact.steel"]);
  const wolf = onActor("Bite", "Wolf");
  assert.equal(R(wolf, attack(wolf, ["piercing"])).source, "natural");
  const crab = onActor("Claw", "Giant Crab");
  assert.deepEqual(R(crab, attack(crab, ["bludgeoning"])).flag.impact, ["pincer.steel", "impact.steel"]);
  const bear = onActor("Claw", "Brown Bear");
  assert.deepEqual(R(bear, attack(bear, ["slashing"])).flag.travel, ["rake.steel"]);
  // Vampire Spawn's necrotic Bite already plays bite.grave through the natural rule's tint
  const spawn = onActor("Bite", "Vampire Spawn");
  assert.deepEqual(R(spawn, attack(spawn, ["piercing", "necrotic"])).flag.travel, ["bite.grave", "bite.steel"]);
});

test("group B: divination eyes, curses, prismatic spells, meteor swarm, spider climb, warding bond", () => {
  const s = (id, a = save) => R(spell(id), a(spell(id), []));
  assert.deepEqual(s("detect-magic").flag.cast, ["eye.teal", "glint.silver"]);
  assert.deepEqual(s("scrying").flag.cast, ["eye.teal", "glint.silver"]);
  assert.deepEqual(s("detect-thoughts").flag.cast, ["eye.rose", "pulse.violet"]);
  assert.deepEqual(s("bestow-curse").flag.impact, ["curse.grave", "brand.grave"]);
  assert.deepEqual(s("prismatic-spray").flag.impact, ["spray.prism"]);
  assert.deepEqual(s("meteor-swarm").flag.impact, ["meteor.ember", "blast.ember", "burst.ember"]);
  assert.deepEqual(s("hypnotic-pattern").flag.impact, ["pattern.rose"]);
  assert.deepEqual(s("warding-bond").flag.impact, ["tether.silver", "beam.violet"]);
  const sense = feat("Divine Sense");
  assert.notEqual(R(sense, save(sense, []))?.source, "feature", "Divine Sense keeps its own mark");
  const read = feat("Read Thoughts");
  assert.deepEqual(R(read, save(read, [])).flag.cast, ["eye.rose", "pulse.violet"]);
});

test("Chromatic Orb and Sorcerous Burst: coloured by the damage type chosen at the damage roll, not the first listed", () => {
  const orb = spell("chromatic-orb");
  const a = attack(orb, ["acid", "cold", "fire", "lightning", "poison", "thunder"], "ranged");
  const atk = R(orb, a);
  assert.equal(atk.onDamage, true, "waits for the damage roll");
  const fire = R(orb, a, { damageType: "fire" });
  assert.deepEqual([fire.flag.cast, fire.flag.travel, fire.flag.impact], [["disk.ember"], ["bolt.ember"], ["impact.ember"]]);
  assert.deepEqual(R(orb, a, { damageType: "lightning" }).flag.travel, ["bolt.storm", "bolt.azure"]);
  const burst = spell("sorcerous-burst");
  assert.deepEqual(R(burst, attack(burst, ["acid", "psychic"], "ranged"), { damageType: "psychic" }).flag.travel, ["bolt.rose", "bolt.violet"]);
  assert.equal(A.chosenDamage([{ options: { type: "cold" } }], DATA), "cold");
  assert.equal(A.chosenDamage([{ options: { types: ["cold", "fire"] } }], DATA), null, "no choice made");
  assert.equal(A.chosenDamage([{ options: { type: "nonsense" } }, { options: { type: "fire" } }], DATA), "fire");
});

test("Glyph of Warding: the glyph in the chosen damage type's colour, violet for acid and poison", () => {
  const g = spell("glyph-of-warding");
  const a = save(g, ["acid", "cold", "fire", "lightning", "thunder"], { target: { template: { type: "sphere" } } });
  assert.deepEqual(R(g, a, { damageType: "fire" }).flag.impact, ["glyph.ember", "impact.ember"]);
  assert.deepEqual(R(g, a, { damageType: "thunder" }).flag.impact, ["glyph.amber", "impact.amber"]);
  assert.deepEqual(R(g, a, { damageType: "acid" }).flag.impact, ["glyph.violet", "impact.bile"]);
  assert.deepEqual(R(g, a).flag.impact, ["glyph.violet", "impact.violet"], "no roll yet: the violet glyph");
});

test("playAuto: an onDamage spell plays nothing on its attack, then plays on the damage roll in the chosen colour", async () => {
  f.sequencer.record.calls.length = 0;
  const token = { id: "t", center: { x: 400, y: 0 }, x: 400, y: 0, actor: { system: { attributes: { ac: { value: 10 } } } }, document: { id: "t" } };
  f.game.user.targets = new Set([token]);
  const orb = spell("chromatic-orb");
  const a = attack(orb, ["acid", "cold", "fire"], "ranged");
  assert.equal(await A.playAuto(a, "attack", { rolls: [{ total: 20, options: {} }] }), false);
  assert.equal(f.sequencer.record.calls.length, 0);
  assert.equal(await A.playAuto(a, "damage", { rolls: [{ total: 9, options: { type: "cold" } }] }), true);
  const dbs = JSON.stringify(f.sequencer.record.calls);
  assert.ok(dbs.includes("ddt-vault.bolt.frost") && !dbs.includes("ddt-vault.bolt.ember"), "the chosen cold, not the first listed acid");
  // a damage roll of anything else plays nothing (its attack or use already did)
  const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" } } };
  assert.equal(await A.playAuto(attack(sword, ["slashing"]), "damage", { rolls: [{ options: { type: "slashing" } }] }), false);
});

test("playAuto: an onDamage spell's attack that misses every target flies wide at once in the neutral colour, with no impact", async () => {
  const token = (id, ac) => ({ id, center: { x: 400, y: 0 }, x: 400, y: 0, actor: { system: { attributes: { ac: { value: ac } } } }, document: { id } });
  const orb = spell("chromatic-orb");
  const a = attack(orb, ["acid", "cold", "fire"], "ranged");
  f.sequencer.record.calls.length = 0;
  f.game.user.targets = new Set([token("t", 15)]);
  assert.equal(await A.playAuto(a, "attack", { rolls: [{ total: 8, options: {} }] }), true, "a miss plays now");
  const dbs = JSON.stringify(f.sequencer.record.calls);
  assert.ok(dbs.includes("ddt-vault.bolt.violet"), "the neutral (force) bolt");
  assert.ok(!dbs.includes("ddt-vault.impact.") && !dbs.includes("bolt.ember") && !dbs.includes("bolt.frost"), "no impact, no guessed colour");
  assert.ok(f.sequencer.record.calls.some((c) => c.missed || JSON.stringify(c).includes("missed")), "the bolt flies wide");
  // one target hit of two: wait for the damage roll
  f.sequencer.record.calls.length = 0;
  f.game.user.targets = new Set([token("t", 15), token("u", 5)]);
  assert.equal(await A.playAuto(a, "attack", { rolls: [{ total: 8, options: {} }] }), false);
  // a fumble misses; no targets: nothing to judge, nothing plays
  f.game.user.targets = new Set([token("t", 5)]);
  assert.equal(await A.playAuto(a, "attack", { rolls: [{ total: 25, isFumble: true, options: {} }] }), true, "a natural 1 misses");
  f.sequencer.record.calls.length = 0;
  f.game.user.targets = new Set();
  assert.equal(await A.playAuto(a, "attack", { rolls: [{ total: 1, options: {} }] }), false);
  assert.equal(f.sequencer.record.calls.length, 0);
});

test("group C: items, traps, monk strikes and the Staff of Thunder and Lightning's powers", () => {
  const item = (name, identifier = "") => ({ type: "consumable", name, flags: {}, system: { identifier } });
  const u = (it, a = save) => R(it, a(it, []));
  assert.deepEqual(u(item("Caltrops", "caltrops")).flag.impact, ["scatter.steel", "impact.steel"]);
  assert.deepEqual(u(item("Ball Bearings")).flag.impact, ["bearings.steel", "impact.steel"]);
  assert.deepEqual(u(item("Hunting Trap")).flag.impact, ["snap.steel", "impact.steel"]);
  assert.deepEqual(u(item("Basic Poison")).flag.impact, ["venom.verdant", "impact.verdant"]);
  const monk = feat("Stunning Strike");
  assert.deepEqual(R(monk, save(monk, [])).flag.impact, ["ki-strike.gold", "impact.gold"], "before the batch 3 flourish rule");
  const sneak = feat("Sneak Attack");
  assert.equal(R(sneak, save(sneak, [])).flag.impact[0], "flourish.steel");
  const flurry = feat("Flurry of Blows");
  assert.deepEqual(R(flurry, save(flurry, [])).flag.impact, ["flurry.gold", "impact.gold"]);
  const staff = { type: "equipment", name: "Staff of Thunder and Lightning", flags: {}, system: { identifier: "staff-of-thunder-and-lightning" } };
  const power = (name) => R(staff, save(staff, [], { name })).flag.impact;
  assert.deepEqual(power("Thunder and Lightning"), ["stormclap.storm", "impact.azure"]);
  assert.deepEqual(power("Thunderclap"), ["burst.amber", "impact.amber"]);
  assert.deepEqual(power("Thunder"), ["impact.amber"]);
  const other = feat("Thunder");
  assert.equal(R(other, save(other, ["thunder"]))?.source, "fallback", "a bare Thunder on another item is not the staff's");
  const trap = (name) => R(feat(name), save(feat(name), [])).flag.impact;
  assert.deepEqual(trap("Net Trap"), ["netfall.silk", "net.silk", "impact.steel"]);
  assert.deepEqual(trap("Spiked Pit"), ["collapse.stone", "impact.stone"]);
  assert.deepEqual(trap("Poison Darts"), ["dart-volley.steel", "impact.steel"]);
  assert.deepEqual(trap("Poison Gas Vent"), ["gas-vent.verdant", "zone-cloud.verdant"]);
  assert.deepEqual(trap("Explosive Runes"), ["glyph.violet", "impact.violet"]);
});

test("every batch 4 step is a valid key and ends with a live stand-in, except the few with none that fits", () => {
  const NO_STAND_IN = new Set(["pattern.rose", "spray.prism", "climb.silk"]);
  const B4 = /^(swarm|pincer|vortex|gust|wisp|hurl|eye|curse|meteor|pattern|tether|curtain|spray|climb|scatter|bearings|snap|venom|stormclap|ki-strike|flurry|dart-volley|netfall|collapse|gas-vent|glyph)\.|^(grasp\.(steel|rose)|slash\.grave|rake\.shadow|smash\.verdant|sting\.steel)$/;
  const recipes = [...Object.values(DATA.spells), ...Object.values(DATA.items), ...DATA.features.map((r) => r.recipe)];
  const steps = recipes.flatMap((r) => [...Object.entries(r).filter(([k]) => ["cast", "travel", "impact", "after"].includes(k)).map(([, v]) => [v].flat()),
    ...Object.values(r.byDamage ?? {}).map((v) => [v].flat())]).filter((list) => list.some((k) => B4.test(k)));
  assert.ok(steps.length >= 60, `batch 4 steps found: ${steps.length}`);
  for (const list of steps) {
    for (const k of list) assert.match(k, /^[a-z-]+\.(\{c\}|[a-z]+)$/, k);
    if (!list.some((k) => live.has(k))) assert.ok(list.every((k) => NO_STAND_IN.has(k)), `${list.join(", ")}: no live stand-in`);
  }
});
