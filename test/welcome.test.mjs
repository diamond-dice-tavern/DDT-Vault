import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
const made = [], emitted = [];
const doc = (d) => Object.assign(d, { async update(u) { for (const [k, v] of Object.entries(u)) { if (k === "character") this.character = v == null ? null : { id: v }; else if (k.startsWith("ownership.")) this.ownership[k.slice(10)] = v; else if (k === "ownership") this.ownership = v; else this[k] = v; } } });
const users = [doc({ id: "u1", name: "Ann", isGM: false, character: null }), doc({ id: "u2", name: "Bo", isGM: false, character: { id: "old" } }), doc({ id: "gm", name: "GM", isGM: true, active: true })];
const actors = [doc({ id: "a1", name: "Torvi", img: "t.webp", type: "character", ownership: { default: 0, gm: 3 }, prototypeToken: {}, flags: { "ddt-vault": { pregen: true } },
  items: [{ type: "race", name: "Dwarf" }, { type: "class", name: "Fighter" }], system: { details: { level: 3, biography: { value: "<p>A <b>shield-bearer</b> from the hills.</p>" } } } }),
  doc({ id: "a2", name: "Maren", type: "character", ownership: { default: 0 }, prototypeToken: {}, flags: { "ddt-vault": { pregen: true } }, items: [], system: { details: {} } })];
let active = users[2], me = users[2];
globalThis.game = { i18n: { localize: (k) => fmt(k), format: fmt }, users: Object.defineProperty(Object.assign([...users], { get: (id) => users.find((u) => u.id === id), contents: users }), "activeGM", { get: () => active }),
  actors: Object.assign([...actors], { get: (id) => actors.find((a) => a.id === id), contents: actors }), get user() { return me; }, socket: { emit: (c, m) => emitted.push([c, m]) }, ui: {} };
globalThis.ChatMessage = { create: async (d) => { const m = doc({ id: `m${made.length}`, ...d }); made.push(m); return m; } };
globalThis.ui = { notifications: { warn() {}, info() {} } };
const w = await import("../module/scripts/welcome.mjs");
const reset = () => { made.length = 0; emitted.length = 0; me = users[2]; active = users[2]; users[0].character = null; users[1].character = { id: "old" }; actors[0].ownership = { default: 0, gm: 3 }; actors[1].ownership = { default: 0 }; };
const card = (claims = {}) => doc({ id: "card", flags: { "ddt-vault": { claim: { ids: ["a1", "a2"], claims } } }, content: "" });

test("heroInfo: species, class, level and a plain-text blurb", () => {
  const i = w.heroInfo(actors[0]);
  assert.equal(i.line, "Dwarf Fighter 3"); assert.equal(i.blurb, "A shield-bearer from the hills.");
  assert.equal(w.heroInfo(actors[1]).line, ""); // no info: nothing invented
});

test("welcome card: whispered to that player and the GM, with portrait, name and an Open my sheet button; HTML escaped", async () => {
  reset(); actors[0].name = "<i>T</i>";
  await w.postWelcome(users[0], actors[0]);
  actors[0].name = "Torvi";
  const m = made[0];
  assert.deepEqual(m.whisper.sort(), ["gm", "u1"]);
  assert.match(m.content, /src="t.webp"/); assert.doesNotMatch(m.content, /<i>T/); assert.match(m.content, /Dwarf Fighter 3/);
  assert.match(m.content, /data-ddt-open="a1"/); assert.equal(m.flags["ddt-vault"].welcome.actorId, "a1");
});

test("Open my sheet: owners only", () => {
  reset();
  assert.equal(w.canOpen(actors[0], users[0]), false);
  actors[0].ownership.u1 = 3;
  actors[0].testUserPermission = (u, l) => (actors[0].ownership[u.id] ?? 0) >= 3 && l === "OWNER";
  assert.equal(w.canOpen(actors[0], users[0]), true);
  assert.equal(w.canOpen(actors[0], users[1]), false);
  assert.equal(w.canOpen(null, users[0]), false);
});

