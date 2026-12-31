import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./helpers/foundry-fake.mjs";

const f = installFoundry({ isGM: true, sequencer: true, settings: { "ddt-vault.fx": "on", "ddt-vault.folder": "ddt-vault/tokens", "ddt-vault.fxReady": { tree: {}, durations: {} } } });
const fx = await import("../module/scripts/fx.mjs");
const B = await import("../module/scripts/fx-browser.mjs");
const grid = { size: 100, distance: 5 };
const setReady = (ready) => f.game.settings.store.set("ddt-vault.fxReady", ready);
const keys = (...k) => new Set(k);
const names = (row) => row.map((c) => c[0]);

test("templateOf (a): a dnd5e 6 line region keeps length and width; an older ray template too", () => {
  const t = fx.templateOf({ shapes: [{ type: "line", x: 100, y: 200, rotation: 90, length: 600, width: 100 }] }, grid);
  assert.equal(t.type, "line"); assert.equal(t.length, 600); assert.equal(t.width, 100);
  const old = fx.templateOf({ x: 1, y: 2, direction: 0, distance: 30, width: 5, t: "ray" }, grid);
  assert.equal(old.type, "line"); assert.equal(old.length, 600); assert.equal(old.width, 100);
});

test("plan (b): a wall key on a line template stretches from the start to the far end (Sequencer picks the 30/60 ft take)", () => {
  const line = { x: 100, y: 100, rotation: 90, length: 600, width: 100, type: "line" };
  const steps = fx.plan({ impact: "wall.ember" }, { targets: [], templates: [line], known: keys("wall.ember"), durations: {}, mode: "on" });
  assert.deepEqual(steps, [{ role: "impact", db: "wall.ember", at: { x: 100, y: 100 }, to: { x: 100, y: 700 }, wait: null }]);
  fx.run(steps, f.sequencer.Sequence, null);
  const row = f.sequencer.record.calls.at(-1);
  assert.ok(names(row).includes("stretchTo"), "a ranged key is stretched, never scaled");
  assert.ok(!names(row).includes("scale"));
});

test("plan (c): a ranged key with no target and no line is skipped with a note, never played bare", () => {
  const notes = [];
  const steps = fx.plan({ impact: "wall.ember" }, { targets: [{ center: { x: 1, y: 1 } }], templates: [], known: keys("wall.ember"), durations: {}, mode: "on", notes });
  assert.deepEqual(steps, []);
  assert.equal(notes.length, 1);
  // a key the registered tree says is ranged counts too, whatever its name
  const n2 = [];
  assert.deepEqual(fx.plan({ cast: "disk.azure" }, { targets: [], templates: [], known: keys("disk.azure"), durations: {}, mode: "on", ranged: keys("disk.azure"), notes: n2 }), []);
  assert.equal(n2.length, 1);
  // a plain key is untouched
  assert.equal(fx.plan({ cast: "disk.azure" }, { targets: [], templates: [], known: keys("disk.azure"), durations: {}, mode: "on" }).length, 1);
});

test("rangedKeys reads the stored tree for distance variants", () => {
  const tree = { wall: { ember: { file: { "30ft": "a", "60ft": "b" } } }, disk: { azure: { file: "x" } }, bolt: { ember: { file: { "05ft": ["a", "b"] } } } };
  assert.deepEqual([...fx.rangedKeys(tree)].sort(), ["bolt.ember", "wall.ember"]);
  assert.deepEqual([...fx.rangedKeys(undefined)], []);
});

test("playOnCanvas (c): a wall with no target is drawn from the token along its facing, never bare", async () => {
  const s = f.sequencer;
  s.Sequencer.Database.registerEntries("ddt-vault", { wall: { ember: { file: { "30ft": "a", "60ft": "b" } } } });
  setReady({ tree: { wall: { ember: { file: { "30ft": "a", "60ft": "b" } } } }, durations: {} });
  globalThis.canvas = { grid: { size: 100 }, tokens: { controlled: [{ center: { x: 500, y: 500 }, document: { rotation: 0 } }] } };
  globalThis.ui = { notifications: { warn() {} } };
  const c = { id: "wall-ember", family: "wall", colour: "ember", kind: "wall", title: "w", tier: 0, files: [] };
  const before = s.record.calls.length;
  const ok = await B.playOnCanvas(c, { list: [c], have: new Map(), patron: {} }, undefined, s.Sequencer);
  assert.equal(ok, true);
  const row = s.record.calls.slice(before).find((r) => names(r).includes("stretchTo"));
  assert.ok(row, "stretched");
  assert.deepEqual(row.find((x) => x[0] === "stretchTo")[1], { x: 500, y: 500 + 600 }, "30 ft along the facing (down at rotation 0)");
});

