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
  let scene = mk(pack), behavior = { disabled: false, parent: { parent: { id: "s1" } }, getFlag: () => "wardens", update: async (u) => { behavior.disabled = u.disabled; } };
  globalThis.fromUuid = async (u) => (u === "S" ? scene : behavior);
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "They rise."), true);
  assert.equal(behavior.disabled, true);
  assert.equal(updates[0][0].hidden, false);
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "again"), false, "a used trigger does nothing");
  scene = mk(plain); behavior.disabled = false; updates.length = 0;
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "x"), false, "a scene without the pack flag never wakes");
  assert.equal(updates.length, 0);
  scene = mk(pack); behavior = { disabled: false, parent: { parent: { id: "other" } }, getFlag: () => "wardens", update: async () => {} };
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

const mkScene = (toks, updates = []) => ({ id: "s1", ...pack, tokens: { filter: (f) => toks.filter(f) }, updateEmbeddedDocuments: async (_t, u) => updates.push(u) });
const wakeTok = (id, extra = {}) => ({ id, actorId: `a${id}`, hidden: true, getFlag: (m, k) => (m === "ddt-vault" ? { wakeGroup: "wardens", wakeLabel: "The wardens rise.", ...extra }[k] : undefined) });

test("wakeGroup: the behavior must be that group's own trigger", async () => {
  const toks = [wakeTok("u1")];
  const scene = mkScene(toks);
  game.combats = [{ scene: { id: "s1" }, createEmbeddedDocuments: async (_t, l) => l.map((x, i) => ({ id: `c${i}`, ...x })), rollInitiative: async () => {} }];
  const mkB = (flag, source = "") => ({ disabled: false, parent: { parent: { id: "s1" } }, system: { source }, getFlag: (m, k) => (m === "ddt-vault" && k === "wakeGroup" ? flag : undefined), update: async function (u) { this.disabled = u.disabled; } });
  let b = mkB("other-group");
  globalThis.fromUuid = async (u) => (u === "S" ? scene : b);
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "x"), false, "a trigger for another group cannot wake this one");
  assert.equal(b.disabled, false);
  b = mkB("wardens");
  assert.equal(await w.wakeGroupAsGM("S", "B", "wardens", "x"), true);
});

test("wakeGroup over the socket: the chat line comes from the tokens, not the message", async () => {
  const toks = [wakeTok("u1")];
  const scene = mkScene(toks);
  game.combats = [{ scene: { id: "s1" }, createEmbeddedDocuments: async (_t, l) => l.map((x, i) => ({ id: `c${i}`, ...x })), rollInitiative: async () => {} }];
  const b = { disabled: false, parent: { parent: { id: "s1" } }, getFlag: () => "wardens", update: async () => {} };
  globalThis.fromUuid = async (u) => (u === "S" ? scene : b);
  game.user = gm; game.users.activeGM = gm;
  chats.length = 0;
  assert.equal(await w.onSocket({ action: "wakeGroup", args: ["S", "B", "wardens", "<b>spoof</b>"] }, "p1"), true);
  assert.match(chats.at(-1).content, /The wardens rise\./);
  assert.doesNotMatch(chats.at(-1).content, /spoof/);
});

test("wakeGroup: two players crossing at once wake the group once", async () => {
  const toks = [wakeTok("u1")];
  const updates = [], made = [];
  const scene = mkScene(toks, updates);
  game.combats = [{ scene: { id: "s1" }, createEmbeddedDocuments: async (_t, l) => { await new Promise((r) => setTimeout(r, 5)); made.push(l); return l.map((x, i) => ({ id: `c${i}`, ...x })); }, rollInitiative: async () => {} }];
  const b = { disabled: false, parent: { parent: { id: "s1" } }, getFlag: () => "wardens", update: async function (u) { await new Promise((r) => setTimeout(r, 5)); this.disabled = u.disabled; } };
  globalThis.fromUuid = async (u) => (u === "S" ? scene : b);
  const res = await Promise.all([w.wakeGroupAsGM("S", "B", "wardens", "x"), w.wakeGroupAsGM("S", "B", "wardens", "x")]);
  assert.deepEqual(res.filter(Boolean).length, 1);
  assert.equal(made.length, 1, "one set of combatants");
});

test("setDormant over the socket: only a ward the sender's book has studied; the name is the sender's own", async () => {
  const book = { system: { identifier: "book-of-wards" }, getFlag: (m, k) => (k === "studied" ? ["t1"] : undefined) };
  const sender = { id: "p1", name: "Real Name", isGM: false, character: null };
  const mine = { items: [book], testUserPermission: (u) => u === sender };
  game.users.get = (id) => (id === "p1" ? sender : undefined);
  game.actors = { filter: (f) => [mine].filter(f) };
  game.user = gm; game.users.activeGM = gm;
  globalThis.fromUuidSync = () => ward(pack);
  ward.made = false; chats.length = 0;
  assert.equal(await w.onSocket({ action: "setDormant", args: ["t9", true, "Fake"] }, "p1"), false, "not studied: refused");
  assert.equal(ward.made, false);
  assert.equal(await w.onSocket({ action: "setDormant", args: ["t1", true, "Fake"] }, "nobody"), false, "unknown sender: refused");
  assert.equal(await w.onSocket({ action: "setDormant", args: ["t1", true, "Fake"] }, "p1"), true);
  assert.match(chats.at(-1).content, /Real Name/);
  assert.doesNotMatch(chats.at(-1).content, /Fake/);
});

