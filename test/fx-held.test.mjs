import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry, fakeEffectManager } from "./helpers/foundry-fake.mjs";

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
  globalThis.canvas = { grid: { size: 100 }, scene: { grid: { size: 100, distance: 5 } }, tokens: { controlled: [{ center: { x: 500, y: 500 }, document: { rotation: 0 } }] } };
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
  assert.equal(fx.onDeleteEffect({ statuses: new Set(["concentrating"]), flags: { dnd5e: { item: { uuid: "Actor.a.Item.other" } } } }, f.sequencer.Sequencer), 0);
  assert.deepEqual(ended, []);
  assert.equal(fx.onDeleteEffect({ statuses: new Set(["concentrating"]), flags: { dnd5e: { item: { uuid: "Actor.a.Item.i" } } } }, f.sequencer.Sequencer), 1);
  assert.deepEqual(ended, [{ name }]);
  assert.equal(fx.onDeleteEffect({ statuses: new Set(["concentrating"]), flags: { dnd5e: { item: { uuid: "Actor.a.Item.i" } } } }, f.sequencer.Sequencer), 0, "ended once");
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

// ---- review fixes: held effects across reloads, concentration only, grid distance ----
const conc = (uuid, itemUuid = "Actor.a.Item.i") => ({ uuid, statuses: new Set(["concentrating"]), flags: { dnd5e: { item: { uuid: itemUuid } } } });
const tok = { id: "tok1", center: { x: 100, y: 100 }, document: {} };
const act2 = (over = {}) => activity({ actor: { uuid: "Actor.a", getActiveTokens: () => [tok] }, ...over });
const fresh = () => { f.sequencer.Sequencer.EffectManager = fakeEffectManager(); f.user.targets = new Set([target]); reg(); setReady({ tree: {}, durations: { "disk.azure": 3000, "bolt.ember": 1000 } }); };
const lastRows = (n) => f.sequencer.record.calls.slice(n);
const S = () => f.sequencer.Sequencer;
const heldNames = (rows) => rows.filter((r) => names(r).includes("persist")).map((r) => r.find((x) => x[0] === "name")[1]);

test("held (1): a concentration effect in the results names the held effects by its uuid, and the disk and beam attach to the caster token", async () => {
  fresh();
  const before = f.sequencer.record.calls.length;
  await fx.playFx(act2(), { templates: [], effects: [conc("Actor.a.ActiveEffect.c1")] }, S());
  const rows = lastRows(before);
  assert.deepEqual(heldNames(rows), ["ddt-held-e:Actor.a.ActiveEffect.c1", "ddt-held-e:Actor.a.ActiveEffect.c1"]);
  for (const r of rows.filter((x) => names(x).includes("persist"))) assert.ok(names(r).includes("attachTo"), "ends with the token");
  assert.ok(rows.filter((x) => !names(x).includes("persist")).every((r) => !names(r).includes("attachTo")), "the burst is not attached");
  // deleting that effect ends them by name
  assert.equal(fx.onDeleteEffect(conc("Actor.a.ActiveEffect.c1"), S()), 1);
  assert.deepEqual(S().EffectManager.ended, [{ name: "ddt-held-e:Actor.a.ActiveEffect.c1" }]);
});

