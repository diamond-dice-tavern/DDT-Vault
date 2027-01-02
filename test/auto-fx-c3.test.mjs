import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// Phase C batch 3: creature grips, shots and gazes, mind, holy and death effects, and recolours. A specific match beats the
// general effect by damage type; each new key is followed by a live stand-in where one fits, so a world that has not yet
// downloaded the new families still sees an effect.
installFoundry({ isGM: true, sequencer: [], settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "ours", "ddt-vault.folder": "t" } });
const A = await import("../module/scripts/auto-fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
const LIVE = JSON.parse(readFileSync(new URL("./fixtures/fx-live.json", import.meta.url), "utf8"));
A.setAutoData(DATA);
const live = new Set(LIVE.families.map((x) => `${x.family}.${x.colour}`));

const src = { id: "src", center: { x: 0, y: 0 }, x: 0, y: 0, actor: {}, document: { id: "src" } };
const dmg = (...types) => ({ parts: types.map((t) => ({ types: new Set([t]) })) });
const feat = (name, o = {}) => ({ type: "feat", name, uuid: `Actor.x.Item.${name}`, flags: {}, system: { identifier: "" }, ...o });
const attack = (item, types, range = "melee", o = {}) => ({ id: "a1", name: "", type: "attack", item, attack: { type: { value: range } }, damage: dmg(...types), target: {}, actor: { getActiveTokens: () => [src] }, ...o });
const save = (item, types, target = {}) => ({ id: "a1", name: "", type: "save", item, damage: dmg(...types), target, actor: { getActiveTokens: () => [src] } });
const spell = (id) => ({ type: "spell", name: id, uuid: `Item.${id}`, flags: {}, identifier: id, system: { identifier: id, school: "evo" } });
const R = (item, activity) => A.resolveRecipe(item, activity, DATA);

test("creature attacks that fell back before now take their own effect: Radiant Flame, Withering Touch, Arcane Burst, Shock", () => {
  const flame = feat("Radiant Flame");
  const r = R(flame, attack(flame, ["radiant"], "ranged"));
  assert.equal(r.source, "feature");
  assert.deepEqual([r.flag.travel, r.flag.impact], [["wisp.gold", "bolt.gold"], ["impact.gold"]], "batch 4: the weaving wisp, then the live bolt");
  const touch = feat("Withering Touch");
  const t = R(touch, attack(touch, ["necrotic"]));
  assert.equal(t.source, "feature");
  assert.deepEqual(t.flag.impact, ["grasp.grave", "impact.grave"], "the hand, then the live hit until it is downloaded");
  const burst = feat("Arcane Burst");
  assert.deepEqual(R(burst, attack(burst, ["force"], "ranged")).flag.travel, ["bolt.violet"]);
  const shock = feat("Shock");
  assert.deepEqual(R(shock, attack(shock, ["lightning"])).flag.impact, ["grasp.storm", "impact.azure"]);
  assert.equal(R(feat("Shocking Jolt"), attack(feat("Shocking Jolt"), ["lightning"])).source, "fallback", "Shock matches the whole item name only");
});

test("an attack batch 3 does not name still plays the general effect by damage type", () => {
  const odd = feat("Glimmering Lash of Sorrow");
  assert.equal(R(odd, attack(odd, ["psychic"], "ranged")).source, "fallback");
});

test("grips, gazes and breaths: engulf, swallow, constrict, trample, petrifying gaze, sleep breath, frightful presence", () => {
  const imp = (name, a) => R(feat(name), a(feat(name))).flag;
  assert.equal(imp("Engulf", (i) => save(i, ["acid"])).impact[0], "engulf.bile");
  assert.equal(imp("Swallow", (i) => attack(i, ["acid"])).impact[0], "swallow.steel");
  assert.equal(imp("Constrict", (i) => attack(i, ["bludgeoning"])).impact[0], "coil.steel");
  assert.equal(imp("Trample", (i) => save(i, ["bludgeoning"])).impact[0], "trample.stone");
  assert.deepEqual(imp("Petrifying Gaze", (i) => save(i, [])).travel, ["gaze.stone"]);
  assert.deepEqual(imp("Sleep Breath", (i) => save(i, [], { template: { type: "cone" } })).impact, ["cone.violet", "cone.rose"]);
  assert.deepEqual(imp("Frightful Presence", (i) => save(i, [])).cast, ["dread.shadow", "pulse.grave"]);
  assert.deepEqual(imp("Horrifying Visage", (i) => save(i, [])).cast, ["dread.shadow", "pulse.grave"], "the 2014 SRD Ghost's name");
});

test("spells: Sacred Flame's gold pillar, Color Spray's violet cone, Shatter's amber burst, Revivify; Vicious Mockery jeers first", () => {
  const s = (id) => R(spell(id), save(spell(id), ["radiant"]));
  assert.equal(s("sacred-flame").source, "spell");
  assert.deepEqual(s("sacred-flame").flag.impact, ["pillar.gold", "impact.gold"]);
  assert.deepEqual(s("color-spray").flag.impact, ["cone.violet", "cone.rose"]);
  assert.deepEqual(s("shatter").flag.impact, ["burst.amber", "impact.amber"]);
  assert.deepEqual(s("revivify").flag.impact, ["revive.gold", "rise.gold"]);
  assert.deepEqual(s("vicious-mockery").flag.impact, ["jeer.rose", "spellbind.rose", "impact.rose"]);
});

test("weapons and items: the whip lashes (by the weapon rule, so a magic whip keeps its tint), pistol and musket shoot, a net flies", () => {
  const whip = { type: "weapon", name: "Whip", flags: {}, system: { type: { baseItem: "whip" } } };
  const w = R(whip, attack(whip, ["slashing"]));
  assert.equal(w.source, "weapon");
  assert.deepEqual(w.flag.travel, ["lash.steel", "slash.steel"]);
  const pistol = { type: "weapon", name: "Pistol", flags: {}, system: { identifier: "pistol", type: { baseItem: "pistol" } } };
  assert.deepEqual(R(pistol, attack(pistol, ["piercing"], "ranged")).flag.travel, ["shot.steel", "arrow.steel"]);
  const net = { type: "weapon", name: "Net", flags: {}, system: { identifier: "net", type: { baseItem: "net" } } };
  assert.deepEqual(R(net, attack(net, [], "ranged")).flag.travel, ["net.silk"]);
});

test("the petrified condition has its own mark, then the live incapacitated one", () => {
  const e = { name: "Petrified", statuses: new Set(["petrified"]), disabled: false, parent: { documentName: "Actor" } };
  assert.deepEqual(A.markFor(e, DATA), ["petrified.stone", "incapacitated.stone"]);
});

test("every batch 3 step is a valid key, and ends with a live key except the few with no fitting stand-in", () => {
  const NO_STAND_IN = new Set(["gaze.stone", "gaze.rose", "net.silk", "webshot.silk"]);
  const B3 = new Set(["engulf.bile", "swallow.steel", "coil.steel", "coil.verdant", "trample.stone", "flourish.steel", "grasp.grave", "grasp.storm", "grasp.frost",
    "lash.steel", "lash.verdant", "webshot.silk", "net.silk", "spit.bile", "spit.verdant", "shot.steel", "shard.frost", "thorns.verdant", "gaze.stone", "gaze.shadow",
    "gaze.rose", "gaze.grave", "jeer.rose", "unravel.silver", "dread.shadow", "banish.gold", "banish.grave", "possess.grave", "spirit-weapon.gold", "revive.gold",
    "regen.verdant", "burst.amber", "burst.bile", "burst.rose", "burst.stone", "pulse.amber", "pulse.rose", "cone.violet", "line.frost", "pillar.gold"]);
  const steps = [...Object.values(DATA.spells), ...Object.values(DATA.items), ...DATA.features.map((f) => f.recipe), DATA.families.lash]
    .flatMap((r) => Object.entries(r).filter(([k]) => ["cast", "travel", "impact", "after"].includes(k)).map(([, v]) => [v].flat()))
    .filter((list) => list.some((k) => B3.has(k)));
  assert.ok(steps.length >= 60, `batch 3 steps found: ${steps.length}`);
  for (const list of steps) {
    for (const k of list) assert.match(k, /^[a-z-]+\.(\{c\}|[a-z]+)$/, k);
    if (list.some((k) => k.includes("{c}"))) continue;
    if (!list.some((k) => live.has(k))) assert.ok(list.every((k) => NO_STAND_IN.has(k)), `${list.join(", ")}: no live stand-in`);
  }
});
