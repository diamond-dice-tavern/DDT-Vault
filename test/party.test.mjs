import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang.DDTVAULT, k) ?? k);
globalThis.Hooks = { on() {}, once() {}, off() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k.replace("DDTVAULT.", "")), format: (k, d) => fmt(k.replace("DDTVAULT.", ""), d) }, settings: { get() {}, set: async () => {} }, modules: new Map(), packs: new Map(), actors: [], folders: [] };
const P = await import("../module/scripts/party.mjs");
const E = await import("../module/scripts/encounter-gen.mjs");
const M = await import("../module/scripts/macros.mjs");
const lt = await import("../module/scripts/loot.mjs");

const pc = (id, level = 5, over = {}) => ({ id, type: "character", name: id, hasPlayerOwner: true, system: { details: { level }, attributes: { hp: { max: 38 }, ac: { value: 15 } } }, items: [], ...over });
const A = pc("a", 3), B = pc("b", 5), C = pc("c", 7), D = pc("d", 9);
const env = (over = {}) => ({ actors: [A, B, C, D], primary: null, users: [], sceneActors: [], ...over });

test("the resolver: primary party, else signed-in assigned characters, else tokens on the scene, else everyone", () => {
  const group = { system: { playerCharacters: [A, B] } };
  let r = P.whoIsPlaying(env({ primary: group, users: [{ active: true, character: C }], sceneActors: [D] }));
  assert.deepEqual([r.source, r.actors.map((a) => a.id)], ["primary", ["a", "b"]]);
  const users = [{ isGM: false, active: true, character: C }, { isGM: false, active: false, character: D }, { isGM: true, active: true, character: A }, { isGM: false, active: true, character: null }];
  r = P.whoIsPlaying(env({ primary: { system: { playerCharacters: [] } }, users, sceneActors: [D] }));
  assert.deepEqual([r.source, r.actors.map((a) => a.id)], ["users", ["c"]], "GM and signed-out users do not count");
  r = P.whoIsPlaying(env({ users: [{ isGM: false, active: false, character: C }], sceneActors: [B, { type: "npc", id: "n" }, pc("npc2", 1, { hasPlayerOwner: false })] }));
  assert.deepEqual([r.source, r.actors.map((a) => a.id)], ["scene", ["b"]]);
  r = P.whoIsPlaying(env());
  assert.deepEqual([r.source, r.actors.map((a) => a.id)], ["all", ["a", "b", "c", "d"]]);
});

