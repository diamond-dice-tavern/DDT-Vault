import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// Live-test findings on v0.19.0-alpha.1: the 2014 (D&D Beyond) energy protection names, one mark per key whatever number of effects
// ask for it, an enchanted item deleted takes its mark along, sound keys by their full registered name, 2014 Beacon of Hope.
const KNOWN = ["invisible.mist", "sound.invisible-mist", "sound.mark-off-mist", "kindle.gold", "aura.gold", "flask.ember", "sound.flask-ember-15ft", "sound.flask-ember-30ft",
  "inspire.gold", "sound.inspire-gold-05ft", "sound.inspire-gold-30ft", "halo.gold", "disk.gold", "rise.gold"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "ours", "ddt-vault.folder": "t", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: {}, kinds: { "flask.ember": "projectile", "inspire.gold": "projectile" } } } });
const A = await import("../module/scripts/auto-fx.mjs");
const FX = await import("../module/scripts/fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
A.setAutoData(DATA);
globalThis.canvas = { scene: { id: "s", grid: { size: 100, distance: 5 } }, grid: { size: 100 }, tokens: { placeables: [] } };
const S = f.sequencer.Sequencer, em = S.EffectManager, db = S.Database;
const calls = () => f.sequencer.record.calls;
const names = (row) => row.map((c) => c[0]);
const flat = (row, n) => row.filter((c) => c[0] === n).map((c) => c[1]);
const files = () => calls().flatMap((r) => flat(r, "file"));
const marks = () => calls().filter((r) => names(r).includes("persist"));
const reset = () => { A.resetEnding(); calls().length = 0; f.sequencer.record.log.length = 0; f.game.user.targets = new Set(); em.persisted = []; em.ended = []; db.partial.length = 0; };
const withUuids = async (map, fn) => { globalThis.fromUuidSync = (u) => map[u] ?? null; try { return await fn(); } finally { delete globalThis.fromUuidSync; } };
const up = (e) => em.persisted.push({ data: { name: `ddt-auto-e:${e.uuid}` } });

const token = (id) => ({ id, center: { x: 0, y: 0 }, x: 0, y: 0, actor: { system: { attributes: { ac: { value: 12 } } } }, document: { id, texture: { src: "t.webp" } }, mesh: { destroyed: false, texture: { valid: true } } });
let n = 0;
function actor(tokId = "t") {
  const t = token(tokId);
  return { documentName: "Actor", uuid: `Actor.a${++n}`, effects: [], items: [], getActiveTokens: () => [t], getDependentTokens: () => [{ parent: { id: "s" } }] };
}
const effect = (a, name, o = {}) => { const e = { uuid: `${a.uuid}.ActiveEffect.${name.replace(/\W/g, "")}${++n}`, id: `e${n}`, name, statuses: new Set(), origin: null, disabled: false, flags: {}, parent: a, ...o }; a.effects.push(e); return e; };
const itemOf = (a, name) => { const it = { documentName: "Item", uuid: `${a.uuid}.Item.${name}`, name, parent: a, actor: a, effects: [] }; a.items.push(it); return it; };
const onItem = (it, name, o = {}) => { const e = { uuid: `${it.uuid}.ActiveEffect.${name.replace(/\W/g, "")}`, id: name, name, statuses: new Set(), origin: null, disabled: false, transfer: false, type: "base", flags: {}, parent: it, ...o }; it.effects.push(e); return e; };
const remove = (a, e) => { a.effects = a.effects.filter((x) => x !== e); };

test("2014 (D&D Beyond) names: Protection from Fire and the rest, Resistance: <type>, plain Resistance; the 2024 names keep their colours", async () => {
  const a = actor();
  const by = (name, origin = null) => A.markFor(effect(a, name, { origin }), DATA);
  for (const [t, c] of [["Fire", "ember"], ["Cold", "frost"], ["Lightning", "azure"], ["Acid", "bile"], ["Thunder", "amber"]]) {
    assert.equal(by(`Protection from ${t}`)?.[0], `ward-ring.${c}`, `Protection from ${t}`);
    assert.equal(by(`Resistance: ${t}`)?.[0], `ward-ring.${c}`, `Resistance: ${t}`);
  }
  for (const t of ["Poison", "Necrotic", "Radiant", "Bludgeoning", "Piercing", "Slashing", "Psychic"]) assert.ok(by(`Resistance: ${t}`)?.[0]?.startsWith("ward-ring."), t);
  await withUuids({ "Actor.c.Item.res": { identifier: "resistance" } }, () => {
    assert.deepEqual(by("Resistance", "Actor.c.Item.res"), DATA.buffs[DATA.effectNames.resistance], "2014 Resistance: its own aura");
    assert.equal(by("Resistance", "Actor.c.Item.res").at(-1).startsWith("aura."), true);
    assert.equal(by("Fire Protection", "Actor.c.Item.res")?.[0], "ward-ring.ember", "2024 Resistance's per-type effect is not swallowed by the spell's identifier");
  });
});

test("two effects asking for the same mark (a ring's own Invisible effect and the core Invisible status) draw it once; the second is carried", async () => {
  reset();
  const a = actor();
  const ring = effect(a, "Invisible (Ring)", { statuses: new Set(["invisible"]) });
  const core = effect(a, "Invisible", { statuses: new Set(["invisible"]) });
  assert.equal(await A.onCreateEffect(ring, S), true);
  up(ring);
  assert.equal(await A.onCreateEffect(core, S), false, "already drawn by the ring's effect");
  assert.equal(marks().length, 1);
  // both at once, as an activity that applies both does
  reset();
  const b = actor();
  const e1 = effect(b, "Invisible (Cloak)", { statuses: new Set(["invisible"]) }), e2 = effect(b, "Invisible", { statuses: new Set(["invisible"]) });
  const r = await Promise.all([A.onCreateEffect(e1, S), A.onCreateEffect(e2, S)]);
  assert.deepEqual(r, [true, false], "the first to start draws it");
  assert.equal(marks().length, 1);
});

test("the mark ends only with the last effect that asks for it: the first ending hands it on quietly (no off-cue, no on-cue), the last one ends it with the off-cue", async () => {
  reset();
  const a = actor();
  const ring = effect(a, "Invisible (Ring)", { statuses: new Set(["invisible"]) });
  const core = effect(a, "Invisible", { statuses: new Set(["invisible"]) });
  await A.onCreateEffect(ring, S); up(ring);
  await A.onCreateEffect(core, S);
  calls().length = 0;
  remove(a, ring);
  assert.equal(await A.onDeleteEffect(ring, S), true);
  assert.deepEqual(em.ended.map((x) => x.name), [`ddt-auto-e:${ring.uuid}`]);
  const handed = marks();
  assert.equal(handed.length, 1, "the core status carries it on");
  assert.deepEqual(flat(handed[0], "name"), [`ddt-auto-e:${core.uuid}`]);
  assert.ok(!files().includes("ddt-vault.sound.mark-off-mist"), "no off-cue: the mark is still there");
  assert.ok(!files().includes("ddt-vault.sound.invisible-mist"), "no on-cue either");
  up(core); calls().length = 0;
  remove(a, core);
  assert.equal(await A.onDeleteEffect(core, S), true);
  assert.equal(marks().length, 0);
  assert.ok(files().includes("ddt-vault.sound.mark-off-mist"), "the last one: off-cue");
});

test("switching the carrying effect off hands the mark on too; switching it on again does not add a second", async () => {
  reset();
  const a = actor();
  const x = effect(a, "Invisible (Ring)", { statuses: new Set(["invisible"]) }), y = effect(a, "Invisible", { statuses: new Set(["invisible"]) });
  await A.onCreateEffect(x, S); up(x);
  await A.onCreateEffect(y, S);
  calls().length = 0;
  x.disabled = true;
  await A.onUpdateEffect(x, { disabled: true }, S);
  assert.equal(marks().length, 1); up(y);
  calls().length = 0;
  x.disabled = false;
  assert.equal(await A.onUpdateEffect(x, { disabled: false }, S), false);
  assert.equal(marks().length, 0);
});

test("after a reload: duplicate marks of one key on one actor are ended down to one, and no extra copy is started", async () => {
  reset();
  const a = actor();
  const x = effect(a, "Invisible (Ring)", { statuses: new Set(["invisible"]) }), y = effect(a, "Invisible", { statuses: new Set(["invisible"]) });
  up(x); up(y);
  globalThis.canvas.tokens.placeables = [{ actor: a }];
  const r = await withUuids({ [x.uuid]: x, [y.uuid]: y }, () => A.sweepMarks(S, { start: true }));
  assert.deepEqual(r, { ended: 1, started: 0 });
  assert.deepEqual(em.ended.map((e) => e.name), [`ddt-auto-e:${y.uuid}`]);
  assert.equal(marks().length, 0);
  // a second sweep (canvasReady, then sequencerEffectManagerReady) changes nothing
  em.ended = [];
  const again = await withUuids({ [x.uuid]: x, [y.uuid]: y }, () => A.sweepMarks(S, { start: true }));
  assert.deepEqual(again, { ended: 0, started: 0 });
  globalThis.canvas.tokens.placeables = [];
});

test("different keys on one actor are not merged: haste and invisibility both show", async () => {
  reset();
  const a = actor();
  const inv = effect(a, "Invisible", { statuses: new Set(["invisible"]) });
  const gold = effect(a, "Divine Favor");
  await A.onCreateEffect(inv, S); up(inv);
  assert.equal(await A.onCreateEffect(gold, S), true);
  assert.equal(marks().length, 2);
});

test("an enchanted weapon deleted (deleteItem) ends its mark; so does a Rage feat deleted while raging", async () => {
  reset();
  const a = actor();
  const sword = itemOf(a, "sword");
  const mw = onItem(sword, "Magic Weapon +1", { type: "enchantment", origin: "Actor.c.Item.mw.Activity.e1" });
  await withUuids({ "Actor.c.Item.mw.Activity.e1": { item: { identifier: "magic-weapon" } } }, async () => {
    assert.equal(await A.onCreateEffect(mw, S), true);
    up(mw);
    assert.equal(await A.onDeleteItem(sword, S), 1);
  });
  assert.deepEqual(em.ended.map((x) => x.name), [`ddt-auto-e:${mw.uuid}`]);
  assert.equal(await A.onDeleteItem({ documentName: "Item", effects: [] }, S), 0);
  const reg = installFoundry({ isGM: true, sequencer: true, settings: { "ddt-vault.autoFx": "fill", "ddt-vault.fx": "on" } });
  A.registerAutoFx();
  assert.ok(reg.hooks.handlers("deleteItem").length >= 1, "deleteItem is wired");
  reg.restore();
  globalThis.Sequencer = S; globalThis.game = f.game;
});

test("sound keys are looked up by their full registered names: no key relies on Sequencer's partial prefix match", async () => {
  reset();
  assert.equal(FX.entryExact(S, "ddt-vault.sound.flask-ember-15ft"), true);
  assert.equal(FX.entryExact(S, "ddt-vault.sound.flask-ember"), false, "a partial segment is not an entry");
  assert.equal(FX.entryExact({ Database: { flattenedEntries: ["ddt-vault.arrow.steel.05ft"] } }, "ddt-vault.arrow.steel"), true, "a dot-delimited parent is");
  assert.deepEqual(db.partial, []);
  const oil = { type: "consumable", name: "Oil", flags: {}, identifier: "oil", system: { identifier: "oil" } };
  const src = token("src");
  f.game.user.targets = new Set([{ ...token("t"), center: { x: 300, y: 0 }, x: 300 }]);
  await A.playAuto({ id: "a1", type: "attack", item: oil, actor: { getActiveTokens: () => [src] }, damage: { parts: [] }, duration: {}, target: {}, attack: { type: { value: "ranged" } } }, "attack", { rolls: [{ total: 15, options: {} }] }, S);
  assert.ok(files().some((k) => /^ddt-vault\.sound\.flask-ember-\d\dft$/.test(k)), "the distance variant plays");
  const bi = { type: "feat", name: "Bardic Inspiration", flags: {}, identifier: "bardic-inspiration", system: { identifier: "bardic-inspiration" } };
  await A.playAuto({ id: "a2", type: "utility", name: "Inspire", item: bi, actor: { getActiveTokens: () => [src] }, damage: { parts: [] }, duration: {}, target: {} }, "use", { results: {} }, S);
  const a = actor();
  const inv = effect(a, "Invisible", { statuses: new Set(["invisible"]) });
  await A.onCreateEffect(inv, S); up(inv);
  await A.onDeleteEffect(inv, S);
  assert.deepEqual(db.partial, [], "nothing asked Sequencer by a partial name");
  f.game.user.targets = new Set();
});

test("2014 Beacon of Hope (its activity applies no effect) plays the gold halo on the targets; a version whose activity applies Hopeful leaves it to the mark", () => {
  const boh = { type: "spell", name: "Beacon of Hope", flags: {}, identifier: "beacon-of-hope", system: { identifier: "beacon-of-hope", school: "abj" } };
  const act = (effects) => ({ id: "a1", type: "utility", item: boh, actor: { getActiveTokens: () => [] }, damage: { parts: [] }, duration: {}, target: {}, effects });
  const old = A.resolveRecipe(boh, act([]), DATA);
  assert.equal(old.source, "spell"); assert.deepEqual(old.flag.impact, ["halo.gold"]);
  assert.ok(!("noEffects" in old.flag), "the rule is not part of the played entry");
  assert.notEqual(A.resolveRecipe(boh, act([{ _id: "x" }]), DATA)?.source, "spell");
});
