// The shared Foundry fakes behave like the v14 originals they stand in for (see the header of helpers/foundry-fake.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { Collection, collectionOf, fakeHooks, fakeSettings, fakeUsers, fakeSequencer, installFoundry } from "./helpers/foundry-fake.mjs";

test("Collection: iterates values, has contents/find/filter/map/getName, no flatMap; strict get throws", () => {
  const c = collectionOf([{ id: "a", name: "Ann" }, { id: "b", name: "Bo" }]);
  assert.deepEqual([...c].map((x) => x.id), ["a", "b"]);
  assert.equal(c.contents.length, 2);
  assert.equal(c.find((x) => x.name === "Bo").id, "b");
  assert.deepEqual(c.filter((x) => x.id === "a").map((x) => x.name), ["Ann"]);
  assert.equal(c.getName("Ann").id, "a");
  assert.equal(c.some((x) => x.id === "b"), true);
  assert.equal(c.every((x) => x.id === "b"), false);
  assert.equal(c.reduce((s, x) => s + x.id, ""), "ab");
  assert.equal(typeof c.flatMap, "undefined");
  assert.equal(c.length, undefined);
  assert.throws(() => c.get("z", { strict: true }));
  assert.ok(new Collection() instanceof Map);
});

test("Hooks: on returns an id; off by id or fn; once runs once; call stops at false", () => {
  const h = fakeHooks();
  const seen = [];
  const id = h.on("x", (v) => seen.push(`a${v}`));
  h.once("x", (v) => seen.push(`o${v}`));
  h.on("x", () => false);
  h.on("x", () => seen.push("never"));
  assert.equal(typeof id, "number");
  assert.equal(h.call("x", 1), false);
  h.off("x", id);
  h.call("x", 2);
  assert.deepEqual(seen, ["a1", "o1"]);
  const fn = () => seen.push("c");
  h.on("y", fn); h.off("y", fn); h.callAll("y");
  assert.equal(seen.includes("c"), false);
});

test("settings: unknown keys throw as in Foundry; register gives the default; set is async, clones, calls onChange", async () => {
  const s = fakeSettings({ "ddt-vault.folder": "ddt-vault/tokens" });
  assert.equal(s.get("ddt-vault", "folder"), "ddt-vault/tokens");
  assert.throws(() => s.get("ddt-vault", "nope"), /not a registered game setting/);
  let changed;
  s.register("ddt-vault", "patron", { scope: "world", default: null, onChange: (v) => { changed = v; } });
  assert.equal(s.get("ddt-vault", "patron"), null);
  const v = { tier: "x" };
  await s.set("ddt-vault", "patron", v);
  v.tier = "y";
  assert.deepEqual(s.get("ddt-vault", "patron"), { tier: "x" });
  assert.deepEqual(changed, { tier: "x" });
});

test("users: isActiveGM only for the active GM; a second GM is not active GM", () => {
  assert.equal(fakeUsers({ isGM: true }).user.isActiveGM, true);
  const { user, users } = fakeUsers({ isGM: true, activeGM: "gm2", others: [{ id: "gm2", isGM: true }] });
  assert.equal(user.isGM, true);
  assert.equal(user.isActiveGM, false);
  assert.equal(users.get("gm2").isActiveGM, true);
  assert.equal(fakeUsers({ isGM: false }).user.isActiveGM, false);
});

test("Sequencer: periods refused in a namespace; prefix match like the real Database; getEntry; Sequence logs sections", async () => {
  const { Sequencer, Sequence, record } = fakeSequencer();
  const db = Sequencer.Database;
  assert.throws(() => db.registerEntries("ddt.vault", {}));
  db.registerEntries("ddt-vault", { bolt: { ember: { file: "a.webm" } }, sound: { "bolt-ember-60ft": ["a.ogg", "b.ogg"] } }, false, true);
  assert.equal(db.entryExists("ddt-vault.bolt.ember"), true);
  assert.equal(db.entryExists("ddt-vault.sound.bolt-ember"), true, "partial-prefix match, as Sequencer 4.x");
  assert.equal(db.entryExists("ddt-vault.bolt.azure"), false);
  assert.deepEqual(db.getEntry("ddt-vault.bolt.ember"), { file: "a.webm" });
  assert.equal(db.getEntry("ddt-vault.nope", { softFail: true }), false);
  await new Sequence().sound().file("x").volume(0.5).effect().file("y").play();
  assert.deepEqual(record.log, ["sound", "effect"]);
  assert.deepEqual(record.calls[0], [["file", "x"], ["volume", 0.5]]);
  assert.equal(record.played, 1);
});

test("installFoundry: puts the globals in place and restore() puts back what was there", () => {
  const before = globalThis.game;
  const f = installFoundry({ isGM: false, settings: { "ddt-vault.fx": "on" }, sequencer: ["ddt-vault.bolt.ember"] });
  try {
    assert.equal(game.user.isGM, false);
    assert.equal(game.settings.get("ddt-vault", "fx"), "on");
    assert.equal(globalThis.Sequencer.Database.entryExists("ddt-vault.bolt"), true);
    assert.equal(typeof globalThis.Sequence, "function");
  } finally { f.restore(); }
  assert.equal(globalThis.game, before);
  assert.equal(globalThis.Sequencer, undefined);
});
