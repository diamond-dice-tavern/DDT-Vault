import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
const made = [], emitted = [], store = {};
const doc = (d) => Object.assign(d, { async update(u) { for (const [k, v] of Object.entries(u)) { if (k === "character") this.character = v == null ? null : { id: v }; else if (k.startsWith("ownership.")) this.ownership[k.slice(10)] = v; else if (k === "ownership") this.ownership = v; else this[k] = v; } } });
const users = [doc({ id: "u1", name: "Ann", isGM: false, character: null }), doc({ id: "u2", name: "Bo", isGM: false, character: { id: "old" } }), doc({ id: "gm", name: "GM", isGM: true, active: true })];
const actors = [doc({ id: "a1", name: "Torvi", img: "t.webp", type: "character", ownership: { default: 0, gm: 3 }, prototypeToken: {}, flags: { "ddt-vault": { pregen: true } },
  items: [{ type: "race", name: "Dwarf" }, { type: "class", name: "Fighter" }], system: { details: { level: 3, biography: { value: "<p>A <b>shield-bearer</b> from the hills.</p>" } } } }),
  doc({ id: "a2", name: "Maren", type: "character", ownership: { default: 0 }, prototypeToken: {}, flags: { "ddt-vault": { pregen: true } }, items: [], system: { details: {} } }),
  doc({ id: "a3", name: "Black Spider", type: "npc", ownership: { default: 0 }, prototypeToken: {}, flags: {}, items: [], system: { details: {} } })];
let active = users[2], me = users[2];
globalThis.game = { i18n: { localize: (k) => fmt(k), format: fmt }, users: Object.defineProperty(Object.assign([...users], { get: (id) => users.find((u) => u.id === id), contents: users }), "activeGM", { get: () => active }),
  actors: Object.assign([...actors], { get: (id) => actors.find((a) => a.id === id), contents: actors }), get user() { return me; }, settings: { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = structuredClone(v); } }, socket: { emit: (c, m) => emitted.push([c, m]) }, ui: {} };
globalThis.ChatMessage = { create: async (d) => { const m = doc({ id: `m${made.length}`, author: me, ...d }); made.push(m); return m; } };
globalThis.ui = { notifications: { warn() {}, info() {} } };
const w = await import("../module/scripts/welcome.mjs");
const reset = () => { made.length = 0; emitted.length = 0; me = users[2]; active = users[2]; users[0].character = null; users[1].character = { id: "old" }; actors[0].ownership = { default: 0, gm: 3 }; actors[1].ownership = { default: 0 }; actors[2].ownership = { default: 0 }; for (const k of Object.keys(store)) delete store[k]; };
/** A claim card the GM posted: the GM is its author and the GM's client wrote its entry in the world setting. */
const card = (ids = ["a1", "a2"]) => { store.claims = { ...(store.claims ?? {}), card: { ids, claims: {} } }; return doc({ id: "card", author: users[2], flags: { "ddt-vault": { claim: { ids } } }, content: "" }); };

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
  assert.equal(store.claims.card.claims.a1.userId, "u1");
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
  assert.equal(store.claims.card.claims.a1, undefined);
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

test("SECURITY: a claim card a player made (forged flags) is refused, even with ids of real heroes", async () => {
  reset();
  const forged = doc({ id: "forged", author: users[0], flags: { "ddt-vault": { claim: { ids: ["a1", "a3"], claims: {} } } }, content: "" });
  assert.equal(await w.handleClaim({ actorId: "a1", messageId: "forged" }, users[0], { message: forged }), "unknown");
  store.claims = { forged: { ids: ["a1", "a3"], claims: {} } }; // even if an entry existed under its id, a player's card is never a claim card
  assert.equal(await w.handleClaim({ actorId: "a3", messageId: "forged" }, users[0], { message: forged }), "unknown");
  assert.equal(actors[0].ownership.u1, undefined); assert.equal(actors[2].ownership.u1, undefined); assert.equal(users[0].character, null);
});

