import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
globalThis.game = { i18n: { localize: (k) => get(lang, k) ?? k, format: (k) => get(lang, k) ?? k }, settings: { get: () => "ddt-vault/tokens" } };
const calm = await import("../module/scripts/calm.mjs");

const ours = "https://vault.example.org/art/goblin-0123456789.webm";
const ROOTS = ["https://vault.example.org/", "ddt-vault/", "modules/ddt-vault/"];

const PAIRS = new Map([["goblin-0123456789.webm", "goblin-abcdef0123.png"], ["orc-aabbccddee.webm", "orc-1122334455.png"]]);

test("stillOf: our webm maps to its own png (a different hash), anything else is left alone", () => {
  assert.equal(calm.stillOf(ours, ROOTS, PAIRS), "https://vault.example.org/art/goblin-abcdef0123.png");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.webm", ROOTS, PAIRS), "ddt-vault/tokens/goblin-abcdef0123.png");
  assert.equal(calm.stillOf("ddt-vault/packs/dawnkeeper/orc-aabbccddee.webm?v=2", ROOTS, PAIRS), "ddt-vault/packs/dawnkeeper/orc-1122334455.png");
  assert.equal(calm.stillOf("ddt-vault/packs/lost-mine/token-ogre-0011223344.webm", ROOTS, PAIRS), null, "no still exists for pack tokens");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.webm", ROOTS, undefined), null, "no pairs yet");
  assert.equal(calm.stillOf("tokens/other/goblin-0123456789.webm", ROOTS, PAIRS), null, "not under our paths");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin.webm", ROOTS, PAIRS), null, "not a catalog file name");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.png", ROOTS, PAIRS), null, "already a still");
  assert.equal(calm.stillOf("https://evil.example.net/ddt-vault/goblin-0123456789.webm", ROOTS, PAIRS), null);
  assert.equal(calm.stillOf(undefined, ROOTS, PAIRS), null);
  assert.equal(calm.stillOf(42, ROOTS, PAIRS), null);
});

test("pairUp: catalog pairs first, then older downloads with exactly one png of that name", () => {
  const p = calm.pairUp([{ files: { webm: "art/goblin-0123456789.webm", png: "art/goblin-abcdef0123.png" } }, { files: {} }, null],
    new Set(["goblin-0123456789.webm", "old-1111111111.webm", "old-2222222222.png", "two-3333333333.webm", "two-4444444444.png", "two-5555555555.png"]));
  assert.equal(p.get("goblin-0123456789.webm"), "goblin-abcdef0123.png");
  assert.equal(p.get("old-1111111111.webm"), "old-2222222222.png");
  assert.equal(p.has("two-3333333333.webm"), false, "two stills of one name: ambiguous, left animated");
});

test("modeFor: stored choice wins, reduced motion defaults to still", () => {
  assert.equal(calm.defaultMode(false), "animated");
  assert.equal(calm.defaultMode(true), "still");
  assert.equal(calm.MODES.length, 3);
});

test("shouldPlay: animated always, still never, hover on hover, control or turn", () => {
  assert.equal(calm.shouldPlay("animated", {}), true);
  assert.equal(calm.shouldPlay("still", { hovered: true, controlled: true, turn: true }), false);
  assert.equal(calm.shouldPlay("hover", {}), false);
  assert.equal(calm.shouldPlay("hover", { hovered: true }), true);
  assert.equal(calm.shouldPlay("hover", { controlled: true }), true);
  assert.equal(calm.shouldPlay("hover", { turn: true }), true);
  assert.equal(calm.shouldPlay("bogus", {}), true, "an unknown value never hides art");
});

test("isTurn: only a started combat's current combatant counts", () => {
  const combat = { started: true, combatant: { tokenId: "t1" } };
  assert.equal(calm.isTurn(combat, "t1"), true);
  assert.equal(calm.isTurn(combat, "t2"), false);
  assert.equal(calm.isTurn({ ...combat, started: false }, "t1"), false);
  assert.equal(calm.isTurn(null, "t1"), false);
});

test("every calm string exists in en.json", () => {
  for (const k of ["Name", "Hint", "Animated", "Hover", "Still"]) assert.ok(get(lang, `DDTVAULT.Settings.Calm.${k}`), k);
});

/* ---------- Foundry side, with stand-ins ---------- */

const handlers = {}, reg = {};
let getCalls = 0; const calmValue = "still";
globalThis.Hooks = { once: (n, f) => { handlers["once:" + n] = f; }, on: (n, f) => { handlers[n] = f; } };
globalThis.game = { ...globalThis.game, combat: null, video: { getVideoSource: (t) => t.video, play: () => Promise.resolve() },
  settings: { get: (id, k) => { if (k === "calm") { getCalls++; return calmValue; } return "ddt-vault/tokens"; }, register: (id, k, o) => { reg[k] = o; } } };
const textures = new Map();
globalThis.foundry = { canvas: { getTexture: (s) => textures.get(s) ?? null, loadTexture: async (s) => { const t = { src: s }; textures.set(s, t); return t; } } };
globalThis.canvas = { tokens: { placeables: [] } };
calm.registerCalm();
handlers["once:init"]();

const flush = () => new Promise((r) => setTimeout(r, 5));
function mkToken(over = {}) {
  const t = { id: "t1", destroyed: false, hover: false, controlled: false, texture: { name: "anim" }, mesh: { texture: null },
    document: { texture: { src: "ddt-vault/tokens/goblin-0123456789.webm" } }, video: { paused: false, pause() { this.paused = true; } }, refits: 0,
    _refreshMeshSizeAndScale() { this.refits++; }, ...over };
  t.texture.video = t.video;
  t.mesh.texture = t.texture;
  return t;
}

