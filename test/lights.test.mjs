import test from "node:test";
import assert from "node:assert/strict";

const hooks = {};
const live = new Map(); let hookSeq = 0;
globalThis.Hooks = { on: (n, f) => { const id = ++hookSeq; live.set(id, { n, f }); hooks[n] = f; return id; }, off: (n, id) => { const h = live.get(id); live.delete(id); if (h && hooks[n] === h.f) delete hooks[n]; } };
const liveOf = (n) => [...live.values()].filter((h) => h.n === n);
const updates = [];
const tok = (id, actorId, light = { bright: 0, dim: 0, color: null, alpha: 0.5, animation: { type: null } }, flags = {}, isOwner = true, actorLink = true) => ({ id, actorId, light, flags, isOwner, actorLink });
let tokens = [];
globalThis.canvas = { scene: { tokens: { filter: (f) => tokens.filter(f) }, updateEmbeddedDocuments: async (_n, u) => { updates.push(u); } } };
const l = await import("../module/scripts/lights.mjs");
l.registerLights();

const LIGHT = { activity: "kin", bright: 10, dim: 20, color: "#ffd27a", animation: { type: "torch", speed: 2, intensity: 2 } };
const item = { flags: { "ddt-vault": { light: LIGHT } } };
const kindle = { id: "kin", item, actor: { id: "a1" } };

test("lightOf: only the activity the flag names", () => {
  assert.equal(l.lightOf(item, kindle), LIGHT);
  assert.equal(l.lightOf(item, { id: "other" }), null);
  assert.equal(l.lightOf({ flags: {} }, kindle), null);
  assert.equal(l.lightOf(null, kindle), null);
});

test("toggleUpdate: on keeps what the token had; used again restores it", () => {
  const before = { bright: 0, dim: 5, color: "#fff", alpha: 0.3, animation: { type: "pulse" } };
  const on = l.toggleUpdate({ light: before, flags: {} }, LIGHT);
  assert.deepEqual([on.light.bright, on.light.dim, on.light.color, on.light.animation.type], [10, 20, "#ffd27a", "torch"]);
  assert.deepEqual(on["flags.ddt-vault.lightBefore"], { bright: 0, dim: 5, color: "#fff", alpha: 0.3, animation: { type: "pulse" } });
  const off = l.toggleUpdate({ light: on.light, flags: { "ddt-vault": { lightBefore: on["flags.ddt-vault.lightBefore"] } } }, LIGHT);
  assert.deepEqual(off.light, before);
  assert.equal(off["flags.ddt-vault.-=lightBefore"], null);
});

test("postUseActivity: lights the actor's own tokens in this scene, and nothing else", async () => {
  updates.length = 0;
  tokens = [tok("t1", "a1"), tok("t2", "a2"), tok("t3", "a1", undefined, {}, false)];
  assert.equal(await l.useLight(kindle), true);
  assert.deepEqual(updates[0].map((u) => u._id), ["t1"], "only an owned token of the wielder");
  assert.equal(updates[0][0].light.bright, 10);
});

test("failure paths: another activity, no flag, no tokens, no scene change nothing", async () => {
  updates.length = 0; tokens = [tok("t1", "a1")];
  assert.equal(await l.useLight({ id: "x", item, actor: { id: "a1" } }), false);
  assert.equal(await l.useLight({ id: "kin", item: { flags: {} }, actor: { id: "a1" } }), false);
  tokens = [];
  assert.equal(await l.useLight(kindle), false);
  const scene = canvas.scene; canvas.scene = null;
  assert.equal(await l.useLight(kindle), false);
  canvas.scene = scene;
  assert.equal(updates.length, 0);
  assert.equal(typeof hooks["dnd5e.postUseActivity"], "function");
});