test("held (1): with no effect uuid yet the name carries the item uuid and the token id", async () => {
  fresh();
  const before = f.sequencer.record.calls.length;
  await fx.playFx(act2(), { templates: [] }, S());
  const [n] = heldNames(lastRows(before));
  assert.match(n, /^ddt-held-i:Actor\.a\.Item\.i\|tok1#\d+$/);
  fx.endHeld("Actor.a.Item.i", S());
});

const world = (live) => { // fromUuidSync for what is alive
  globalThis.fromUuidSync = (u) => live[u] ?? null;
  globalThis.canvas = { scene: { grid: { size: 100, distance: 5 }, tokens: { get: (id) => (id === "tok1" ? {} : undefined) } } };
};
const persisted = (...n) => S().EffectManager.persisted.push(...n.map((name) => ({ data: { name } })));

test("held (1): on ready, persisted held effects whose concentration effect is gone end; live ones stay and are adopted; others untouched", () => {
  fresh();
  const em = S().EffectManager = fakeEffectManager();
  persisted("ddt-held-e:Actor.a.ActiveEffect.live", "ddt-held-e:Actor.a.ActiveEffect.dead", "ddt-held-i:Actor.a.Item.gone|tok1#3", "ddt-held-i:Actor.a.Item.i|tok9#4", "someone-elses");
  world({ "Actor.a.ActiveEffect.live": conc("Actor.a.ActiveEffect.live"), "Actor.a.Item.i": { uuid: "Actor.a.Item.i", actor: { effects: [] } } });
  f.users.activeGM; // the fake user is the active GM
  assert.equal(fx.sweepHeld(S()), 3);
  assert.deepEqual(em.ended.map((e) => e.name).sort(), ["ddt-held-e:Actor.a.ActiveEffect.dead", "ddt-held-i:Actor.a.Item.gone|tok1#3", "ddt-held-i:Actor.a.Item.i|tok9#4"]);
  assert.deepEqual(em.persisted.map((e) => e.data.name).sort(), ["ddt-held-e:Actor.a.ActiveEffect.live", "someone-elses"]);
  assert.equal(fx.heldCountFor("Actor.a.Item.i"), 1, "the live one is adopted, so deleting its concentration effect still ends it");
  assert.equal(fx.onDeleteEffect(conc("Actor.a.ActiveEffect.live"), S()), 1);
  assert.deepEqual(em.ended.at(-1), { name: "ddt-held-e:Actor.a.ActiveEffect.live" });
});

test("held (1): the item-uuid form lives while the actor still concentrates on the item; only the active GM sweeps; nothing persisted is cheap", () => {
  fresh();
  const em = S().EffectManager = fakeEffectManager();
  persisted("ddt-held-i:Actor.a.Item.i|tok1#1");
  world({ "Actor.a.Item.i": { uuid: "Actor.a.Item.i", actor: { effects: [conc("e1")] } } });
  assert.equal(fx.sweepHeld(S()), 0);
  assert.deepEqual(em.ended, []);
  const gu = globalThis.game.user;
  globalThis.game.user = { isActiveGM: false, isGM: true };
  try { persisted("ddt-held-e:Actor.a.ActiveEffect.dead"); assert.equal(fx.sweepHeld(S()), 0); assert.deepEqual(em.ended, [], "a client that is not the active GM does not sweep"); }
  finally { globalThis.game.user = gu; }
  S().EffectManager = fakeEffectManager();
  assert.equal(fx.sweepHeld(S()), 0, "nothing persisted");
});

test("held (1): ready and canvasReady sweep; deleting the actor or its token ends what it held, and does nothing when nothing is held", async () => {
  fresh();
  fx.registerFx();
  for (const h of ["ready", "canvasReady", "deleteActor", "deleteToken"]) assert.ok(f.hooks.handlers(h).length >= 1, h);
  const onActor = f.hooks.handlers("deleteActor").at(-1), onToken = f.hooks.handlers("deleteToken").at(-1);
  assert.doesNotThrow(() => { onActor({ uuid: "Actor.a" }); onToken({ actor: { uuid: "Actor.a" } }); }, "nothing held");
  await fx.playFx(act2(), { templates: [], effects: [conc("Actor.a.ActiveEffect.c2")] }, S());
  S().EffectManager.ended.length = 0; // a recast ends what an earlier test left held
  onActor({ uuid: "Actor.zzz" });
  assert.deepEqual(S().EffectManager.ended, [], "another actor's held effects stay");
  onToken({ actor: { uuid: "Actor.a" } });
  assert.deepEqual(S().EffectManager.ended, [{ name: "ddt-held-e:Actor.a.ActiveEffect.c2" }]);
  await fx.playFx(act2(), { templates: [], effects: [conc("Actor.a.ActiveEffect.c3")] }, S());
  onActor({ uuid: "Actor.a" });
  assert.deepEqual(S().EffectManager.ended.at(-1), { name: "ddt-held-e:Actor.a.ActiveEffect.c3" });
});

test("held (2): only an activity with duration.concentration holds; the item's concentration property alone does not", async () => {
  fresh();
  const item = { uuid: "Actor.a.Item.p", flags: activity().item.flags, system: { properties: new Set(["concentration"]) } };
  assert.equal(fx.heldUuid({ item, duration: { concentration: false } }), null);
  assert.equal(fx.heldUuid({ item, duration: {} }), null);
  assert.equal(fx.heldUuid({ item, duration: { concentration: true } }), "Actor.a.Item.p");
  const before = f.sequencer.record.calls.length;
  await fx.playFx(act2({ item, duration: { concentration: false } }), { templates: [] }, S());
  assert.deepEqual(heldNames(lastRows(before)), []);
});

test("held (3): a deleted effect that is not a concentration effect ends nothing, even for a held item", async () => {
  fresh();
  await fx.playFx(act2(), { templates: [], effects: [conc("Actor.a.ActiveEffect.c4")] }, S());
  const other = { uuid: "x", statuses: new Set(["blinded"]), flags: { dnd5e: { item: { uuid: "Actor.a.Item.i" } } } };
  assert.equal(fx.onDeleteEffect(other, S()), 0);
  assert.equal(fx.onDeleteEffect({ uuid: "Actor.a.ActiveEffect.c4", system: { type: "concentrating" }, flags: { dnd5e: { item: { uuid: "Actor.a.Item.i" } } } }, S()), 1, "system.type counts too");
});

test("playOnCanvas (4): the fallback line length uses the scene's grid distance", async () => {
  const s = f.sequencer;
  s.Sequencer.Database.registerEntries("ddt-vault", { wall: { ember: { file: { "30ft": "a", "60ft": "b" } } } });
  setReady({ tree: { wall: { ember: { file: { "30ft": "a", "60ft": "b" } } } }, durations: {} });
  f.user.targets = new Set();
  globalThis.canvas = { grid: { size: 100 }, scene: { grid: { size: 100, distance: 10 } }, tokens: { controlled: [{ center: { x: 500, y: 500 }, document: { rotation: 0 } }] } };
  globalThis.ui = { notifications: { warn() {} } };
  const c = { id: "wall-ember", family: "wall", colour: "ember", kind: "wall", title: "w", tier: 0, files: [] };
  const before = s.record.calls.length;
  await B.playOnCanvas(c, { list: [c], have: new Map(), patron: {} }, undefined, s.Sequencer);
  const row = s.record.calls.slice(before).find((r) => names(r).includes("stretchTo"));
  assert.deepEqual(row.find((x) => x[0] === "stretchTo")[1], { x: 500, y: 500 + 300 }, "30 ft at 10 ft a square is 3 squares");
});

test("held (5): after a reload Sequencer restores persisted effects late: the sweep also runs on sequencerEffectManagerReady", () => {
  fresh();
  fx.registerFx();
  const hs = f.hooks.handlers("sequencerEffectManagerReady");
  assert.ok(hs.length >= 1, "hook registered");
  persisted("ddt-held-e:Actor.a.ActiveEffect.late-dead");
  world({});
  hs.at(-1)();
  assert.deepEqual(S().EffectManager.ended.map((e) => e.name), ["ddt-held-e:Actor.a.ActiveEffect.late-dead"]);
});

test("held (5): with nothing held (a reload), deleting a concentration effect still ends the persisted effects named for it or its item", () => {
  fresh();
  persisted("ddt-held-e:Actor.a.ActiveEffect.lazy", "ddt-held-i:Actor.a.Item.lazyitem|tok1#2", "ddt-held-e:Actor.a.ActiveEffect.other");
  assert.equal(fx.onDeleteEffect(conc("Actor.a.ActiveEffect.lazy", "Actor.a.Item.lazyitem"), S()) > 0, true);
  assert.deepEqual(S().EffectManager.persisted.map((e) => e.data.name), ["ddt-held-e:Actor.a.ActiveEffect.other"]);
  assert.equal(fx.onDeleteEffect({ uuid: "z", statuses: new Set(["blinded"]), flags: {} }, S()), 0);
});

test("held (6): ending concentration right after the cast ends the delayed beam too, once it has started", async (t) => {
  fresh();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await fx.playFx(act2(), { templates: [], effects: [conc("Actor.a.ActiveEffect.race", "Actor.a.Item.i")] }, S());
  const em = S().EffectManager;
  em.ended.length = 0;
  assert.equal(fx.onDeleteEffect(conc("Actor.a.ActiveEffect.race", "Actor.a.Item.i"), S()), 1);
  assert.equal(em.ended.length, 1);
  t.mock.timers.tick(10);
  assert.equal(em.ended.length, 1, "not yet");
  t.mock.timers.tick(5000);
  assert.deepEqual(em.ended.map((e) => e.name), ["ddt-held-e:Actor.a.ActiveEffect.race", "ddt-held-e:Actor.a.ActiveEffect.race"], "a second end after the longest delay");
});

// ---- recast while concentrating: the old concentration's deletion must not end the new cast ----
const withParent = (e, others) => Object.assign(e, { parent: { effects: others } });

test("held (7): recast while concentrating keeps the new cast's disk and beam when the OLD concentration effect is deleted, even after the delayed second end", async (t) => {
  fresh();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const em = S().EffectManager;
  await fx.playFx(act2(), { templates: [], effects: [conc("Actor.a.ActiveEffect.old")] }, S());
  await fx.playFx(act2(), { templates: [], effects: [conc("Actor.a.ActiveEffect.new")] }, S());
  t.mock.timers.tick(6000); // the recast's own delayed end of the old cast has run
  em.ended.length = 0;
  fx.onDeleteEffect(conc("Actor.a.ActiveEffect.old"), S()); // dnd5e drops the old concentration effect
  t.mock.timers.tick(6000);
  assert.ok(!em.ended.some((e) => e.name === "ddt-held-e:Actor.a.ActiveEffect.new"), "the new cast is never ended by the old effect");
  assert.equal(fx.heldCountFor("Actor.a.Item.i"), 1, "the new cast (one name for its disk and beam) is still held");
  assert.equal(fx.onDeleteEffect(conc("Actor.a.ActiveEffect.new"), S()), 1, "ending the new concentration ends them");
  assert.ok(em.ended.some((e) => e.name === "ddt-held-e:Actor.a.ActiveEffect.new"));
});

test("held (7): fallback names bind to their concentration effect; the old effect's deletion ends only its own, and the new one's ends the new", async (t) => {
  fresh();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const em = S().EffectManager;
  const item = { uuid: "Actor.a.Item.i" };
  await fx.playFx(act2(), { templates: [] }, S());
  fx.onBeginConcentrating(null, item, conc("Actor.a.ActiveEffect.o"));
  const newConc = conc("Actor.a.ActiveEffect.n");
  await fx.playFx(act2(), { templates: [] }, S());
  fx.onBeginConcentrating(null, item, newConc);
  t.mock.timers.tick(6000);
  em.ended.length = 0;
  fx.onDeleteEffect(withParent(conc("Actor.a.ActiveEffect.o"), [newConc]), S());
  t.mock.timers.tick(6000);
  assert.equal(fx.heldCountFor("Actor.a.Item.i"), 1, "the new cast's name stays held");
  assert.deepEqual(em.ended.filter((e) => /#2$/.test(e.name)), [], "the new cast is not ended");
  assert.equal(fx.onDeleteEffect(withParent(newConc, []), S()), 1);
  assert.equal(em.ended.filter((e) => /#\d+$/.test(e.name)).length, 1);
});

test("held (7): an unbound fallback name is left alone while another concentration effect remains on the actor", async (t) => {
  fresh();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await fx.playFx(act2(), { templates: [] }, S());
  const em = S().EffectManager;
  t.mock.timers.tick(6000);
  em.ended.length = 0;
  assert.equal(fx.onDeleteEffect(withParent(conc("Actor.a.ActiveEffect.o"), [conc("Actor.a.ActiveEffect.n")]), S()), 0);
  t.mock.timers.tick(6000);
  assert.deepEqual(em.ended, []);
  fx.endHeld("Actor.a.Item.i", S());
});

test("held (7): the lazy persisted fallback after a reload ends only the deleted effect's own name, not the item's other casts, while another concentration remains", () => {
  fresh();
  persisted("ddt-held-e:Actor.a.ActiveEffect.o", "ddt-held-e:Actor.a.ActiveEffect.n", "ddt-held-i:Actor.a.Item.lz|tok1#9");
  fx.onDeleteEffect(withParent(conc("Actor.a.ActiveEffect.o", "Actor.a.Item.lz"), [conc("Actor.a.ActiveEffect.n", "Actor.a.Item.lz")]), S());
  assert.deepEqual(S().EffectManager.persisted.map((e) => e.data.name).sort(), ["ddt-held-e:Actor.a.ActiveEffect.n", "ddt-held-i:Actor.a.Item.lz|tok1#9"]);
});

test("plan (cone kind): a cone is stretched from the apex by the manifest kind, not by a key prefix (a premium key too)", () => {
  const cone = { x: 100, y: 100, rotation: 0, radius: 300, angle: 90, type: "cone" };
  const kinds = fx.kindsOf([{ family: "cone", colour: "ember", kind: "cone" }, { family: "deluxe", colour: "breath-pyre", kind: "cone" }, { family: "burst", colour: "ember", kind: "burst" }]);
  assert.deepEqual(kinds, { "cone.ember": "cone", "deluxe.breath-pyre": "cone", "burst.ember": "burst" });
  const steps = fx.plan({ impact: "deluxe.breath-pyre" }, { targets: [], templates: [cone], known: keys("deluxe.breath-pyre"), durations: {}, mode: "on", kinds });
  assert.deepEqual(steps, [{ role: "impact", db: "deluxe.breath-pyre", at: { x: 100, y: 100 }, to: { x: 400, y: 100 }, scale: 1, wait: null }]);
  // a burst key on the same cone still lands in its middle
  const b = fx.plan({ impact: "burst.ember" }, { targets: [], templates: [cone], known: keys("burst.ember"), durations: {}, mode: "on", kinds });
  assert.deepEqual(b[0].at, { x: 250, y: 100 });
  assert.equal(b[0].to, undefined);
  // without kinds (an older stored tree) the "cone." prefix still works
  const old = fx.plan({ impact: "cone.ember" }, { targets: [], templates: [cone], known: keys("cone.ember"), durations: {}, mode: "on" });
  assert.deepEqual(old[0].to, { x: 400, y: 100 });
});

test("plan (wall and projectile kinds): a wall-kind or projectile-kind impact on a line is stretched whatever its name", () => {
  const line = { x: 100, y: 100, rotation: 90, length: 600, width: 100, type: "line" };
  const kinds = fx.kindsOf([{ family: "deluxe", colour: "wall-storm", kind: "wall" }, { family: "deluxe", colour: "ray", kind: "projectile" }]);
  for (const k of ["deluxe.wall-storm", "deluxe.ray"]) {
    const steps = fx.plan({ impact: k }, { targets: [], templates: [line], known: keys(k), durations: {}, mode: "on", kinds });
    assert.deepEqual(steps, [{ role: "impact", db: k, at: { x: 100, y: 100 }, to: { x: 100, y: 700 }, wait: null }]);
  }
});