test("ticks and the Add picker change the size, the average level and the strength; the badge names them", () => {
  const e = env({ primary: { system: { playerCharacters: [A, B, C] } } }), gen = E.newGen();
  let p = P.resolveParty(gen, e);
  assert.deepEqual([p.size, p.level, p.roster.length, p.others.map((o) => o.id)], [3, 5, 3, ["d"]]);
  E.encInput(gen, { dataset: { encHero: "c" }, checked: false });
  p = P.resolveParty(gen, e);
  assert.deepEqual([p.size, p.level], [2, 4], "c ticked off: average of 3 and 5");
  assert.equal(p.roster.find((h) => h.id === "c").on, false);
  E.encInput(gen, { dataset: { enc: "addHero" }, value: "d" });
  p = P.resolveParty(gen, e);
  assert.deepEqual([p.size, p.level, p.others.length], [3, 6, 0]);
  const strong = { ...pc("s", 5), system: { details: { level: 5 }, attributes: { hp: { max: 200 }, ac: { value: 20 } } } };
  const weak = E.strengthOf(P.resolveParty(E.newGen(), env({ primary: { system: { playerCharacters: [B] } } })).pcs, 5).factor;
  const big = E.strengthOf(P.resolveParty(E.newGen(), env({ primary: { system: { playerCharacters: [B, strong] } } })).pcs, 5).factor;
  assert.ok(big > weak, "a tougher hero ticked in raises the strength factor");
  const html = E.genPanel(E.newGen(), { party: P.resolveParty(E.newGen(), e) });
  assert.match(html, /From the primary party/);
  assert.equal([...html.matchAll(/data-enc-hero="/g)].length, 3);
  assert.match(html, /data-enc="addHero"/);
  const gen2 = E.newGen(); gen2.card = { members: [{ name: "Wolf", cr: 0.25, xp: 50, count: 2 }], hook: "h" };
  assert.match(E.genPanel(gen2, { party: P.resolveParty(gen2, e) }), /3 heroes, average level 5\./);
  assert.match(E.genPanel(E.newGen(), { party: P.resolveParty(E.newGen(), env({ actors: [] })) }), /No player characters/);
  for (const s of ["primary", "users", "scene", "all"]) assert.ok(lang.DDTVAULT.Enc.Source[s]);
  E.resetParty(gen);
  assert.deepEqual([gen.off, gen.extra], [[], []], "hand changes last until the window closes");
});

test("loot uses the resolved party for its level and its Give-to list", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /party = resolveNow\(s\.decks\.gen\)/);
  assert.match(src, /party\.roster\.length \? party\.roster/);
  const p = P.resolveParty(E.newGen(), env({ primary: { system: { playerCharacters: [C, D] } } }));
  const html = lt.lootTab(lt.newLoot(), { party: p, characters: p.roster, gm: true, ours: [], saved: [] });
  assert.match(html, /data-loot="level" value="8"/);
});

/* ---- formation and placement ---- */
const G = 100;
const fakeScene = (tokens = []) => {
  const map = new Map(tokens.map((t) => [t.id, { width: 1, height: 1, ...t }])), log = { created: [], updated: [], deleted: [] };
  let n = 0;
  return { log, tokens: { get: (id) => map.get(id), [Symbol.iterator]: () => map.values() },
    createEmbeddedDocuments: async (_k, docs) => docs.map((d) => { const id = `new${++n}`; map.set(id, { id, ...d }); log.created.push(d); return { id }; }),
    updateEmbeddedDocuments: async (_k, ups) => { for (const u of ups) { Object.assign(map.get(u._id), u); log.updated.push(u); } },
    deleteEmbeddedDocuments: async (_k, ids) => { for (const id of ids) map.delete(id); log.deleted.push(...ids); } };
};
const actor = (id, size = 1) => ({ id, name: id, prototypeToken: { width: size, height: size }, getTokenDocument: async (d) => ({ toObject: () => ({ actorId: id, width: size, height: size, actorLink: true, disposition: 1, ...d }) }) });
const cellsOf = (scene) => [...scene.tokens].map((t) => [t.x / G, t.y / G]);

test("formation: a tight cluster around the point, no overlap, large tokens take their squares, blocked squares are skipped", () => {
  const out = P.formation([{ id: "a", w: 1, h: 1 }, { id: "b", w: 2, h: 2 }, { id: "c", w: 1, h: 1 }, { id: "d", w: 1, h: 1 }], { i: 10, j: 10 }, () => true);
  const used = new Set();
  for (const [id, c] of out) { const t = { a: 1, b: 2, c: 1, d: 1 }[id]; for (let x = 0; x < t; x++) for (let y = 0; y < t; y++) { const k = `${c.i + x},${c.j + y}`; assert.ok(!used.has(k), `overlap at ${k}`); used.add(k); } assert.ok(Math.abs(c.i - 10) <= 3 && Math.abs(c.j - 10) <= 3, "tight"); }
  assert.equal(out.size, 4);
  const walled = P.formation([{ id: "a", w: 1, h: 1 }, { id: "b", w: 1, h: 1 }], { i: 5, j: 5 }, (i) => i <= 5);
  for (const c of walled.values()) assert.ok(c.i <= 5, "never on the far side of the wall");
  assert.equal(P.formation([{ id: "a", w: 1, h: 1 }], { i: 5, j: 5 }, () => false).size, 0, "no room: not placed");
});

test("placeParty: tokens made from the prototype, visible, skipping walls and occupied squares; blocked test runs from the click", async () => {
  const scene = fakeScene([{ id: "t0", actorId: "other", x: 500, y: 500 }]), seen = [];
  const r = await P.placeParty([actor("a"), actor("b"), actor("c", 2)], { x: 520, y: 540 }, { scene, grid: G, blocked: (from, to) => { seen.push(from); return to.x > 700; } });
  assert.equal(r.created, 3); assert.deepEqual(r.skipped, []);
  assert.ok(scene.log.created.every((d) => d.hidden === false && d.actorLink === true && d.disposition === 1));
  assert.deepEqual(seen[0], { x: 550, y: 550 }, "tested from the centre of the clicked square");
  const big = scene.log.created.find((d) => d.width === 2), cells = new Set();
  assert.ok(!(big.x <= 500 && big.x + 200 > 500 && big.y <= 500 && big.y + 200 > 500), "not on top of the existing token");
  for (const t of scene.tokens) { const w = t.width ?? 1; for (let x = 0; x < w; x++) for (let y = 0; y < w; y++) { const k = `${t.x / G + x},${t.y / G + y}`; assert.ok(!cells.has(k), `overlap ${k}`); cells.add(k); } }
  assert.ok(P.canUndoPlace());
});

test("placeParty: heroes already on the scene move (default) or are left alone; nothing is duplicated", async () => {
  const mk = () => fakeScene([{ id: "ta", actorId: "a", x: 0, y: 0 }]);
  let scene = mk();
  let r = await P.placeParty([actor("a"), actor("b")], { x: 1000, y: 1000 }, { scene, grid: G });
  assert.deepEqual([r.created, r.moved], [1, 1]);
  assert.equal([...scene.tokens].filter((t) => t.actorId === "a").length, 1, "a is not duplicated");
  assert.ok(scene.tokens.get("ta").x >= 800, "a moved to the formation");
  scene = mk();
  r = await P.placeParty([actor("a"), actor("b")], { x: 1000, y: 1000 }, { scene, grid: G, moveExisting: false });
  assert.deepEqual([r.created, r.moved, r.skipped], [1, 0, ["a"]]);
  assert.deepEqual([scene.tokens.get("ta").x, scene.tokens.get("ta").y], [0, 0]);
});

test("undo place removes the tokens it made and moves the moved ones back, once", async () => {
  const scene = fakeScene([{ id: "ta", actorId: "a", x: 0, y: 0 }]);
  await P.placeParty([actor("a"), actor("b"), actor("c")], { x: 1000, y: 1000 }, { scene, grid: G });
  assert.equal([...scene.tokens].length, 3);
  assert.equal(await P.undoPlace(), true);
  assert.deepEqual(cellsOf(scene), [[0, 0]]);
  assert.equal(P.canUndoPlace(), false);
  assert.equal(await P.undoPlace(), false);
});

test("the flow: GM only, confirm can cancel, the click can cancel, Escape and no heroes do not place anything", async () => {
  const scene = fakeScene(), actors = [actor("a"), actor("b")];
  await assert.rejects(P.placePartyFlow({}, { user: { isGM: false }, scene, actors }), /GM/);
  await assert.rejects(P.placePartyFlow({}, { user: { isGM: true }, scene, actors: [] }), /No heroes/);
  assert.equal(await P.placePartyFlow({}, { user: { isGM: true }, scene, actors, confirm: async () => null, pick: async () => ({ x: 0, y: 0 }) }), null);
  assert.equal(await P.placePartyFlow({}, { user: { isGM: true }, scene, actors, confirm: async () => ({ moveExisting: true }), pick: async () => null }), null);
  assert.equal([...scene.tokens].length, 0);
  const r = await P.placePartyFlow({}, { user: { isGM: true }, scene, actors, confirm: async () => ({ moveExisting: true }), pick: async () => ({ x: 300, y: 300 }), grid: G, blocked: () => false });
  assert.equal(r.created, 2);
  const gen = E.newGen(), s = { gen };
  const b = (act) => ({ dataset: { encAct: act } });
  await assert.rejects(E.encClick(s, b("place-party"), { user: { isGM: false } }), /GM/);
  assert.equal(await E.encClick(s, b("place-party"), { user: { isGM: true }, placeParty: async (g) => (assert.equal(g, gen), { created: 2, moved: 1, skipped: ["x"] }) }), true);
  assert.match(gen.msg, /Placed 2, moved 1\..*x/);
  await E.encClick(s, b("place-undo"), { user: { isGM: true }, undoPlace: async () => true });
  assert.match(gen.msg, /undone/i);
  const html = E.genPanel(gen, { party: { roster: [{ id: "a", name: "a", level: 1, on: true }], actors: [1], source: "all", others: [] }, canUndoPlace: true });
  assert.match(html, /data-enc-act="place-party"/); assert.match(html, /data-enc-act="place-undo"/);
  assert.match(html, /<div class="ddt-vault-actrow"><button[^>]*place-party[^>]*>.*?<\/button><button[^>]*place-undo[^>]*>.*?<\/button><\/div>/s);
  assert.ok(html.indexOf("data-enc=\"addHero\"") < 0 || html.indexOf("addHero") < html.indexOf("ddt-vault-actrow"));
  assert.doesNotMatch(E.genPanel(gen, { party: { roster: [{ id: "a", name: "a", level: 1, on: true }], actors: [1], source: "all", others: [] } }), /place-undo/);
  assert.doesNotMatch(E.genPanel(gen, { party: { roster: [], actors: [], source: "all", others: [] }, gm: false }), /place-party/);
});

test("the Place party macro calls the module API and only for the GM", async () => {
  const mac = M.MACROS.find((x) => x.id === "placeParty");
  assert.ok(mac && mac.gm && mac.group === "movement");
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const run = (g, ui) => new AsyncFunction("game", "ui", M.commandOf(mac))(g, ui);
  const notes = [], ui = { notifications: { warn: (t) => notes.push(["warn", t]), info: (t) => notes.push(["info", t]) } };
  await run({ user: { isGM: false }, modules: new Map() }, ui);
  assert.match(notes.pop()[1], /Only the GM/);
  let called = 0;
  await run({ user: { isGM: true }, modules: new Map([["ddt-vault", { api: { placeParty: async () => { called++; return { created: 2, moved: 1, skipped: [] }; } } }]]) }, ui);
  assert.equal(called, 1); assert.match(notes.pop()[1], /Placed 2, moved 1/);
  await run({ user: { isGM: true }, modules: new Map() }, ui);
  assert.match(notes.pop()[1], /not active/);
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /placeParty: \(g\) => placePartyFlow/);
  assert.match(src, /Hooks\.on\("userConnected"[^\n]*isGM/);
});

test("placeParty moves a hero already on the scene as a v14 displace waypoint that ignores walls, and undo moves it back the same way", async () => {
  const scene = fakeScene([{ id: "ta", actorId: "a", x: 6, y: 11 }]);
  const opts = [];
  const upd = scene.updateEmbeddedDocuments;
  scene.updateEmbeddedDocuments = async (k, ups, o) => { opts.push(o); return upd(k, ups, o); };
  await P.placeParty([actor("a")], { x: 1000, y: 1000 }, { scene, grid: G });
  const mv = opts.at(-1).movement.ta;
  assert.equal(mv.waypoints.length, 1);
  assert.deepEqual([mv.waypoints[0].x, mv.waypoints[0].y], [scene.tokens.get("ta").x, scene.tokens.get("ta").y]);
  assert.equal(mv.waypoints[0].action, "displace");
  assert.deepEqual(mv.constrainOptions, { ignoreWalls: true, ignoreCost: true });
  assert.equal("teleport" in opts.at(-1), false, "the deprecated teleport option is not used");
  assert.equal(await P.undoPlace(), true);
  const back = opts.at(-1).movement.ta;
  assert.deepEqual([back.waypoints[0].x, back.waypoints[0].y, back.waypoints[0].action], [6, 11, "displace"]);
  assert.deepEqual([scene.tokens.get("ta").x, scene.tokens.get("ta").y], [6, 11]);
});

test("the window sends the Who's playing tick boxes (data-enc-hero) to encInput, and unticking a hero drops size and level", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /t\.dataset\.enc != null \|\| t\.dataset\.encHero != null\) \{ if \(encInput/);
  const gen = E.newGen(); gen.level = 5; gen.size = 4;
  const box = { dataset: { encHero: "h1" }, checked: false };
  assert.equal(E.encInput(gen, box), true);
  assert.deepEqual(gen.off, ["h1"]);
  assert.equal(gen.level, null); assert.equal(gen.size, null);
  box.checked = true; E.encInput(gen, box);
  assert.deepEqual(gen.off, []);
});