test("sounds (d): markers are stripped from sound entries and from an older stored tree; a sound is given its length", () => {
  const fam = { id: "sound-whoosh-1", family: "sound", colour: "whoosh-1", kind: "sound", tier: 0, markers: { loop: { start: 1, end: 2 }, forcedEnd: 3 },
    files: [{ key: "fx/sound-whoosh-1/a-0123456789.ogg", type: "audio", duration: 700, bytes: 1 }] };
  const tree = fx.entriesOf([fam], new Map([[fam.id, new Set(["a-0123456789.ogg"])]]), "r");
  assert.equal("_markers" in tree.sound["whoosh-1"], false);
  const old = { sound: { "whoosh-1": { file: "x", _markers: { forcedEnd: 3 } } }, disk: { azure: { file: "y", _markers: { forcedEnd: 5 } } } };
  const clean = fx.withoutSoundMarkers(old);
  assert.equal("_markers" in clean.sound["whoosh-1"], false);
  assert.ok("_markers" in clean.disk.azure, "other families keep theirs");
  assert.ok("_markers" in old.sound["whoosh-1"], "the stored tree is not mutated");
  fx.registerTree(old);
  assert.equal("_markers" in f.sequencer.Sequencer.Database.registered.at(-1)[1].sound["whoosh-1"], false);
  const steps = fx.plan({ sound: "sound.whoosh-1" }, { targets: [], templates: [], known: keys("sound.whoosh-1"), durations: { "sound.whoosh-1": 700 }, mode: "on" });
  fx.run(steps, f.sequencer.Sequence, null);
  const row = f.sequencer.record.calls.at(-1);
  assert.deepEqual(row.find((x) => x[0] === "duration"), ["duration", 700]);
});

const activity = (over = {}) => {
  const item = { uuid: "Actor.a.Item.i", flags: { "ddt-vault": { fx: { "*": { cast: "disk.azure", travel: "bolt.ember", impact: "burst.ember" } } } }, system: {} };
  return { id: "act", item, duration: { concentration: true }, actor: { getActiveTokens: () => [{ center: { x: 100, y: 100 } }] }, ...over };
};
const reg = () => f.sequencer.Sequencer.Database.registerEntries("ddt-vault", { disk: { azure: { file: "d" } }, bolt: { ember: { file: "b" } }, burst: { ember: { file: "x" } } });
const target = { center: { x: 500, y: 100 }, document: {} };

test("held (e): a concentration cast persists and names its disk and beam, the impact starts by delay, and ending the concentration effect ends them", async () => {
  reg();
  setReady({ tree: {}, durations: { "disk.azure": 3000, "bolt.ember": 1000 } });
  f.user.targets = new Set([target]);
  const ended = [];
  f.sequencer.Sequencer.EffectManager = { endEffects: (q) => ended.push(q) };
  const before = f.sequencer.record.calls.length;
  assert.equal(await fx.playFx(activity(), { templates: [] }, f.sequencer.Sequencer), true);
  const rows = f.sequencer.record.calls.slice(before);
  const [cast, travel, impact] = rows;
  for (const r of [cast, travel]) { assert.ok(names(r).includes("persist")); assert.ok(names(r).includes("name")); assert.ok(!names(r).includes("waitUntilFinished"), "a persistent effect never finishes, so nothing waits on it"); }
  const name = cast.find((x) => x[0] === "name")[1];
  assert.equal(travel.find((x) => x[0] === "name")[1], name);
  assert.ok(!names(impact).includes("persist"), "the burst plays once");
  assert.equal(impact.find((x) => x[0] === "delay")[1], 1500 + 750);
  assert.equal(travel.find((x) => x[0] === "delay")[1], 1500);
  // another effect being deleted, or none held for it, does nothing
  assert.equal(fx.onDeleteEffect({ flags: { dnd5e: { item: { uuid: "Actor.a.Item.other" } } } }, f.sequencer.Sequencer), 0);
  assert.deepEqual(ended, []);
  assert.equal(fx.onDeleteEffect({ flags: { dnd5e: { item: { uuid: "Actor.a.Item.i" } } } }, f.sequencer.Sequencer), 1);
  assert.deepEqual(ended, [{ name }]);
  assert.equal(fx.onDeleteEffect({ flags: { dnd5e: { item: { uuid: "Actor.a.Item.i" } } } }, f.sequencer.Sequencer), 0, "ended once");
});

test("held (e): without concentration it plays once as before; the deleteActiveEffect hook is registered and returns early when nothing is held", async () => {
  reg();
  f.user.targets = new Set([target]);
  const before = f.sequencer.record.calls.length;
  await fx.playFx(activity({ duration: { concentration: false } }), { templates: [] }, f.sequencer.Sequencer);
  for (const r of f.sequencer.record.calls.slice(before)) assert.ok(!names(r).includes("persist"));
  fx.registerFx();
  const h = f.hooks.handlers("deleteActiveEffect");
  assert.equal(h.length, 1);
  let read = false;
  h[0]({ get flags() { read = true; return {}; } });
  assert.equal(read, false, "nothing held: the effect is not even read");
});
