import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
const store = {};
const notes = [];
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.ui = { notifications: { info: (m) => notes.push(["info", m]), warn: (m) => notes.push(["warn", m]), error: (m) => notes.push(["error", m]) } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = structuredClone(v); } } };
const gd = await import("../module/scripts/guide-data.mjs");
const gw = await import("../module/scripts/guide.mjs");
const tk = await import("../module/scripts/toolkit.mjs");

const record = (extra = {}) => ({ mode: "download", delivery: { modes: ["download", "stream"], default: "download" }, ticks: [], guide: { title: "Demo: setup", intro: "<p>Welcome <script>x()</script></p>", stages: [
  { id: "read", title: "Read first", steps: [{ id: "book", required: true, html: "<p>Own the <b>book</b>.</p>" }, { id: "notes", html: "<p>Notes</p>", action: { type: "openJournal", target: "note", label: "Open the notes" } }] },
  { id: "maps", title: "Maps", steps: [{ id: "future", html: "<p>New</p>", action: { type: "levitate", target: "x", label: "Levitate" } }, { id: "xss", html: '<img src=x onerror="alert(1)"><p>ok</p>', action: { type: "openScene", target: "gate", label: '<b>Open</b> "gate"' } }] }] }, ...extra });

test("guideHtml: title, intro, stages, steps with a tick box each, one button for a known action, a note for an unknown one", () => {
  const html = gw.guideHtml(record({ ticks: ["book"] }));
  assert.match(html, /<h2>Demo: setup<\/h2>/);
  assert.match(html, /<h3 id="ddt-pg-read">Read first<\/h3>/);
  assert.equal([...html.matchAll(/type="checkbox"/g)].length, 4);
  assert.match(html, /data-step="book"[^>]*checked/, "a ticked step is checked");
  assert.doesNotMatch(html, /data-step="notes"[^>]*checked/);
  assert.match(html, /aria-label="Mark Read first 1 as done"/);
  assert.match(html, /data-action="run" data-step="notes"/);
  assert.doesNotMatch(html, /data-step="future"[^>]*data-action="run"|data-action="run" data-step="future"/, "no button for an action this Vault does not know");
  assert.match(html, /This step needs a newer Vault/);
  assert.match(html, /1 of 4 steps done/);
  assert.match(html, /All required steps done/);
  assert.match(html, /Art: Download/);
  assert.match(html, /Required/);
});

test("guideHtml escapes labels and cleans bundle text: no script, no event handler, no raw tags", () => {
  const html = gw.guideHtml(record());
  assert.doesNotMatch(html, /<script|onerror|<img/i);
  assert.match(html, /&lt;b&gt;Open&lt;\/b&gt; &quot;gate&quot;/, "a button label is text");
  assert.match(html, /<p>Own the <b>book<\/b>.<\/p>/);
  const bad = gw.guideHtml(record({ guide: { ...record().guide, title: '<img src=x onerror=alert(1)>' } }));
  assert.doesNotMatch(bad, /<img/);
});

test("guideHtml: buttons and boxes wait while a step runs; progress counts required steps left", () => {
  const html = gw.guideHtml(record(), { busy: true });
  assert.ok([...html.matchAll(/<(?:input|button)[^>]*>/g)].every((m) => /disabled/.test(m[0])));
  assert.match(gw.guideHtml(record()), /1 required steps left/);
  assert.doesNotMatch(gw.guideHtml(record({ delivery: { modes: ["download"], default: "download" } })), /Art: Download/, "no delivery line when there is no choice");
});

const scene = (key, viewed) => ({ flags: { "ddt-vault": { pack: "demo", source: `scene:${key}` } }, view: async () => viewed.push(key) });
const journal = (key, opened) => ({ flags: { "ddt-vault": { pack: "demo", source: `journal:${key}` } }, sheet: { render: async () => opened.push(key) } });
const mkDeps = (over = {}) => {
  const viewed = [], opened = [], notified = [];
  const n = { info: (m) => notified.push(["info", m]), warn: (m) => notified.push(["warn", m]) };
  return { viewed, opened, notified, deps: { notify: n, game: { scenes: [scene("gate", viewed)], journal: [journal("note", opened)], actors: [] },
    findPack: async () => ({ slug: "demo", name: "Demo Pack" }), getRecord: () => record(), ...over } };
};