test("toggleUpdate on v14 removes the kept light with ForcedDeletion, not the deprecated -= key", () => {
  class ForcedDeletion {}
  globalThis.foundry = { data: { operators: { ForcedDeletion } } };
  try {
    const off = l.toggleUpdate({ light: {}, flags: { "ddt-vault": { lightBefore: { bright: 0, dim: 0 } } } }, LIGHT);
    assert.ok(off["flags.ddt-vault.lightBefore"] instanceof ForcedDeletion);
    assert.equal("flags.ddt-vault.-=lightBefore" in off, false);
  } finally { delete globalThis.foundry; }
});

test("a synthetic token actor lights only its own token, not the base actor's linked tokens", async () => {
  updates.length = 0;
  const mineTok = tok("syn", "a1", undefined, {}, true, false); mineTok.parent = canvas.scene;
  tokens = [tok("t1", "a1"), mineTok];
  assert.equal(await l.useLight({ id: "kin", item, actor: { id: "a1", isToken: true, token: mineTok } }), true);
  assert.deepEqual(updates[0].map((u) => u._id), ["syn"]);
  updates.length = 0;
  assert.equal(await l.useLight(kindle), true);
  assert.deepEqual(updates[0].map((u) => u._id), ["t1"], "the base actor skips unlinked tokens");
});

test("one decision per use: a mixed set (one lit, one not) all end in the same state", async () => {
  updates.length = 0;
  const lit = tok("lit", "a1", undefined, { "ddt-vault": { lightBefore: { bright: 0, dim: 0, color: null, alpha: 0.5, animation: { type: null } } } });
  tokens = [lit, tok("dark", "a1")];
  await l.useLight(kindle);
  assert.deepEqual(updates[0].map((u) => u._id), ["lit"], "first is lit, so the use switches off, and the dark one is left");
  updates.length = 0;
  tokens = [tok("dark", "a1"), lit];
  await l.useLight(kindle);
  assert.deepEqual(updates[0].map((u) => u._id), ["dark"], "first is dark, so the use switches on, the lit one is not re-kept");
});

test("a failing use is caught and logged, not an unhandled rejection", async () => {
  const warns = []; const w = console.warn; console.warn = (...a) => warns.push(a);
  const saved = canvas.scene.updateEmbeddedDocuments;
  canvas.scene.updateEmbeddedDocuments = async () => { throw new Error("nope"); };
  tokens = [tok("t1", "a1")];
  try { hooks["dnd5e.postUseActivity"](kindle); await new Promise((r) => setTimeout(r, 10)); } finally { console.warn = w; canvas.scene.updateEmbeddedDocuments = saved; }
  assert.equal(warns.length, 1);
});

test("shuttering the light ends the effects the item applied while lit, and only those", async () => {
  updates.length = 0;
  const deleted = [];
  const eff = (id, flags, origin) => ({ id, flags, origin });
  const lamp = { uuid: "Actor.a1.Item.lamp", flags: { "ddt-vault": { light: LIGHT } } };
  const actor = { id: "a1", effects: [eff("lit", { "ddt-vault": { whileLit: true } }, "Actor.a1.Item.lamp"), eff("other-item", { "ddt-vault": { whileLit: true } }, "Actor.a1.Item.other"),
    eff("plain", {}, "Actor.a1.Item.lamp")], deleteEmbeddedDocuments: async (_t, ids) => { deleted.push(...ids); } };
  const act = { id: "kin", item: lamp, actor };
  tokens = [tok("t1", "a1")];
  assert.equal(await l.useLight(act), true);           // lit: nothing is removed
  assert.deepEqual(deleted, []);
  tokens = [tok("t1", "a1", undefined, { "ddt-vault": { lightBefore: { bright: 0, dim: 0, color: null, alpha: 0.5, animation: { type: null } } } })];
  assert.equal(await l.useLight(act), true);           // shuttered
  assert.deepEqual(deleted, ["lit"], "the lamp's while-lit effect, not another item's or an ordinary one");
});