test("window: without midi-qol the switch buttons are disabled and a note says why", async () => {
  game.user = gm;
  game.modules = new Map([["ddt-vault", {}]]);
  globalThis.canvas = { scene: pack };
  const actor = { id: "x", items: [], getActiveTokens: () => [] };
  const win = new w.WardWindow(actor);
  Object.defineProperty(win, "book", { value: { getFlag: () => ["t1"], system: { uses: { value: 1, max: 1 } } } });
  win.wards = () => [{ uuid: "t1", name: "Pyre", dormant: false, distance: 5 }];
  const html = await win._renderHTML();
  assert.match(html, /data-action="off"[^>]*disabled/);
  assert.match(html, /Dormant-ward effect needs the midi-qol/i);
  game.modules.set("midi-qol", { active: true });
  const html2 = await win._renderHTML();
  assert.doesNotMatch(html2, /data-action="off"[^>]*disabled/);
});

test("window markup: scoped column headers, a named actions header, buttons that name their ward, a real find button", async () => {
  game.user = gm;
  game.modules = new Map([["ddt-vault", {}], ["midi-qol", { active: true }]]);
  globalThis.canvas = { scene: pack };
  const win = new w.WardWindow({ id: "x2", items: [], getActiveTokens: () => [] });
  Object.defineProperty(win, "book", { value: { getFlag: () => ["t1"], system: { uses: { value: 1, max: 1 } } } });
  win.wards = () => [{ uuid: "t1", name: "Weaver's Pyre", dormant: false, distance: 5 }, { uuid: "t2", name: "Hidden", dormant: false, distance: 30 }];
  const html = await win._renderHTML();
  const ths = [...html.matchAll(/<th\b([^>]*)>([\s\S]*?)<\/th>/g)];
  assert.equal(ths.length, 4);
  for (const [, attrs, text] of ths) { assert.match(attrs, /scope="col"/); assert.ok(text.replace(/<[^>]*>/g, "").trim(), "no empty header"); }
  assert.match(html, /data-action="off"[^>]*aria-label="Switch Off Weaver's Pyre|aria-label="Switch Off Weaver&#39;s Pyre/);
  assert.match(html, /data-action="study"[^>]*aria-label="Study Unstudied ward \(30 ft\)"/);
  assert.doesNotMatch(html, /<a\b/);
  assert.match(html, /<button[^>]*data-action="find"[^>]*>/);
});

test("Study is refused off a pack scene, and an open window closes when the scene changes to one", async () => {
  game.user = gm;
  const notes = [];
  globalThis.ui = { notifications: { warn: (m) => notes.push(m) } };
  globalThis.canvas = { scene: plain };
  const win = new w.WardWindow({ id: "x3", items: [], getActiveTokens: () => [] });
  let used = false; win.use = async () => { used = true; return true; };
  await w.WardWindow.DEFAULT_OPTIONS.actions.study.call(win, {}, { dataset: { uuid: "t1" } });
  assert.equal(used, false); assert.equal(notes.length, 1);
  let closed = false; win.close = async () => { closed = true; }; Object.defineProperty(win, "rendered", { value: true });
  win._onRender();
  hooks.canvasReady();
  assert.equal(closed, true, "the window closes on a scene that is not the pack's");
  win._onClose();
});

test("initiative cards use messageMode, not the deprecated rollMode", () => {
  const src = fs.readFileSync(new URL("../module/scripts/wards.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /rollMode/); assert.match(src, /messageMode: "gm"/);
});

test("the Wards window never grows past the screen: its height is held to the viewport and its content scrolls", () => {
  const src = fs.readFileSync(new URL("../module/scripts/wards.mjs", import.meta.url), "utf8");
  assert.match(src.match(/\.ddt-vault-wards\s*\{([^}]*)\}/)?.[1] ?? "", /max-height:\s*100vh/, "an auto-height window is not clamped by Foundry, so CSS holds it");
  assert.match(src.match(/\.ddt-vault-wards \.window-content\s*\{([^}]*)\}/)[1], /overflow-y:\s*auto/);
});

test("window styles stay inside .window-content: a bare 'button' rule hits v14's header controls and blanks their icons", () => {
  const rules = w.WARDS_STYLE.split("\n").filter((l) => /\bbutton\b/.test(l.split("{")[0]));
  assert.ok(rules.length > 0);
  for (const r of rules) assert.match(r.split("{")[0], /\.window-content/, r.slice(0, 60));
  assert.doesNotMatch(w.WARDS_STYLE, /^\.ddt-vault-wards\s+(button|\*)\b/m);
});
