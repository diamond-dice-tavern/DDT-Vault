import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const lang = read("module/lang/en.json");
const manifest = read("module/module.json");
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);

const hooks = {}, emitted = [], chats = [];
globalThis.Hooks = { on: (n, f) => (hooks[n] = f), once: (n, f) => (hooks[`once:${n}`] = f) };
globalThis.foundry = { applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.ChatMessage = { create: (m) => chats.push(m) };
const gm = { id: "gm1", isGM: true };
globalThis.game = {
  user: gm, users: Object.assign([gm], { activeGM: gm }), i18n: { localize: (k) => fmt(k), format: fmt },
  socket: { emit: (c, m) => emitted.push([c, m]), on() {} }, modules: new Map([["ddt-vault", {}]]), combats: [],
};
const w = await import("../module/scripts/wards.mjs");
w.registerWards();

const pack = { flags: { "ddt-vault": { pack: "lost-ancients" } } }, plain = { flags: {} };
const ward = (scene, dormant = []) => ({ name: "Pyre", parent: scene, actor: { items: [{ system: { identifier: "weavers-pyre" } }],
  effects: { filter: (f) => dormant.filter(f), some: (f) => dormant.some(f) }, createEmbeddedDocuments: async () => { ward.made = true; }, deleteEmbeddedDocuments: async () => { ward.gone = true; } } });

test("isPackScene: only a scene the pack import flagged", () => {
  assert.equal(w.isPackScene(pack), true);
  assert.equal(w.isPackScene(plain), false);
  assert.equal(w.isPackScene(null), false);
});

test("study outcome follows DC 15: success, plain failure, failing by 5 sets it off", () => {
  assert.deepEqual([20, 15, 14, 11, 10, 3].map(w.studyOutcome), ["studied", "studied", "failed", "failed", "set off", "set off"]);
});

test("wardRows: nearest first, unstudied hidden, switches only for studied wards", () => {
  const rows = w.wardRows([{ uuid: "a", name: "Far", distance: 40 }, { uuid: "b", name: "Near", distance: 5, dormant: true }, { uuid: "c", name: "Mid", distance: 20 }], ["b", "c"], "Unstudied ward");
  assert.deepEqual(rows.map((r) => r.uuid), ["b", "c", "a"]);
  assert.equal(rows[2].label, "Unstudied ward");
  assert.deepEqual([rows[0].canOn, rows[0].canOff, rows[1].canOff, rows[2].canStudy, rows[2].canOff], [true, false, true, true, false]);
});

test("setDormant: acts on a pack scene's ward, refuses anything else", async () => {
  globalThis.fromUuidSync = () => ward(pack);
  ward.made = false;
  assert.equal(await w.setDormant("t1", true, "Torvi"), true);
  assert.equal(ward.made, true);
  assert.match(chats.at(-1).content, /Torvi.*Pyre.*off/);
  ward.made = false;
  globalThis.fromUuidSync = () => ward(plain);
  assert.equal(await w.setDormant("t1", true, "Torvi"), false, "a scene without the pack flag is left alone");
  assert.equal(ward.made, false);
  globalThis.fromUuidSync = () => ({ name: "Orc", parent: pack, actor: { items: [{ system: { identifier: "greataxe" } }], effects: { filter: () => [] } } });
  assert.equal(await w.setDormant("t2", true, "Torvi"), false, "a token that is not a ward is left alone");
});

test("wakeGroup: only on a pack scene, only a hidden group, and the trigger switches off", async () => {
  const toks = [{ id: "u1", actorId: "a1", hidden: true, getFlag: (m, k) => (m === "ddt-vault" && k === "wakeGroup" ? "wardens" : undefined) }];
  const updates = [];
  const mk = (flagScene) => ({ id: "s1", ...flagScene, tokens: { filter: (f) => toks.filter(f) }, updateEmbeddedDocuments: async (_t, u) => updates.push(u) });
  const combat = { scene: { id: "s1" }, createEmbeddedDocuments: async (_t, l) => l.map((x, i) => ({ id: `c${i}`, ...x })), rollInitiative: async () => {} };
  game.combats = [combat];
  let scene = mk(pack), behavior = { disabled: false, parent: { parent: { id: "s1" } }, update: async (u) => { behavior.disabled = u.disabled; } };
  globalThis.fromUuid = async (u) => (u === "S" ? scene : behavior);
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "They rise."), true);
  assert.equal(behavior.disabled, true);
  assert.equal(updates[0][0].hidden, false);
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "again"), false, "a used trigger does nothing");
  scene = mk(plain); behavior.disabled = false; updates.length = 0;
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "x"), false, "a scene without the pack flag never wakes");
  assert.equal(updates.length, 0);
  scene = mk(pack); behavior = { disabled: false, parent: { parent: { id: "other" } }, update: async () => {} };
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "x"), false, "a trigger from another scene is refused");
});

test("socket: a player asks the active GM; the GM runs only known actions; nobody else acts", async () => {
  game.user = { id: "p1", isGM: false };
  emitted.length = 0;
  assert.equal(await w.wakeGroup("S", "B", "wardens", "x"), true);
  assert.deepEqual(emitted[0], ["module.ddt-vault", { action: "wakeGroup", args: ["S", "B", "wardens", "x"] }]);
  assert.equal(await w.onSocket({ action: "setDormant", args: [] }), false, "a player's client never acts");
  game.users.activeGM = null;
  emitted.length = 0;
  assert.equal(await w.wakeGroup("S", "B", "wardens", "x"), false, "no GM online: nothing is sent");
  assert.equal(emitted.length, 0);
  game.user = gm; game.users.activeGM = gm;
  assert.equal(await w.onSocket({ action: "rm -rf", args: [] }), false, "unknown action");
  assert.equal(await w.onSocket({ action: "setDormant", args: "no" }), false, "bad args");
  assert.equal(await w.onSocket(null), false);
});

test("hooks: the Book window opens only on a pack scene; open-window hooks are cheap", () => {
  globalThis.canvas = { scene: plain };
  const act = { item: { system: { identifier: "book-of-wards" } }, name: "Ward Book", actor: { id: "x" } };
  assert.equal(hooks["dnd5e.preUseActivity"](act), undefined, "elsewhere the book behaves as the sheet says");
  assert.equal(hooks.updateToken({ actor: null }), undefined);
  assert.equal(w.WardWindow.anyOpen, false);
});

test("manifest and strings: socket on, every window string exists", () => {
  assert.equal(manifest.socket, true);
  const src = fs.readFileSync(new URL("../module/scripts/wards.mjs", import.meta.url), "utf8");
  const keys = [...src.matchAll(/\bL\("([A-Za-z.]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length > 20);
  for (const k of keys) assert.ok(get(lang, `DDTVAULT.Wards.${k}`), `missing DDTVAULT.Wards.${k}`);
  assert.ok(get(lang, "DDTVAULT.Wards.Title"));
  assert.doesNotMatch(src, /netherese|netheril|axeholm|mind flayer|illithid|claude|socketlib/i);
});
