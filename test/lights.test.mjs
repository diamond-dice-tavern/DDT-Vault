import test from "node:test";
import assert from "node:assert/strict";

const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] = f) };
const updates = [];
const tok = (id, actorId, light = { bright: 0, dim: 0, color: null, alpha: 0.5, animation: { type: null } }, flags = {}, isOwner = true) => ({ id, actorId, light, flags, isOwner });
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
