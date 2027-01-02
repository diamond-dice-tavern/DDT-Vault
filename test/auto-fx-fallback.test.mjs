import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// The general effect by damage type (FALLBACK_FX): a creature attack or save with damage that matches nothing else
// (test names Holy Lance, Arcane Spark, Grave Chill) plays a bolt, a hit or a burst in its damage colour.
const KNOWN = ["bolt.gold", "disk.gold", "impact.gold", "bite.steel", "impact.steel", "impact.grave"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "ours", "ddt-vault.folder": "t", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: {}, kinds: { "bolt.gold": "projectile" } } } });
const A = await import("../module/scripts/auto-fx.mjs");
const C = await import("../module/scripts/coverage.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
const LIVE = JSON.parse(readFileSync(new URL("./fixtures/fx-live.json", import.meta.url), "utf8"));
const lang = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (k) => k.split(".").reduce((v, p) => v?.[p], lang.DDTVAULT);
globalThis.game.i18n = { localize: (k) => get(k.replace("DDTVAULT.", "")) ?? k, format: (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(k.replace("DDTVAULT.", "")) ?? k) };
A.setAutoData(DATA);

const src = { id: "src", center: { x: 0, y: 0 }, x: 0, y: 0, actor: {}, document: { id: "src" } };
const dmg = (...types) => ({ parts: types.map((t) => ({ types: new Set([t]) })) });
const feat = (name) => ({ type: "feat", name, uuid: `Actor.x.Item.${name}`, flags: {}, isOwner: true, system: { identifier: "" } });
const attack = (item, types, range = "melee", o = {}) => ({ id: "a1", name: "", type: "attack", item, attack: { type: { value: range } }, damage: dmg(...types), target: {}, actor: { getActiveTokens: () => [src] }, ...o });
const save = (item, types, target = {}) => ({ id: "a1", name: "", type: "save", item, damage: dmg(...types), target, actor: { getActiveTokens: () => [src] } });
const R = (item, activity, opts) => A.resolveRecipe(item, activity, DATA, opts);

test("the table: every damage type has all four deliveries, and every key is a published (live) family", () => {
  const live = new Set(LIVE.families.map((x) => `${x.family}.${x.colour}`));
  const types = ["fire", "cold", "necrotic", "radiant", "force", "poison", "acid", "psychic", "thunder", "lightning", "slashing", "piercing", "bludgeoning"];
  assert.deepEqual(Object.keys(A.FALLBACK_FX).sort(), [...types].sort());
  for (const t of types) {
    assert.deepEqual(Object.keys(A.FALLBACK_FX[t]).sort(), ["area", "melee", "ranged", "target"], t);
    for (const [d, recipe] of Object.entries(A.FALLBACK_FX[t])) {
      assert.ok(recipe.impact, `${t} ${d}: an impact`);
      for (const k of Object.values(recipe).flat()) assert.ok(live.has(k), `${t} ${d}: ${k} is live`);
    }
  }
  for (const t of types) assert.ok(DATA.damage[t], `${t} is a damage type of the table`);
});

test("mapping: a feature attack with no pattern takes its damage type's bolt (ranged) or hit (melee)", () => {
  const flame = feat("Holy Lance");
  const r = R(flame, attack(flame, ["radiant"], "ranged"));
  assert.equal(r.source, "fallback");
  assert.deepEqual(r.fallback, { damage: "radiant", delivery: "ranged" });
  assert.deepEqual([r.flag.cast, r.flag.travel, r.flag.impact], [["disk.gold"], ["bolt.gold"], ["impact.gold"]]);
  assert.ok([...(r.flag.sound ?? []), ...(r.flag.travelSound ?? [])].includes("sound.bolt-gold"), "a sound from its own keys");
  const touch = feat("Grave Chill");
  assert.deepEqual(R(touch, attack(touch, ["necrotic"])).flag.impact, ["impact.grave"]);
  assert.deepEqual(R(touch, attack(touch, ["necrotic"])).fallback.delivery, "melee");
  // The SRD Mage's Arcane Burst (named Arcane Spark here; batch 3 gives Arcane Burst its own bolt): no attack type ("melee or ranged"), 120 ft on the item, force from the base damage.
  const burst = { ...feat("Arcane Spark"), system: { identifier: "", range: { value: 120, reach: 5, units: "ft" }, damage: { base: { types: new Set(["force"]) } } } };
  assert.deepEqual(R(burst, attack(burst, [], "")).flag.travel, ["bolt.violet"]);
  const near = { ...burst, system: { ...burst.system, range: { value: 5, reach: 5 } } };
  assert.equal(R(near, attack(near, [], "")).fallback.delivery, "melee", "no further than its reach: melee");
  const shock = feat("Static Jolt");
  assert.deepEqual(R(shock, attack(shock, ["lightning"], "ranged")).flag.travel, ["lightning.storm", "lightning.azure"]);
  // A physical one swings the weapon family of its damage type.
  const spike = feat("Spiked Shell");
  assert.deepEqual(R(spike, attack(spike, ["piercing"])).flag.travel, ["thrust.steel"]);
  assert.deepEqual(R(spike, attack(spike, ["bludgeoning"], "ranged")).flag.travel, ["stone.steel"]);
  // Thrown counts as ranged.
  assert.equal(R(spike, attack(spike, ["slashing"]), { thrown: true }).fallback.delivery, "ranged");
});

test("mapping: a magic damage type wins over the physical one, the item's base damage counts for an attack", () => {
  const claw = feat("Searing Grip");
  assert.equal(R(claw, attack(claw, ["slashing", "fire"])).fallback.damage, "fire");
  const blade = { ...feat("Shadow Blade"), system: { identifier: "", damage: { base: { types: new Set(["psychic"]) } } } };
  assert.equal(R(blade, attack(blade, [])).fallback.damage, "psychic");
  assert.deepEqual(R(blade, attack(blade, [])).flag.impact, ["impact.rose"]);
});

test("mapping: a save on one creature plays on it, on several (or a space) as a burst; an area with a template keeps its shape", () => {
  const glare = feat("Baleful Look");
  const one = R(glare, save(glare, ["necrotic"]));
  assert.deepEqual([one.source, one.fallback.delivery, one.flag.impact], ["fallback", "target", ["impact.grave"]]);
  const roar = feat("Thunder Roar");
  const many = R(roar, save(roar, ["thunder"], { affects: { type: "creature", count: 3 } }));
  assert.deepEqual([many.fallback.delivery, many.flag.impact], ["area", ["pulse.azure", "burst.azure"]]);
  assert.equal(R(roar, save(roar, ["acid"], { affects: { type: "space" } })).flag.impact[0], "burst.verdant");
  const blast = feat("Fire Blast");
  assert.equal(R(blast, save(blast, ["fire"], { template: { type: "radius" } })).source, "shape", "a template is an area shape, as before");
});

test("no fallback: no damage, a heal or utility, or no damage type the table knows", () => {
  const visage = feat("Stern Visage");
  assert.equal(R(visage, save(visage, [])), null);
  assert.equal(R(visage, { ...save(visage, ["fire"]), type: "utility" }), null);
  assert.equal(R(visage, { ...save(visage, ["fire"]), type: "damage" }), null, "a damage rider (Sneak Attack) stays with its attack");
  assert.equal(R(visage, save(visage, ["healing"])), null);
  assert.equal(A.fallbackOf(visage, null), null);
});

test("precedence: a specific match always beats the fallback", () => {
  const bite = feat("Bite");
  assert.equal(R(bite, attack(bite, ["piercing", "poison"])).source, "natural");
  const drain = feat("Life Drain");
  assert.equal(R(drain, attack(drain, ["necrotic"])).source, "feature");
  const sword = { ...feat("Longsword"), type: "weapon", system: { identifier: "", type: { baseItem: "longsword" } } };
  assert.equal(R(sword, attack(sword, ["slashing", "radiant"])).source, "weapon");
  const spell = { type: "spell", name: "Unknown Bolt", flags: {}, system: { identifier: "unknown-bolt", school: "evo" } };
  assert.equal(R(spell, attack(spell, ["fire"], "ranged")).source, "shape", "an unlisted spell keeps its generic shape");
});

test("precedence: the item's own flag wins in coverage; Automated Animations wins over a fallback in either mode, not over a real match", () => {
  const AA = (labels) => ({ active: true, AA: { AutorecManager: { getAutorecEntries: () => ({ version: 5, melee: labels.map((label) => ({ label })) }) } } });
  const env = (o = {}) => ({ mode: "ours", data: DATA, user: { id: "gm" }, known: new Set(["bolt.gold"]), has: () => false, aa: { active: false }, ...o });
  const flame = feat("Holy Lance");
  const a = attack(flame, ["radiant"], "ranged");
  assert.deepEqual([C.classify(flame, a, env()).state, C.classify(flame, a, env()).source], ["auto", "fallback"]);
  assert.deepEqual(C.classify(flame, a, env()).fallback, { damage: "radiant", delivery: "ranged" });
  assert.equal(C.classify(flame, a, env({ aa: AA(["Holy Lance"]) })).state, "aa", "ours: AA's own match beats the general one");
  assert.equal(C.classify(flame, a, env({ mode: "fill", aa: AA(["Holy Lance"]) })).state, "aa");
  const own = { ...flame, flags: { "ddt-vault": { fx: { "*": { impact: "burst.ember" } } } } };
  assert.equal(C.classify(own, a, env()).state, "own");
  const bite = feat("Bite");
  assert.equal(C.classify(bite, attack(bite, ["piercing"]), env({ aa: AA(["Bite"]) })).state, "auto", "ours: a real match still stops AA");
});

test("play: onAAStart never stops Automated Animations for a fallback, but does for a real match", () => {
  const flame = feat("Holy Lance");
  const cd = { item: flame, activity: attack(flame, ["radiant"], "ranged") };
  A.onAAStart(cd, f.sequencer.Sequencer ?? globalThis.Sequencer);
  assert.ok(!cd.stopWorkflow);
  const bite = feat("Bite");
  const cd2 = { item: bite, activity: attack(bite, ["piercing"]) };
  A.onAAStart(cd2, f.sequencer.Sequencer ?? globalThis.Sequencer);
  assert.equal(cd2.stopWorkflow, true);
});

test("play: a fallback attack plays its bolt", async () => {
  const flame = feat("Holy Lance");
  f.sequencer.record.calls.length = 0;
  f.game.user.targets = new Set([{ id: "t", center: { x: 300, y: 0 }, x: 300, y: 0, actor: { system: { attributes: { ac: { value: 10 } } } }, document: { id: "t" } }]);
  assert.equal(await A.playAuto(attack(flame, ["radiant"], "ranged"), "attack", { rolls: [{ total: 15, options: {} }] }), true);
  const files = f.sequencer.record.calls.flatMap((r) => r.filter((c) => c[0] === "file").map((c) => c[1]));
  assert.ok(files.some((x) => String(x).includes("bolt.gold")), files.join(" "));
  f.game.user.targets = new Set();
});

test("coverage: general rows are counted, labelled with damage and delivery, and filterable", () => {
  const rows = [
    { kind: "item", state: "auto", source: "fallback", fallback: { damage: "radiant", delivery: "ranged" }, keys: ["disk.gold"], ready: "get", itemName: "Holy Lance", itemType: "feat", activityName: "attack", actorId: "p", actorName: "Priest", uuid: "u1", editable: false, ddb: false },
    { kind: "item", state: "auto", source: "natural", keys: ["bite.steel"], ready: "get", itemName: "Bite", itemType: "feat", activityName: "attack", actorId: "w", actorName: "Wolf", uuid: "u2", editable: false, ddb: false },
    { kind: "item", state: "nothing", keys: [], ready: "none", itemName: "Swallow", itemType: "feat", activityName: "save", actorId: "w", actorName: "Wolf", uuid: "u3", editable: false, ddb: false },
  ];
  assert.deepEqual(C.counts(rows), { own: 0, auto: 2, aa: 0, nothing: 1, general: 1 });
  assert.deepEqual(C.filterRows(rows, { general: true }).map((r) => r.itemName), ["Holy Lance"]);
  const s = { ...C.newCoverage(), rows };
  const html = C.coverageHtml(s, "ours");
  assert.match(html, /General \(by damage type\): 1 of the 2 automatic rows/);
  assert.match(html, /General \(by damage type\)<\/span> <span class="why">radiant, ranged<\/span>/);
  assert.match(html, /natural attack/, "a specific match keeps its own source label");
  assert.equal(C.coverageInput(s, { dataset: { cov: "general" }, checked: true }), "render");
  assert.equal(s.general, true);
  assert.doesNotMatch(C.coverageHtml(s, "ours"), /Bite/);
  assert.doesNotMatch(C.coverageHtml({ ...C.newCoverage(), rows: rows.slice(1) }, "ours"), /of the \d+ automatic rows/, "no line when there are none");
});

test("coverage strings: the general label, its line, and every damage type and delivery", () => {
  assert.equal(get("Coverage.Source.fallback"), "General (by damage type)");
  for (const k of ["GeneralCount", "GeneralHow", "GeneralOnly"]) assert.ok(get(`Coverage.${k}`), k);
  for (const t of Object.keys(A.FALLBACK_FX)) assert.ok(get(`Coverage.Damage.${t}`), t);
  for (const d of ["melee", "ranged", "area", "target"]) assert.ok(get(`Coverage.Delivery.${d}`), d);
});
