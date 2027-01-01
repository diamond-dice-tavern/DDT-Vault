import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./helpers/foundry-fake.mjs";

// The death dissolve waits for the effect that did the damage to land (cone, bolt), at most DEATH_CAP_MS; with no effect it plays at once.
const KNOWN = ["disk.ember", "cone.ember", "bolt.ember", "impact.ember", "dissolve.stone", "dissolve.ember"].map((k) => `ddt-vault.${k}`);
const f = installFoundry({ isGM: true, sequencer: KNOWN, settings: { "ddt-vault.fx": "on", "ddt-vault.autoFx": "fill", "ddt-vault.autoDeath": true, "ddt-vault.foeFalls": "fade", "ddt-vault.folder": "t", "autoanimations.disableAutoRec": false,
  "ddt-vault.fxReady": { tree: {}, durations: { "disk.ember": 200, "cone.ember": 200, "bolt.ember": 300, "impact.ember": 200 }, kinds: { "cone.ember": "cone", "bolt.ember": "projectile" } } } });
const A = await import("../module/scripts/auto-fx.mjs");
const fx = await import("../module/scripts/fx.mjs");
const DATA = JSON.parse(readFileSync(new URL("../module/data/auto-fx.json", import.meta.url), "utf8"));
A.setAutoData({ ...DATA, spells: { ...DATA.spells, "test-cone": { cast: "disk.ember", impact: "cone.ember" }, "test-bolt": { travel: "bolt.ember", impact: "impact.ember" } } });
const set = (k, v) => f.game.settings.store.set(`ddt-vault.${k}`, v);
const calls = () => f.sequencer.record.calls;
const flat = (row, n) => row.filter((c) => c[0] === n).map((c) => c[1]);
const sent = [];
f.game.socket = { emit: (ch, msg) => sent.push([ch, msg]) };
globalThis.canvas = { scene: { id: "s1", grid: { size: 100, distance: 5 } }, grid: { size: 100 }, tokens: { placeables: [] } };

const token = (id, x, y) => ({ id, center: { x, y }, x, y, actor: { uuid: `Actor.${id}`, system: { attributes: { ac: { value: 10 } } } }, document: { id, disposition: -1, parent: { id: "s1" } } });
const src = token("src", 0, 0);
const spell = (id) => ({ type: "spell", name: id, uuid: `Item.${id}`, flags: {}, identifier: id, system: { identifier: id, school: "evo" } });
const act = (item, o = {}) => ({ id: "a1", type: "save", item, actor: { getActiveTokens: () => [src] }, damage: { parts: [{ types: new Set(["fire"]) }] }, duration: {}, target: {}, ...o });
const registry = new Map();
globalThis.fromUuidSync = (u) => registry.get(u) ?? null;
const npc = (uuid, tok = token("nt", 300, 0)) => { const a = npcOf(uuid, tok); registry.set(uuid, a); return a; };
const npcOf = (uuid, tok) => ({ uuid, type: "npc", hasPlayerOwner: false, system: { details: { type: { value: "beast" } }, attributes: { hp: { value: 0 } } }, statuses: new Set(), getActiveTokens: () => [tok] });
/** The GM's client saw this damage applied (a player's fade claim only counts then). */
const hurt = (a) => { A.onPreCalculateDamage(a, [{ type: "fire", value: 9 }]); A.onPreApplyDamage(a); };
const hp0 = { system: { attributes: { hp: { value: 0 } } } };
const dissolved = () => calls().some((r) => flat(r, "file").some((k) => k.startsWith("ddt-vault.dissolve.")));
const reset = () => { A.resetLandings(); calls().length = 0; sent.length = 0; f.game.user.targets = new Set(); set("autoFx", "fill"); set("fx", "on"); set("autoDeath", true); };
/** How long the death hook took to play the dissolve (ms). */
async function timeDeath(actor) {
  const t0 = Date.now();
  const r = await A.onActorUpdate(actor, hp0);
  return { r, ms: Date.now() - t0 };
}

test("landingMs: the impact's start plus a little of it; a bolt lands when it arrives; with no impact, the end of the last step", () => {
  const durations = { "disk.ember": 200, "cone.ember": 200, "bolt.ember": 300, "impact.ember": 200 };
  // cast 0..200, the cone starts 100 ms before the cast ends, and reaches the creatures 30% into its own length.
  assert.equal(fx.landingMs([{ role: "cast", db: "disk.ember", wait: -100 }, { role: "impact", db: "cone.ember", wait: null }], durations), 160);
  // the bolt flies 0..300, the impact starts 75 ms before it ends.
  assert.equal(fx.landingMs([{ role: "travel", db: "bolt.ember", wait: -75 }, { role: "impact", db: "impact.ember", wait: null }], durations), 285);
  assert.equal(fx.landingMs([{ role: "travel", db: "bolt.ember", wait: null }], durations), 300, "a bolt with no impact lands as it ends");
  assert.equal(fx.landingMs([{ role: "sound", db: "s", wait: null, ms: 900 }], durations), 0, "a sound alone lands nothing");
  assert.equal(A.DEATH_CAP_MS, 3000);
});