test("runAction openScene and openJournal find the pack's own documents by flag", async () => {
  const t = mkDeps();
  await gw.runAction({ type: "openScene", target: "gate" }, { slug: "demo", deps: t.deps });
  await gw.runAction({ type: "openJournal", target: "note" }, { slug: "demo", deps: t.deps });
  assert.deepEqual([t.viewed, t.opened], [["gate"], ["note"]]);
  await gw.runAction({ type: "openScene", target: "other" }, { slug: "demo", deps: t.deps });
  assert.match(t.notified.at(-1)[1], /not in this world/);
  const other = mkDeps(); other.deps.game.scenes = [{ ...scene("gate", []), flags: { "ddt-vault": { pack: "another", source: "scene:gate" } } }];
  await gw.runAction({ type: "openScene", target: "gate" }, { slug: "demo", deps: other.deps });
  assert.equal(other.notified.at(-1)[0], "warn", "another pack's scene of the same key is not opened");
});

test("runAction placeTokens, applyArt and toggleDelivery call the importer and say what happened", async () => {
  const calls = [];
  const t = mkDeps({ placePackTokens: async (p, k) => { calls.push(["place", p.slug, k]); return 3; }, applyPackArt: async (p, k) => { calls.push(["art", k]); return { dressed: ["Goblin"], missing: ["Orc", "Ogre"] }; },
    switchDelivery: async (_p, m) => { calls.push(["switch", m]); return { mode: m, changed: 12 }; } });
  await gw.runAction({ type: "placeTokens", target: "gate" }, { slug: "demo", deps: t.deps });
  await gw.runAction({ type: "applyArt", target: "*" }, { slug: "demo", deps: t.deps });
  await gw.runAction({ type: "toggleDelivery", target: "bundle" }, { slug: "demo", deps: t.deps });
  assert.deepEqual(calls, [["place", "demo", "gate"], ["art", "*"], ["switch", "stream"]], "download switches to stream");
  const said = t.notified.map((n) => n[1]).join("|");
  assert.match(said, /3 tokens placed/); assert.match(said, /Our art is on 1 of your actors/); assert.match(said, /2 creatures have no actor of yours yet: Orc, Ogre/); assert.match(said, /Demo Pack now uses Stream. 12 documents/);
  const none = mkDeps({ placePackTokens: async () => 0, applyPackArt: async () => ({ dressed: [], missing: [] }) });
  await gw.runAction({ type: "placeTokens", target: "gate" }, { slug: "demo", deps: none.deps });
  await gw.runAction({ type: "applyArt", target: "*" }, { slug: "demo", deps: none.deps });
  assert.match(none.notified[0][1], /Nothing to place/); assert.equal(none.notified[1][0], "warn");
});

test("runAction toggleDelivery refuses a mode the pack does not offer; an unknown type only warns; assignPlayers hands over the pack's pregens", async () => {
  const t = mkDeps({ getRecord: () => record({ delivery: { modes: ["download"], default: "download" } }), switchDelivery: async () => { throw new Error("should not run"); } });
  await gw.runAction({ type: "toggleDelivery", target: "bundle" }, { slug: "demo", deps: t.deps });
  assert.match(t.notified[0][1], /does not offer Stream/);
  await gw.runAction({ type: "levitate", target: "x" }, { slug: "demo", deps: t.deps });
  assert.match(t.notified[1][1], /newer Vault/);
  const given = [];
  const a = mkDeps({ openAssign: async (o) => given.push(o), getRecord: () => record({ pregens: ["a1"] }) });
  a.deps.game.actors = [{ id: "a1", flags: { "ddt-vault": { pack: "demo", pregen: true } } }, { id: "a2", flags: { "ddt-vault": { pack: "demo" } } }, { id: "a3", flags: { "ddt-vault": { pack: "other", pregen: true } } }];
  await gw.runAction({ type: "assignPlayers", target: "*" }, { slug: "demo", deps: a.deps });
  assert.deepEqual(given, [{ actorIds: ["a1"] }]);
  const forged = mkDeps({ openAssign: async (o) => given.push(o), getRecord: () => record({ pregens: [] }) });
  forged.deps.game.actors = [{ id: "a9", flags: { "ddt-vault": { pack: "demo", pregen: true } } }];
  await gw.runAction({ type: "assignPlayers", target: "*" }, { slug: "demo", deps: forged.deps });
  assert.equal(given.length, 1, "SECURITY: a player-flagged actor the import did not record is not offered");
  const none = mkDeps({ openAssign: async () => given.push("no") });
  await gw.runAction({ type: "assignPlayers", target: "*" }, { slug: "demo", deps: none.deps });
  assert.equal(given.length, 1); assert.match(none.notified[0][1], /no ready-made characters/);
});

