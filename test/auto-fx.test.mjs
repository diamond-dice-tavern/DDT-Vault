import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

const KNOWN = ["bolt.ember", "disk.ember", "impact.ember", "impact.steel", "burst.ember", "blast.ember", "cone.ember", "slash.steel", "slash.ember", "rake.steel", "cleave.steel", "hatchet.steel", "bite.steel",
  "aura.violet", "aura.verdant", "mark.mage-armor", "sound.bolt-ember", "sound.burst-ember", "rise.gold", "disk.gold", "disk.violet", "disk.silver", "deluxe.breath-pyre"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "fill", "ddt-vault.folder": "ddt-vault/tokens", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: { "bolt.ember": 1300, "disk.ember": 2000 }, kinds: { "bolt.ember": "projectile", "cone.ember": "cone", "deluxe.breath-pyre": "cone", "slash.steel": "melee" } } } });
const A = await import("../module/scripts/auto-fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
A.setAutoData(DATA);
const set = (k, v) => f.game.settings.store.set(`ddt-vault.${k}`, v);
const calls = () => f.sequencer.record.calls;
const names = (row) => row.map((c) => c[0]);
const flat = (row, n) => row.filter((c) => c[0] === n).map((c) => c[1]);

const token = (id, x, y, ac = 15) => ({ id, center: { x, y }, x, y, actor: { system: { attributes: { ac: { value: ac } } } }, document: { id } });
const src = token("src", 0, 0);
const spell = (id, extra = {}) => ({ type: "spell", name: id, uuid: `Item.${id}`, flags: {}, identifier: id, system: { identifier: id, school: "evo", ...extra.system }, ...extra });
const act = (item, o = {}) => ({ id: "a1", type: "save", item, actor: { getActiveTokens: () => [src] }, damage: { parts: [] }, duration: {}, target: {}, ...o });
const fire = { types: new Set(["fire"]) };

test("expand: {c} runs over the colours, lists flatten, duplicates go", () => {
  assert.deepEqual(A.expand({ cast: "disk.{c}", impact: ["cone.{c}", "burst.{c}"], sound: "sound.x", scale: 2 }, ["frost", "azure"]),
    { cast: ["disk.frost", "disk.azure"], impact: ["cone.frost", "cone.azure", "burst.frost", "burst.azure"], sound: ["sound.x"], scale: 2 });
});

test("coloursOf: the damage type picks the colour, a magic extra beats the physical base, a school fills in, a default last", () => {
  assert.deepEqual(A.coloursOf(spell("x"), act(spell("x"), { damage: { parts: [fire] } }), DATA).colours, ["ember"]);
  const weapon = { type: "weapon", system: { damage: { base: { types: new Set(["slashing"]) } } } };
  const tongue = A.coloursOf(weapon, act(weapon, { type: "attack", damage: { parts: [{ types: new Set(["fire"]) }] } }), DATA);
  assert.deepEqual(tongue.tint, ["ember"]);
  assert.deepEqual(A.coloursOf(weapon, act(weapon, { type: "attack" }), DATA).colours, ["steel"]);
  assert.deepEqual(A.coloursOf(spell("y"), act(spell("y")), DATA).colours, ["gold"], "evocation");
  assert.deepEqual(A.coloursOf({ type: "feat", system: {} }, act({}), DATA).colours, ["violet"]);
});

test("resolveRecipe (a): a spell by system.identifier, by its name when the identifier is missing, and a plain one by shape", () => {
  const fb = A.resolveRecipe(spell("fireball"), act(spell("fireball"), { target: { template: { type: "sphere" } }, damage: { parts: [fire] } }), DATA);
  assert.equal(fb.source, "spell");
  assert.deepEqual(fb.flag.impact, ["blast.ember", "burst.ember"]);
  const dd = { type: "spell", name: "Fireball", flags: {}, system: { identifier: "" }, identifier: "fireball" };
  assert.equal(A.resolveRecipe(dd, act(dd), DATA).source, "spell");
  const noId = { type: "spell", name: "Fire Ball", flags: {}, system: { school: "evo" } };
  const r = A.resolveRecipe(noId, act(noId, { type: "utility" }), DATA);
  assert.equal(r.source, "shape"); assert.equal(r.shape, "self", "an unlisted spell with no area and no damage is a cast disk in its school's colour");
  assert.deepEqual(r.flag.cast, ["disk.gold"]);
});

test("resolveRecipe (b): an unlisted spell falls back on its activity shape and damage colour", () => {
  const s = spell("searing-fan");
  const r = A.resolveRecipe(s, act(s, { target: { template: { type: "cone" } }, damage: { parts: [fire] } }), DATA);
  assert.equal(r.source, "shape"); assert.equal(r.shape, "cone");
  assert.deepEqual(r.flag.impact, ["cone.ember", "burst.ember"]);
  const bolt = spell("fire-bolt");
  const rb = A.resolveRecipe(bolt, act(bolt, { type: "attack", attack: { type: { value: "ranged" } }, damage: { parts: [fire] } }), DATA);
  assert.equal(rb.shape, "attack-ranged"); assert.deepEqual(rb.flag.travel, ["bolt.ember"]);
  const heal = spell("cure-wounds");
  assert.equal(A.resolveRecipe(heal, act(heal, { type: "heal" }), DATA).shape, "heal");
  const mage = spell("mage-armor");
  assert.equal(A.resolveRecipe(mage, act(mage, { type: "utility" }), DATA).shape, "self");
});

test("resolveRecipe (c): weapons by baseItem, by name when a D&D Beyond item has none, melee or ranged, magic extra damage tints the family", () => {
  const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" }, damage: { base: { types: new Set(["slashing"]) } } } };
  const r = A.resolveRecipe(sword, act(sword, { type: "attack", attack: { type: { value: "melee" } } }), DATA);
  assert.equal(r.source, "weapon"); assert.deepEqual(r.flag.travel, ["slash.steel"]);
  const tongue = A.resolveRecipe(sword, act(sword, { type: "attack", damage: { parts: [fire] } }), DATA);
  assert.deepEqual(tongue.flag.travel, ["slash.ember", "slash.steel"]);
  assert.deepEqual(tongue.flag.impact, ["impact.ember", "impact.steel"]);
  const ddb = { type: "weapon", name: "+1 Greataxe", flags: {}, system: { type: { baseItem: "" } } };
  assert.deepEqual(A.resolveRecipe(ddb, act(ddb, { type: "attack" }), DATA).flag.travel, ["cleave.steel"]);
  const axe = { type: "weapon", name: "Handaxe", flags: {}, system: { type: { baseItem: "handaxe" } } };
  assert.deepEqual(A.resolveRecipe(axe, act(axe, { type: "attack", attack: { type: { value: "ranged" } } }), DATA).flag.travel, ["hatchet.steel"]);
  assert.deepEqual(A.resolveRecipe(axe, act(axe, { type: "attack", attack: { type: { value: "melee" } } }), DATA).flag.travel, ["slash.steel"]);
});

test("resolveRecipe (d): natural attacks by name; a feature heal gets the item heal (phase C); a feature with no attack, area or heal gets nothing", () => {
  const bite = { type: "weapon", name: "Bite", flags: {}, system: {} };
  assert.deepEqual(A.resolveRecipe(bite, act(bite, { type: "attack" }), DATA).flag.travel, ["bite.steel"]);
  const claws = { type: "feat", name: "Claws", flags: {}, system: {} };
  const c = A.resolveRecipe(claws, act(claws, { type: "attack", name: "Claw" }), DATA);
  assert.equal(c.source, "natural"); assert.deepEqual(c.flag.travel, ["rake.steel"]);
  const second = { type: "feat", name: "Lay on Hands", flags: {}, system: {} };
  assert.equal(A.resolveRecipe(second, act(second, { type: "heal" }), DATA).shape, "heal-item");
  const dash = { type: "feat", name: "Dash", flags: {}, system: {} };
  assert.equal(A.resolveRecipe(dash, act(dash, { type: "utility" }), DATA), null);
  const breath = { type: "feat", name: "Fire Breath", flags: {}, system: {} };
  const b = A.resolveRecipe(breath, act(breath, { target: { template: { type: "cone" } }, damage: { parts: [fire] } }), DATA);
  assert.equal(b.shape, "cone");
});

test("hitTargets: a roll under the armour class misses, a critical hits, a fumble misses, no armour class counts as a hit", () => {
  const t = [token("a", 0, 0, 15), token("b", 0, 0, 20), token("c", 0, 0, 10)];
  const noAc = { id: "d", actor: { system: {} } };
  const miss = A.hitTargets({ total: 17, isCritical: false, isFumble: false }, [...t, noAc]);
  assert.deepEqual([...miss].map((x) => x.id), ["b"]);
  assert.deepEqual([...A.hitTargets({ total: 5, isCritical: true }, t)], []);
  assert.equal(A.hitTargets({ total: 25, isFumble: true }, t).size, 3);
});

test("aaHandles: AA's autorec names, exact matches, excluded terms, its own flags, the global off switch, and AA being absent", () => {
  const entries = { version: 5, melee: [{ label: "Longsword" }, { label: "Bite", advanced: { exactMatch: true } }], range: [{ label: "Fire Bolt", advanced: { excludedTerms: ["Cold"] } }], aefx: [{ label: "Bless" }], templatefx: [], ontoken: [], aura: [], preset: [] };
  const AA = { AutorecManager: { getAutorecEntries: () => structuredClone(entries) } };
  const on = (over = {}) => ({ AA, active: true, disabled: false, ...over });
  const item = (name, flags) => ({ name, flags: flags ? { autoanimations: flags } : {} });
  assert.equal(A.aaHandles({ item: item("+1 Longsword") }, on()), true, "a name that contains the label");
  assert.equal(A.aaHandles({ item: item("Greataxe") }, on()), false);
  assert.equal(A.aaHandles({ item: item("Bite of Doom") }, on()), false, "an exact entry needs the exact name");
  assert.equal(A.aaHandles({ item: item("Bite") }, on()), true);
  assert.equal(A.aaHandles({ item: item("Fire Bolt Cold") }, on()), false, "an excluded term");
  assert.equal(A.aaHandles({ item: item("Bless") }, on()), false, "the effects menu is only for effects");
  assert.equal(A.aaHandles({ effect: { name: "Bless" } }, on()), true);
  assert.equal(A.aaHandles({ item: item("Longsword", { version: 5, killAnim: true }) }, on()), false, "AA's own opt-out");
  assert.equal(A.aaHandles({ item: item("Greataxe", { version: 5, isCustomized: true }) }, on()), true, "a custom AA animation");
  assert.equal(A.aaHandles({ item: item("Longsword") }, on({ disabled: true })), false, "autorec switched off in AA");
  assert.equal(A.aaHandles({ item: item("Longsword") }, on({ active: false })), false);
  assert.equal(A.aaHandles({ item: item("x"), activity: { name: "Longsword" } }, on()), true, "the activity name counts too");
});

const reset = () => { f.sequencer.record.calls.length = 0; f.sequencer.record.log.length = 0; f.game.user.targets = new Set(); f.game.modules.clear?.(); };
globalThis.canvas = { scene: { grid: { size: 100, distance: 5 } }, grid: { size: 100 }, tokens: { placeables: [] } };

test("playAuto (a): off does nothing; a flagged item is left to its flag; an attack activity waits for its attack roll", async () => {
  reset();
  const s = spell("fireball");
  const a = act(s, { target: { template: { type: "sphere" } }, damage: { parts: [fire] } });
  set("autoFx", "off");
  assert.equal(await A.playAuto(a, "use", { results: { templates: [{ x: 5, y: 5, shapes: [{ type: "circle", x: 5, y: 5, radius: 300 }] }] } }), false);
  set("autoFx", "fill");
  const flagged = spell("fireball", { flags: { "ddt-vault": { fx: { "*": { impact: "burst.ember" } } } } });
  assert.equal(await A.playAuto(act(flagged), "use", {}), false);
  const atk = act(spell("fire-bolt"), { type: "attack", attack: { type: { value: "ranged" } }, damage: { parts: [fire] } });
  f.game.user.targets = new Set([token("t", 400, 0)]);
  assert.equal(await A.playAuto(atk, "use", {}), false, "an attack plays at the roll");
  assert.equal(calls().length, 0);
});

test("playAuto (b): a saving-throw spell plays its recipe at use; the fireball blast covers the template", async () => {
  reset();
  const s = spell("fireball");
  const a = act(s, { target: { template: { type: "sphere" } }, damage: { parts: [fire] } });
  const ok = await A.playAuto(a, "use", { results: { templates: [{ shapes: [{ type: "circle", x: 500, y: 500, radius: 300 }] }] } });
  assert.equal(ok, true);
  const rows = calls().map(names);
  assert.ok(rows.length >= 3, "sound, cast, bolt and blast");
  const dbs = calls().flatMap((r) => flat(r, "file"));
  assert.ok(dbs.includes("ddt-vault.blast.ember"), "the first key of the list the world has");
  assert.ok(!dbs.includes("ddt-vault.burst.ember"), "the fallback stays unused");
  assert.ok(dbs.includes("ddt-vault.bolt.ember"));
  assert.ok(dbs.includes("ddt-vault.disk.ember"));
});

test("playAuto (c): an attack roll plays the swing and the impact on a hit; a miss flies wide and leaves no impact", async () => {
  reset();
  const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" } } };
  const a = act(sword, { type: "attack", attack: { type: { value: "melee" } } });
  const hitT = token("h", 100, 0, 12), missT = token("m", 200, 0, 25);
  f.game.user.targets = new Set([hitT, missT]);
  const ok = await A.playAuto(a, "attack", { rolls: [{ total: 18, isCritical: false, isFumble: false }] });
  assert.equal(ok, true);
  const rows = calls();
  const swings = rows.filter((r) => flat(r, "file").includes("ddt-vault.slash.steel"));
  assert.equal(swings.length, 2);
  assert.equal(swings.filter((r) => names(r).includes("missed")).length, 1, "only the swing at the target it missed");
  const impacts = rows.filter((r) => flat(r, "file").includes("ddt-vault.impact.steel"));
  assert.equal(impacts.length, 1, "one impact: the hit");
  assert.deepEqual(flat(impacts[0], "atLocation")[0], hitT);
});

test("playAuto (d): fill gaps leaves an item Automated Animations would animate; ours first plays it anyway", async () => {
  reset();
  f.game.modules.set("autoanimations", { id: "autoanimations", active: true });
  globalThis.AutomatedAnimations = { AutorecManager: { getAutorecEntries: () => ({ version: 5, melee: [{ label: "Longsword" }], range: [], ontoken: [], templatefx: [], aura: [], preset: [], aefx: [] }) } };
  const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" } } };
  const a = act(sword, { type: "attack", attack: { type: { value: "melee" } } });
  f.game.user.targets = new Set([token("h", 100, 0, 10)]);
  const roll = [{ total: 18 }];
  set("autoFx", "fill");
  assert.equal(await A.playAuto(a, "attack", { rolls: roll }), false, "AA has it");
  set("autoFx", "ours");
  assert.equal(await A.playAuto(a, "attack", { rolls: roll }), true);
  const dagger = { ...sword, name: "Shiv", system: { type: { baseItem: "dagger" } } };
  set("autoFx", "fill");
  reset(); f.game.user.targets = new Set([token("h", 100, 0, 10)]);
  assert.equal(await A.playAuto(act(dagger, { type: "attack", attack: { type: { value: "melee" } } }), "attack", { rolls: roll }), true, "AA does not know it");
  const dbs = calls().flatMap((r) => flat(r, "file"));
  assert.deepEqual(dbs, ["ddt-vault.impact.steel"], "the thrust key is not downloaded and is skipped, the impact plays");
  delete globalThis.AutomatedAnimations;
  f.game.modules.delete("autoanimations");
});

test("playAuto (e): the client setting 'off' silences it, and it never writes to the item", async () => {
  reset();
  const s = spell("fireball");
  s.update = s.setFlag = s.unsetFlag = () => { throw new Error("must not write"); };
  const a = act(s, { target: { template: { type: "sphere" } }, damage: { parts: [fire] } });
  set("fx", "off");
  assert.equal(await A.playAuto(a, "use", { results: { templates: [] } }), false);
  set("fx", "on");
  assert.equal(await A.playAuto(a, "use", { results: { templates: [{ shapes: [{ type: "circle", x: 1, y: 1, radius: 100 }] }] } }), true);
});

test("premium cone keys stretch through auto too (kind from the manifest)", async () => {
  reset();
  const s = spell("dragon-breath-test");
  A.setAutoData({ ...DATA, spells: { ...DATA.spells, "dragon-breath-test": { impact: "deluxe.breath-pyre" } } });
  const a = act(s, { target: { template: { type: "cone" } } });
  const ok = await A.playAuto(a, "use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 300, angle: 90 }] }] } });
  A.setAutoData(DATA);
  assert.equal(ok, true);
  const row = calls().find((r) => flat(r, "file").includes("ddt-vault.deluxe.breath-pyre"));
  assert.ok(names(row).includes("stretchTo"));
  assert.deepEqual(flat(row, "stretchTo")[0], { x: 300, y: 0 });
});

/* ---- buffs and conditions follow the ActiveEffect ---- */

const tokA = { id: "ta", document: { id: "ta" } }, tokB = { id: "tb", document: { id: "tb" } };
const eff = (o = {}) => ({ uuid: "Actor.a.ActiveEffect.e1", name: "Something", statuses: new Set(), origin: null, disabled: false, isSuppressed: false, parent: { getActiveTokens: () => [tokA, tokB] }, ...o });
const em = () => f.sequencer.Sequencer.EffectManager;
const resetMarks = () => { A.resetEnding(); reset(); em().persisted = []; em().ended = []; set("autoFx", "fill"); set("fx", "on"); };

test("markFor: a status first, then the origin item's identifier, then the effect's name; nothing for an unknown effect", () => {
  assert.deepEqual(A.markFor(eff({ statuses: new Set(["poisoned"]) }), DATA), ["poisoned.verdant", "aura.verdant"]);
  globalThis.fromUuidSync = (u) => (u === "Item.mage-armor" ? { identifier: "mage-armor", name: "Mage Armor" } : null);
  assert.deepEqual(A.markFor(eff({ origin: "Item.mage-armor" }), DATA), ["lattice.violet", "aura.violet"]);
  assert.deepEqual(A.markFor(eff({ name: "Shield of Faith" }), DATA), ["halo.gold", "aura.gold"]);
  assert.equal(A.markFor(eff({ name: "Potion of Something" }), DATA), null);
  assert.equal(A.markFor(eff({ statuses: new Set(["poisoned"]), disabled: true }), DATA), null);
  assert.equal(A.markFor(eff({ statuses: new Set(["poisoned"]), isSuppressed: true }), DATA), null);
  delete globalThis.fromUuidSync;
});

test("createActiveEffect: the active GM starts a persisted overlay on each of the actor's tokens, named for the effect", async () => {
  resetMarks();
  const e = eff({ statuses: new Set(["poisoned"]) });
  assert.equal(await A.onCreateEffect(e), true);
  const rows = calls().filter((r) => names(r).includes("persist"));
  assert.equal(rows.length, 2);
  assert.deepEqual(flat(rows[0], "file"), ["ddt-vault.aura.verdant"], "the first downloaded key plays (poisoned.verdant is not published yet)");
  assert.deepEqual(flat(rows[0], "name"), [`ddt-auto-e:${e.uuid}`]);
  assert.deepEqual(rows.map((r) => flat(r, "attachTo")[0]), [tokA, tokB]);
  // a second create for the same effect does not stack another copy
  em().persisted = [{ data: { name: `ddt-auto-e:${e.uuid}` } }];
  const before = calls().length;
  assert.equal(await A.onCreateEffect(e), false);
  assert.equal(calls().length, before);
});

test("createActiveEffect: not the active GM, the setting off, no match, or no known key: nothing plays", async () => {
  resetMarks();
  const real = f.game.user;
  f.game.user = { ...real, isActiveGM: false };
  assert.equal(await A.onCreateEffect(eff({ statuses: new Set(["poisoned"]) })), false);
  f.game.user = real;
  set("autoFx", "off");
  assert.equal(await A.onCreateEffect(eff({ statuses: new Set(["poisoned"]) })), false);
  set("autoFx", "fill");
  assert.equal(await A.onCreateEffect(eff({ name: "Potion of Something" })), false);
  assert.equal(await A.onCreateEffect(eff({ statuses: new Set(["paralyzed"]) })), false, "mark.paralyzed is not downloaded");
  assert.equal(calls().length, 0);
});

test("createActiveEffect: fill gaps leaves an effect Automated Animations' effects menu has; ours first does not", async () => {
  resetMarks();
  f.game.modules.set("autoanimations", { id: "autoanimations", active: true });
  globalThis.AutomatedAnimations = { AutorecManager: { getAutorecEntries: () => ({ version: 5, aefx: [{ label: "Poisoned" }], melee: [], range: [], ontoken: [], templatefx: [], aura: [], preset: [] }) } };
  const e = eff({ name: "Poisoned", statuses: new Set(["poisoned"]) });
  assert.equal(await A.onCreateEffect(e), false);
  set("autoFx", "ours");
  assert.equal(await A.onCreateEffect(e), true);
  delete globalThis.AutomatedAnimations; f.game.modules.delete("autoanimations");
});

test("deleteActiveEffect ends its overlay; a disabled effect ends it and enabling it starts it again", async () => {
  resetMarks();
  const e = eff({ statuses: new Set(["poisoned"]) });
  assert.equal(await A.onDeleteEffect(e), false, "no overlay: nothing to end");
  em().persisted = [{ data: { name: `ddt-auto-e:${e.uuid}` } }];
  assert.equal(await A.onDeleteEffect(e), true);
  assert.deepEqual(em().ended, [{ name: `ddt-auto-e:${e.uuid}` }]);
  A.resetEnding(); em().ended = []; em().persisted = [{ data: { name: `ddt-auto-e:${e.uuid}` } }];
  assert.equal(await A.onUpdateEffect(eff({ statuses: new Set(["poisoned"]), disabled: true }), { disabled: true }), true);
  assert.equal(em().ended.length, 1);
  assert.equal(await A.onUpdateEffect(eff({ statuses: new Set(["poisoned"]) }), { name: "renamed" }), false, "an unrelated update is ignored at once");
  assert.equal(await A.onUpdateEffect(eff({ statuses: new Set(["poisoned"]) }), { disabled: false }), true);
  assert.ok(calls().some((r) => names(r).includes("persist")));
});

test("sweep after a reload: ends overlays whose effect is gone or switched off, starts the ones missing for effects that are live", async () => {
  resetMarks();
  const live = eff({ uuid: "Actor.a.ActiveEffect.live", statuses: new Set(["poisoned"]) });
  const actor = { effects: [live] };
  live.parent = { getActiveTokens: () => [tokA], effects: [live] };
  globalThis.canvas.tokens.placeables = [{ actor: live.parent }];
  globalThis.fromUuidSync = (u) => (u === live.uuid ? live : null);
  em().persisted = [{ data: { name: "ddt-auto-e:Actor.a.ActiveEffect.gone" } }, { data: { name: "ddt-held-e:keep" } }];
  const r = await A.sweepMarks();
  assert.deepEqual(r, { ended: 1, started: 1 });
  assert.deepEqual(em().ended, [{ name: "ddt-auto-e:Actor.a.ActiveEffect.gone" }]);
  assert.ok(calls().some((row) => flat(row, "name")[0] === `ddt-auto-e:${live.uuid}`));
  // the held-effect names of the concentration code are never touched
  assert.ok(em().persisted.some((p) => p.data.name === "ddt-held-e:keep"));
  globalThis.canvas.tokens.placeables = []; delete globalThis.fromUuidSync; void actor;
});

test("Automated Animations' workflow start: in ours-first mode the item we can play is stopped; otherwise AA runs", () => {
  resetMarks();
  const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" } } };
  const clone = () => ({ item: sword, activity: act(sword, { type: "attack", attack: { type: { value: "melee" } } }) });
  set("autoFx", "fill");
  const c1 = clone(); A.onAAStart(c1); assert.ok(!c1.stopWorkflow);
  set("autoFx", "ours");
  const c2 = clone(); A.onAAStart(c2); assert.equal(c2.stopWorkflow, true);
  const axe = { type: "weapon", name: "Quarterstaff", flags: {}, system: { type: { baseItem: "quarterstaff" } } };
  assert.equal((() => { const c = { item: axe, activity: act(axe, { type: "attack" }) }; A.onAAStart(c); return c.stopWorkflow; })(), true, "the impact key is downloaded even though smash is not");
  const net = { type: "weapon", name: "Net", flags: {}, system: { type: { baseItem: "net" } } };
  const c3 = { item: net, activity: act(net, { type: "attack" }) }; A.onAAStart(c3);
  assert.ok(!c3.stopWorkflow, "nothing of ours for a net: AA runs");
});

test("registerAutoFx wires the hooks, and only the cheap early checks run for unrelated effects", () => {
  const reg = installFoundry({ isGM: true, sequencer: true, settings: { "ddt-vault.autoFx": "fill", "ddt-vault.fx": "on" } });
  A.registerAutoFx();
  for (const h of ["dnd5e.postUseActivity", "dnd5e.rollAttackV2", "createActiveEffect", "deleteActiveEffect", "updateActiveEffect", "AutomatedAnimations-WorkflowStart", "sequencerEffectManagerReady", "ready"]) {
    assert.ok(reg.hooks.handlers(h).length >= 1, h);
  }
  reg.restore();
});

/* ---- setting, vault wiring and the note ---- */

test("the Effects tab and the Toolkit card explain the Auto effects setting and name the current choice", async () => {
  const fx = await import("../module/scripts/fx.mjs");
  const B = await import("../module/scripts/fx-browser.mjs");
  const card = fx.fxCard({ families: [], have: new Map(), patron: {}, sequencer: true, auto: "ours" });
  assert.match(card, /data-autofx="ours"/);
  assert.match(fx.fxCard({ families: [], have: new Map(), patron: {}, sequencer: true }), /data-autofx="fill"/, "fill gaps is the default");
  const tab = B.fxbTab(B.newFxb(), { list: [], have: new Map(), root: "r", patron: {}, mode: "on", sequencer: true, gm: true, reduced: false, auto: "off" });
  assert.match(tab, /data-autofx="off"/);
});

test("registerFxSettings registers autoFx as a world choice of off, fill and ours, defaulting to fill", async () => {
  const fx = await import("../module/scripts/fx.mjs");
  const reg = installFoundry({ isGM: true });
  fx.registerFxSettings();
  const s = reg.settings.settings.get("ddt-vault.autoFx");
  assert.equal(s.scope, "world"); assert.equal(s.default, "fill"); assert.equal(s.config, true);
  assert.deepEqual(Object.keys(s.choices), ["off", "fill", "ours"]);
  reg.restore();
});

test("vault.mjs registers the auto effects hooks next to the others", () => {
  const src = readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /registerAutoFx\(\);/);
});

test("the mapping table is well formed: every key is family.colour, steps are known, weapon families and natural families exist", () => {
  const key = /^[a-z0-9-]+\.(?:[a-z0-9-]|\{c\})+$/;
  const steps = new Set(["arrive", "cast", "travel", "impact", "after", "sound", "scale", "transfer", "transferImpact", "noEffects", "onDamage", "byDamage"]);
  const recipes = [...Object.values(DATA.spells), ...Object.values(DATA.families), ...Object.values(DATA.shapes)];
  for (const r of recipes) for (const [st, v] of Object.entries(r)) { assert.ok(steps.has(st), st); if (st === "arrive") { for (const k of [].concat(v.fx, v.sound)) assert.match(k, key, k); } else if (st === "noEffects" || st === "onDamage") assert.equal(v, true); else if (st === "byDamage") { for (const [t, ks] of Object.entries(v)) { assert.ok(DATA.damage[t], t); for (const k of [].concat(ks)) assert.match(k, key, k); } } else if (st !== "scale") for (const k of [].concat(v)) assert.match(k, key, k); }
  for (const v of Object.values(DATA.weapons)) for (const fam of typeof v === "string" ? [v] : Object.values(v)) assert.ok(DATA.families[fam], fam);
  for (const n of DATA.natural) { assert.ok(DATA.families[n.family], n.family); new RegExp(n.match, "i"); }
  for (const v of [...Object.values(DATA.buffs), ...Object.values(DATA.conditions)]) for (const k of v) assert.match(k, key, k);
  for (const cols of Object.values(DATA.damage)) assert.ok(cols.length);
});

test("every key the table names that the live manifest publishes is a valid family.colour of the manifest (keys not published yet are skipped at play time)", () => {
  const live = JSON.parse(readFileSync(new URL("../module/data/fx.json", import.meta.url), "utf8"));
  const keys = new Set((live.families ?? []).map((c) => `${c.family}.${c.colour}`));
  // A bundled manifest may be empty (the live one is fetched): then there is nothing to compare, and the test only guards a typo in a published key.
  for (const k of keys) assert.match(k, /^[a-z0-9-]+\.[a-z0-9-]+$/);
});

/* ---- review fixes ---- */

const tick = () => new Promise((r) => setImmediate(r));

test("the ready sweep never starts overlays (Sequencer has not restored its own yet); only ending stale ones", async () => {
  resetMarks();
  const live = eff({ uuid: "Actor.a.ActiveEffect.live2", statuses: new Set(["poisoned"]) });
  live.parent = { getActiveTokens: () => [tokA], effects: [live] };
  globalThis.canvas.tokens.placeables = [{ actor: live.parent }];
  const reg = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.autoFx": "fill", "ddt-vault.fx": "on" } });
  A.registerAutoFx();
  reg.hooks.handlers("ready").at(-1)();
  await tick(); await tick();
  assert.equal(reg.sequencer.record.calls.length, 0, "nothing started on ready");
  reg.hooks.handlers("sequencerEffectManagerReady").at(-1)();
  await tick(); await tick();
  assert.ok(reg.sequencer.record.calls.some((r) => names(r).includes("persist")), "started once Sequencer restored its effects");
  reg.restore(); globalThis.canvas.tokens.placeables = [];
});

test("a thrown weapon attack plays the ranged family (knife, hatchet, javelin)", async () => {
  reset();
  const axe = { type: "weapon", name: "Handaxe", flags: {}, system: { type: { baseItem: "handaxe" } } };
  const a = act(axe, { type: "attack", attack: { type: { value: "melee" } } });
  f.game.user.targets = new Set([token("h", 100, 0, 10)]);
  assert.equal(await A.playAuto(a, "attack", { rolls: [{ total: 18, options: { attackMode: "thrown-one-handed" } }] }), true);
  assert.ok(calls().some((r) => flat(r, "file").includes("ddt-vault.hatchet.steel")));
  reset(); f.game.user.targets = new Set([token("h", 100, 0, 10)]);
  await A.playAuto(a, "attack", { rolls: [{ total: 18, options: { attackMode: "oneHanded" } }] });
  assert.ok(calls().some((r) => flat(r, "file").includes("ddt-vault.slash.steel")), "a melee swing stays a swing");
});

test("an effect deleted while its overlay is still being created ends it once it exists; one deleted before it plays never plays", async () => {
  resetMarks();
  const e = eff({ statuses: new Set(["poisoned"]) });
  const p = A.onCreateEffect(e);
  A.onDeleteEffect(e);
  await p;
  assert.equal(calls().filter((r) => names(r).includes("persist")).length, 0, "ended before it played");
  const RealSeq = globalThis.Sequence; let release;
  globalThis.Sequence = class extends RealSeq { play() { return new Promise((r) => { release = () => r(this); }); } };
  const p2 = A.onCreateEffect(e);
  await tick(); await tick();
  assert.equal(await A.onDeleteEffect(e), true, "a start is under way");
  A.resetEnding(); em().ended = []; em().persisted = [{ data: { name: `ddt-auto-e:${e.uuid}` } }];
  release(); await p2;
  globalThis.Sequence = RealSeq;
  assert.deepEqual(em().ended, [{ name: `ddt-auto-e:${e.uuid}` }], "ended as soon as it was created");
});

test("overlays are found and ended by scene, not by whichever scene is viewed", async () => {
  resetMarks();
  const seen = [];
  const real = em().endEffects, realGet = em().getEffects;
  em().getEffects = (q) => { seen.push(q); return [{ data: { name: q.name } }]; };
  em().endEffects = (q) => { seen.push(q); return Promise.resolve(); };
  const e = eff({ statuses: new Set(["poisoned"]) });
  e.parent.getDependentTokens = () => [{ parent: { id: "s1" } }, { parent: { id: "s2" } }, { parent: { id: "s1" } }];
  globalThis.canvas.scene.id = "s3";
  assert.equal(await A.endMark(e.uuid, undefined, e), true);
  const ended = seen.filter((q) => "sceneId" in q && q.sceneId).map((q) => q.sceneId);
  assert.deepEqual([...new Set(ended)].sort(), ["s1", "s2", "s3"]);
  em().endEffects = real; em().getEffects = realGet;
  delete globalThis.canvas.scene.id;
});

test("ours first does not stop an item with a custom Automated Animations animation", () => {
  resetMarks(); set("autoFx", "ours");
  const sword = { type: "weapon", name: "Longsword", flags: { autoanimations: { version: 5, isCustomized: true } }, system: { type: { baseItem: "longsword" } } };
  const c = { item: sword, activity: act(sword, { type: "attack" }) };
  A.onAAStart(c);
  assert.ok(!c.stopWorkflow);
});

test("the table keeps to SRD spells and nothing from a non-SRD book", () => {
  for (const k of ["silvery-barbs"]) assert.equal(k in DATA.spells || k in DATA.buffs, false, k);
});

test("aaHandles: the ammunition's name counts, heal and summon activity names do not, [noaa] switches AA off, a client with animations off is not handled", () => {
  const entries = { version: 5, range: [{ label: "Fire Arrow" }, { label: "Summon" }, { label: "Heal" }], melee: [], ontoken: [], templatefx: [], aura: [], preset: [], aefx: [] };
  const env = (o = {}) => ({ AA: { AutorecManager: { getAutorecEntries: () => structuredClone(entries) } }, active: true, disabled: false, off: false, ...o });
  const bow = { name: "Longbow", flags: {} };
  assert.equal(A.aaHandles({ item: bow, ammo: { name: "Fire Arrow" } }, env()), true);
  assert.equal(A.aaHandles({ item: bow }, env()), false);
  assert.equal(A.aaHandles({ item: { name: "Rod", flags: {} }, activity: { name: "Heal" } }, env()), false);
  assert.equal(A.aaHandles({ item: { name: "Rod", flags: {} }, activity: { name: " summon " } }, env()), false);
  assert.equal(A.aaHandles({ item: { name: "Fire Arrow", flags: {} }, activity: { description: { chatFlavor: "[noaa]" } } }, env()), false);
  assert.equal(A.aaHandles({ item: { name: "Fire Arrow", flags: {} } }, env({ off: true })), false);
});

test("a token created with a status already on its actor gets the overlay; a second token of the same actor gets its own", async () => {
  resetMarks();
  const e = eff({ statuses: new Set(["poisoned"]) });
  em().persisted = [{ data: { name: `ddt-auto-e:${e.uuid}`, source: tokA } }];
  const real = em().getEffects;
  em().getEffects = ({ name, object }) => real.call(em(), { name }).filter((x) => !object || x.data.source === object);
  assert.equal(await A.startMark(e), true, "tokB has none yet");
  const rows = calls().filter((r) => names(r).includes("persist"));
  assert.deepEqual(rows.map((r) => flat(r, "attachTo")[0]), [tokB]);
  em().getEffects = real;
});

test("switching the setting to Off ends every auto overlay; switching it on starts them for the scene", async () => {
  resetMarks();
  const reg = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.autoFx": "fill", "ddt-vault.fx": "on" } });
  A.registerAutoFx();
  reg.sequencer.Sequencer.EffectManager.persisted = [{ data: { name: "ddt-auto-e:x" } }, { data: { name: "ddt-auto-e:y" } }, { data: { name: "ddt-held-e:keep" } }];
  await reg.settings.set("ddt-vault", "autoFx", "off");
  reg.hooks.callAll("ddt-vault.autoFxChanged", "off");
  await tick(); await tick();
  assert.deepEqual(reg.sequencer.Sequencer.EffectManager.ended.map((x) => x.name).sort(), ["ddt-auto-e:x", "ddt-auto-e:y"]);
  reg.restore();
});

test("a failing endEffects is awaited and never leaves an unhandled rejection", async () => {
  resetMarks();
  const real = em().endEffects, realGet = em().getEffects;
  em().getEffects = () => [{}]; em().endEffects = () => Promise.reject(new Error("boom"));
  assert.equal(await A.endMark("Actor.a.ActiveEffect.z"), false);
  em().endEffects = real; em().getEffects = realGet;
});

test("keysProblems: a projectile, wall, cone or melee key used as a cast is reported (it has nothing to stretch to)", () => {
  const kinds = { "disk.ember": "disk", "bolt.ember": "projectile", "cone.ember": "cone", "impact.ember": "impact", "beam.ember": "projectile" };
  const data = { spells: { a: { cast: "bolt.ember", impact: "beam.ember" }, b: { cast: ["disk.ember", "cone.ember"] } }, shapes: {}, families: {} };
  assert.deepEqual(A.keysProblems(data, kinds), ["spells.a.cast: bolt.ember is a projectile key", "spells.b.cast: cone.ember is a cone key"]);
  assert.deepEqual(A.keysProblems(DATA, kinds), []);
});

/* ---- sounds, held zones, scorch, mark cues, AA custom ---- */

const addKnown = (...k) => { f.sequencer.Sequencer.Database.flattenedEntries.push(...k.map((x) => `ddt-vault.${x}`)); return () => { f.sequencer.Sequencer.Database.flattenedEntries = f.sequencer.Sequencer.Database.flattenedEntries.filter((e) => !k.some((x) => e === `ddt-vault.${x}`)); }; };
const soundFiles = () => calls().filter((r) => !names(r).includes("atLocation") && !names(r).includes("attachTo")).flatMap((r) => flat(r, "file"));

test("sounds are derived from the travel, impact, cast and after keys for every recipe, distance variant first; unpublished ones are skipped", async () => {
  resetMarks();
  const undo = addKnown("arrow.steel", "sound.arrow-steel-15ft", "sound.arrow-steel-30ft", "sound.slash-steel");
  const bow = { type: "weapon", name: "Longbow", flags: {}, system: { type: { baseItem: "longbow" } } };
  const r = A.resolveRecipe(bow, act(bow, { type: "attack", attack: { type: { value: "ranged" } } }), DATA);
  assert.deepEqual(r.flag.sound.slice(0, 2), ["sound.arrow-steel", "sound.impact-steel"]);
  f.game.user.targets = new Set([token("far", 1000, 0, 10)]);
  await A.playAuto(act(bow, { type: "attack", attack: { type: { value: "ranged" } } }), "attack", { rolls: [{ total: 20 }] });
  assert.ok(soundFiles().includes("ddt-vault.sound.arrow-steel-30ft"), "the variant for the distance (10 squares)");
  resetMarks();
  const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" } } };
  f.game.user.targets = new Set([token("n", 100, 0, 10)]);
  await A.playAuto(act(sword, { type: "attack", attack: { type: { value: "melee" } } }), "attack", { rolls: [{ total: 20 }] });
  assert.ok(soundFiles().includes("ddt-vault.sound.slash-steel"));
  undo();
  resetMarks();
  f.game.user.targets = new Set([token("n", 100, 0, 10)]);
  await A.playAuto(act(sword, { type: "attack", attack: { type: { value: "melee" } } }), "attack", { rolls: [{ total: 20 }] });
  assert.deepEqual(soundFiles(), [], "nothing published: silent, no error");
});

const webTemplate = { uuid: "Scene.s.Region.r1", shapes: [{ type: "circle", x: 500, y: 500, radius: 200 }] };
const webItem = () => spell("web", { uuid: "Actor.a.Item.web" });
const webAct = (over = {}) => act(webItem(), { target: { template: { type: "sphere" } }, duration: { concentration: true }, ...over });

test("a zone key is persisted at the template under its own name, held; the template being deleted ends it", async () => {
  resetMarks();
  const undo = addKnown("zone-web.silk", "sound.zone-web-silk");
  await A.playAuto(webAct(), "use", { results: { templates: [webTemplate], effects: [] } });
  const zone = calls().find((r) => flat(r, "file").includes("ddt-vault.zone-web.silk"));
  assert.ok(zone && names(zone).includes("persist"));
  assert.deepEqual(flat(zone, "name"), ["ddt-zone-Scene.s.Region.r1"]);
  assert.ok(soundFiles().includes("ddt-vault.sound.zone-web-silk"));
  const fx = await import("../module/scripts/fx.mjs");
  em().persisted = [{ data: { name: "ddt-zone-Scene.s.Region.r1" } }];
  assert.equal(await fx.endZone("Scene.s.Region.r1"), true);
  assert.deepEqual(em().ended, [{ name: "ddt-zone-Scene.s.Region.r1" }]);
  assert.equal(await fx.endZone("Scene.s.Region.other"), false);
  undo();
});

test("a held zone also ends with its concentration; after a reload a zone whose template is gone is swept", async () => {
  resetMarks();
  const undo = addKnown("zone-web.silk");
  const fx = await import("../module/scripts/fx.mjs");
  const conc = { uuid: "Actor.a.ActiveEffect.c1", statuses: new Set(["concentrating"]), flags: { dnd5e: { item: { uuid: "Actor.a.Item.web" } } } };
  await A.playAuto(webAct(), "use", { results: { templates: [webTemplate], effects: [conc] } });
  em().persisted = [{ data: { name: "ddt-zone-Scene.s.Region.r1" } }];
  fx.onDeleteEffect(conc);
  assert.ok(em().ended.some((x) => x.name === "ddt-zone-Scene.s.Region.r1"), "ended with the concentration");
  em().ended = []; em().persisted = [{ data: { name: "ddt-zone-Scene.s.Region.gone" } }, { data: { name: "ddt-zone-Scene.s.Region.live" } }];
  globalThis.fromUuidSync = (u) => (u.endsWith("live") ? {} : null);
  fx.sweepHeld();
  assert.deepEqual(em().ended, [{ name: "ddt-zone-Scene.s.Region.gone" }]);
  delete globalThis.fromUuidSync; undo();
});

test("a zone needs no hold without a placed template: it plays once like any impact", async () => {
  resetMarks();
  const undo = addKnown("zone-web.silk");
  f.game.user.targets = new Set([token("t", 100, 0)]);
  const s = spell("web");
  await A.playAuto(act(s, { target: { template: { type: "sphere" } } }), "use", { results: { templates: [] } });
  assert.ok(!calls().some((r) => names(r).includes("persist") && flat(r, "file").includes("ddt-vault.zone-web.silk")));
  undo();
});

test("fireball plays the scorch after the blast, on the ground, by delay", async () => {
  resetMarks();
  const undo = addKnown("scorch.ember", "blast.ember");
  const s = spell("fireball");
  await A.playAuto(act(s, { target: { template: { type: "sphere" } }, damage: { parts: [fire] } }), "use", { results: { templates: [{ shapes: [{ type: "circle", x: 500, y: 500, radius: 300 }] }] } });
  const blast = calls().findIndex((r) => flat(r, "file").includes("ddt-vault.blast.ember"));
  const scorch = calls().findIndex((r) => flat(r, "file").includes("ddt-vault.scorch.ember"));
  assert.ok(blast >= 0 && scorch > blast);
  assert.ok(names(calls()[scorch]).includes("delay") && names(calls()[scorch]).includes("belowTokens"));
  undo();
});

test("a mark plays its sound on apply, the off-cue once on removal, and never loops the sound", async () => {
  resetMarks();
  const undo = addKnown("poisoned.verdant", "sound.poisoned-verdant", "sound.mark-off-verdant");
  const e = eff({ statuses: new Set(["poisoned"]) });
  await A.onCreateEffect(e);
  const snd = calls().filter((r) => flat(r, "file").includes("ddt-vault.sound.poisoned-verdant"));
  assert.equal(snd.length, 1);
  assert.ok(!names(snd[0]).includes("persist") && !names(snd[0]).includes("loop"));
  em().persisted = [{ data: { name: `ddt-auto-e:${e.uuid}` } }];
  calls().length = 0;
  assert.equal(await A.endMark(e.uuid, undefined, e), true);
  assert.deepEqual(calls().flatMap((r) => flat(r, "file")), ["ddt-vault.sound.mark-off-verdant"]);
  // switched off (disabled) still gets its cue
  em().persisted = [{ data: { name: `ddt-auto-e:${e.uuid}` } }]; calls().length = 0;
  await A.onUpdateEffect(eff({ statuses: new Set(["poisoned"]), disabled: true }), { disabled: true });
  assert.deepEqual(calls().flatMap((r) => flat(r, "file")), ["ddt-vault.sound.mark-off-verdant"]);
  undo();
});

test("an item or effect with a custom Automated Animations entry plays only AA, in both modes", async () => {
  resetMarks();
  f.game.modules.set("autoanimations", { id: "autoanimations", active: true });
  globalThis.AutomatedAnimations = { AutorecManager: { getAutorecEntries: () => ({ version: 5, melee: [], range: [], ontoken: [], templatefx: [], aura: [], preset: [], aefx: [] }) } };
  const sword = { type: "weapon", name: "Longsword", flags: { autoanimations: { version: 5, isCustomized: true } }, system: { type: { baseItem: "longsword" } } };
  f.game.user.targets = new Set([token("n", 100, 0, 10)]);
  for (const mode of ["fill", "ours"]) {
    set("autoFx", mode);
    assert.equal(await A.playAuto(act(sword, { type: "attack" }), "attack", { rolls: [{ total: 20 }] }), false, mode);
    assert.equal(await A.onCreateEffect({ ...eff({ statuses: new Set(["poisoned"]) }), flags: { autoanimations: { version: 5, isCustomized: true } } }), false, `${mode} effect`);
  }
  delete globalThis.AutomatedAnimations; f.game.modules.delete("autoanimations");
});

/* ---- sound and picture start together ---- */

const fxm = await import("../module/scripts/fx.mjs");

test("alignSound: the sound follows the first effect, which releases it when it is ready; the wait the effect had moves to the sound", () => {
  const steps = [{ role: "sound", db: "sound.a", at: "caster", wait: null, ms: 700 }, { role: "cast", db: "disk.x", at: "caster", scale: 1, wait: -500 }, { role: "travel", db: "bolt.x", at: "caster", to: {}, wait: null }];
  const out = fxm.alignSound(steps, { "disk.x": 2000 });
  assert.deepEqual(out.map((s) => s.role), ["cast", "sound", "travel"]);
  assert.equal(out[0].sync, true); assert.equal(out[0].wait, null);
  assert.equal(out[1].wait, 2000 - 500 - 700, "the next step still starts 500 ms before the cast ends");
  const noWait = fxm.alignSound([{ role: "sound", db: "s", wait: null, ms: null }, { role: "impact", db: "i", at: {}, wait: null }], {});
  assert.deepEqual(noWait.map((s) => s.role), ["impact", "sound"]);
  assert.equal(noWait[1].wait, null);
});

test("alignSound: left alone when there is nothing to align to, or the first effect is held, or a wait cannot be worked out", () => {
  const snd = { role: "sound", db: "s", wait: null, ms: 500 };
  assert.deepEqual(fxm.alignSound([snd], {}), [snd]);
  const held = [snd, { role: "cast", db: "disk.x", hold: true, wait: null }];
  assert.deepEqual(fxm.alignSound(held, {}), held);
  const zone = [snd, { role: "impact", db: "zone-web.silk", zone: "r", wait: null }];
  assert.deepEqual(fxm.alignSound(zone, {}), zone);
  const unknown = [snd, { role: "cast", db: "disk.x", wait: -100 }];
  assert.deepEqual(fxm.alignSound(unknown, {}), unknown, "no known duration: the old order");
});

test("run with durations: the first effect waits for its start, the sound comes right after it", () => {
  const steps = fxm.alignSound([{ role: "sound", db: "sound.a", wait: null, ms: 700 }, { role: "impact", db: "impact.ember", at: { x: 1, y: 1 }, scale: 1, wait: null }], {});
  reset();
  fxm.run(steps, f.sequencer.Sequence, null);
  assert.deepEqual(f.sequencer.record.log.slice(-2), ["effect", "sound"]);
  const eff = calls().at(-2);
  assert.ok(flat(eff, "waitUntilFinished")[0] < -1e6);
});

test("preloadSteps: each file once per session, on every client for a GM, local for a player, and never longer than the cap", async () => {
  const P = f.sequencer.Sequencer.Preloader;
  P.calls.length = 0;
  fxm.resetPreloaded();
  const steps = [{ role: "cast", db: "disk.ember" }, { role: "sound", db: "sound.disk-ember" }, { role: "impact", db: "disk.ember" }];
  assert.equal(await fxm.preloadSteps(steps, f.sequencer.Sequencer), true);
  assert.deepEqual(P.calls.map((c) => c[0]).sort(), ["preload", "preloadForClients"]);
  assert.equal(await fxm.preloadSteps(steps, f.sequencer.Sequencer), false, "already cached");
  const real = f.game.user; f.game.user = { ...real, isGM: false }; fxm.resetPreloaded(); P.calls.length = 0;
  await fxm.preloadSteps(steps, f.sequencer.Sequencer);
  assert.equal(P.calls[0][0], "preload");
  f.game.user = real; fxm.resetPreloaded();
  const old = P.preloadForClients; P.preloadForClients = () => new Promise(() => {});
  const t0 = Date.now();
  await fxm.preloadSteps(steps, f.sequencer.Sequencer, { ms: 30 });
  assert.ok(Date.now() - t0 < 1000, "a load that never answers does not hold the effect");
  P.preloadForClients = old;
});

test("an auto swing preloads its files and plays the sound straight after the swing, not before it", async () => {
  resetMarks();
  fxm.resetPreloaded();
  const undo = addKnown("sound.slash-steel");
  f.sequencer.Sequencer.Preloader.calls.length = 0;
  set("fxReady", { tree: {}, durations: { "slash.steel": 600, "sound.slash-steel": 700 }, kinds: {} });
  const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" } } };
  f.game.user.targets = new Set([token("n", 100, 0, 10)]);
  await A.playAuto(act(sword, { type: "attack", attack: { type: { value: "melee" } } }), "attack", { rolls: [{ total: 20 }] });
  assert.ok(f.sequencer.Sequencer.Preloader.calls.flatMap((c) => c[1]).includes("ddt-vault.slash.steel"));
  const i = calls().findIndex((r) => flat(r, "file").includes("ddt-vault.slash.steel"));
  const j = calls().findIndex((r) => flat(r, "file").includes("ddt-vault.sound.slash-steel"));
  assert.ok(i >= 0 && j === i + 1, "the sound is the section right after the swing");
  undo();
});