test("an area spell: the dissolve waits until the cone has reached the creature, and the caster's client says it will play it", async () => {
  reset();
  assert.equal(await A.playAuto(act(spell("test-cone"), { target: { template: { type: "cone" } } }), "use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 400, angle: 60 }] }] } }), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].action, "deathClaim");
  calls().length = 0;
  const { r, ms } = await timeDeath(npc("Actor.area1"));
  assert.equal(r, true);
  assert.ok(dissolved());
  assert.ok(ms >= 130, `faded after ${ms} ms, before the cone landed (160 ms)`);
  assert.ok(ms < 1000, `waited ${ms} ms`);
});

test("a missile or ray: the dissolve waits for the bolt's impact on its target", async () => {
  reset();
  const tgt = token("tg", 500, 0);
  f.game.user.targets = new Set([tgt]);
  assert.equal(await A.playAuto(act(spell("test-bolt"), { type: "damage" }), "use", { results: {} }), true);
  assert.deepEqual(sent[0][1].args[0].actors, ["Actor.tg"]);
  calls().length = 0;
  const { r, ms } = await timeDeath(npc("Actor.tg", tgt));
  assert.equal(r, true);
  assert.ok(ms >= 250 && ms < 1200, `faded after ${ms} ms (impact at 285 ms)`);
});

test("no effect played (auto effects off, nothing mapped): the dissolve plays at once, and nothing is claimed", async () => {
  reset();
  set("autoFx", "off");
  assert.equal(await A.playAuto(act(spell("test-cone"), { target: { template: { type: "cone" } } }), "use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 400, angle: 60 }] }] } }), false);
  set("autoFx", "fill");
  assert.equal(await A.playAuto(act(spell("nothing-mapped-here"), { damage: { parts: [] } }), "use", { results: {} }), false);
  assert.equal(sent.length, 0);
  const { r, ms } = await timeDeath(npc("Actor.none1"));
  assert.equal(r, true);
  assert.ok(dissolved());
  assert.ok(ms < 80, `waited ${ms} ms with no effect`);
});

test("the wait is capped: a very long effect still lets the creature fade within the cap", async () => {
  reset();
  const prev = A.setDeathCap(120);
  const ready = f.game.settings.store.get("ddt-vault.fxReady");
  set("fxReady", { ...ready, durations: { ...ready.durations, "disk.ember": 20000 } });
  try {
    await A.playAuto(act(spell("test-cone"), { target: { template: { type: "cone" } } }), "use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 400, angle: 60 }] }] } });
    const { r, ms } = await timeDeath(npc("Actor.cap1"));
    assert.equal(r, true);
    assert.ok(ms >= 100 && ms < 600, `waited ${ms} ms with a 120 ms cap`);
  } finally { A.setDeathCap(prev); set("fxReady", ready); }
});

test("another client's effect: the GM leaves the dissolve to the client that played it; an expired claim falls back to the GM at once", async () => {
  reset();
  const rm1 = npc("Actor.rm1");
  A.onDeathSocket({ action: "deathClaim", args: [{ actors: ["Actor.rm1"], scene: "s1", ttl: 5000 }] }, "player2");
  hurt(rm1);
  assert.equal(await A.onActorUpdate(rm1, hp0), false, "the player's client plays it (the GM saw its damage)");
  assert.equal(dissolved(), false);
  const rm2 = npc("Actor.rm2");
  A.onDeathSocket({ action: "deathClaim", args: [{ actors: ["Actor.rm2"], scene: "s1", ttl: 5000 }] }, "player2");
  hurt(rm2);
  const real = Date.now; Date.now = () => real() + 60000;
  try { assert.equal(await A.onActorUpdate(rm2, hp0), true, "stale claim: the GM fades it"); } finally { Date.now = real; }
  assert.equal(A.onDeathSocket({ action: "deathClaim", args: [{ actors: "x", ttl: 1e9 }] }, "player2"), false, "a malformed claim is ignored");
  assert.equal(A.onDeathSocket({ action: "claim", args: [] }, "player2"), false, "other actions are not ours");
});

test("a player's client that played the effect plays the dissolve itself (not only the active GM)", async () => {
  reset();
  const real = f.game.user; f.game.user = { ...real, isActiveGM: false, isGM: false, targets: new Set() };
  try {
    await A.playAuto(act(spell("test-cone"), { target: { template: { type: "cone" } } }), "use", { results: { templates: [{ shapes: [{ type: "cone", x: 0, y: 0, rotation: 0, radius: 400, angle: 60 }] }] } });
    calls().length = 0;
    assert.equal(await A.onActorUpdate(npc("Actor.pl1"), hp0), true);
    assert.ok(dissolved());
    assert.equal(await A.onActorUpdate(npc("Actor.pl2"), { system: { attributes: { hp: { value: 3 } } } }), false);
    calls().length = 0;
    assert.equal(await A.onActorUpdate(npc("Actor.other"), hp0, undefined), true, "an area claim covers any creature on the scene");
  } finally { f.game.user = real; }
  // A player with no claim never plays it.
  f.game.user = { ...real, isActiveGM: false, isGM: false, targets: new Set() };
  try { A.resetLandings(); assert.equal(await A.onActorUpdate(npc("Actor.pl3"), hp0), false); } finally { f.game.user = real; }
});