test("PackGuideWindow: GM only, needs a guide in the record; ticks are saved to the world record and refuse unknown steps", async () => {
  notes.length = 0; for (const k of Object.keys(store)) delete store[k];
  game.user.isGM = false;
  gw.PackGuideWindow.show("demo");
  assert.match(notes.at(-1)[1], /Only the GM/);
  game.user.isGM = true;
  gw.PackGuideWindow.show("demo");
  assert.match(notes.at(-1)[1], /Import demo to see its guide/);
  store.packs = { demo: record() };
  assert.ok(gw.PackGuideWindow.has("demo")); assert.ok(!gw.PackGuideWindow.has("nope"));
  const rec = gd.getRecord("demo");
  await gd.saveRecord("demo", { ticks: gd.toggled(rec.guide, rec.ticks, "book", true) });
  assert.deepEqual(store.packs.demo.ticks, ["book"]);
  assert.equal(store.packs.demo.mode, "download", "saving ticks keeps the rest of the record");
  await gd.saveRecord("demo", { ticks: gd.toggled(rec.guide, ["book"], "forged", true) });
  assert.deepEqual(store.packs.demo.ticks, ["book"]);
});

test("saveRecord with an updater reads the record at write time, so a tick saved meanwhile is kept", async () => {
  for (const k of Object.keys(store)) delete store[k];
  store.packs = { demo: { mode: "download", ticks: ["book"] }, other: { mode: "stream", ticks: ["x"] } };
  const stale = gd.getRecord("demo");
  store.packs = { ...store.packs, demo: { ...store.packs.demo, ticks: ["book", "notes"] } }; // another GM ticked "notes"
  await gd.saveRecord("demo", (cur) => ({ mode: "stream", ticks: cur.ticks }));
  assert.deepEqual(store.packs.demo.ticks, ["book", "notes"]); assert.equal(stale.ticks.length, 1);
  assert.equal(store.packs.demo.mode, "stream"); assert.deepEqual(store.packs.other.ticks, ["x"], "other packs untouched");
});

const pack = (extra = {}) => ({ slug: "demo", name: "Demo Pack", rev: "r1", tier: 0, files: {}, ...extra });
const folders = [{ flags: { "ddt-vault": { pack: "demo", rev: "r1" } } }];

test("adventures card: Open guide appears once imported and a guide exists; the art choice is a Download/Stream select", () => {
  const fresh = tk.adventuresSection({ packs: [pack()], folders: [], records: {}, delivery: {} });
  assert.doesNotMatch(fresh, /tk-adv-guide/);
  assert.match(fresh, /<select data-delivery="demo"/);
  assert.match(fresh, /<option value="download" selected>Download/);
  assert.match(fresh, /<option value="stream">Stream/);
  const chosen = tk.adventuresSection({ packs: [pack()], folders: [], delivery: { demo: "stream" } });
  assert.match(chosen, /<option value="stream" selected>/, "the choice made before import is kept");
  const done = tk.adventuresSection({ packs: [pack()], folders, records: { demo: record({ mode: "stream" }) } });
  assert.match(done, /data-action="tk-adv-guide" data-pack="demo"/);
  assert.match(done, /<option value="stream" selected>/, "an imported pack shows what the world uses");
  const noGuide = tk.adventuresSection({ packs: [pack()], folders, records: { demo: { mode: "download", guide: null } } });
  assert.doesNotMatch(noGuide, /tk-adv-guide/);
});

test("adventures card: no choice for a pack that only downloads, and the select waits while importing", () => {
  assert.doesNotMatch(tk.adventuresSection({ packs: [pack({ delivery: { modes: ["download"], default: "download" } })], folders: [] }), /data-delivery/);
  assert.doesNotMatch(tk.adventuresSection({ packs: [pack({ tier: 1 })], folders: [] }), /data-delivery/, "premium files need the pass");
  const busy = tk.adventuresSection({ packs: [pack()], folders: [], busy: "Importing", busySlug: "demo" });
  assert.match(busy, /<select data-delivery="demo"[^>]*disabled/);
  // Imported from a bundle that offers no Stream (its record keeps delivery null): switching would only fail, so no select.
  const dlOnly = tk.adventuresSection({ packs: [pack()], folders, records: { demo: { mode: "download", delivery: null, guide: null } } });
  assert.doesNotMatch(dlOnly, /data-delivery/);
  const own = tk.adventuresSection({ packs: [pack({ delivery: { modes: ["download", "stream"], default: "stream" } })], folders: [] });
  assert.match(own, /<option value="stream" selected>/, "the pack's own default");
  assert.equal(tk.target("tk-adv-guide").guide, true);
});