test("calm mode is cached: refreshToken never reads the setting (4)", async () => {
  reg.calm.onChange("still");
  const t = mkToken();
  getCalls = 0;
  handlers.refreshToken(t, { refreshMesh: true });
  handlers.refreshToken(t, { refreshMesh: true });
  await flush();
  assert.equal(getCalls, 0);
});

const GOB = "ddt-vault/tokens/goblin-0123456789.webm", ORC = "ddt-vault/tokens/orc-aabbccddee.webm";
const png = (webm) => webm.replace(/(\w+)-[0-9a-f]{10}\.webm/, (m, n) => (n === "goblin" ? "goblin-abcdef0123.png" : "orc-1122334455.png"));
globalThis.foundry.utils = { getRoute: (r) => r };
globalThis.foundry.applications = { apps: { FilePicker: { implementation: { browse: async () => ({ files: ["ddt-vault/tokens/goblin-0123456789.webm", "ddt-vault/tokens/goblin-abcdef0123.png", "ddt-vault/tokens/orc-aabbccddee.webm", "ddt-vault/tokens/orc-1122334455.png"] }) } } } };
const setup = async (m) => { reg.calm.onChange(m); await flush(); };

test("still swap uses the paired PNG and re-fits the mesh to its size (3)", async () => {
  await setup("still");
  const t = mkToken();
  handlers.drawToken(t);
  await flush();
  assert.equal(t.mesh.texture.src, png(GOB));
  assert.ok(t.refits > 0, "mesh re-fitted after the swap");
  assert.equal(t.video.paused, true);
});

test("a token redrawn with other art drops the old creature's still (1)", async () => {
  await setup("still");
  const t = mkToken();
  handlers.drawToken(t);
  await flush();
  assert.equal(t.mesh.texture.src, png(GOB));
  // Foundry redraws the same Token object when texture.src changes: a fresh mesh, the new art.
  t.document.texture.src = ORC; t.texture = { name: "anim2", video: t.video }; t.mesh = { texture: t.texture };
  handlers.drawToken(t);
  await flush();
  assert.equal(t.mesh.texture.src, png(ORC));
});

test("a drag preview is left alone: its video is the original's (2)", async () => {
  await setup("hover");
  for (const over of [{ isPreview: true }, { _original: {} }]) {
    const t = mkToken(over);
    handlers.drawToken(t);
    handlers.refreshToken(t, { refreshMesh: true });
    await flush();
    assert.equal(t.video.paused, false, JSON.stringify(Object.keys(over)));
    assert.equal(t.mesh.texture, t.texture);
  }
});

test("a token destroyed while its still loads is not touched (5)", async () => {
  await setup("still");
  textures.clear();
  const t = mkToken();
  const real = globalThis.foundry.canvas.loadTexture;
  globalThis.foundry.canvas.loadTexture = async (s) => { await flush(); await flush(); return { src: s }; };
  try {
    handlers.drawToken(t);
    await flush();
    t.destroyed = true;
    await new Promise((r) => setTimeout(r, 30));
  } finally { globalThis.foundry.canvas.loadTexture = real; }
  assert.equal(t.mesh.texture, t.texture, "mesh left as it was");
  assert.equal(t.refits, 0);
});

test("a video that starts late (queued before the first click, or a play still in flight) is paused again while the still shows", async () => {
  await setup("hover");
  const listeners = {};
  const video = { paused: false, pause() { this.paused = true; }, addEventListener: (n, f) => { listeners[n] = f; } };
  const t = mkToken({ video });
  t.texture.video = video; t.mesh.texture = t.texture;
  const pending = [[video, 0], [{ other: true }, 0]];
  globalThis.game.video.pending = new Set(pending);
  handlers.drawToken(t);
  await flush();
  assert.equal(t.mesh.texture.src, png(GOB));
  assert.equal(video.paused, true);
  assert.deepEqual([...globalThis.game.video.pending], [pending[1]], "its entry is taken out of Foundry's start-on-first-click queue");
  video.paused = false; listeners.play(); // something started it anyway
  assert.equal(video.paused, true, "paused again at once");
  t.hover = true; handlers.hoverToken(t); await flush();
  assert.equal(t.mesh.texture, t.texture, "hover brings the video back");
  video.paused = false; listeners.play();
  assert.equal(video.paused, false, "while it should play, a play event is left alone");
  delete globalThis.game.video.pending;
});

test("tokens sharing one video: hover plays it, the other's stillness does not pause it; redraws add no listeners", async () => {
  await setup("hover");
  let added = 0; const listeners = [];
  const video = { paused: false, pause() { this.paused = true; }, addEventListener: (n, f) => { added++; listeners.push(f); } };
  const mk = (id) => { const t = mkToken({ id, video }); t.texture.video = video; t.mesh.texture = t.texture; return t; };
  const a = mk("A"), b = mk("B");
  for (const t of [a, b]) { handlers.drawToken(t); } await flush();
  assert.equal(video.paused, true);
  b.hover = true; video.paused = false; handlers.hoverToken(b); await flush(); listeners.forEach((f) => f());
  assert.equal(video.paused, false, "wolf B hovered: the shared video plays");
  b.hover = false; handlers.hoverToken(b); await flush();
  assert.equal(video.paused, true, "hover ended: nobody wants it");
  for (let i = 0; i < 5; i++) { handlers.drawToken(a); await flush(); }
  assert.equal(added, 1, "one listener per video, ever");
});
