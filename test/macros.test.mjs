import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, deepClone: (o) => JSON.parse(JSON.stringify(o)) }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const m = await import("../module/scripts/macros.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;
const AsyncFunction = Object.getPrototypeOf(async function f() {}).constructor;
const L = (k, d) => fmt(`DDTVAULT.${k}`, d);

/** Stand-in for foundry.data.operators.ForcedDeletion (v14: the "-=key: null" syntax is deprecated). */
class ForcedDeletion {}

/** Run one macro's script with fake globals; returns what it did. */
async function run(id, env = {}) {
  const macro = m.MACROS.find((x) => x.id === id);
  const log = { warn: [], info: [], updates: [] };
  const ui = { notifications: { warn: (t) => log.warn.push(t), info: (t) => log.info.push(t) } };
  const e = { game: { user: { isGM: true, targets: new Set() }, modules: new Map(), users: [], actors: [], tables: [], ...env.game }, canvas: { tokens: { controlled: [] }, grid: { size: 100, getSnappedPoint: (p) => p }, ...env.canvas },
    foundry: { data: { operators: { ForcedDeletion } }, utils: { deepClone: (o) => JSON.parse(JSON.stringify(o)) }, applications: { api: { DialogV2: env.dialog ?? { prompt: async () => null } } } }, CONST: { WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 }, GRID_SNAPPING_MODES: { CENTER: 1 } }, ChatMessage: { create: async (d) => log.chat = d }, document: { addEventListener() {}, removeEventListener() {} } };
  await new AsyncFunction("game", "canvas", "ui", "foundry", "CONST", "ChatMessage", "document", m.commandOf(macro))(e.game, e.canvas, ui, e.foundry, e.CONST, e.ChatMessage, e.document);
  return log;
}
const tok = (over = {}) => {
  const flags = {}, updates = [];
  const doc = { isOwner: true, hidden: false, _source: { light: { bright: 0, dim: 0 }, sight: { visionMode: "basic", range: 0, enabled: false } }, getFlag: (_m, k) => flags[k], update: async (d, o) => { updates.push([d, o]); for (const [k, v] of Object.entries(d)) { if (v instanceof ForcedDeletion) delete flags[k.slice(16)]; else if (k.startsWith("flags.ddt-vault.")) flags[k.slice(16)] = v; } if ("hidden" in d) doc.hidden = d.hidden; }, ...over.doc };
  return { document: doc, updates, flags, w: 100, h: 100, center: { x: 50, y: 50 }, actor: over.actor };
};
const clicker = (point) => { const h = {}; return { on: (ev, fn) => { h[ev] = fn; setTimeout(() => fn({ getLocalPosition: () => point }), 0); }, off() {}, h }; };

test("the library: eleven macros, each with a name, a line, a group, an icon and a script that parses", () => {
  assert.equal(m.MACROS.length, 11);
  assert.equal(new Set(m.MACROS.map((x) => x.id)).size, 11);
  for (const x of m.MACROS) {
    assert.ok(get(lang, `DDTVAULT.Macros.Item.${x.id}.Name`), x.id); assert.ok(get(lang, `DDTVAULT.Macros.Item.${x.id}.Text`), x.id);
    assert.ok(m.GROUPS.includes(x.group) && x.group !== "all", x.id);
    assert.match(x.icon, /^fa-/);
    assert.doesNotThrow(() => new AsyncFunction("game", "canvas", "ui", "foundry", "CONST", "ChatMessage", "document", m.commandOf(x)), `${x.id} parses`);
    assert.doesNotMatch(m.commandOf(x), EMOJI, `${x.id} has no emoji`);
    assert.match(m.commandOf(x), /^\/\/ .+\(Diamond Dice Tavern Vault\)\n/);
    assert.doesNotMatch(m.commandOf(x), /settings\.set|game\.settings/, `${x.id} never writes a setting`);
  }
  assert.doesNotMatch(JSON.stringify(lang.DDTVAULT.Macros), EMOJI);
  assert.doesNotMatch(JSON.stringify(lang.DDTVAULT.Nav) + JSON.stringify(lang.DDTVAULT.Items), EMOJI);
});