test("claim: first claim wins, assigns OWNER and character, updates the card, whispers the welcome", async () => {
  reset(); const c = card();
  const r = await w.handleClaim({ actorId: "a1", messageId: "card" }, users[0], { message: c });
  assert.equal(r, "ok"); assert.equal(actors[0].ownership.u1, 3); assert.equal(users[0].character.id, "a1");
  assert.equal(c.flags["ddt-vault"].claim.claims.a1.userId, "u1");
  assert.match(c.content, /Ann/);
  assert.ok(made.some((m) => m.flags?.["ddt-vault"]?.welcome));
  const second = await w.handleClaim({ actorId: "a1", messageId: "card" }, users[1], { message: c });
  assert.equal(second, "taken"); assert.equal(actors[0].ownership.u2, undefined);
  assert.ok(made.some((m) => m.whisper?.length === 1 && m.whisper[0] === "u2"), "the loser is told");
});

test("claim refusals: GM, a player who already has a hero, an actor not on the card, an actor a player already owns", async () => {
  reset(); const c = card();
  assert.equal(await w.handleClaim({ actorId: "a1", messageId: "card" }, users[2], { message: c }), "gm");
  assert.equal(await w.handleClaim({ actorId: "a1", messageId: "card" }, users[1], { message: c }), "hasHero");
  assert.equal(await w.handleClaim({ actorId: "zzz", messageId: "card" }, users[0], { message: c }), "unknown");
  actors[1].ownership.u2 = 3;
  assert.equal(await w.handleClaim({ actorId: "a2", messageId: "card" }, users[0], { message: c }), "taken");
  assert.equal(await w.handleClaim({ actorId: "a1", messageId: "card" }, null, { message: c }), "unknown");
});

test("release: the GM can undo a claim, which puts the old state back", async () => {
  reset(); const c = card();
  await w.handleClaim({ actorId: "a1", messageId: "card" }, users[0], { message: c });
  assert.equal(await w.releaseClaim(c, "a1"), true);
  assert.equal(actors[0].ownership.u1, undefined); assert.equal(users[0].character, null);
  assert.equal(c.flags["ddt-vault"].claim.claims.a1, undefined);
});

test("socket: only the active GM acts, only on the claim action, sender comes from the socket", async () => {
  reset(); const c = card(); game.messages = { get: () => c };
  me = users[0]; assert.equal(await w.onSocket({ action: "claim", args: ["a1", "card"] }, "u1"), false, "a player's client never acts");
  me = users[2]; active = users[0];
  assert.equal(await w.onSocket({ action: "claim", args: ["a1", "card"] }, "u1"), false, "not the active GM");
  active = users[2];
  assert.equal(await w.onSocket({ action: "other", args: [] }, "u1"), false);
  assert.equal(await w.onSocket({ action: "claim", args: ["a1", "card"] }, "u1"), "ok");
  assert.equal(await w.onSocket({ action: "claim", args: ["a1", "card"] }, "nobody"), "unknown");
});

test("a player's Claim click only emits a request; the GM's own click acts directly", async () => {
  reset(); me = users[0];
  assert.equal(w.requestClaim("a1", "card"), true);
  assert.deepEqual(emitted[0], ["module.ddt-vault", { action: "claim", args: ["a1", "card"] }]);
  active = null; assert.equal(w.requestClaim("a1", "card"), false, "no GM online");
});

test("claim card lists unclaimed heroes with Claim buttons and shows claimed ones; strings exist", () => {
  const html = w.claimCardHtml([actors[0], actors[1]], { a2: { userId: "u1", userName: "Ann" } });
  assert.match(html, /data-ddt-claim="a1"/); assert.doesNotMatch(html, /data-ddt-claim="a2"/); assert.match(html, /Ann/);
  for (const k of ["ClaimTitle", "ClaimIntro", "Claim", "ClaimedBy", "Taken", "HasHero", "NotYou", "WelcomeTitle", "OpenSheet", "Release", "Mode", "ModeGM", "ModePlayers", "Posted", "NoGM", "Welcome", "Released"]) assert.ok(lang.DDTVAULT.Assign[k], k);
});