test("SECURITY: a GM card's ids come from the GM-only setting, not the card's flags, and an NPC without the pregen flag is never given", async () => {
  reset();
  const c = card(["a1"]); c.flags["ddt-vault"].claim.ids = ["a1", "a3"]; // flags say a3 too: ignored
  assert.equal(await w.handleClaim({ actorId: "a3", messageId: "card" }, users[0], { message: c }), "unknown");
  const npc = card(["a1", "a3"]); // even listed by the GM, an npc without the pregen flag is refused
  assert.equal(await w.handleClaim({ actorId: "a3", messageId: "card" }, users[0], { message: npc }), "unknown");
  assert.equal(actors[2].ownership.u1, undefined); assert.equal(users[0].character, null);
  const noEntry = doc({ id: "lost", author: users[2], flags: { "ddt-vault": { claim: { ids: ["a1"] } } }, content: "" });
  assert.equal(await w.handleClaim({ actorId: "a1", messageId: "lost" }, users[0], { message: noEntry }), "unknown", "a GM card with no setting entry is refused");
});

test("SECURITY: postClaimCard offers only pregens and player characters, and writes the GM-only entry for its card", async () => {
  reset();
  const m = await w.postClaimCard([actors[0], actors[2]]);
  assert.deepEqual(store.claims[m.id].ids, ["a1"]);
  assert.doesNotMatch(m.content, /data-ddt-claim="a3"/);
});

test("SECURITY: the socket requester is the user assigned; extra args never pick another user", async () => {
  reset(); const c = card(); game.messages = { get: () => c };
  assert.equal(await w.onSocket({ action: "claim", args: ["a1", "card", "u2"] }, "u1"), "ok");
  assert.equal(actors[0].ownership.u1, 3); assert.equal(actors[0].ownership.u2, undefined);
});

test("SECURITY: release ignores a forged change payload: a player's card is refused and a GM card undoes from the setting", async () => {
  reset();
  const evil = { userId: "u2", userName: "Bo", change: { userId: "u2", actorId: "a2", link: false, before: { level: 3, character: "a2", link: false } } };
  const forged = doc({ id: "forged", author: users[0], flags: { "ddt-vault": { claim: { ids: ["a2"], claims: { a2: evil } } } }, content: "" });
  assert.equal(await w.releaseClaim(forged, "a2"), false);
  assert.equal(actors[1].ownership.u2, undefined); assert.equal(users[1].character.id, "old");
  const c = card();
  await w.handleClaim({ actorId: "a1", messageId: "card" }, users[0], { message: c });
  c.flags["ddt-vault"].claim.claims = { a1: evil, a2: evil }; // tampered flags are never read
  assert.equal(await w.releaseClaim(c, "a2"), false, "no claim in the setting for a2");
  assert.equal(await w.releaseClaim(c, "a1"), true);
  assert.equal(actors[0].ownership.u1, undefined); assert.equal(users[0].character, null);
  assert.equal(actors[1].ownership.u2, undefined); assert.equal(users[1].character.id, "old");
  assert.equal(store.claims.card.claims.a1, undefined);
});

test("a11y: each Claim button names its hero", () => {
  const html = w.claimCardHtml([actors[0]], {});
  assert.match(html, /data-ddt-claim="a1" aria-label="Claim Torvi"/);
});

test("SECURITY: the pregen flag alone makes nothing claimable: only a character, or a pregen the import recorded", async () => {
  reset();
  actors[2].flags = { "ddt-vault": { pregen: true } }; // a player set the flag on an NPC they can edit
  assert.equal(w.claimable(actors[2]), false);
  const c = card(["a1", "a3"]);
  assert.equal(await w.handleClaim({ actorId: "a3", messageId: "card" }, users[0], { message: c }), "unknown");
  assert.equal(actors[2].ownership.u1, undefined);
  store.packs = { starter: { pregens: ["a3"] } }; // recorded by the GM's import
  assert.equal(w.claimable(actors[2]), true);
  actors[2].flags = {}; delete store.packs;
});

