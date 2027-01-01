import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// Phase C batch 1: consumables and class or creature features by identifier or name, a generic heal for items that are not
// spells, and enchantment spells with a save and no damage.
const KNOWN = ["flask.ember", "flask.gold", "quaff.crimson", "sound.quaff-crimson", "sound.flask-ember-15ft", "shove.steel", "drain.grave", "punch.steel", "impact.steel",
  "rise.gold", "disk.violet", "spellbind.violet"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "ours", "ddt-vault.folder": "t", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: {}, kinds: { "flask.ember": "projectile", "shove.steel": "projectile", "drain.grave": "projectile" } } } });
const A = await import("../module/scripts/auto-fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
A.setAutoData(DATA);
const calls = () => f.sequencer.record.calls;
const files = () => calls().flatMap((r) => r.filter((c) => c[0] === "file").map((c) => c[1]));
const reset = () => { A.resetEnding(); calls().length = 0; f.sequencer.record.log.length = 0; f.game.user.targets = new Set(); };

const token = (id, x, y, ac = 12) => ({ id, center: { x, y }, x, y, actor: { system: { attributes: { ac: { value: ac } } } }, document: { id } });
const src = token("src", 0, 0);
const act = (item, o = {}) => ({ id: "a1", type: "utility", item, actor: { getActiveTokens: () => [src] }, damage: { parts: [] }, duration: {}, target: {}, ...o });
const thing = (type, name, identifier = "", system = {}) => ({ type, name, flags: {}, system: { identifier, ...system } });
const spell = (id, school = "enc") => ({ type: "spell", name: id, flags: {}, identifier: id, system: { identifier: id, school } });
const psychic = { types: new Set(["psychic"]) };
const R = (item, activity) => A.resolveRecipe(item, activity, DATA);

test("spells: scorching ray throws ember darts, the enchantments take hold, polymorph shifts, vampiric touch drains", () => {
  assert.deepEqual(R(spell("scorching-ray", "evo"), act(spell("scorching-ray"), { type: "attack" })).flag.travel, ["darts.ember", "bolt.ember"]);
  for (const id of ["charm-person", "command", "hold-person", "sleep", "suggestion"]) assert.deepEqual(R(spell(id), act(spell(id), { type: "save" })).flag.impact, ["spellbind.violet"], id);
  assert.deepEqual(R(spell("hideous-laughter"), act(spell("hideous-laughter"), { type: "save" })).flag.impact, ["spellbind.rose"]);
  assert.deepEqual(R(spell("polymorph", "trs"), act(spell("polymorph"), { type: "save" })).flag.impact, ["shift.verdant"]);
  assert.deepEqual(R(spell("vampiric-touch", "nec"), act(spell("vampiric-touch"), { type: "attack" })).flag.travel, ["drain.grave"]);
});

test("items: a thrown flask by identifier, by its name when the identifier is missing; healing potions of every grade quaff", () => {
  const oil = thing("consumable", "Oil", "oil");
  const r = R(oil, act(oil, { type: "attack", attack: { type: { value: "ranged" } } }));
  assert.equal(r.source, "item");
  assert.deepEqual(r.flag.travel, ["flask.ember"]);
  assert.ok(r.flag.sound.includes("sound.flask-ember"), "the flask's own sound, distance variant found at play time");
  assert.deepEqual(R(thing("consumable", "Alchemist's Fire"), act(thing("consumable", "Alchemist's Fire"), { type: "attack" })).flag.travel, ["flask.ember"]);
  assert.deepEqual(R(thing("consumable", "Holy Water", "holy-water"), act({}, { type: "attack" })).flag.travel, ["flask.gold"]);
  assert.deepEqual(R(thing("consumable", "Acid", "acid"), act({}, { type: "attack" })).flag.travel, ["flask.bile"]);
  for (const n of ["Potion of Healing", "Potion of Healing (Greater)", "Potion of Healing (Superior)", "Potion of Healing (Supreme)"]) {
    const p = thing("consumable", n);
    const q = R(p, act(p, { type: "heal" }));
    assert.equal(q.source, "item", n); assert.deepEqual(q.flag.cast, ["quaff.crimson"], n);
  }
});

test("features: grapple and shove by the activity's name (the unarmed strike's attack stays a punch), life drain, wild shape, other potions", () => {
  const unarmed = thing("weapon", "Unarmed Strike", "", { type: { baseItem: "" } });
  for (const n of ["Grapple", "Shove"]) {
    const r = R(unarmed, act(unarmed, { type: "save", name: n }));
    assert.equal(r.source, "feature", n); assert.deepEqual(r.flag.travel, ["shove.steel"], n);
  }
  const punch = R(unarmed, act(unarmed, { type: "attack", name: "Attack" }));
  assert.notEqual(punch.source, "feature"); assert.deepEqual(punch.flag.travel, ["punch.steel"]);
  const drain = thing("feat", "Life Drain");
  assert.deepEqual(R(drain, act(drain, { type: "attack", damage: { parts: [{ types: new Set(["necrotic"]) }] } })).flag.travel, ["drain.grave"]);
  const wild = thing("feat", "Wild Shape", "wild-shape");
  assert.deepEqual(R(wild, act(wild)).flag.cast, ["shift.verdant"]);
  const climb = thing("consumable", "Potion of Climbing");
  const c = R(climb, act(climb));
  assert.equal(c.source, "feature"); assert.deepEqual(c.flag.cast, ["quaff.crimson"]);
  const notPotion = thing("consumable", "Philter of Potions");
  assert.equal(R(notPotion, act(notPotion)), null, "only a name that starts with Potion");
});

test("features never apply to spells: a spell keeps its table entry or its shape", () => {
  const s = { type: "spell", name: "Shove Aside", flags: {}, system: { school: "evo" } };
  const r = R(s, act(s, { type: "utility", name: "Shove" }));
  assert.equal(r.source, "shape"); assert.equal(r.shape, "self");
});

test("heal-item: a heal that is not a spell gets the gold rise (no disk); a healing spell keeps its own heal shape", () => {
  const second = thing("feat", "Lay on Hands");
  const r = R(second, act(second, { type: "heal" }));
  assert.equal(r.source, "shape"); assert.equal(r.shape, "heal-item");
  assert.deepEqual(r.flag.cast, ["rise.gold", "pulse.gold"]);
  assert.equal(r.flag.impact, undefined);
  const cure = spell("cure-wounds", "abj");
  assert.equal(R(cure, act(cure, { type: "heal" })).shape, "heal");
});

test("schools: an unlisted enchantment with a save and no damage takes hold; with damage, or another school, it keeps the generic shape", () => {
  const e = spell("enthrall");
  const r = R(e, act(e, { type: "save" }));
  assert.equal(r.source, "school"); assert.equal(r.shape, "enc");
  assert.deepEqual(r.flag.impact, ["spellbind.violet"]); assert.deepEqual(r.flag.cast, ["disk.violet"]);
  const hurt = spell("mind-twist");
  assert.equal(R(hurt, act(hurt, { type: "save", damage: { parts: [psychic] } })).shape, "target");
  const area = spell("crowd-charm");
  assert.equal(R(area, act(area, { type: "save", target: { template: { type: "sphere" } } })).shape, "burst", "an area keeps its area shape");
  const evo = spell("some-ward", "abj");
  assert.equal(R(evo, act(evo, { type: "save" })).shape, "self");
  const util = spell("friends-ish");
  assert.equal(R(util, act(util, { type: "utility" })).shape, "self", "no save, no hold");
});

test("the phase C table is well formed and no cast is a key that stretches between two points", () => {
  const key = /^[a-z0-9-]+\.(?:[a-z0-9-]|\{c\})+$/;
  const steps = new Set(["cast", "travel", "impact", "after", "sound"]);
  const recipes = [...Object.values(DATA.items), ...DATA.features.map((x) => x.recipe), ...Object.values(DATA.schoolShapes)];
  for (const r of recipes) for (const [st, v] of Object.entries(r)) { assert.ok(steps.has(st), st); for (const k of [].concat(v)) assert.match(k, key, k); }
  for (const x of DATA.features) { assert.doesNotThrow(() => new RegExp(x.match, "i")); assert.ok(!x.on || ["activity", "item"].includes(x.on), x.on); }
  for (const k of Object.keys(DATA.schoolShapes)) assert.ok(DATA.schools[k], k);
  const kinds = { "flask.ember": "projectile", "shove.steel": "projectile", "drain.grave": "projectile", "quaff.crimson": "aura", "shift.verdant": "aura", "spellbind.violet": "aura", "darts.ember": "projectile" };
  assert.deepEqual(A.keysProblems(DATA, kinds), []);
  const bad = { items: { x: { cast: "flask.ember" } }, features: [{ match: "y", recipe: { cast: "shove.steel" } }], schoolShapes: { enc: { cast: "drain.grave" } } };
  assert.deepEqual(A.keysProblems(bad, kinds), ["schoolShapes.enc.cast: drain.grave is a projectile key", "items.x.cast: flask.ember is a projectile key", "features.0.cast: shove.steel is a projectile key"]);
});

test("playAuto: a potion drunk plays the quaff and its sound on the drinker; a thrown oil flask flies to the target", async () => {
  reset();
  const p = thing("consumable", "Potion of Healing", "potion-of-healing");
  assert.equal(await A.playAuto(act(p, { type: "heal" }), "use", { results: {} }), true);
  assert.ok(files().includes("ddt-vault.quaff.crimson"));
  assert.ok(files().includes("ddt-vault.sound.quaff-crimson"));
  reset();
  const oil = thing("consumable", "Oil", "oil");
  f.game.user.targets = new Set([token("t", 300, 0, 10)]);
  assert.equal(await A.playAuto(act(oil, { type: "attack", attack: { type: { value: "ranged" } } }), "attack", { rolls: [{ total: 15, options: {} }] }), true);
  assert.ok(files().includes("ddt-vault.flask.ember"));
});

test("the coverage window names the new sources", () => {
  const en = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
  const src = JSON.stringify(en).match(/"Source":\{"spell"[^}]*\}/)?.[0] ?? "";
  for (const s of ["item", "feature", "school"]) assert.match(src, new RegExp(`"${s}":"`), s);
});