test("every Guide and Delivery string the scripts use exists in en.json", () => {
  const src = ["guide.mjs", "premium-import.mjs", "vault.mjs", "toolkit.mjs"].map((f) => fs.readFileSync(new URL(`../module/scripts/${f}`, import.meta.url), "utf8")).join("\n");
  const keys = new Set([...src.matchAll(/\bL\(\s*"((?:Guide|Delivery)\.\w+)"/g)].map((m) => m[1]));
  for (const m of src.matchAll(/L\(`(Delivery)\.\$\{[^}]+\}(Hint)?`/g)) for (const x of ["download", "stream"]) keys.add(`Delivery.${x}${m[2] ?? ""}`);
  assert.ok(keys.size >= 15, `found ${keys.size}`);
  for (const k of keys) assert.ok(get(lang.DDTVAULT, k) != null, `missing DDTVAULT.${k}`);
  assert.ok(get(lang.DDTVAULT, "Toolkit.Adventures.OpenGuide"));
});

// ---- Trust: the guide comes only from the journal the import recorded, kept GM-only ----
const gUsers = [{ id: "gm", isGM: true }, { id: "u1", isGM: false }];
const usersOf = () => Object.assign([...gUsers], { get: (id) => gUsers.find((u) => u.id === id) });
const gj = (id, guide, extra = {}) => ({ id, flags: { "ddt-vault": { pack: "demo", source: "guide:demo", guide } }, ownership: { default: 0, gm: 3 }, _stats: { lastModifiedBy: "gm" }, ...extra });
const journalOf = (list) => Object.assign([...list], { get: (id) => list.find((j) => j.id === id) });

test("SECURITY: a journal a player made with the guide flags is ignored; only the recorded GM-only journal is read", () => {
  for (const k of Object.keys(store)) delete store[k];
  const evil = { title: "Evil", stages: [{ id: "x", title: "X", steps: [{ id: "y", html: "<p>pwn</p>" }] }] };
  const real = record().guide;
  game.users = usersOf();
  // no record of a guide journal (and no legacy guide): a flagged journal is never picked up
  game.journal = journalOf([gj("jP", evil, { ownership: { default: 0, u1: 3 }, _stats: { lastModifiedBy: "u1" } })]);
  store.packs = { demo: { mode: "download" } };
  assert.equal(gd.getRecord("demo").guide, undefined, "found by flags only: ignored");
  // the record names the GM's journal: the player's one listed first is still ignored
  game.journal = journalOf([gj("jP", evil, { ownership: { default: 0, u1: 3 } }), gj("jGM", real)]);
  store.packs = { demo: { mode: "download", guideJournal: "jGM" } };
  assert.equal(gd.getRecord("demo").guide.title, "Demo: setup");
  // the recorded journal is no longer GM-only: refused
  for (const edit of [(j) => { j.ownership.u1 = 1; }, (j) => { j.ownership.default = 2; }, (j) => { j._stats.lastModifiedBy = "u1"; }, (j) => { j.flags["ddt-vault"].pack = "other"; }]) {
    const j = gj("jGM", real); edit(j); game.journal = journalOf([j]);
    assert.equal(gd.getRecord("demo").guide, undefined, JSON.stringify(j));
  }
  // a legacy record (no journal id) still uses its own guide, and never a flagged journal
  game.journal = journalOf([gj("jP", evil, { ownership: { default: 0, u1: 3 } })]);
  store.packs = { demo: { guide: real } };
  assert.equal(gd.getRecord("demo").guide.title, "Demo: setup");
  delete game.journal; delete game.users;
});

test("a malformed guide in the recorded journal shows a friendly message, never throws", () => {
  for (const k of Object.keys(store)) delete store[k]; notes.length = 0;
  game.users = usersOf();
  for (const bad of [{ title: "Broken", stages: "nope" }, { title: "Broken", stages: [{ id: "s", title: "S", steps: [{ id: "a", html: 5 }] }] }, "junk", { stages: [] }]) {
    game.journal = journalOf([gj("jGM", bad)]);
    store.packs = { demo: { mode: "download", guideJournal: "jGM" } };
    const rec = gd.getRecord("demo");
    assert.equal(rec.guide, undefined); assert.equal(rec.guideBad, true);
    let html;
    assert.doesNotThrow(() => { html = gw.guideHtml(rec); });
    assert.match(html, /could not be read/);
    assert.ok(gw.PackGuideWindow.has("demo"), "the card still offers the guide, which explains");
    gw.PackGuideWindow.show("demo");
    assert.match(notes.at(-1)[1], /could not be read/);
  }
  delete game.journal; delete game.users;
});

test("PackGuideWindow title reads '<Pack name> — Setup guide', not '...: setup: guide'", () => {
  store.packs = { demo: record() };
  assert.equal(new gw.PackGuideWindow("demo").title, "Demo — Setup guide");
  store.packs = { demo: record({ name: "Demo Pack" }) };
  assert.equal(new gw.PackGuideWindow("demo").title, "Demo Pack — Setup guide");
});
