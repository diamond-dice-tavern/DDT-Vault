import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.game = { i18n: { localize: (k) => fmt(k), format: fmt } };
const a = await import("../module/scripts/assign.mjs");

// Stand-in documents: update() takes dotted paths like Foundry does. Like v14, an "ownership.-=id" key is refused (the
// ownership field validates every key as a user id); a whole "ownership" object replaces the map.
const setAt = (o, path, v) => {
  if (/^ownership\.-=/.test(path)) throw new Error("ownership: is not a mapping of user IDs and document permission levels");
  const ks = path.split("."), last = ks.pop(), at = ks.reduce((x, k) => (x[k] ??= {}), o);
  if (last.startsWith("-=")) delete at[last.slice(2)]; else at[last] = v;
};
const doc = (d) => Object.assign(d, { updates: [], async update(u) { this.updates.push(u); for (const [k, v] of Object.entries(u)) { if (k === "character") this.character = v == null ? null : { id: v }; else setAt(this, k, v); } } });
const world = () => {
  const users = [doc({ id: "u1", name: "Ann", isGM: false, character: null }), doc({ id: "u2", name: "Bo", isGM: false, character: { id: "old" } }), doc({ id: "gm", name: "GM", isGM: true })];
  const actors = [doc({ id: "a1", name: "Torvi", type: "character", ownership: { default: 0, gm: 3 }, prototypeToken: { actorLink: false }, flags: { "ddt-vault": { pregen: true } } }),
    doc({ id: "a2", name: "Maren", type: "character", ownership: { default: 0, u2: 2 }, prototypeToken: { actorLink: true }, flags: { "ddt-vault": { pregen: true } } }),
    doc({ id: "a3", name: "Rat", type: "npc", ownership: { default: 0 }, flags: {} }), doc({ id: "old", name: "Old", type: "character", ownership: { u2: 3 }, flags: {} })];
  return { users, actors, get: { user: (id) => users.find((u) => u.id === id), actor: (id) => actors.find((x) => x.id === id) } };
};

test("pregenActors: the pregens a pack import recorded, else any player character", () => {
  const w = world();
  assert.deepEqual(a.pregenActors(w.actors, ["a1", "a2"]).map((x) => x.id), ["a1", "a2"]);
  assert.deepEqual(a.pregenActors(w.actors, ["a2"]).map((x) => x.id), ["a2"], "SECURITY: a flagged actor the import did not record is not offered");
  w.actors[2].flags = { "ddt-vault": { pregen: true } };
  assert.deepEqual(a.pregenActors(w.actors, []).map((x) => x.id), ["a1", "a2", "old"], "SECURITY: flags alone never count: player characters, never the flagged NPC");
  w.actors.forEach((x) => delete x.flags["ddt-vault"]);
  assert.deepEqual(a.pregenActors(w.actors, []).map((x) => x.id), ["a1", "a2", "old"], "none recorded: player characters, never NPCs");
  assert.deepEqual(a.playersOf(w.users).map((u) => u.id), ["u1", "u2"], "the GM is not a player");
});

test("suggest: keeps a player's character when it is on offer, then hands out the free ones in order", () => {
  const w = world(), offer = a.pregenActors(w.actors, ["a1", "a2"]);
  assert.deepEqual(a.suggest(a.playersOf(w.users), offer), { u1: "a1", u2: "a2" });
  w.users[1].character = { id: "a1" };
  assert.deepEqual(a.suggest(a.playersOf(w.users), offer), { u1: "a2", u2: "a1" });
});

test("buildPlan: one change per pick, records what it replaces, leaves empty picks alone", () => {
  const w = world(), players = a.playersOf(w.users);
  const plan = a.buildPlan(players, w.actors, { u1: "a1", u2: "a2" }, { link: true });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.changes.map((c) => [c.userId, c.actorId, c.link]), [["u1", "a1", true], ["u2", "a2", false]], "a2 is already linked");
  assert.deepEqual(plan.changes[1].before, { level: 2, character: "old", link: true });
  assert.deepEqual(plan.changes[0].before, { level: null, character: null, link: false });
  assert.equal(a.buildPlan(players, w.actors, { u1: "", u2: "a2" }).changes.length, 1);
});

test("buildPlan refuses one character for two players, and unknown users, GMs or actors; an assignment already in place is not redone", () => {
  const w = world(), players = a.playersOf(w.users);
  const twice = a.buildPlan(players, w.actors, { u1: "a1", u2: "a1" });
  assert.deepEqual(twice.problems.map((p) => p.why), ["twice"]);
  assert.deepEqual(a.buildPlan(players, w.actors, { nobody: "a1", u1: "ghost" }).problems.map((p) => p.why), ["unknown", "unknown"]);
  assert.equal(a.buildPlan(w.users, w.actors, { gm: "a1" }).problems.length, 1, "a GM is never assigned a character");
  const first = a.buildPlan(players, w.actors, { u1: "a1" });
  return a.applyPlan(first, w.get).then(() => {
    const again = a.buildPlan(players, w.actors, { u1: "a1" });
    assert.deepEqual([again.changes.length, again.unchanged], [0, 1]);
  });
});

