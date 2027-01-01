import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// "When a foe falls": Fall (default) tips the token over, stills it and marks it dead, in full colour and fully opaque, once the effect that
// did the damage has landed; healing undoes it. Fade plays the old dissolve; Nothing does nothing. Only the active GM writes.
const KNOWN = ["disk.ember", "cone.ember", "dissolve.stone", "dissolve.ember"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "fill", "ddt-vault.autoDeath": true, "ddt-vault.foeFalls": "fall", "ddt-vault.folder": "t", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: { "disk.ember": 200, "cone.ember": 200 }, kinds: { "cone.ember": "cone" } } } });
const A = await import("../module/scripts/auto-fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
A.setAutoData({ ...DATA, spells: { ...DATA.spells, "test-cone": { cast: "disk.ember", impact: "cone.ember" } } });
const set = (k, v) => f.game.settings.store.set(`ddt-vault.${k}`, v);
const calls = () => f.sequencer.record.calls;
const flat = (row, n) => row.filter((c) => c[0] === n).map((c) => c[1]);
const sent = [];
f.game.socket = { emit: (ch, msg) => sent.push([ch, msg]) };
globalThis.canvas = { scene: { id: "s1", grid: { size: 100, distance: 5 } }, grid: { size: 100 }, tokens: { placeables: [] } };
globalThis.CONFIG = { specialStatusEffects: { DEFEATED: "dead" } };
const stills = new Set(["tokens/wolf-token.png"]);
globalThis.foundry.utils.srcExists = async (p) => stills.has(p);
class ForcedDeletion {}
globalThis.foundry.data = { operators: { ForcedDeletion } };
const registry = new Map();
globalThis.fromUuidSync = (u) => registry.get(u) ?? null;

/** A token document that applies dotted updates (and "-=key" deletions) and logs them. */
function tokenDoc(id, src = "tokens/wolf-token.webm", disposition = -1, scene = "s1") {
  const d = { id, disposition, parent: scene ? { id: scene } : null, rotation: 0, alpha: 1, texture: { src, tint: "#ffffff" }, flags: {}, updates: [] };
  d.update = async (changes, options) => {
    d.updates.push({ changes, options });
    for (const [k, v] of Object.entries(changes)) {
      const parts = k.split("."), last = parts.pop();
      let o = d; for (const p of parts) o = o[p] ??= {};
      if (last.startsWith("-=")) throw new Error("the deprecated -= syntax");
      if (v instanceof ForcedDeletion) delete o[last]; else o[last] = v;
    }
    return d;
  };
  return d;
}
function npc(uuid, docs = [tokenDoc("nt")], type = "npc") {
  const statuses = new Set(), toggles = [];
  const a = {
    uuid, type, hasPlayerOwner: false, statuses, toggles,
    system: { details: { type: { value: "beast" } }, attributes: { hp: { value: 0 } } },
    getActiveTokens: () => docs.map((document) => ({ id: document.id, center: { x: 300, y: 0 }, document })),
    toggleStatusEffect: async (id, { active, overlay } = {}) => { toggles.push([id, active, overlay]); if (active) statuses.add(id); else statuses.delete(id); },
    docs,
  };
  registry.set(uuid, a);
  return a;
}
const hp = (value) => ({ system: { attributes: { hp: { value } } } });
const dissolved = () => calls().some((r) => flat(r, "file").some((k) => k.startsWith("ddt-vault.dissolve.")));
const reset = () => { A.resetLandings(); calls().length = 0; sent.length = 0; f.game.user.targets = new Set(); set("autoFx", "fill"); set("fx", "on"); set("foeFalls", "fall"); };
const cone = () => A.playAuto({ id: "a1", type: "save", item: { type: "spell", name: "test-cone", uuid: "Item.tc", flags: {}, identifier: "test-cone", system: { identifier: "test-cone", school: "evo" } },
  actor: { getActiveTokens: () => [{ id: "src", center: { x: 0, y: 0 }, document: { id: "src" } }] }, damage: { parts: [{ types: new Set(["fire"]) }] }, duration: {}, target: { template: { type: "cone" } } },
"use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 400, angle: 60 }] }] } });

test("fall (the default): the token tips over 90 degrees in 0.4 s, swaps to its still, keeps its colour and opacity, and is marked dead; no dissolve", async () => {
  reset();
  const a = npc("Actor.f1");
  assert.equal(await A.onActorUpdate(a, hp(0)), true);
  const d = a.docs[0];
  assert.equal(d.updates.length, 1);
  const { changes, options } = d.updates[0];
  assert.equal(changes.rotation, 90);
  assert.equal(changes["texture.src"], "tokens/wolf-token.png");
  assert.ok(!("alpha" in changes), "never transparent");
  assert.ok(!Object.keys(changes).some((k) => k.includes("tint")), "never dimmed or tinted");
  assert.equal(options.animation.duration, 400);
  assert.deepEqual(changes["flags.ddt-vault.fallen"], { rotation: 0, src: "tokens/wolf-token.webm" });
  assert.deepEqual(a.toggles, [["dead", true, false]]);
  assert.equal(dissolved(), false);
  assert.equal(await A.onActorUpdate(a, hp(0)), false, "once");
});

test("a video with no still keeps its picture (paused on each client) but still falls; friendly tokens are left", async () => {
  reset();
  const foe = tokenDoc("v1", "tokens/ghoul-token.webm"), friend = tokenDoc("v2", "tokens/ghoul-token.webm", 1);
  const a = npc("Actor.f2", [foe, friend]);
  await A.onActorUpdate(a, hp(0));
  assert.ok(!("texture.src" in foe.updates[0].changes));
  assert.equal(foe.updates[0].changes.rotation, 90);
  assert.equal(friend.updates.length, 0);
  let paused = 0, played = 0;
  const video = { pause: () => paused++, play: () => { played++; return Promise.resolve(); } };
  const tok = { document: foe, mesh: { texture: { baseTexture: { resource: { source: video } } } } };
  A.fallenVideo(tok);
  assert.equal(paused, 1);
  delete foe.flags["ddt-vault"].fallen;
  A.fallenVideo(tok);
  assert.equal(played, 1, "a risen token plays again");
});

test("healed above 0 HP: the rotation and the moving picture come back, the video plays again, the flag and the dead status go", async () => {
  reset();
  const d = tokenDoc("h1", "tokens/troll-token.webm");
  d.rotation = 30;
  const a = npc("Actor.f3", [d]);
  await A.onActorUpdate(a, hp(0));
  assert.equal(d.rotation, 120);
  let paused = 0, played = 0;
  const video = { paused: false, pause() { paused++; this.paused = true; }, play() { played++; this.paused = false; return Promise.resolve(); } };
  const tok = { document: d, mesh: { texture: { baseTexture: { resource: { source: video } } } } };
  A.fallenVideo(tok);
  assert.equal(paused, 1, "frozen while fallen");
  assert.equal(await A.onActorUpdate(a, hp(4)), false);
  const { changes, options } = d.updates[1];
  assert.equal(changes.rotation, 30);
  assert.equal(d.rotation, 30);
  assert.ok(!Object.keys(changes).some((k) => k.includes("tint")));
  A.fallenVideo(tok);
  assert.equal(played, 1, "the video resumes");
  assert.equal(video.paused, false);
  assert.ok(changes["flags.ddt-vault.fallen"] instanceof ForcedDeletion, "v14 ForcedDeletion, not a -= key");
  assert.ok(!Object.keys(changes).some((k) => k.includes("-=")));
  assert.equal(options.animation.duration, 400);
  assert.equal(d.flags["ddt-vault"].fallen, undefined);
  assert.deepEqual(a.toggles.at(-1), ["dead", false, false]);
  assert.equal(await A.onActorUpdate(a, hp(6)), false);
  assert.equal(d.updates.length, 2, "nothing more to undo");
  assert.equal(await A.onActorUpdate(a, hp(0)), true, "falls again");
});

test("fade: the old dissolve, no token change; nothing: neither", async () => {
  reset();
  set("foeFalls", "fade");
  const a = npc("Actor.f4");
  assert.equal(await A.onActorUpdate(a, hp(0)), true);
  assert.ok(dissolved());
  assert.equal(a.docs[0].updates.length, 0);
  assert.equal(a.toggles.length, 0);
  reset();
  set("foeFalls", "none");
  const b = npc("Actor.f5");
  assert.equal(await A.onActorUpdate(b, hp(0)), false);
  assert.equal(dissolved(), false);
  assert.equal(b.docs[0].updates.length, 0);
  assert.equal(b.toggles.length, 0);
});

test("the fall waits until the GM's own cone has landed", async () => {
  reset();
  assert.equal(await cone(), true);
  const a = npc("Actor.f6");
  const t0 = Date.now();
  assert.equal(await A.onActorUpdate(a, hp(0)), true);
  const ms = Date.now() - t0;
  assert.ok(ms >= 130 && ms < 1000, `fell after ${ms} ms (cone lands at 160 ms)`);
  assert.equal(a.docs[0].updates.length, 1);
});

test("a player's effect: the GM waits for that client's 'landed' message (or the cap), then writes the fall", async () => {
  reset();
  const a = npc("Actor.f7");
  A.onDeathSocket({ action: "deathClaim", args: [{ id: "p2.1", actors: ["Actor.f7"], scene: "s1", ttl: 5000 }] }, "player2");
  const t0 = Date.now();
  const p = A.onActorUpdate(a, hp(0));
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(a.docs[0].updates.length, 0, "not before it lands");
  A.onDeathSocket({ action: "deathLanded", args: [{ id: "p2.1" }] }, "player2");
  assert.equal(await p, true);
  const ms = Date.now() - t0;
  assert.ok(ms >= 70 && ms < 1000, `fell ${ms} ms after`);
  // No landed message: the cap.
  const prev = A.setDeathCap(100);
  try {
    const b = npc("Actor.f8");
    A.onDeathSocket({ action: "deathClaim", args: [{ id: "p2.2", actors: ["Actor.f8"], scene: "s1", ttl: 5000 }] }, "player2");
    const t1 = Date.now();
    assert.equal(await A.onActorUpdate(b, hp(0)), true);
    assert.ok(Date.now() - t1 >= 90);
  } finally { A.setDeathCap(prev); }
});

test("only the active GM writes the fall; the caster's client claims and then says when its effect landed", async () => {
  reset();
  const real = f.game.user; f.game.user = { ...real, isActiveGM: false, isGM: false, targets: new Set() };
  try {
    await cone();
    const a = npc("Actor.f9");
    assert.equal(await A.onActorUpdate(a, hp(0)), false);
    assert.equal(a.docs[0].updates.length, 0);
    assert.equal(await A.onActorUpdate(a, hp(3)), false);
    assert.equal(a.docs[0].updates.length, 0, "nor undoes it");
    assert.equal(sent[0][1].action, "deathClaim");
    await new Promise((r) => setTimeout(r, 250));
    const landed = sent.find(([, m]) => m.action === "deathLanded");
    assert.ok(landed, "landed was sent");
    assert.equal(landed[1].args[0].id, sent[0][1].args[0].id);
  } finally { f.game.user = real; }
});

/* ---- every imported adventure and pack ---- */

test("stillFromActor: a pack token's portrait PNG of the same slug is its still; a painted WEBP portrait or another slug is not", () => {
  const dir = "ddt-vault/packs/brindlemoor";
  assert.equal(A.stillFromActor(`${dir}/token-guard-0c0d426302.webm`, `${dir}/portrait-guard-9a801e6ac8.png`), `${dir}/portrait-guard-9a801e6ac8.png`);
  assert.equal(A.stillFromActor(`${dir}/token-agna-rook-8060d2904b.webm`, `${dir}/portrait-agna-rook-32226be1cb.png`), `${dir}/portrait-agna-rook-32226be1cb.png`, "a framed named character's ring portrait");
  assert.equal(A.stillFromActor(`${dir}/token-banshee-1234567890.webm`, `${dir}/portrait-banshee-4c43cc1f01.webp`), null, "a painting, not the token art");
  assert.equal(A.stillFromActor(`${dir}/token-guard-0c0d426302.webm`, `${dir}/portrait-thug-a30f18ec3b.png`), null);
  assert.equal(A.stillFromActor("homebrew/ghoul-token.webm", "homebrew/ghoul-token.png"), "homebrew/ghoul-token.png");
  assert.equal(A.stillFromActor("x/token-guard-0c0d426302.webm", "icons/svg/mystery-man.svg"), null);
  assert.equal(A.stillFromActor("x/guard.png", "x/guard.png"), null, "not a video");
});

test("stillFromCatalog: a free-catalog token video (downloaded or remote) has the catalog's PNG beside it", () => {
  const cat = [{ slug: "aboleth", files: { webm: "art/aboleth-59a5d3470f.webm", png: "art/aboleth-f4ee05152f.png" } }];
  assert.equal(A.stillFromCatalog("ddt-vault/tokens/aboleth-59a5d3470f.webm", cat), "ddt-vault/tokens/aboleth-f4ee05152f.png");
  assert.equal(A.stillFromCatalog("https://art.example/art/aboleth-59a5d3470f.webm", cat), "https://art.example/art/aboleth-f4ee05152f.png");
  assert.equal(A.stillFromCatalog("ddt-vault/tokens/aboleth-0000000000.webm", cat), null, "an older paint");
  assert.equal(A.stillFromCatalog("ddt-vault/tokens/aboleth-59a5d3470f.webm", null), null);
});

test("a pack token falls onto its portrait still, a catalog token onto the catalog still; secret foes fall too, neutral ones never", async () => {
  reset();
  const dir = "ddt-vault/packs/slw";
  const packTok = tokenDoc("p1", `${dir}/token-anchorite-1111111111.webm`, -2);
  const a = npc("Actor.k1", [packTok]);
  a.img = `${dir}/portrait-anchorite-2222222222.png`;
  assert.equal(await A.onActorUpdate(a, hp(0)), true, "an undercover villain (secret disposition) is a foe");
  assert.equal(packTok.updates[0].changes["texture.src"], `${dir}/portrait-anchorite-2222222222.png`);
  A.setCatalogSource(async () => [{ slug: "aboleth", files: { webm: "art/aboleth-59a5d3470f.webm", png: "art/aboleth-f4ee05152f.png" } }]);
  try {
    const catTok = tokenDoc("c1", "ddt-vault/tokens/aboleth-59a5d3470f.webm");
    const b = npc("Actor.k2", [catTok]);
    await A.onActorUpdate(b, hp(0));
    assert.equal(catTok.updates[0].changes["texture.src"], "ddt-vault/tokens/aboleth-f4ee05152f.png");
  } finally { A.setCatalogSource(null); }
  const neutral = tokenDoc("n1", "x/token-guard-0c0d426302.webm", 0);
  const c = npc("Actor.k3", [neutral]);
  assert.equal(await A.onActorUpdate(c, hp(0)), false);
  assert.equal(neutral.updates.length, 0);
});

/* ---- review fixes ---- */

test("two linked tokens, one deleted during the wait or the still lookup: the other still tips and the dead mark is still set", async () => {
  reset();
  const gone = tokenDoc("g1"), live = tokenDoc("g2");
  const a = npc("Actor.r1", [gone, live]);
  gone.parent = null; // deleted after the fall was planned
  assert.equal(await A.onActorUpdate(a, hp(0)), true);
  assert.equal(gone.updates.length, 0);
  assert.equal(live.updates.length, 1);
  assert.deepEqual(a.toggles, [["dead", true, false]]);
  reset();
  const bad = tokenDoc("g3"), ok = tokenDoc("g4");
  bad.update = async () => { throw new Error("deleted"); };
  const b = npc("Actor.r2", [bad, ok]);
  assert.equal(await A.onActorUpdate(b, hp(0)), true);
  assert.equal(ok.updates.length, 1);
  assert.deepEqual(b.toggles, [["dead", true, false]]);
});

test("the GM views another scene: an area claim matches the token's own scene, so the fall still waits for the landing (and a token elsewhere does not)", async () => {
  reset();
  assert.equal(await cone(), true); // claimed on s1
  const real = globalThis.canvas.scene;
  globalThis.canvas.scene = { ...real, id: "s2" };
  try {
    const here = npc("Actor.r3", [tokenDoc("w1", "tokens/wolf-token.webm", -1, "s1")]);
    const t0 = Date.now();
    assert.equal(await A.onActorUpdate(here, hp(0)), true);
    assert.ok(Date.now() - t0 >= 130, "waited for the cone");
    const elsewhere = npc("Actor.r4", [tokenDoc("w2", "tokens/wolf-token.webm", -1, "s3")]);
    const t1 = Date.now();
    await A.onActorUpdate(elsewhere, hp(0));
    assert.ok(Date.now() - t1 < 100, "another scene is not held up");
    globalThis.canvas.scene = real;
    await cone();
    globalThis.canvas.scene = undefined; // this client shows no scene at all
    const blind = npc("Actor.r5", [tokenDoc("w3", "tokens/wolf-token.webm", -1, "s1")]);
    const t2 = Date.now();
    await A.onActorUpdate(blind, hp(0));
    assert.ok(Date.now() - t2 >= 130, "no viewed scene: still waits");
  } finally { globalThis.canvas.scene = real; }
});

test("a PC or any non-NPC going above 0 HP never reaches the rise lookup", async () => {
  reset();
  let looked = 0;
  const pc = npc("Actor.pc1", [tokenDoc("pc")], "character");
  pc.getDependentTokens = () => { looked++; return pc.docs; };
  assert.equal(await A.onActorUpdate(pc, hp(5)), false);
  assert.equal(looked, 0);
});

test("a fallen token later charmed (friendly) still stands up when healed", async () => {
  reset();
  const d = tokenDoc("c1");
  const a = npc("Actor.r6", [d]);
  await A.onActorUpdate(a, hp(0));
  d.disposition = 1;
  await A.onActorUpdate(a, hp(5));
  assert.equal(d.rotation, 0);
  assert.equal(d.flags["ddt-vault"].fallen, undefined);
});

test("Auto effects off: a foe still falls at once (no effect plays)", async () => {
  reset();
  set("autoFx", "off");
  const a = npc("Actor.r7");
  assert.equal(await A.onActorUpdate(a, hp(0)), true);
  assert.equal(a.docs[0].updates.length, 1);
  assert.deepEqual(a.toggles, [["dead", true, false]]);
});

test("socket claims: a player's claim must be for creatures on that scene or a template of theirs; the GM's is taken as it is", () => {
  reset();
  const a = npc("Actor.s1a", [tokenDoc("s1t", "tokens/wolf-token.webm", -1, "s1")]);
  assert.equal(A.onDeathSocket({ action: "deathClaim", args: [{ id: "x1", actors: ["Actor.s1a"], scene: "s2", ttl: 5000 }] }, "player2"), false, "its tokens are not on the claimed scene");
  assert.equal(A.onDeathSocket({ action: "deathClaim", args: [{ id: "x2", actors: ["Actor.nobody"], scene: "s1", ttl: 5000 }] }, "player2"), false, "unknown actor");
  assert.equal(A.onDeathSocket({ action: "deathClaim", args: [{ id: "x3", actors: null, scene: "s1", ttl: 5000 }] }, "player2"), false, "a whole-scene claim with no template of theirs");
  assert.equal(A.onDeathSocket({ action: "deathClaim", args: [{ id: "x4", actors: ["Actor.s1a"], scene: "s1", ttl: 5000 }] }, "player2"), true);
  assert.equal(A.onDeathSocket({ action: "deathClaim", args: [{ id: "x5", actors: null, scene: "s9", ttl: 5000 }] }, f.game.user.id), true, "the GM");
  void a;
});

test("Fade: a player's claim with no damage seen does not move the dissolve; with matching damage it does", async () => {
  reset();
  set("foeFalls", "fade");
  const a = npc("Actor.s2a");
  A.onDeathSocket({ action: "deathClaim", args: [{ id: "y1", actors: ["Actor.s2a"], scene: "s1", ttl: 5000 }] }, "player2");
  assert.equal(await A.onActorUpdate(a, hp(0)), true, "spoofed claim ignored: the GM dissolves it");
  assert.ok(dissolved());
  reset();
  set("foeFalls", "fade");
  const b = npc("Actor.s2b");
  A.onDeathSocket({ action: "deathClaim", args: [{ id: "y2", actors: ["Actor.s2b"], scene: "s1", ttl: 5000 }] }, "player2");
  A.onPreCalculateDamage(b, [{ type: "fire", value: 9 }]);
  A.onPreApplyDamage(b);
  assert.equal(await A.onActorUpdate(b, hp(0)), false, "damage matches the claim: that client plays it");
  assert.equal(dissolved(), false);
});

test("Automated Animations handles the activity (fill): the fall waits a fixed 1.2 s for an attack and 1.6 s for an area, never past the cap", async () => {
  reset();
  f.game.modules.set("autoanimations", { id: "autoanimations", active: true });
  globalThis.AutomatedAnimations = { AutorecManager: { getAutorecEntries: () => ({ version: 5, melee: [{ label: "Longsword" }], range: [], ontoken: [], templatefx: [{ label: "Burning Hands" }], aura: [], preset: [], aefx: [] }) } };
  const fall = async (uuid) => { const a = npc(uuid); const t0 = Date.now(); await A.onActorUpdate(a, hp(0)); return { ms: Date.now() - t0, a }; };
  try {
    const sword = { type: "weapon", name: "Longsword", flags: {}, system: { type: { baseItem: "longsword" } } };
    const foe = npc("Actor.aa1");
    f.game.user.targets = new Set([{ id: "tg", actor: foe, center: { x: 100, y: 0 }, document: { id: "tg" } }]);
    const atk = { id: "a2", type: "attack", item: sword, actor: { getActiveTokens: () => [{ id: "src", center: { x: 0, y: 0 }, document: { id: "src" } }] }, damage: { parts: [] }, duration: {}, target: {}, attack: { type: { value: "melee" } } };
    assert.equal(await A.playAuto(atk, "attack", { rolls: [{ total: 20 }] }), false, "AA has it");
    const t0 = Date.now();
    await A.onActorUpdate(foe, hp(0));
    const ms = Date.now() - t0;
    assert.ok(ms >= 1150 && ms < 1800, `attack fell after ${ms} ms`);
    assert.equal(foe.docs[0].updates.length, 1);
    // An area: 1.6 s, for any creature on that scene (the claim is area-wide).
    reset();
    const burn = { type: "spell", name: "Burning Hands", uuid: "Item.bh", flags: {}, identifier: "burning-hands", system: { identifier: "burning-hands", school: "evo" } };
    const area = { id: "a3", type: "save", item: burn, actor: atk.actor, damage: { parts: [] }, duration: {}, target: { template: { type: "cone" } } };
    assert.equal(await A.playAuto(area, "use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 300, angle: 60 }] }] } }), false);
    const r = await fall("Actor.aa2");
    assert.ok(r.ms >= 1550 && r.ms < 2300, `area fell after ${r.ms} ms`);
    // The cap still wins.
    reset();
    await A.playAuto(area, "use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 300, angle: 60 }] }] } });
    const prev = A.setDeathCap(200);
    try { const c = await fall("Actor.aa3"); assert.ok(c.ms >= 180 && c.ms < 600, `capped at ${c.ms} ms`); } finally { A.setDeathCap(prev); }
  } finally { delete globalThis.AutomatedAnimations; f.game.modules.delete("autoanimations"); }
});

test("a token document with no id (synthetic, as in Midi's reverse-damage path) is skipped: no update, no warning, the others still fall", async () => {
  reset();
  const warns = [], w = console.warn; console.warn = (...a) => warns.push(a);
  try {
    const synth = tokenDoc("x"); synth.id = null;
    const real = tokenDoc("g9");
    const a = npc("Actor.r8", [synth, real]);
    assert.equal(await A.onActorUpdate(a, hp(0)), true);
    assert.equal(synth.updates.length, 0);
    assert.equal(real.updates.length, 1);
    assert.equal(warns.length, 0);
  } finally { console.warn = w; }
});

/** A v14 scene: areas are Regions (Scene#templates is empty and deprecated). */
function v14Scene(id, regions) {
  return { id, templates: [], regions };
}
test("v14: a player's area claim is accepted when a region on that scene comes from their own token or item; not from someone else's", () => {
  reset();
  const mine = { id: "T1", documentName: "Token", actor: { testUserPermission: (u) => u.id === "player2" } };
  const other = { id: "T2", documentName: "Token", actor: { testUserPermission: () => false } };
  const item = { documentName: "Item", actor: { testUserPermission: (u) => u.id === "player2" } };
  globalThis.fromUuidSync = (u) => ({ "Scene.s1.Token.T1": mine, "Scene.s1.Token.T2": other, "Actor.a.Item.i": item }[u] ?? registry.get(u) ?? null);
  const realScenes = f.game.scenes;
  const users = f.game.users;
  users.set("player2", { id: "player2", isGM: false });
  const claim = (i) => ({ action: "deathClaim", args: [{ id: `v${i}`, actors: null, scene: "s1", ttl: 5000 }] });
  try {
    f.game.scenes = new Map([["s1", v14Scene("s1", [{ flags: { "midi-qol": { sourceTokenUuid: "Scene.s1.Token.T1" } }, _stats: { createdTime: Date.now() } }])]]);
    assert.equal(A.onDeathSocket(claim(1), "player2"), true, "midi-qol source token is theirs");
    f.game.scenes = new Map([["s1", v14Scene("s1", [{ flags: { dnd5e: { origin: "Actor.a.Item.i.Activity.act9" } }, _stats: { createdTime: Date.now() } }])]]);
    assert.equal(A.onDeathSocket(claim(2), "player2"), true, "dnd5e origin activity's item is theirs");
    f.game.scenes = new Map([["s1", v14Scene("s1", [{ flags: { "midi-qol": { sourceTokenUuid: "Scene.s1.Token.T2" } } }])]]);
    assert.equal(A.onDeathSocket(claim(3), "player2"), false, "someone else's");
    f.game.scenes = new Map([["s1", v14Scene("s1", [{ flags: { "midi-qol": { sourceTokenUuid: "Scene.s1.Token.T1" } }, _stats: { createdTime: Date.now() - 60000 } }])]]);
    assert.equal(A.onDeathSocket(claim(4), "player2"), false, "an old region");
    f.game.scenes = new Map([["s1", v14Scene("s1", [])]]);
    assert.equal(A.onDeathSocket(claim(5), "player2"), false, "no region at all");
  } finally { f.game.scenes = realScenes; users.delete("player2"); globalThis.fromUuidSync = (u) => registry.get(u) ?? null; }
});

/* ---- GM review of the v0.18.0 showcase: a small dead icon, and the rise waits for the heal ---- */

test("the dead status is a small status icon, not the big overlay (the fallen token stays easy to see); healing removes it the same way", async () => {
  reset();
  const a = npc("Actor.ov1");
  await A.onActorUpdate(a, hp(0));
  assert.deepEqual(a.toggles, [["dead", true, false]], "overlay: false; the combat tracker shows defeated from the status itself (Combatant#isDefeated)");
  await A.onActorUpdate(a, hp(5));
  assert.deepEqual(a.toggles.at(-1), ["dead", false, false]);
});

test("the rise waits until the healing effect has landed: the GM's own effect, or a player's 'landed' message, at most the cap", async () => {
  reset();
  const a = npc("Actor.up1");
  await A.onActorUpdate(a, hp(0));
  assert.equal(a.docs[0].updates.length, 1, "fallen");
  assert.equal(await cone(), true, "an effect plays over the fallen foe (lands at 160 ms)");
  const t0 = Date.now();
  await A.onActorUpdate(a, hp(4));
  const ms = Date.now() - t0;
  assert.ok(ms >= 130 && ms < 1000, `stood up after ${ms} ms`);
  assert.equal(a.docs[0].updates.length, 2, "stood up");

  reset();
  const b = npc("Actor.up2");
  await A.onActorUpdate(b, hp(0));
  A.onDeathSocket({ action: "deathClaim", args: [{ id: "p3.1", actors: ["Actor.up2"], scene: "s1", ttl: 5000 }] }, "player3");
  const p = A.onActorUpdate(b, hp(7));
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(b.docs[0].updates.length, 1, "still down before the heal lands");
  A.onDeathSocket({ action: "deathLanded", args: [{ id: "p3.1" }] }, "player3");
  await p;
  assert.equal(b.docs[0].updates.length, 2);

  reset();
  const prev = A.setDeathCap(100);
  try {
    const c = npc("Actor.up3");
    await A.onActorUpdate(c, hp(0));
    A.onDeathSocket({ action: "deathClaim", args: [{ id: "p3.2", actors: ["Actor.up3"], scene: "s1", ttl: 5000 }] }, "player3");
    const t1 = Date.now();
    await A.onActorUpdate(c, hp(2));
    assert.ok(Date.now() - t1 >= 90, "no landed message: the cap");
    assert.equal(c.docs[0].updates.length, 2);
  } finally { A.setDeathCap(prev); }
});

test("a heal with no effect playing stands the foe up at once; knocked back to 0 while the heal is landing, it stays down", async () => {
  reset();
  const a = npc("Actor.up4");
  await A.onActorUpdate(a, hp(0));
  const t0 = Date.now();
  await A.onActorUpdate(a, hp(3));
  assert.ok(Date.now() - t0 < 60, "immediate");
  assert.equal(a.docs[0].updates.length, 2);

  reset();
  const b = npc("Actor.up5");
  await A.onActorUpdate(b, hp(0));
  A.onDeathSocket({ action: "deathClaim", args: [{ id: "p3.3", actors: ["Actor.up5"], scene: "s1", ttl: 5000 }] }, "player3");
  const p = A.onActorUpdate(b, hp(3));
  await new Promise((r) => setTimeout(r, 30));
  await A.onActorUpdate(b, hp(0));
  A.onDeathSocket({ action: "deathLanded", args: [{ id: "p3.3" }] }, "player3");
  await p;
  assert.ok(b.docs[0].flags["ddt-vault"]?.fallen, "still fallen");
  assert.equal(b.statuses.has("dead"), true);
});