test("a release while a claim is running is not undone: both run in turn and each rebuilds the entry from the setting", async () => {
  reset(); users[1].character = null; const c = card();
  await w.handleClaim({ actorId: "a1", messageId: "card" }, users[0], { message: c });
  let open; const gate = new Promise((r) => { open = r; });
  const realUpdate = actors[1].update;
  actors[1].update = async function (u) { await gate; return realUpdate.call(this, u); };
  const claim = w.handleClaim({ actorId: "a2", messageId: "card" }, users[1], { message: c });
  const release = w.releaseClaim(c, "a1");
  await new Promise((r) => setTimeout(r, 5));
  open();
  assert.equal(await claim, "ok"); assert.equal(await release, true);
  actors[1].update = realUpdate;
  assert.deepEqual(Object.keys(store.claims.card.claims), ["a2"], JSON.stringify(store.claims.card));
  assert.equal(actors[0].ownership.u1, undefined); assert.equal(users[0].character, null);
  assert.match(c.content, /data-ddt-claim="a1"/, "the card shows Torvi free again");
});

test("a claim saved while another write landed keeps that write: the entry is rebuilt from a fresh read", async () => {
  reset(); users[1].character = null; const c = card();
  let open; const gate = new Promise((r) => { open = r; });
  const realUpdate = actors[1].update;
  actors[1].update = async function (u) { await gate; return realUpdate.call(this, u); };
  const claim = w.handleClaim({ actorId: "a2", messageId: "card" }, users[1], { message: c });
  await new Promise((r) => setTimeout(r, 5));
  store.claims = { card: { ids: ["a1", "a2"], claims: { a1: { userId: "u1", userName: "Ann", change: null } } } }; // another GM's client wrote meanwhile
  open();
  assert.equal(await claim, "ok");
  actors[1].update = realUpdate;
  assert.deepEqual(Object.keys(store.claims.card.claims).sort(), ["a1", "a2"]);
});

test("claim card: name, class line and 'Played by' are separated, not run together", () => {
  const html = w.claimCardHtml([actors[0]], { a1: { userId: "u1", userName: "Ann" } });
  assert.match(html, /<\/strong><br><em>Dwarf Fighter 3<\/em><\/span> <span class="taken">/);
});

test("deleting a claim card prunes its entry (GM only; other messages and players ignored)", async () => {
  reset(); const c = card(); store.claims.other = { ids: ["a1"], claims: {} };
  me = users[0]; assert.equal(await w.pruneDeleted(c), false); assert.ok(store.claims.card, "a player's client never writes");
  me = users[2];
  assert.equal(await w.pruneDeleted(doc({ id: "chat", flags: {} })), false);
  assert.equal(await w.pruneDeleted(c), true);
  assert.equal(store.claims.card, undefined); assert.ok(store.claims.other);
  assert.equal(await w.pruneDeleted(c), false, "nothing left to prune");
});

test("only the active GM prunes: a second GM's client never writes the claims setting", async () => {
  reset(); const c = card();
  const gm2 = { ...users[2], id: "gm2", name: "GM2" };
  me = gm2; active = users[2];
  assert.equal(await w.pruneDeleted(c), false);
  assert.ok(store.claims.card, "the second GM left the entry alone");
});

test("the card look is in the page head, not in the message: v14 strips a <style> from chat content", async () => {
  reset();
  await w.postWelcome(users[0], actors[0]);
  assert.doesNotMatch(made[0].content, /<style/, "welcome card carries no style tag");
  assert.doesNotMatch(w.claimCardHtml(actors.slice(0, 2)), /<style/, "claim card carries no style tag");
  assert.match(w.WELCOME_STYLE, /\.ddt-welcome\s*\{/);
  const added = [], d = { getElementById: (id) => added.find((e) => e.id === id) ?? null, createElement: () => ({}), head: { append: (e) => added.push(e) } };
  assert.equal(w.addWelcomeStyle(d), true);
  assert.equal(w.addWelcomeStyle(d), false, "added once");
  assert.equal(added[0].textContent, w.WELCOME_STYLE);
  assert.equal(w.addWelcomeStyle(null), false);
});