test("applyPlan: owner for that player only, their character set, others' levels kept, token link only when asked", async () => {
  const w = world();
  const done = await a.applyPlan(a.buildPlan(a.playersOf(w.users), w.actors, { u1: "a1", u2: "a2" }, { link: true }), w.get);
  assert.equal(done.length, 2);
  assert.deepEqual(w.get.actor("a1").ownership, { default: 0, gm: 3, u1: 3 });
  assert.equal(w.get.actor("a1").prototypeToken.actorLink, true);
  assert.deepEqual(w.get.actor("a2").ownership, { default: 0, u2: 3 });
  assert.equal(w.get.user("u1").character.id, "a1");
  assert.equal(w.get.user("u2").character.id, "a2");
  assert.equal(w.get.actor("old").ownership.u2, 3, "the old character's permission is not taken away");
  const w2 = world();
  await a.applyPlan(a.buildPlan(a.playersOf(w2.users), w2.actors, { u1: "a1" }), w2.get);
  assert.equal(w2.get.actor("a1").prototypeToken.actorLink, false, "link off: tokens untouched");
});

test("undoPlan restores the old permission (or none), character and token link exactly", async () => {
  const w = world(), snap = JSON.stringify([w.actors, w.users.map((u) => [u.id, u.character])], (k, v) => (k === "updates" ? undefined : v));
  const done = await a.applyPlan(a.buildPlan(a.playersOf(w.users), w.actors, { u1: "a1", u2: "a2" }, { link: true }), w.get);
  assert.notEqual(JSON.stringify([w.actors, w.users.map((u) => [u.id, u.character])], (k, v) => (k === "updates" ? undefined : v)), snap);
  assert.equal(await a.undoPlan(done, w.get), 2);
  assert.equal(JSON.stringify([w.actors, w.users.map((u) => [u.id, u.character])], (k, v) => (k === "updates" ? undefined : v)), snap);
});

test("a deleted actor or user is skipped, not thrown on", async () => {
  const w = world();
  const plan = a.buildPlan(a.playersOf(w.users), w.actors, { u1: "a1" });
  const done = await a.applyPlan(plan, { user: w.get.user, actor: () => null });
  assert.deepEqual(done, []);
});

test("every Assign string the code uses exists in en.json, and the form lists every player and actor safely", () => {
  for (const k of ["Title", "Intro", "Leave", "NoPlayers", "NoActors", "Link", "Review", "Confirm", "Line", "Twice", "Unknown", "Unchanged", "Nothing", "Done", "Close", "Undo", "Undone"]) assert.ok(lang.DDTVAULT.Assign[k], k);
  const w = world();
  w.actors[0].name = '<img src=x onerror=1>';
  const html = a.assignForm(a.playersOf(w.users), a.pregenActors(w.actors, ["a1", "a2"]), { u1: "a1" }, true);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /name="u-u1"/); assert.match(html, /name="u-u2"/); assert.doesNotMatch(html, /name="u-gm"/);
  assert.match(html, /value="a1" selected/);
  assert.match(a.planLines(a.buildPlan(a.playersOf(w.users), w.actors, { u1: "a2" })), /Ann gets Maren/);
});

test("the Assign dialogs scroll their rows: many players or a short window still reach every row and the buttons", () => {
  const w = world();
  const users = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, isGM: false }));
  const html = a.assignForm(users, a.pregenActors(w.actors, ["a1", "a2"]), {}, true);
  const rows = html.match(/<div class="ddt-assign-rows">([\s\S]*?)<\/div>/);
  assert.ok(rows, "the player rows sit in their own scrolling box");
  assert.equal((rows[1].match(/class="ddt-assign-row"/g) ?? []).length, 12, "every row is inside the box");
  assert.doesNotMatch(rows[1], /name="link"/, "the link checkbox stays outside the scrolling box, always visible");
  assert.match(a.planLines({ changes: [], problems: [], unchanged: 0 }), /<ul class="ddt-assign-rows">/, "a long plan scrolls too");
  const style = a.ASSIGN_STYLE.match(/\.ddt-assign-rows\s*\{([^}]*)\}/)[1];
  assert.match(style, /max-height:\s*calc\(100vh\s*-\s*\d+px\)/, "held under the screen height, leaving room for the title and the buttons");
  assert.match(style, /overflow-y:\s*auto/);
});

test("the Assign look goes into the page head once: v14's DialogV2 drops a <style> inside its content", () => {
  const w = world();
  assert.doesNotMatch(a.assignForm(a.playersOf(w.users), w.actors, {}, true), /<style/, "nothing in the content relies on a style tag");
  const added = [], doc = { getElementById: (id) => added.find((e) => e.id === id) ?? null, createElement: () => ({}), head: { append: (e) => added.push(e) } };
  assert.equal(a.addAssignStyle(doc), true);
  assert.equal(a.addAssignStyle(doc), false, "a second open adds nothing");
  assert.equal(added.length, 1);
  assert.equal(added[0].textContent, a.ASSIGN_STYLE);
  assert.equal(a.addAssignStyle(null), false, "no page (tests, server) is fine");
});