test("whileLit also matches an effect whose origin is one of the item's activities or its concentration, and an effect with no origin is left alone", () => {
  const lamp = { uuid: "Actor.a1.Item.lamp" };
  const mk = (o) => ({ flags: { "ddt-vault": { whileLit: true } }, origin: o });
  assert.equal(l.isWhileLit(mk("Actor.a1.Item.lamp"), lamp), true);
  assert.equal(l.isWhileLit(mk("Actor.a1.Item.lamp.Activity.kin"), lamp), true);
  assert.equal(l.isWhileLit(mk("Actor.a1.Item.lamp2"), lamp), false, "a different item whose id starts the same");
  assert.equal(l.isWhileLit(mk(null), lamp), false);
  assert.equal(l.isWhileLit({ flags: {}, origin: "Actor.a1.Item.lamp" }, lamp), false, "not flagged");
});

test("Midi applies the activity's effect after dnd5e.postUseActivity: a while-lit effect made just after the light is shuttered is removed too, and only for a moment", async () => {
  const lamp = { uuid: "Actor.a1.Item.lamp", flags: { "ddt-vault": { light: LIGHT } } };
  const actor = { id: "a1", effects: [], deleteEmbeddedDocuments: async () => {} };
  const act = { id: "kin", item: lamp, actor };
  tokens = [tok("t1", "a1", undefined, { "ddt-vault": { lightBefore: { bright: 0, dim: 0, color: null, alpha: 0.5, animation: { type: null } } } })];
  assert.equal(await l.useLight(act), true);
  assert.equal(typeof hooks.createActiveEffect, "function", "listening for the re-applied effect");
  const gone = [];
  const late = (id, flags, origin) => ({ id, parent: actor, flags, origin, delete: async () => { gone.push(id); } });
  await hooks.createActiveEffect(late("again", { "ddt-vault": { whileLit: true } }, "Actor.a1.Item.lamp.Activity.kin"));
  await hooks.createActiveEffect(late("plain", {}, "Actor.a1.Item.lamp.Activity.kin"));
  await hooks.createActiveEffect(late("elsewhere", { "ddt-vault": { whileLit: true } }, "Actor.a1.Item.lamp.Activity.kin")).then(() => {});
  assert.deepEqual(gone, ["again", "elsewhere"], "only while-lit effects of the lamp");
});

const LIT = { "ddt-vault": { lightBefore: { bright: 0, dim: 0, color: null, alpha: 0.5, animation: { type: null } } } };
const reapply = (actor, id) => ({ id, parent: actor, flags: { "ddt-vault": { whileLit: true } }, origin: "Actor.a9.Item.lamp.Activity.kin", delete: async () => { actor.gone.push(id); } });

test("off then on within the window: the cleanup hook is cancelled, so the effect Midi applies for the 'on' use stays", async () => {
  live.clear();
  const lamp = { uuid: "Actor.a9.Item.lamp", flags: { "ddt-vault": { light: LIGHT } } };
  const actor = { id: "a9", gone: [], effects: [], deleteEmbeddedDocuments: async () => {} };
  const act = { id: "kin", item: lamp, actor };
  tokens = [tok("t9", "a9", undefined, LIT)];
  await l.useLight(act);                                  // off
  assert.equal(liveOf("createActiveEffect").length, 1);
  tokens = [tok("t9", "a9")];
  await l.useLight(act);                                  // on
  assert.equal(liveOf("createActiveEffect").length, 0, "no hook left to delete the new effect");
  assert.equal(hooks.createActiveEffect, undefined);
  assert.deepEqual(actor.gone, []);
});

test("two offs in a row leave one cleanup hook, not two", async () => {
  live.clear();
  const lamp = { uuid: "Actor.a9.Item.lamp", flags: { "ddt-vault": { light: LIGHT } } };
  const actor = { id: "a9", gone: [], effects: [], deleteEmbeddedDocuments: async () => {} };
  const act = { id: "kin", item: lamp, actor };
  tokens = [tok("t9", "a9", undefined, LIT)];
  await l.useLight(act);
  await l.useLight(act);
  assert.equal(liveOf("createActiveEffect").length, 1);
  await hooks.createActiveEffect(reapply(actor, "x"));
  assert.deepEqual(actor.gone, ["x"]);
});