test("every macro that changes the scene or the world checks isGM first; the others act on owned tokens only", async () => {
  for (const x of m.MACROS) {
    const src = m.commandOf(x);
    if (x.gm) assert.match(src, /game\.user\.isGM/, `${x.id} checks isGM`);
    else if (x.id !== "markSpot") assert.match(src, /isOwner/, `${x.id} filters to owned tokens`);
    else assert.doesNotMatch(src, /update\(|create|delete/, "marking a spot changes nothing");
  }
  for (const id of ["teleport", "door", "encounter", "itemTable", "shimmer", "dropLight", "shortRest"]) {
    const log = await run(id, { game: { user: { isGM: false, targets: new Set() } }, canvas: { tokens: { controlled: [tok()], placeables: [] } } });
    assert.equal(log.warn.length, 1, `${id} refuses for a player`);
    assert.match(log.warn[0], /Only the GM/);
  }
});

test("torch: lights the owned tokens only, remembers the old light, and a second run puts it back", async () => {
  const mine = tok(), theirs = tok({ doc: { isOwner: false } });
  const canvas = { tokens: { controlled: [mine, theirs] } };
  await run("torch", { canvas });
  assert.equal(mine.updates.length, 1);
  assert.deepEqual([mine.updates[0][0].light.bright, mine.updates[0][0].light.dim], [20, 40]);
  assert.equal(mine.flags.torch, true);
  assert.equal(theirs.updates.length, 0, "a token the user does not own is left alone");
  await run("torch", { canvas });
  assert.deepEqual(mine.updates[1][0].light, { bright: 0, dim: 0 }, "the old light came back");
  assert.equal(mine.flags.torch, undefined);
  const none = await run("torch", { canvas: { tokens: { controlled: [] } } });
  assert.match(none.warn[0], /Select/);
});

test("torch: plays our flame effect when Sequencer has it, and works without Sequencer", async () => {
  const played = [];
  class Seq { effect() { const e = { file: (f) => { played.push(f); return e; }, atLocation: () => e, scaleToObject: () => e, play: () => e }; return e; } }
  globalThis.Sequence = Seq;
  globalThis.Sequencer = { Database: { entryExists: (k) => k === "ddt-vault.pulse.ember" } };
  const t = tok();
  await run("torch", { canvas: { tokens: { controlled: [t] } } });
  assert.deepEqual(played, ["ddt-vault.pulse.ember"]);
  globalThis.Sequencer = { Database: { entryExists: () => false } };
  const u = tok();
  await run("torch", { canvas: { tokens: { controlled: [u] } } });
  assert.equal(played.length, 1, "effect missing: no effect, light still set");
  assert.equal(u.updates.length, 1);
  delete globalThis.Sequencer; delete globalThis.Sequence;
  const v = tok();
  await run("torch", { canvas: { tokens: { controlled: [v] } } });
  assert.equal(v.updates.length, 1, "no Sequencer at all: still works");
});

test("darkvision: switches on with a remembered previous mode and back off", async () => {
  const t = tok(), canvas = { tokens: { controlled: [t] } };
  await run("darkvision", { canvas });
  assert.equal(t.updates[0][0]["sight.visionMode"], "darkvision");
  assert.equal(t.updates[0][0]["sight.range"], 60);
  await run("darkvision", { canvas });
  assert.equal(t.updates[1][0]["sight.visionMode"], "basic");
  assert.equal(t.updates[1][0]["sight.range"], 0);
});

test("teleport: moves the targeted token to the clicked spot (centred), GM only, needs a token", async () => {
  const t = tok();
  const stage = clicker({ x: 1000, y: 700 });
  const log = await run("teleport", { game: { user: { isGM: true, targets: new Set([t]) } }, canvas: { tokens: { controlled: [] }, stage } });
  assert.deepEqual(t.updates.at(-1)[0], { x: 950, y: 650 });
  assert.equal(log.warn.length, 0);
  const nothing = await run("teleport", { canvas: { tokens: { controlled: [] }, stage } });
  assert.match(nothing.warn[0], /Target or select/);
});

test("door: opens the nearest door within reach, says so when locked, warns when none", async () => {
  const wall = (c, ds, door = 1) => { const doc = { c, door, ds, updates: [], update: async (d) => { doc.updates.push(d); Object.assign(doc, d); } }; return { document: doc }; };
  const close = wall([0, 0, 100, 0], 0), far = wall([0, 500, 100, 500], 0), locked = wall([0, 200, 100, 200], 2), plain = wall([0, 0, 100, 0], 0, 0);
  const at = (x, y) => ({ mousePosition: { x, y }, walls: { placeables: [close, far, locked, plain] }, grid: { size: 100 } });
  await run("door", { canvas: at(50, 20) });
  assert.deepEqual(close.document.updates, [{ ds: 1 }]);
  await run("door", { canvas: at(50, 20) });
  assert.deepEqual(close.document.updates.at(-1), { ds: 0 }, "an open door closes");
  const l = await run("door", { canvas: at(50, 210) });
  assert.match(l.info[0], /locked/);
  assert.equal(locked.document.updates.length, 0);
  const none = await run("door", { canvas: at(900, 900) });
  assert.match(none.warn[0], /No door/);
});

test("shimmer flips hidden on the selected tokens; drop light places then removes; short rest asks each player character once", async () => {
  const t = tok();
  await run("shimmer", { canvas: { tokens: { controlled: [t] } } });
  assert.equal(t.document.hidden, true);
  const created = [], deleted = [], lights = [];
  const scene = { get lights() { return lights; }, createEmbeddedDocuments: async (_n, d) => { created.push(...d); lights.push({ id: "l1", x: d[0].x, y: d[0].y, getFlag: () => true }); }, deleteEmbeddedDocuments: async (_n, ids) => deleted.push(...ids) };
  await run("dropLight", { canvas: { scene, stage: clicker({ x: 300, y: 300 }), grid: { size: 100, getSnappedPoint: (p) => p } } });
  assert.equal(created.length, 1);
  assert.equal(created[0].flags["ddt-vault"].dropped, true);
  await run("dropLight", { canvas: { scene, stage: clicker({ x: 330, y: 310 }), grid: { size: 100, getSnappedPoint: (p) => p } } });
  assert.deepEqual(deleted, ["l1"], "clicking near the light again removes it");
  const rested = [];
  const pc = (id, type = "character", owned = true) => ({ actor: { id, type, hasPlayerOwner: owned, shortRest: async () => rested.push(id) } });
  await run("shortRest", { canvas: { tokens: { placeables: [pc("a"), pc("a"), pc("b"), pc("n", "npc"), pc("c", "character", false)] } } });
  assert.deepEqual(rested, ["a", "b"]);
});

test("item table macro rolls only tables this tool made; encounter macro needs the Vault api", async () => {
  const drawn = [];
  const table = (id, flagged) => ({ id, name: `T${id}`, getFlag: () => flagged, draw: async () => drawn.push(id) });
  const tables = [table("1", true), table("2", false)]; tables.get = (id) => tables.find((t) => t.id === id);
  let offered = "";
  const dialog = { prompt: async ({ content }) => { offered = content; return "1"; } };
  await run("itemTable", { game: { user: { isGM: true }, tables }, dialog });
  assert.match(offered, /T1/); assert.doesNotMatch(offered, /T2/);
  assert.deepEqual(drawn, ["1"]);
  const none = await run("itemTable", { game: { user: { isGM: true }, tables: [] } });
  assert.match(none.warn[0], /No item tables/);
  const enc = await run("encounter", { game: { user: { isGM: true }, modules: new Map([["ddt-vault", {}]]), actors: [], users: [] } });
  assert.match(enc.warn[0], /not active/);
});

test("addToHotbar: makes a script macro once (found again by its flag), fills the first free slot, GM only", async () => {
  const made = [], store = [];
  const Macro = { create: async (d) => { const x = { ...d, id: `m${made.length + 1}`, getFlag: (_m, k) => d.flags["ddt-vault"][k], update: async (u) => Object.assign(x, u) }; made.push(d); store.push(x); return x; } };
  const user = { isGM: true, hotbar: { 1: "other" }, assignHotbarMacro: async (mac) => { user.hotbar[2] = mac.id; } };
  const torch = m.MACROS.find((x) => x.id === "torch");
  const r = await m.addToHotbar(torch, { user, Macro, macros: store });
  assert.equal(r.created, true); assert.equal(r.slot, 2);
  assert.equal(made[0].type, "script"); assert.equal(made[0].name, "DDT: Light a torch");
  assert.equal(made[0].flags["ddt-vault"].macro, "torch");
  const again = await m.addToHotbar(torch, { user, Macro, macros: store });
  assert.equal(again.created, false); assert.equal(made.length, 1, "no duplicate macro");
  assert.equal(again.slot, 2, "already on the hotbar: no second slot");
  await assert.rejects(m.addToHotbar(torch, { user: { ...user, isGM: false }, Macro, macros: store }), /GM/);
});

test("macrosClick: Add to hotbar and Copy report back; Copy puts the script on the clipboard", async () => {
  const told = [], notify = { info: (t) => told.push(["info", t]), warn: (t) => told.push(["warn", t]) };
  let copied = "";
  await m.macrosClick(m.newMacros(), { dataset: { action: "macro-copy", macro: "door" } }, { notify, copy: async (t) => { copied = t; return true; } });
  assert.match(copied, /Diamond Dice Tavern Vault/);
  assert.equal(told[0][0], "info");
  await m.macrosClick(m.newMacros(), { dataset: { action: "macro-copy", macro: "door" } }, { notify, copy: async () => false });
  assert.equal(told[1][0], "warn");
  const s = m.newMacros();
  assert.equal(await m.macrosClick(s, { dataset: { macroGroup: "lights" } }), true); assert.equal(s.group, "lights");
  assert.equal(await m.macrosClick(s, { dataset: { macroGroup: "bogus" } }), true); assert.equal(s.group, "all");
});

test("the tab: one card per macro with Add to hotbar and Copy, filters by group and words, players are told it is GM only, no emoji", () => {
  const html = m.macrosTab(m.newMacros());
  assert.equal([...html.matchAll(/data-action="macro-hotbar"/g)].length, 11);
  assert.equal([...html.matchAll(/data-action="macro-copy"/g)].length, 11);
  assert.doesNotMatch(html, EMOJI);
  assert.equal(m.filterMacros(m.MACROS, { group: "lights" }).length, 3);
  assert.deepEqual(m.filterMacros(m.MACROS, { text: "torch" }).map((x) => x.id), ["torch"]);
  assert.deepEqual(m.filterMacros(m.MACROS, { text: "zzz" }), []);
  assert.match(m.macrosTab(m.newMacros(), { gm: false }), /only be added by the GM/);
  assert.match(m.macrosTab({ group: "all", text: "zzz" }), /data-empty/);
  assert.match(L("Macros.Group.lights"), /Lights/);
});

test("the encounter card is escaped", () => {
  const html = m.encounterHtml({ theme: "<b>x</b>", hook: "h", members: [{ name: "Wolf <i>", cr: 0.25, count: 2 }], xp: 100, budget: 200, tip: "t" });
  assert.doesNotMatch(html, /<b>x|<i>/);
  assert.match(html, /2 x Wolf &lt;i&gt;/);
});

test("torch and darkvision remove their flags with ForcedDeletion, never the deprecated -= keys", async () => {
  for (const id of ["torch", "darkvision"]) {
    const t = tok();
    await run(id, { canvas: { tokens: { controlled: [t] } } });
    await run(id, { canvas: { tokens: { controlled: [t] } } });
    const off = t.updates[1][0];
    assert.equal(Object.keys(off).some((k) => k.includes("-=")), false, `${id} uses no -= key`);
    assert.ok(Object.values(off).some((v) => v instanceof ForcedDeletion), `${id} uses ForcedDeletion`);
    assert.deepEqual(t.flags, {}, `${id} flags are gone`);
  }
});
