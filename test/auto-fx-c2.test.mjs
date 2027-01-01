import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// Phase C batch 2: buffs and class features. Marks keyed by effect name (Protection from Energy, Resistance, Fire Shield), rage on its
// own feat, enchantments that sit on a weapon (Magic Weapon, Shillelagh) marked on the weapon owner's token, and one-shots for
// smites, brands, inspiration, surges and Turn Undead. Names and identifiers below are the installed dnd5e 5.3 compendium's.
const KNOWN = ["kindle.gold", "aura.gold", "rage.ember", "ward-ring.ember", "aura.ember", "sound.kindle-gold", "sound.rage-ember", "surge.steel", "rise.gold", "inspire.gold"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "ours", "ddt-vault.folder": "t", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: {}, kinds: {} } } });
const A = await import("../module/scripts/auto-fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
A.setAutoData(DATA);
globalThis.canvas = { scene: { id: "s", grid: { size: 100, distance: 5 } }, grid: { size: 100 }, tokens: { placeables: [] } };
const calls = () => f.sequencer.record.calls;
const names = (row) => row.map((c) => c[0]);
const flat = (row, n) => row.filter((c) => c[0] === n).map((c) => c[1]);
const reset = () => { A.resetEnding(); calls().length = 0; f.sequencer.record.log.length = 0; f.game.user.targets = new Set(); };

const token = (id) => ({ id, center: { x: 0, y: 0 }, x: 0, y: 0, actor: { system: { attributes: { ac: { value: 12 } } } }, document: { id, texture: { src: "t.webp" } }, mesh: { destroyed: false, texture: { valid: true } } });
const src = token("src");
const act = (item, o = {}) => ({ id: "a1", type: "utility", item, actor: { getActiveTokens: () => [src] }, damage: { parts: [] }, duration: {}, target: {}, ...o });
const thing = (type, name, identifier = "", system = {}) => ({ type, name, flags: {}, identifier, system: { identifier, ...system } });
const R = (item, activity) => A.resolveRecipe(item, activity, DATA);
const withUuids = (map, fn) => { globalThis.fromUuidSync = (u) => map[u] ?? null; try { return fn(); } finally { delete globalThis.fromUuidSync; } };

// An owner actor with one token, a weapon on it, and an effect on the actor or on the weapon.
const owner = (tokId = "w") => { const t = token(tokId); return { documentName: "Actor", uuid: "Actor.o", getActiveTokens: () => [t], getDependentTokens: () => [{ parent: { id: "s" } }], items: [], token: t }; };
const onActor = (actor, name, o = {}) => ({ uuid: `${actor.uuid}.ActiveEffect.${name.replace(/\W/g, "")}`, id: name, name, statuses: new Set(), origin: null, disabled: false, flags: {}, parent: actor, ...o });
const onItem = (actor, itemName, name, o = {}) => {
  const item = { documentName: "Item", uuid: `${actor.uuid}.Item.${itemName}`, name: itemName, parent: actor, actor, effects: [] };
  const e = { uuid: `${item.uuid}.ActiveEffect.${name.replace(/\W/g, "")}`, id: name, name, statuses: new Set(), origin: null, disabled: false, transfer: false, type: "base", flags: {}, parent: item, ...o };
  item.effects.push(e);
  actor.items.push(item);
  return e;
};

test("buffs by effect name: the energy protections (Protection from Energy and Resistance share them), fire shield's two halves, death ward, levitate, heat metal", () => {
  const a = owner();
  const by = (name, origin = null) => A.markFor(onActor(a, name, { origin }), DATA);
  withUuids({ "Actor.c.Item.pfe": { identifier: "protection-from-energy" }, "Actor.c.Item.res": { identifier: "resistance" }, "Actor.c.Item.fs": { identifier: "fire-shield" } }, () => {
    assert.deepEqual(by("Fire Protection", "Actor.c.Item.pfe"), ["ward-ring.ember", "aura.ember"], "the spell's identifier has no entry: the effect's name decides");
    assert.deepEqual(by("Fire Protection", "Actor.c.Item.res"), ["ward-ring.ember", "aura.ember"]);
    assert.deepEqual(by("Cold Protection", "Actor.c.Item.pfe"), ["ward-ring.frost", "aura.frost"]);
    assert.deepEqual(by("Warm Shield", "Actor.c.Item.fs"), ["mantle.ember", "aura.ember"]);
    assert.deepEqual(by("Chill Shield", "Actor.c.Item.fs"), ["mantle.frost", "aura.frost"]);
  });
  for (const n of ["Acid", "Lightning", "Thunder", "Poison", "Necrotic", "Radiant", "Bludgeoning", "Piercing", "Slashing"]) assert.ok(by(`${n} Protection`)?.[0]?.startsWith("ward-ring."), n);
  assert.deepEqual(by("Protection from Death"), DATA.buffs["death-ward"]);
  assert.deepEqual(by("Levitating"), DATA.buffs.levitate);
  assert.deepEqual(by("Heated Metal"), DATA.buffs["heat-metal"]);
  assert.deepEqual(by("Divine Favor"), ["kindle.gold", "aura.gold"]);
  withUuids({ "Actor.c.Item.boh": { identifier: "beacon-of-hope" }, "Actor.c.Item.ea": { identifier: "enhance-ability" } }, () => {
    assert.deepEqual(by("Hopeful", "Actor.c.Item.boh"), DATA.buffs["beacon-of-hope"]);
    assert.deepEqual(by("Enhanced Strength", "Actor.c.Item.ea"), DATA.buffs["enhance-ability"]);
  });
  assert.equal(by("Survival Guidance"), null, "guidance is a one-shot, no mark");
});

test("every batch 2 mark ends with a key that is already live, so a world without the alpha keys still shows one", () => {
  const live = /^(aura|halo|valor|fly)\./;
  for (const id of ["rage", "divine-favor", "heat-metal", "fire-protection", "death-ward", "warm-shield", "chill-shield", "levitate", "beacon-of-hope", "enhance-ability"]) {
    assert.match(DATA.buffs[id].at(-1), live, id);
  }
  for (const [id, keys] of Object.entries(DATA.enchantBuffs)) assert.match(keys.at(-1), live, id);
});

test("rage: the feat's own transferred effect (it lives on the item) marks the barbarian's token once enabled; a disabled one or a spell's template effect does not", () => {
  const a = owner();
  const rage = onItem(a, "rage", "Rage", { transfer: true, disabled: true, origin: "Actor.o.Item.rage" });
  withUuids({ "Actor.o.Item.rage": { identifier: "rage" } }, () => {
    assert.equal(A.markFor(rage, DATA), null, "disabled until Expend Rage");
    rage.disabled = false;
    assert.deepEqual(A.markFor(rage, DATA), ["rage.ember", "valor.gold", "aura.ember"]);
  });
  const template = onItem(a, "bless", "Bless", { transfer: false });
  assert.equal(A.markFor(template, DATA), null, "an effect a spell applies to others is not on its caster");
  assert.deepEqual(A.markFor(onActor(a, "Bless"), DATA), DATA.buffs.bless, "an actor's own effects are as before");
});

test("enchantments on a weapon: magic weapon and shillelagh by the spell's activity, or by name; the spell's own profiles are not applied and show nothing", () => {
  const a = owner();
  const uuids = { "Actor.c.Item.mw.Activity.e1": { item: { identifier: "magic-weapon" }, identifier: "enchant" }, "Actor.c.Item.sh.Activity.e1": { item: { identifier: "shillelagh" } } };
  withUuids(uuids, () => {
    const mw = onItem(a, "longsword", "Magic Weapon +2", { type: "enchantment", origin: "Actor.c.Item.mw.Activity.e1" });
    assert.deepEqual(A.markFor(mw, DATA), ["kindle.gold", "aura.gold"]);
    const sh = onItem(a, "club", "Shillelagh (1d8)", { type: "enchantment", origin: "Actor.c.Item.sh.Activity.e1" });
    assert.deepEqual(A.markFor(sh, DATA), ["kindle.verdant", "aura.verdant"]);
  });
  assert.deepEqual(A.markFor(onItem(a, "mace", "Magic Weapon, +3", { type: "enchantment", origin: "Actor.gone.Item.x.Activity.y" }), DATA), ["kindle.gold", "aura.gold"], "2014 naming, origin unresolved: the name's prefix");
  assert.deepEqual(A.markFor(onItem(a, "staff", "Shillelagh", { type: "enchantment", origin: "Actor.gone.Item.x.Activity.y" }), DATA), ["kindle.verdant", "aura.verdant"]);
  const profile = onItem(a, "magic-weapon", "Magic Weapon +1", { type: "enchantment", origin: null });
  assert.equal(A.markFor(profile, DATA), null, "the spell's stored profile (no origin) is not an applied enchantment");
  const self = onItem(a, "self", "Magic Weapon +1", { type: "enchantment" });
  self.origin = self.parent.uuid;
  assert.equal(A.markFor(self, DATA), null, "origin is its own item: not applied");
  assert.equal(A.markFor(onItem(a, "dagger", "Flame Tongue", { type: "enchantment", origin: "Actor.c.Item.z.Activity.q" }), DATA), null, "an unknown enchantment");
  assert.equal(A.markFor(onItem(a, "axe", "Haste", { type: "enchantment", origin: "Actor.c.Item.z.Activity.q" }), DATA), null, "an enchantment never takes an actor buff's mark");
  assert.equal(A.markFor({ name: "Magic Weapon +1", type: "enchantment", statuses: new Set(), origin: "Item.x", parent: { documentName: "Item", uuid: "Item.w" } }, DATA)?.[0], "kindle.gold", "an unowned weapon still resolves (nothing to draw on, see startMark)");
});

test("startMark: an enchanted weapon's mark is drawn on its owner's token with the on-cue, named for the enchantment, and ended with it", async () => {
  reset();
  const a = owner("hold");
  const em = f.sequencer.Sequencer.EffectManager; em.persisted = []; em.ended = [];
  const mw = onItem(a, "longsword", "Magic Weapon +1", { type: "enchantment", origin: "Actor.c.Item.mw.Activity.e1" });
  await withUuids({ "Actor.c.Item.mw.Activity.e1": { item: { identifier: "magic-weapon" } } }, async () => {
    assert.equal(await A.onCreateEffect(mw), true);
    const row = calls().find((r) => names(r).includes("persist"));
    assert.ok(row, "a persisted overlay");
    assert.deepEqual(flat(row, "attachTo").map((t) => t.id), ["hold"]);
    assert.deepEqual(flat(row, "name"), [`ddt-auto-e:${mw.uuid}`]);
    assert.ok(flat(row, "file").includes("ddt-vault.kindle.gold"));
    assert.ok(calls().flatMap((r) => flat(r, "file")).includes("ddt-vault.sound.kindle-gold"), "the on-cue");
    em.persisted = [{ data: { name: `ddt-auto-e:${mw.uuid}` } }];
    assert.equal(await A.onDeleteEffect(mw), true);
    assert.deepEqual(em.ended.map((x) => x.name), [`ddt-auto-e:${mw.uuid}`]);
  });
  reset();
  const loose = { uuid: "Item.w.ActiveEffect.m", name: "Magic Weapon +1", type: "enchantment", statuses: new Set(), origin: "Item.x", disabled: false, parent: { documentName: "Item", uuid: "Item.w", parent: null } };
  assert.equal(await A.onCreateEffect(loose), false, "a weapon in the sidebar has no token");
});

test("sweepMarks starts the missing marks of item effects too: an enabled rage and an enchanted weapon on a token's actor", async () => {
  reset();
  const em = f.sequencer.Sequencer.EffectManager; em.persisted = []; em.ended = [];
  const a = owner("sw");
  a.effects = [];
  onItem(a, "rage", "Rage", { transfer: true, origin: "Actor.o.Item.rage" });
  onItem(a, "club", "Shillelagh (1d8)", { type: "enchantment", origin: "Actor.c.Item.sh.Activity.e1" });
  onItem(a, "bless", "Bless", { transfer: false });
  globalThis.canvas.tokens.placeables = [{ actor: a }];
  const r = await withUuids({ "Actor.o.Item.rage": { identifier: "rage" }, "Actor.c.Item.sh.Activity.e1": { item: { identifier: "shillelagh" } } }, () => A.sweepMarks(undefined, { start: true }));
  globalThis.canvas.tokens.placeables = [];
  assert.equal(r.started, 1, "rage (rage.ember is known); shillelagh's kindle.verdant and aura.verdant are not downloaded here");
  assert.ok(calls().some((row) => flat(row, "file").includes("ddt-vault.rage.ember")));
});

test("one-shots: smite, brands, inspiration, guidance and resistance, the weapon enchantments' cast", () => {
  const spell = (id, type = "utility", o = {}) => { const s = thing("spell", id, id, { school: "evo" }); return R(s, act(s, { type, ...o })); };
  assert.deepEqual(spell("divine-smite", "damage").flag.impact, ["smite.gold"]);
  assert.deepEqual(spell("hunters-mark").flag.impact, ["brand.verdant"]);
  assert.deepEqual(spell("hex").flag.impact, ["brand.grave"]);
  assert.deepEqual(spell("guidance").flag.travel, ["inspire.gold"]);
  assert.deepEqual(spell("resistance").flag.travel, ["inspire.gold"]);
  assert.deepEqual(spell("shillelagh", "enchant").flag.cast, ["kindle.verdant"]);
  const mw = spell("magic-weapon", "enchant");
  assert.deepEqual(mw.flag.cast, ["disk.gold"]); assert.deepEqual(mw.flag.impact, ["kindle.gold"]);
  assert.ok(spell("guidance").flag.sound.includes("sound.inspire-gold"), "the weave's own sound, distance variant at play time");
});

test("class features by identifier: bardic inspiration weaves, second wind, action surge and relentless endurance surge (the heals fall back to the gold rise)", () => {
  const feat = (name, id, type = "utility", o = {}) => { const t = thing("feat", name, id); return R(t, act(t, { type, ...o })); };
  const bi = feat("Bardic Inspiration", "bardic-inspiration", "utility", { name: "Inspire" });
  assert.equal(bi.source, "item"); assert.deepEqual(bi.flag.travel, ["inspire.gold"]);
  assert.deepEqual(feat("Second Wind", "second-wind", "heal").flag.cast, ["surge.steel", "rise.gold"]);
  assert.deepEqual(feat("Relentless Endurance", "relentless-endurance", "heal", { name: "Relentlessly Endure" }).flag.cast, ["surge.steel", "rise.gold"]);
  assert.deepEqual(feat("Action Surge", "action-surge").flag.cast, ["surge.steel"]);
  // creature copies: names with extras, no identifier
  assert.deepEqual(feat("Second Wind (Recharges after a Short or Long Rest)", "", "heal").flag.cast, ["surge.steel", "rise.gold"]);
  assert.deepEqual(feat("Action Surge (1/Day)", "").flag.cast, ["surge.steel"]);
  assert.deepEqual(feat("Bardic Inspiration (d8)", "").flag.travel, ["inspire.gold"]);
  assert.deepEqual(feat("Divine Smite", "divine-smite", "damage").flag.impact, ["smite.gold"], "the 2014 feat");
});

test("channel divinity: Turn Undead (2024 activity on Channel Divinity, 2014 its own feat) and Divine Spark's save; Divine Spark's heal keeps the heal rise", () => {
  const cd = thing("feat", "Channel Divinity", "channel-divinity-cleric");
  const turn = R(cd, act(cd, { type: "save", name: "Turn Undead" }));
  assert.equal(turn.source, "feature"); assert.deepEqual(turn.flag.cast, ["turn.gold"]);
  const old = thing("feat", "Channel Divinity: Turn Undead", "channel-divinity-turn-undead");
  assert.deepEqual(R(old, act(old, { type: "save", name: "" })).flag.cast, ["turn.gold"]);
  assert.deepEqual(R(cd, act(cd, { type: "save", name: "Divine Spark: Save" })).flag.impact, ["smite.gold", "impact.gold"]);
  const heal = R(cd, act(cd, { type: "heal", name: "Divine Spark: Heal" }));
  assert.equal(heal.shape, "heal-item");
  const sense = thing("feat", "Channel Divinity", "channel-divinity-paladin");
  assert.notEqual(R(sense, act(sense, { name: "Divine Sense" }))?.source, "feature");
});

test("the batch 2 tables are well formed: keys, kinds (no stretching key as a cast), and every enchantBuffs list is a list of keys", () => {
  const key = /^[a-z0-9-]+\.(?:[a-z0-9-]|\{c\})+$/;
  for (const [id, v] of Object.entries(DATA.enchantBuffs)) { assert.ok(Array.isArray(v) && v.length, id); for (const k of v) assert.match(k, key, `${id}: ${k}`); }
  for (const [n, id] of Object.entries(DATA.effectNames)) assert.ok(DATA.buffs[id], `${n} -> ${id}`);
  const kinds = { "inspire.gold": "projectile", "turn.gold": "burst", "smite.gold": "impact", "brand.verdant": "impact", "brand.grave": "impact", "surge.steel": "aura", "kindle.verdant": "aura", "kindle.gold": "aura", "disk.gold": "disk" };
  assert.deepEqual(A.keysProblems(DATA, kinds), []);
});

test("playAuto: second wind plays the surge on the fighter; bardic inspiration weaves to the target", async () => {
  reset();
  const sw = thing("feat", "Second Wind", "second-wind");
  assert.equal(await A.playAuto(act(sw, { type: "heal" }), "use", { results: {} }), true);
  assert.ok(calls().flatMap((r) => flat(r, "file")).includes("ddt-vault.surge.steel"));
  reset();
  const bi = thing("feat", "Bardic Inspiration", "bardic-inspiration");
  f.game.user.targets = new Set([{ ...token("ally"), center: { x: 300, y: 0 }, x: 300 }]);
  assert.equal(await A.playAuto(act(bi, { name: "Inspire" }), "use", { results: {} }), true);
  assert.ok(calls().flatMap((r) => flat(r, "file")).includes("ddt-vault.inspire.gold"));
});