test("items: the real dnd5e identifiers (oil-flask, acid-vial, alchemists-fire-flask, holy-water-flask, the potion grades) play too", () => {
  const flask = { "oil-flask": "flask.ember", "acid-vial": "flask.bile", "alchemists-fire": "flask.ember", "flask-of-holy-water": "flask.gold", "holy-water": "flask.gold" };
  for (const [id, key] of Object.entries(flask)) {
    const it = thing("consumable", id, id);
    assert.deepEqual(R(it, act(it, { type: "attack" }))?.flag.travel, [key], id);
  }
  const named = thing("consumable", "Oil Flask");
  assert.deepEqual(R(named, act(named, { type: "attack" }))?.flag.travel, ["flask.ember"], "by name");
  // dnd5e leaves system.identifier empty on the potions: the name's slug stands in, in both packs' naming styles.
  for (const n of ["Potion of Healing", "Potion of Greater Healing", "Potion of Superior Healing", "Potion of Supreme Healing", "Potion of Healing (Greater)", "Potion of Healing (Superior)", "Potion of Healing (Supreme)"]) {
    const p = { type: "consumable", name: n, flags: {}, identifier: "", system: { identifier: "" } };
    assert.deepEqual(R(p, act(p, { type: "heal" }))?.flag.cast, ["quaff.crimson"], n);
  }
  for (const id of ["potion-of-healing", "potion-of-greater-healing", "potion-of-superior-healing", "potion-of-supreme-healing"]) {
    const p = thing("consumable", id, id);
    assert.deepEqual(R(p, act(p, { type: "heal" }))?.flag.cast, ["quaff.crimson"], id);
  }
});

test("every recipe key of auto-fx.json sits inside its own section (nothing stray at the top level)", () => {
  const sections = ["colours", "damage", "schools", "fallbackColours", "weapons", "families", "shapes", "schoolShapes", "spells", "items", "features", "death", "version"];
  const known = new Set(Object.keys(DATA));
  const top = Object.entries(DATA).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v) && ("cast" in v || "travel" in v || "impact" in v));
  assert.deepEqual(top.map(([k]) => k), [], "a recipe at the top level is a key outside its section");
  assert.ok(DATA.items["potion-of-supreme-healing"], "in items");
  void sections; void known;
});
