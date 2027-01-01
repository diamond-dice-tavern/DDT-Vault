import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

const KNOWN = ["impact.steel", "impact.bile", "tentacle.steel", "sting.verdant", "pseudopod.bile", "punch.steel", "slash.steel", "slash.azure", "slash.storm", "hammer.steel", "dart.steel", "needle.steel", "smash.steel",
  "line.ember", "wall.ember", "disk.ember", "disk.violet", "blink-out.violet", "blink-in.violet", "sound.blink-out-violet", "sound.blink-in-violet", "dissolve.stone", "dissolve.grave", "dissolve.ember", "sound.dissolve-stone",
  "mirror.silver", "aura.silver", "flame-strike.x", "pillar.ember", "burst.ember", "scorch.ember", "sound.pillar-ember"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "fill", "ddt-vault.autoDeath": true, "ddt-vault.folder": "t", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: { "blink-in.violet": 1200, "sound.blink-in-violet": 900 }, kinds: {} } } });
const A = await import("../module/scripts/auto-fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
A.setAutoData(DATA);
const set = (k, v) => f.game.settings.store.set(`ddt-vault.${k}`, v);
const calls = () => f.sequencer.record.calls;
const names = (row) => row.map((c) => c[0]);
const flat = (row, n) => row.filter((c) => c[0] === n).map((c) => c[1]);
const reset = () => { calls().length = 0; f.sequencer.record.log.length = 0; f.game.user.targets = new Set(); set("autoFx", "fill"); set("fx", "on"); };
const tick = () => new Promise((r) => setImmediate(r));
const token = (id, x, y, ac = 12) => ({ id, center: { x, y }, x, y, actor: { system: { attributes: { ac: { value: ac } } } }, document: { id } });
const src = token("src", 0, 0);
const act = (item, o = {}) => ({ id: "a1", type: "attack", item, actor: { getActiveTokens: () => [src] }, damage: { parts: [] }, duration: {}, target: {}, ...o });
const weapon = (name, base, extra = {}) => ({ type: "weapon", name, flags: {}, system: { type: { baseItem: base }, ...extra } });
globalThis.canvas = { scene: { grid: { size: 100, distance: 5 } }, grid: { size: 100 }, tokens: { placeables: [] } };

test("natural attacks: tentacle, sting and pseudopod come before punch, and punch no longer lists them", () => {
  const fam = DATA.natural.map((n) => n.family);
  assert.ok(fam.indexOf("tentacle") < fam.indexOf("punch") && fam.indexOf("sting") < fam.indexOf("punch") && fam.indexOf("pseudopod") < fam.indexOf("punch"));
  const punch = new RegExp(DATA.natural.find((n) => n.family === "punch").match, "i");
  for (const w of ["tentacle", "tendril", "sting", "stinger", "pseudopod"]) assert.equal(punch.test(w), false, w);
  assert.equal(punch.test("Slam"), true);
  const att = (name) => A.resolveRecipe({ type: "feat", name, flags: {}, system: {} }, act({ type: "feat", name, flags: {}, system: {} }, { name }), DATA);
  assert.ok(att("Tentacle").flag.travel.includes("tentacle.steel"));
  assert.equal(att("Sting").flag.travel[0], "sting.verdant");
  assert.equal(att("Slam").flag.travel[0], "punch.steel");
  const pseudo = A.resolveRecipe({ type: "feat", name: "Pseudopod", flags: {}, system: {} }, act({}, { name: "Pseudopod", damage: { parts: [{ types: new Set(["acid"]) }] } }), DATA);
  assert.equal(pseudo.flag.travel[0], "pseudopod.bile");
});

test("thrown light hammer, dart and blowgun play hammer, dart and needle", () => {
  const thrown = (w) => A.resolveRecipe(w, act(w, { attack: { type: { value: "ranged" } } }), DATA).flag.travel;
  assert.equal(thrown(weapon("Light Hammer", "lightHammer"))[0], "hammer.steel");
  assert.equal(thrown(weapon("Dart", "dart"))[0], "dart.steel");
  assert.equal(thrown(weapon("Blowgun", "blowgun"))[0], "needle.steel");
  const lh = weapon("Light Hammer", "lightHammer");
  assert.deepEqual(A.resolveRecipe(lh, act(lh, { attack: { type: { value: "melee" } } }), DATA).flag.travel, ["smash.stone", "smash.steel"], "in the hand it is a smash");
});

test("an enchanted weapon wears the extra damage colour, lightning trying storm, then azure, before steel", () => {
  const sword = weapon("Longsword", "longsword", { damage: { base: { types: new Set(["slashing"]) } } });
  const r = A.resolveRecipe(sword, act(sword, { attack: { type: { value: "melee" } }, damage: { parts: [{ types: new Set(["lightning"]) }] } }), DATA);
  assert.deepEqual(r.flag.travel, ["slash.storm", "slash.azure", "slash.steel"]);
});

test("a line breath or spell tries line, then beam, then wall; a cone is picked by damage colour", () => {
  const br = { type: "feat", name: "Fire Breath", flags: {}, system: {} };
  const r = A.resolveRecipe(br, act(br, { type: "save", target: { template: { type: "line" } }, damage: { parts: [{ types: new Set(["fire"]) }] } }), DATA);
  assert.deepEqual(r.flag.impact, ["line.ember", "beam.ember", "wall.ember"]);
  const c = A.resolveRecipe(br, act(br, { type: "save", target: { template: { type: "cone" } }, damage: { parts: [{ types: new Set(["acid"]) }] } }), DATA);
  assert.deepEqual(c.flag.impact.slice(0, 2), ["cone.bile", "cone.verdant"]);
});

test("the phase B table keeps to SRD spells, has no mark.* placeholders left, and flame strike uses the pillar", () => {
  for (const k of ["thunderstep", "cloud-of-daggers", "evards-black-tentacles"]) assert.equal(k in DATA.spells, false, k);
  // No SRD 5.2 spell is named "summon ...": every summon-* entry is a non-SRD book's.
  assert.deepEqual(Object.keys(DATA.spells).filter((k) => k.startsWith("summon-")), []);
  const all = JSON.stringify([DATA.buffs, DATA.conditions]);
  assert.ok(!/mark\./.test(all), "every placeholder is replaced by a published key");
  assert.deepEqual(DATA.spells["flame-strike"].impact, ["pillar.ember", "burst.ember"]);
  assert.ok(DATA.spells["magic-missile"].travel.includes("darts.violet") && DATA.conditions.paralyzed[0] === "paralyzed.frost");
  assert.ok(DATA.death.byType.undead && DATA.mirror.copies === 3);
});

/* ---- teleports ---- */

test("misty step: blink-out and its sound play at the origin at once; blink-in and its own sound play where the token lands", async () => {
  reset();
  const s = { type: "spell", name: "Misty Step", uuid: "Item.ms", flags: {}, identifier: "misty-step", system: { identifier: "misty-step" } };
  const a = act(s, { type: "utility" });
  assert.equal(await A.playAuto(a, "use", { results: {} }), true);
  const files = () => calls().flatMap((r) => flat(r, "file"));
  assert.ok(files().includes("ddt-vault.blink-out.violet") && files().includes("ddt-vault.sound.blink-out-violet"));
  assert.ok(!files().includes("ddt-vault.blink-in.violet"), "not before the token moves");
  calls().length = 0;
  A.onTokenMoved({ id: "other", x: 100, y: 100, width: 1, height: 1 }, { x: 100 }, "user1");
  assert.equal(calls().length, 0, "another token");
  assert.equal(f.sequencer.Sequencer.Preloader.calls.flatMap((c) => c[1]).includes("ddt-vault.blink-in.violet"), true, "the arrival files are cached when the spell is cast");
  await A.onTokenMoved({ id: "src", x: 500, y: 300, width: 1, height: 1 }, { x: 500, y: 300 }, "the-gm");
  const rows = calls();
  const arrive = rows.find((r) => flat(r, "file").includes("ddt-vault.blink-in.violet"));
  assert.deepEqual(flat(arrive, "atLocation")[0], { x: 550, y: 350 }, "the centre of the square it landed on");
  assert.ok(files().includes("ddt-vault.sound.blink-in-violet"), "its own sound");
  assert.equal(f.sequencer.Sequencer.Preloader.calls.flatMap((c) => c[1]).includes("ddt-vault.blink-in.violet"), true, "preloaded like the rest");
  const i = rows.indexOf(arrive), j = rows.findIndex((r) => flat(r, "file").includes("ddt-vault.sound.blink-in-violet"));
  assert.equal(j, i + 1, "the sound follows the effect that releases it");
  calls().length = 0;
  await A.onTokenMoved({ id: "src", x: 600, y: 300, width: 1, height: 1 }, { x: 600 }, "user1");
  assert.equal(calls().length, 0, "once only");
});

test("a teleport arrival that was never followed by a move expires", async () => {
  reset();
  const s = { type: "spell", name: "Misty Step", uuid: "Item.ms", flags: {}, identifier: "misty-step", system: { identifier: "misty-step" } };
  await A.playAuto(act(s, { type: "utility" }), "use", { results: {} });
  calls().length = 0;
  const real = Date.now; Date.now = () => real() + 31 * 1000;
  await A.onTokenMoved({ id: "src", x: 500, y: 300, width: 1, height: 1 }, { x: 500 }, "user1");
  Date.now = real;
  assert.equal(calls().length, 0);
});

/* ---- death ---- */

const hostile = (id, x = 300, y = 300) => ({ ...token(id, x, y), document: { id, disposition: -1 } });
const npc = (type, over = {}) => ({ uuid: "Actor.n1", type: "npc", hasPlayerOwner: false, system: { details: { type: { value: type } }, attributes: { hp: { value: 0 } } }, statuses: new Set(), getActiveTokens: () => [hostile("nt")], ...over });
const hp0 = { system: { attributes: { hp: { value: 0 } } } };

test("death key: creature type first, then the killing damage type, then the default", () => {
  assert.equal(A.deathKey(npc("undead"), DATA, []), "dissolve.grave");
  assert.equal(A.deathKey(npc("beast"), DATA, ["fire"]), "dissolve.ember");
  assert.equal(A.deathKey(npc("undead"), DATA, ["fire"]), "dissolve.grave", "type beats damage");
  assert.equal(A.deathKey(npc("beast"), DATA, ["slashing"]), "dissolve.stone");
});

test("an NPC dropping to 0 HP dissolves on each of its tokens, once, with its sound; the GM's switch, the mode and a PC all stop it", async () => {
  reset();
  set("autoDeath", true);
  assert.equal(await A.onActorUpdate(npc("undead"), hp0), true);
  const files = calls().flatMap((r) => flat(r, "file"));
  assert.ok(files.includes("ddt-vault.dissolve.grave"));
  calls().length = 0;
  assert.equal(await A.onActorUpdate(npc("undead"), hp0), false, "already dying: no repeat");
  await A.onActorUpdate(npc("undead"), { system: { attributes: { hp: { value: 5 } } } });
  assert.equal(await A.onActorUpdate(npc("beast"), hp0), true, "up again, down again");
  calls().length = 0;
  set("autoDeath", false);
  await A.onActorUpdate(npc("undead", { uuid: "Actor.n2" }), hp0);
  set("autoDeath", true); set("autoFx", "off");
  await A.onActorUpdate(npc("undead", { uuid: "Actor.n3" }), hp0);
  set("autoFx", "fill");
  await A.onActorUpdate({ ...npc("undead", { uuid: "Actor.n4" }), type: "character" }, hp0);
  const real = f.game.user; f.game.user = { ...real, isActiveGM: false };
  await A.onActorUpdate(npc("undead", { uuid: "Actor.n5" }), hp0);
  f.game.user = real;
  assert.equal(calls().length, 0);
});

test("companions, player-owned and friendly NPCs at 0 HP do not dissolve; linked tokens dissolve together", async () => {
  reset();
  assert.equal(await A.onActorUpdate(npc("beast", { uuid: "Actor.c1", hasPlayerOwner: true }), hp0), false, "a player's companion");
  assert.equal(await A.onActorUpdate(npc("beast", { uuid: "Actor.c2", getActiveTokens: () => [{ ...hostile("f"), document: { id: "f", disposition: 1 } }] }), hp0), false, "friendly");
  assert.equal(calls().length, 0);
  const two = npc("beast", { uuid: "Actor.c3", getActiveTokens: () => [hostile("a"), hostile("b", 500, 500), { ...hostile("c"), document: { id: "c", disposition: 1 } }] });
  const Real = globalThis.Sequence; const order = [];
  globalThis.Sequence = class extends Real { play() { order.push("start"); return new Promise((r) => setTimeout(() => { order.push("end"); r(this); }, 10)); } };
  await A.onActorUpdate(two, hp0);
  globalThis.Sequence = Real;
  assert.deepEqual(order, ["start", "start", "end", "end"], "both hostile tokens start before either ends; the friendly one is left");
});

test("damage previews are not remembered; only a real apply is, and old entries are dropped", async () => {
  reset();
  const actor = npc("beast", { uuid: "Actor.n7" });
  A.onPreCalculateDamage(actor, [{ value: 9, type: "fire" }]);
  await A.onActorUpdate(actor, hp0);
  assert.ok(!calls().flatMap((r) => flat(r, "file")).includes("ddt-vault.dissolve.ember"), "a preview alone leaves nothing");
  A.onPreCalculateDamage(actor, [{ value: 9, type: "fire" }]); A.onPreApplyDamage(actor);
  const before = A.damageMemory();
  const real = Date.now; Date.now = () => real() + 60000;
  A.onPreCalculateDamage({ uuid: "Actor.n8" }, [{ value: 1, type: "fire" }]); A.onPreApplyDamage({ uuid: "Actor.n8" });
  Date.now = real;
  assert.ok(before >= 1 && A.damageMemory() === 1, "the old one was pruned");
});

test("the killing damage type is remembered from the damage calculation", async () => {
  reset();
  const actor = npc("beast", { uuid: "Actor.n6" });
  A.onPreCalculateDamage(actor, [{ value: 3, type: "slashing" }, { value: 9, type: "fire" }]);
  A.onPreApplyDamage(actor);
  await A.onActorUpdate(actor, hp0);
  assert.ok(calls().flatMap((r) => flat(r, "file")).includes("ddt-vault.dissolve.ember"));
});

/* ---- mirror image ---- */

const mirror = () => ({ uuid: "Actor.a.ActiveEffect.mi", name: "Mirror Image", statuses: new Set(), origin: "Item.mi", disabled: false, parent: { getActiveTokens: () => [{ id: "ta", document: { id: "ta", texture: { src: "t.webp" } } }] } });

test("mirror image: three persisted, attached, faint copies of the token orbit it, named for the effect, ended with it", async () => {
  reset();
  globalThis.fromUuidSync = () => ({ identifier: "mirror-image" });
  const e = mirror();
  assert.equal(await A.onCreateEffect(e), true);
  const copies = calls().filter((r) => names(r).includes("copySprite"));
  assert.equal(copies.length, 3);
  for (const r of copies) {
    assert.ok(names(r).includes("persist") && names(r).includes("attachTo") && names(r).includes("spriteOffset") && names(r).includes("loopProperty"));
    assert.deepEqual(flat(r, "name"), [`ddt-auto-e:${e.uuid}`]);
    assert.equal(flat(r, "opacity")[0], 0.35);
  }
  const phases = copies.map((r) => r.find((c) => c[0] === "loopProperty")[3].from);
  assert.deepEqual(phases, [0, 120, 240]);
  assert.ok(calls().some((r) => flat(r, "file").includes("ddt-vault.mirror.silver")), "the shimmer plays under them");
  f.sequencer.Sequencer.EffectManager.persisted = [{ data: { name: `ddt-auto-e:${e.uuid}` } }];
  assert.equal(await A.onDeleteEffect(e), true);
  delete globalThis.fromUuidSync;
});

test("mirror image falls back to the shimmer when Sequencer cannot copy the sprite", async () => {
  reset();
  globalThis.fromUuidSync = () => ({ identifier: "mirror-image" });
  const e = { ...mirror(), parent: { getActiveTokens: () => [{ id: "tb", document: { id: "tb" } }] } };
  const Real = globalThis.Sequence;
  globalThis.Sequence = class extends Real { effect() { const p = super.effect(); return new Proxy(p, { get: (t, n) => (n === "copySprite" ? () => { throw new Error("no image"); } : t[n]) }); } };
  assert.equal(await A.onCreateEffect(e), true);
  globalThis.Sequence = Real;
  assert.ok(calls().some((r) => flat(r, "file").includes("ddt-vault.mirror.silver")));
  assert.ok(!calls().some((r) => names(r).includes("copySprite")));
  delete globalThis.fromUuidSync;
});

test("registerAutoFx wires updateToken, updateActor and the damage hook", () => {
  const reg = installFoundry({ isGM: true, sequencer: true, settings: { "ddt-vault.autoFx": "fill", "ddt-vault.fx": "on", "ddt-vault.autoDeath": true } });
  A.registerAutoFx();
  for (const h of ["updateToken", "updateActor", "dnd5e.preCalculateDamage"]) assert.ok(reg.hooks.handlers(h).length >= 1, h);
  reg.restore();
});

test("the autoDeath client setting is registered, on by default", async () => {
  const fx = await import("../module/scripts/fx.mjs");
  const reg = installFoundry({ isGM: true });
  fx.registerFxSettings();
  const s = reg.settings.settings.get("ddt-vault.autoDeath");
  assert.equal(s.scope, "client"); assert.equal(s.default, true); assert.equal(s.config, true);
  reg.restore();
});

test("flame strike plays the pillar and the scorch, and keeps the sync: the sound follows the first effect", async () => {
  reset();
  const s = { type: "spell", name: "Flame Strike", uuid: "Item.fs", flags: {}, identifier: "flame-strike", system: { identifier: "flame-strike" } };
  const a = act(s, { type: "save", target: { template: { type: "cylinder" } } });
  await A.playAuto(a, "use", { results: { templates: [{ shapes: [{ type: "circle", x: 500, y: 500, radius: 100 }] }] } });
  const files = calls().flatMap((r) => flat(r, "file"));
  assert.ok(files.includes("ddt-vault.pillar.ember") && files.includes("ddt-vault.scorch.ember"));
  const first = calls().find((r) => names(r).includes("waitUntilFinished") && flat(r, "waitUntilFinished").some((w) => w < -1e6));
  assert.ok(first, "the first effect releases the sound");
  await tick();
});

test("a client without the phase B assets still plays something: thrown dart and blowgun fall back to the knife, tentacle, sting and pseudopod to the punch", () => {
  const thrown = (w) => A.resolveRecipe(w, act(w, { attack: { type: { value: "ranged" } } }), DATA).flag.travel;
  assert.deepEqual(thrown(weapon("Dart", "dart")), ["dart.steel", "knife.steel"]);
  assert.deepEqual(thrown(weapon("Blowgun", "blowgun")), ["needle.steel", "knife.steel"]);
  const nat = (name) => A.resolveRecipe({ type: "feat", name, flags: {}, system: {} }, act({}, { name }), DATA).flag.travel;
  for (const n of ["Tentacle", "Sting", "Pseudopod"]) assert.equal(nat(n).at(-1), "punch.steel", n);
});
