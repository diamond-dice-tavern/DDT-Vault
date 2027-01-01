import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fakeSequencer as sharedSequencer, fakeSequencerDatabase } from "./helpers/foundry-fake.mjs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] = f), once: (n, f) => (hooks[`once:${n}`] = f) };
let mode = "on", readySetting = null;
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` } };
globalThis.game = { user: { isGM: true, targets: new Set() }, i18n: { localize: (k) => fmt(k), format: fmt }, modules: new Map(),
  settings: { get: (_m, k) => (k === "fx" ? mode : k === "folder" ? "ddt-vault/tokens" : k === "fxReady" ? readySetting : null) } };
globalThis.canvas = { grid: { size: 100 }, scene: { grid: { size: 100, distance: 5 } } };
const fx = await import("../module/scripts/fx.mjs");
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/fx.json", import.meta.url), "utf8"));
const fam = (id) => fixture.families.find((f) => f.id === id);
const base = (f) => f.key.split("/").pop();

test("manifest: the example validates, and usable() keeps only valid families", () => {
  assert.ok(fixture.families.every(fx.validFamily));
  assert.equal(fx.usable(fixture).length, 5);
  const bad = structuredClone(fixture);
  bad.families[0].files[0].key = "../evil.webm";
  bad.families[1].tier = 1; // premium tier but a free key
  bad.families[2].id = "wrong";
  assert.deepEqual(fx.usable(bad).map((f) => f.id), ["sound-whoosh-1", "burst-silver"]);
});

test("manifest: a newer schema, or not a manifest, is refused", () => {
  assert.equal(fx.usable({ ...fixture, schema: 2 }), null);
  assert.equal(fx.usable(null), null);
  assert.equal(fx.usable({ schema: 1, families: "no" }), null);
});

test("validFamily: rejects bad kinds, empty files, bad numbers, bad templates", () => {
  const f = fam("bolt-ember");
  for (const m of [{ kind: "nuke" }, { files: [] }, { tier: 12 }, { template: [1, 2] }, { colour: "Has Space" }, { markers: { loop: 1 } }]) assert.equal(fx.validFamily({ ...f, ...m }), false, JSON.stringify(m));
  assert.equal(fx.validFamily({ ...f, files: [{ ...f.files[0], duration: -1 }] }), false);
  assert.equal(fx.validFamily({ ...f, files: [{ ...f.files[0], distance: 0 }] }), false);
  assert.equal(fx.validFamily({ ...f, files: [{ ...f.files[0], type: "audio" }] }), false, "an .webm is not audio");
});

test("fxFolderOf: a sibling of the token folder", () => {
  assert.equal(fx.fxFolderOf("ddt-vault/tokens"), "ddt-vault/fx");
  assert.equal(fx.fxFolderOf("art/my-tokens/"), "art/fx");
  assert.equal(fx.fxFolderOf("tokens"), "fx");
  assert.equal(fx.localPath(fam("bolt-ember"), fam("bolt-ember").files[0], "ddt-vault/fx"), "ddt-vault/fx/bolt-ember/bolt-ember-30ft-0123456789.webm");
});

test("stateOf: none, part, all (by file name in the family folder)", () => {
  const f = fam("bolt-ember");
  assert.equal(fx.stateOf(f, new Set()), "none");
  assert.equal(fx.stateOf(f, new Set([base(f.files[0])])), "part");
  assert.equal(fx.stateOf(f, new Set(f.files.map(base))), "all");
});

test("entriesOf: registers only the files that exist; distances become Sequencer range keys", () => {
  const have = new Map([["bolt-ember", new Set([base(fam("bolt-ember").files[0]), base(fam("bolt-ember").files[1])])], ["disk-azure", new Set()], ["sound-whoosh-1", new Set([base(fam("sound-whoosh-1").files[0])])]]);
  const tree = fx.entriesOf(fx.usable(fixture), have, "ddt-vault/fx");
  assert.deepEqual(Object.keys(tree).sort(), ["bolt", "sound"], "disk (nothing downloaded) and burst (unknown) are left out");
  const bolt = tree.bolt.ember;
  assert.deepEqual(Object.keys(bolt.file), ["30ft"]);
  assert.deepEqual(bolt.file["30ft"], ["ddt-vault/fx/bolt-ember/bolt-ember-30ft-0123456789.webm", "ddt-vault/fx/bolt-ember/bolt-ember-30ft-b-0123456789.webm"], "two takes at one distance become a list");
  assert.deepEqual(bolt._template, [200, 200, 200]);
  assert.equal(tree.sound["whoosh-1"].file, "ddt-vault/fx/sound-whoosh-1/sound-whoosh-1-0123456789.ogg");
  assert.equal(tree.sound["whoosh-1"]._template, undefined);
  const b = fx.entriesOf(fx.usable(fixture), new Map([["burst-ember", new Set([base(fam("burst-ember").files[0])])]]), "d").burst.ember;
  assert.deepEqual(b._template, [200, 0, 0], "art is drawn at 200 px per grid square");
});

test("entriesOf: markers ride on the entry; a single plain file stays a string; the 5 ft key is zero padded", () => {
  const have = new Map([["disk-azure", new Set([base(fam("disk-azure").files[0])])]]);
  const e = fx.entriesOf(fx.usable(fixture), have, "d").disk.azure;
  assert.equal(e.file, "d/disk-azure/disk-azure-0123456789.webm");
  assert.deepEqual(e._markers, { loop: { start: 1200, end: 2400 }, forcedEnd: 3200 });
  const five = { ...fam("bolt-ember"), files: [{ ...fam("bolt-ember").files[0], distance: 5 }] };
  assert.deepEqual(Object.keys(fx.entriesOf([five], new Map([["bolt-ember", new Set([base(five.files[0])])]]), "d").bolt.ember.file), ["05ft"]);
});

test("register: namespace ddt-vault, override on, does nothing without Sequencer", () => {
  const calls = [];
  const have = new Map([["burst-ember", new Set([base(fam("burst-ember").files[0])])]]);
  assert.equal(fx.registerEntries(fx.usable(fixture), have, "d", null), false);
  assert.equal(fx.registerEntries(fx.usable(fixture), have, "d", { Database: { registerEntries: (...a) => { calls.push(a); return true; } } }), true);
  assert.equal(calls[0][0], "ddt-vault");
  assert.deepEqual(Object.keys(calls[0][1]), ["burst"]);
  assert.deepEqual(calls[0].slice(2), [false, true]);
  assert.equal(fx.registerEntries(fx.usable(fixture), new Map(), "d", { Database: { registerEntries: () => assert.fail("nothing to register") } }), false);
});

test("fxOf: the activity's own entry, else '*', and only well formed names", () => {
  const item = { flags: { "ddt-vault": { fx: { a1: { cast: "disk.azure", travel: "bolt.ember", impact: "burst.ember", sound: "sound.whoosh-1", scale: 2 }, "*": { impact: "burst.ember" } } } } };
  assert.deepEqual(fx.fxOf(item, { id: "a1" }), { cast: "disk.azure", travel: "bolt.ember", impact: "burst.ember", sound: "sound.whoosh-1", scale: 2 });
  assert.deepEqual(fx.fxOf(item, { id: "zz" }), { impact: "burst.ember" });
  assert.equal(fx.fxOf({ flags: {} }, { id: "a1" }), null);
  assert.equal(fx.fxOf(null, { id: "a1" }), null);
  const evil = { flags: { "ddt-vault": { fx: { a1: { cast: "../../x", travel: "bolt.ember.extra", impact: 5, scale: 99 } } } } };
  assert.equal(fx.fxOf(evil, { id: "a1" }), null, "nothing valid left");
  const mixed = { flags: { "ddt-vault": { fx: { a1: { cast: "x/y", impact: "burst.ember", scale: 99 } } } } };
  assert.deepEqual(fx.fxOf(mixed, { id: "a1" }), { impact: "burst.ember", scale: 4 }, "scale is capped");
});

const known = new Set(["disk.azure", "bolt.ember", "burst.ember", "sound.whoosh-1"]);
const flag = { cast: "disk.azure", travel: "bolt.ember", impact: "burst.ember", sound: "sound.whoosh-1" };
const dur = { "disk.azure": 3600, "bolt.ember": 1300, "burst.ember": 1500, "sound.whoosh-1": 700 };

test("plan: cast, then a bolt per target, then an impact per target, with a sound at the start", () => {
  const steps = fx.plan(flag, { targets: ["t1", "t2"], templates: [], known, durations: dur, mode: "on" });
  assert.deepEqual(steps.map((s) => [s.role, s.at, s.to ?? null]), [["sound", "caster", null], ["cast", "caster", null], ["travel", "caster", "t1"], ["travel", "caster", "t2"], ["impact", "t1", null], ["impact", "t2", null]]);
  assert.ok(steps.find((s) => s.role === "cast").wait < 0, "the bolt starts before the disk ends");
  const travels = steps.filter((s) => s.role === "travel");
  assert.equal(travels[0].wait, null);
  assert.ok(travels[1].wait < 0, "the last bolt holds the sequence until just before it lands, then the impacts start");
});

test("plan: a template stands in for targets; no target and no template is the cast alone; a bolt with nothing to hit is skipped", () => {
  const t = fx.plan(flag, { targets: [], templates: [{ x: 10, y: 20 }], known, durations: dur, mode: "on" });
  assert.deepEqual(t.map((s) => s.role), ["sound", "cast", "travel", "impact"]);
  assert.deepEqual(t.find((s) => s.role === "impact").at, { x: 10, y: 20 });
  const none = fx.plan(flag, { targets: [], templates: [], known, durations: dur, mode: "on" });
  assert.deepEqual(none.map((s) => s.role), ["sound", "cast"]);
});

test("plan: effects that are not registered are skipped; 'silent' drops sound; 'off' plays nothing", () => {
  assert.deepEqual(fx.plan(flag, { targets: ["t1"], templates: [], known: new Set(["burst.ember"]), durations: {}, mode: "on" }).map((s) => s.role), ["impact"]);
  assert.equal(fx.plan(flag, { targets: ["t1"], templates: [], known, durations: dur, mode: "silent" }).some((s) => s.role === "sound"), false);
  assert.deepEqual(fx.plan(flag, { targets: ["t1"], templates: [], known, durations: dur, mode: "off" }), []);
});

// Sequencer from the shared fakes (test/helpers/foundry-fake.mjs): the Sequence class is a global, entryExists matches
// a key prefix as the real Database does. log: section kinds made; calls[i]: [method, ...args] on section i.
function fakeSequencer(keys) {
  const f = sharedSequencer([...keys].map((k) => `ddt-vault.${k}`));
  globalThis.Sequence = f.Sequence;
  return { log: f.record.log, calls: f.record.calls, seqObj: { get played() { return f.record.played > 0; } }, Sequencer: f.Sequencer };
}

test("playFx: nothing happens with no Sequencer, no flag, or the setting off; one sequence plays otherwise", async () => {
  const item = { flags: { "ddt-vault": { fx: { a1: flag } } } };
  const activity = { id: "a1", item, actor: { id: "x", getActiveTokens: () => [{ id: "tok", center: { x: 1, y: 2 }, document: {} }] } };
  const old = globalThis.Sequencer;
  globalThis.Sequencer = undefined;
  assert.equal(await fx.playFx(activity, { templates: [] }), false, "no Sequencer");
  const s = fakeSequencer(known);
  globalThis.Sequencer = s.Sequencer;
  assert.equal(await fx.playFx({ ...activity, item: { flags: {} } }, { templates: [] }), false, "no flag");
  mode = "off";
  assert.equal(await fx.playFx(activity, { templates: [] }), false, "client setting off");
  mode = "on";
  game.user.targets = new Set([{ id: "tt", center: { x: 5, y: 5 }, document: {} }]);
  assert.equal(await fx.playFx(activity, { templates: [] }), true);
  assert.equal(s.seqObj.played, true);
  assert.deepEqual(s.log, ["sound", "effect", "effect", "effect"]);
  game.user.targets = new Set();
  globalThis.Sequencer = old;
});

test("postUseActivity hook: returns at the first test when the item carries no fx", async () => {
  fx.registerFx();
  assert.equal(typeof hooks["dnd5e.postUseActivity"], "function");
  let touched = false;
  const item = { get flags() { return {}; }, getFlag() { touched = true; } };
  const r = hooks["dnd5e.postUseActivity"]({ item, actor: {} }, {}, { templates: [] });
  assert.equal(r, undefined);
  assert.equal(touched, false, "only the cheap flag read ran");
  assert.equal(typeof hooks.sequencerReady, "function");
});

test("aaConflict: our flag plus Automated Animations still matching the item (only a versioned killAnim, or isEnabled false, really turns it off)", () => {
  const item = (aa) => ({ flags: { "ddt-vault": { fx: { a1: flag } }, ...(aa === undefined ? {} : { autoanimations: aa }) } });
  game.modules = new Map([["autoanimations", { active: true }]]);
  assert.equal(fx.aaConflict(item(undefined)), true);
  assert.equal(fx.aaConflict(item({ isEnabled: true })), true);
  assert.equal(fx.aaConflict(item({ isEnabled: false })), true, "AA ignores flags with no schema version, and still matches by item name");
  assert.equal(fx.aaConflict(item({ killAnim: true })), true, "same: no version");
  assert.equal(fx.aaConflict(item({ killAnim: true, version: 4 })), true, "an older schema is ignored too");
  assert.equal(fx.aaConflict(item({ killAnim: true, version: 5 })), false);
  assert.equal(fx.aaConflict(item({ isEnabled: false, version: 5 })), false);
  assert.deepEqual(fx.AA_OPTOUT, { killAnim: true, version: 5 });
  game.modules = new Map();
  assert.equal(fx.aaConflict(item(undefined)), false, "AA is not installed");
});

test("downloadFamily: skips files already in the folder, fetches the rest (free from the host, premium with the pass), uploads each", async () => {
  const f = fam("bolt-ember");
  const sent = [];
  const ops = { have: async () => new Set([base(f.files[0])]), folder: async () => {}, free: async (url) => new Blob(["x".repeat(f.files.find((x) => url.endsWith(x.key)).bytes)]), premium: async () => assert.fail("free family"), upload: async (name, blob, dir) => { sent.push([name, dir, blob.size > 0]); } };
  const n = await fx.downloadFamily(f, "ddt-vault/fx", ops);
  assert.equal(n, 2);
  assert.deepEqual(sent.map((s) => s[0]), [base(f.files[1]), base(f.files[2])]);
  assert.equal(sent[0][1], "ddt-vault/fx/bolt-ember");
  const p = fam("burst-silver"), keys = [];
  const n2 = await fx.downloadFamily(p, "x", { have: async () => new Set(), folder: async () => {}, free: async () => assert.fail("premium"), premium: async (c, kind) => { keys.push(c.files[kind]); return new Blob(["x".repeat(p.files[0].bytes)]); }, upload: async () => {} });
  assert.equal(n2, 1);
  assert.deepEqual(keys, [p.files[0].key]);
});

test("downloadFamily: a refusal names the family and the reason; nothing is uploaded", async () => {
  const p = fam("burst-silver");
  await assert.rejects(fx.downloadFamily(p, "x", { have: async () => new Set(), folder: async () => {}, premium: async () => { throw new Error("tier"); }, upload: async () => assert.fail("no upload") }), /Silver burst/);
});

test("fxCard: lists each family with its state and a download button only where it is needed", () => {
  const have = new Map([["disk-azure", new Set([base(fam("disk-azure").files[0])])]]);
  const html = fx.fxCard({ families: fx.usable(fixture), have, patron: { linked: false, level: -1 }, sequencer: true });
  assert.match(html, /data-action="tk-fx-get" data-fx="bolt-ember"/);
  assert.doesNotMatch(html, /data-action="tk-fx-get" data-fx="disk-azure"/, "already downloaded");
  assert.match(html, /data-state="all"/);
  assert.doesNotMatch(html, /data-fx="burst-silver"/, "premium and not unlocked: no button");
  assert.match(html, /data-action="tk-fx-all"/);
  assert.match(fx.fxCard({ families: [], have: new Map(), patron: {}, sequencer: true }), /data-empty/);
  assert.match(fx.fxCard({ families: fx.usable(fixture), have, patron: {}, sequencer: false }), /data-nosequencer/);
});

test("every effects string exists in en.json, and the toolkit target for it is known", async () => {
  for (const k of ["Title", "Text", "Empty", "NeedsSequencer", "GetAll", "Get", "Ready", "Part", "None", "Premium", "Locked", "Done", "Error"]) assert.ok(get(lang, `DDTVAULT.Toolkit.Fx.${k}`), k);
  for (const k of ["Name", "Hint", "On", "Silent", "Off"]) assert.ok(get(lang, `DDTVAULT.Settings.Fx.${k}`), k);
  const tk = await import("../module/scripts/toolkit.mjs");
  assert.deepEqual(tk.target("tk-fx-get"), { fx: true });
  assert.deepEqual(tk.target("tk-fx-all"), { fxAll: true });
});

test("fxOf: a step may be a key or an ordered list of keys; bad entries in a list are dropped", () => {
  const item = { flags: { "ddt-vault": { fx: { a1: { impact: ["deluxe.burst-ember", "burst.ember", "../x", 5], cast: "disk.azure", travel: ["../x"] } } } } };
  assert.deepEqual(fx.fxOf(item, { id: "a1" }), { impact: ["deluxe.burst-ember", "burst.ember"], cast: "disk.azure" });
});

test("keysOf takes every key of a list", () => {
  const item = { flags: { "ddt-vault": { fx: { a1: { impact: ["deluxe.burst-ember", "burst.ember"] } } } } };
  assert.deepEqual([...fx.keysOf([item])].sort(), ["burst.ember", "deluxe.burst-ember"]);
});

test("plan: plays the first key of a list that is registered, falls back to the free core, skips when none is", () => {
  const f = { impact: ["deluxe.burst-ember", "burst.ember"], cast: ["deluxe.disk-azure"] };
  const s = fx.plan(f, { targets: ["t1"], templates: [], known: new Set(["burst.ember"]), durations: {}, mode: "on" });
  assert.deepEqual(s.map((x) => [x.role, x.db]), [["impact", "burst.ember"]]);
  const s2 = fx.plan(f, { targets: ["t1"], templates: [], known: new Set(["deluxe.burst-ember", "burst.ember"]), durations: {}, mode: "on" });
  assert.equal(s2[0].db, "deluxe.burst-ember");
});

test("missingFamilies only fetches what this user may get: a locked premium first choice leaves the free fallback to fetch", () => {
  const keys = fx.keysOf([{ flags: { "ddt-vault": { fx: { "*": { impact: ["burst.silver", "burst.ember"] } } } } }]);
  assert.deepEqual(fx.missingFamilies(keys, fam2, new Map(), { linked: false }).map((c) => c.id), ["burst-ember"]);
});

test("playFx with a list: the registered key plays", async () => {
  const item = { flags: { "ddt-vault": { fx: { a1: { impact: ["deluxe.burst-ember", "burst.ember"] } } } } };
  const s = fakeSequencer(new Set(["burst.ember"]));
  game.user.targets = new Set([{ id: "tt" }]);
  assert.equal(await fx.playFx({ id: "a1", item, actor: { getActiveTokens: () => [{ id: "k" }] } }, { templates: [] }, s.Sequencer), true);
  assert.deepEqual(s.log, ["effect"]);
  game.user.targets = new Set();
});

// test/fixtures/fx-live.json is a committed snapshot of the live manifest, so this test never depends on another checkout.
// Refresh it after an effects upload: curl -sS -o test/fixtures/fx-live.json https://vault.woodlandwilds.com/fx.json
test("the real manifest validates: at least 120 free families, and any premium (deluxe) family has a tier key under t<tier>/", () => {
  const real = JSON.parse(fs.readFileSync(new URL("./fixtures/fx-live.json", import.meta.url), "utf8"));
  const ok = fx.usable(real);
  assert.equal(ok.length, real.families.length);
  assert.ok(ok.length >= 120);
  assert.ok(ok.filter((c) => c.tier === 0).length >= 120);
  for (const c of ok.filter((c) => c.tier > 0)) assert.ok(c.files.every((f) => f.key.startsWith(`t${c.tier}/`)), `${c.id}: premium files live under t${c.tier}/`);
});

const fam2 = fx.usable(fixture);
test("keysOf: every step of every activity entry on an item, deduplicated; junk ignored", () => {
  const item = { flags: { "ddt-vault": { fx: { a1: { cast: "disk.azure", impact: "burst.ember", scale: 2 }, "*": { impact: "burst.ember", sound: "sound.whoosh-1" }, bad: { cast: "../x" } } } } };
  assert.deepEqual([...fx.keysOf([item, { flags: {} }, null])].sort(), ["burst.ember", "disk.azure", "sound.whoosh-1"]);
});

test("missingFamilies: keys map to families (key a.b -> id a-b); complete or unknown ones are left out; locked premium too", () => {
  const have = new Map([["disk-azure", new Set(fam("disk-azure").files.map(base))]]);
  const keys = new Set(["disk.azure", "burst.ember", "sound.whoosh-1", "nope.nothing", "burst.silver"]);
  assert.deepEqual(fx.missingFamilies(keys, fam2, have, { linked: false }).map((c) => c.id), ["burst-ember", "sound-whoosh-1"]);
  assert.deepEqual(fx.missingFamilies(keys, fam2, have, { linked: true, level: 1, exp: Date.now() + 1e6 }).map((c) => c.id), ["burst-ember", "sound-whoosh-1", "burst-silver"]);
});

test("ensureFx: downloads what imported items name, refreshes, and reports counts; no Sequencer or nothing missing does nothing", async () => {
  const items = [{ flags: { "ddt-vault": { fx: { "*": { impact: "burst.ember", sound: "sound.whoosh-1" } } } } }];
  const got = [];
  const deps = { families: fam2, have: new Map(), patron: {}, sequencer: true, download: async (c) => { got.push(c.id); return c.files.length; }, refresh: async () => { got.push("refresh"); } };
  assert.deepEqual(await fx.ensureFx(items, deps), { families: 2, files: 2 });
  assert.deepEqual(got, ["burst-ember", "sound-whoosh-1", "refresh"]);
  got.length = 0;
  assert.equal(await fx.ensureFx(items, { ...deps, sequencer: false }), null);
  assert.equal(await fx.ensureFx([{ flags: {} }], deps), null);
  assert.deepEqual(got, []);
});

test("fxCard: a 'Download missing effects' button with the count, only when items need families", async () => {
  const html = fx.fxCard({ families: fam2, have: new Map(), patron: {}, sequencer: true, missing: 3 });
  assert.match(html, /data-action="tk-fx-missing"/);
  assert.doesNotMatch(fx.fxCard({ families: fam2, have: new Map(), patron: {}, sequencer: true, missing: 0 }), /tk-fx-missing/);
  assert.ok(get(lang, "DDTVAULT.Toolkit.Fx.Missing") && get(lang, "DDTVAULT.Toolkit.Fx.AutoDone"));
  const tk = await import("../module/scripts/toolkit.mjs");
  assert.deepEqual(tk.target("tk-fx-missing"), { fxMissing: true });
});

/* ---- live-test findings ---- */

test("playFx uses the global Sequence class (there is no Sequencer.Sequence)", async () => {
  const item = { flags: { "ddt-vault": { fx: { a1: { impact: "burst.ember" } } } } };
  const s = fakeSequencer(new Set(["burst.ember"]));
  assert.equal(s.Sequencer.Sequence, undefined);
  game.user.targets = new Set([{ id: "tt" }]);
  assert.equal(await fx.playFx({ id: "a1", item, actor: { getActiveTokens: () => [{ id: "k" }] } }, { templates: [] }, s.Sequencer), true);
  assert.equal(s.seqObj.played, true);
  game.user.targets = new Set();
});

test("templateOf: a dnd5e 6 region keeps its point, rotation and radius in shapes[0]; an older template document in x, y, direction, distance", () => {
  assert.deepEqual(fx.templateOf({ shapes: [{ x: 300, y: 400, rotation: 90, radius: 150, angle: 53, type: "cone" }] }, { size: 100, distance: 5 }), { x: 300, y: 400, rotation: 90, radius: 150, angle: 53, type: "cone" });
  assert.deepEqual(fx.templateOf({ x: 1, y: 2, direction: 45, distance: 30, t: "cone", angle: 53 }, { size: 100, distance: 5 }), { x: 1, y: 2, rotation: 45, radius: 600, angle: 53, type: "cone" });
  assert.deepEqual(fx.templateOf({ x: 5, y: 6 }, { size: 100, distance: 5 }), { x: 5, y: 6, rotation: 0, radius: null, angle: null, type: null });
});

test("plan: a cone template plays the cone once, from the apex toward the template direction, however many targets there are", () => {
  const cone = { x: 100, y: 100, rotation: 90, radius: 300, type: "cone" };
  const steps = fx.plan({ impact: "cone.ember" }, { targets: ["t1", "t2"], templates: [cone], known: new Set(["cone.ember"]), durations: {}, mode: "on" });
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0], { role: "impact", db: "cone.ember", at: { x: 100, y: 100 }, to: { x: 100, y: 400 }, scale: 1, wait: null });
  const east = fx.plan({ impact: "cone.ember" }, { targets: [], templates: [{ ...cone, rotation: 0 }], known: new Set(["cone.ember"]), durations: {}, mode: "on" });
  assert.deepEqual(east[0].to, { x: 400, y: 100 });
});

test("plan: a circle template centres the burst on the template and sizes it to the diameter; targets do not override it", () => {
  const circle = { x: 500, y: 600, rotation: 0, radius: 150, type: "circle" };
  const steps = fx.plan({ impact: "burst.ember" }, { targets: ["t1", "t2"], templates: [circle], known: new Set(["burst.ember"]), durations: {}, mode: "on" });
  assert.deepEqual(steps.map((x) => [x.role, x.at, x.size]), [["impact", { x: 500, y: 600 }, 300]]);
});

test("plan: a single target's burst plays at half size unless the flag says a scale; other impacts are unchanged", () => {
  const k = new Set(["burst.ember", "impact.ember"]);
  const at = (flag) => fx.plan(flag, { targets: ["t1"], templates: [], known: k, durations: {}, mode: "on" }).find((x) => x.role === "impact").scale;
  assert.equal(at({ impact: "burst.ember" }), 0.5);
  assert.equal(at({ impact: "burst.ember", scale: 2 }), 2);
  assert.equal(at({ impact: "impact.ember" }), 1);
});

test("plan: a travel step is not drawn to a cone's own apex", () => {
  const cone = { x: 100, y: 100, rotation: 0, radius: 300, type: "cone" };
  const r = fx.plan({ travel: "bolt.ember", impact: "cone.ember" }, { targets: [], templates: [cone], known: new Set(["bolt.ember", "cone.ember"]), durations: {}, mode: "on" }).map((x) => x.role);
  assert.deepEqual(r, ["impact"]);
});

test("playFx: a cone is one effect, anchored on the apex and stretched to the cone's far end; a circle is sized to its diameter", async () => {
  const item = { flags: { "ddt-vault": { fx: { c: { impact: "cone.ember" }, b: { impact: "burst.ember" } } } } };
  const actor = { getActiveTokens: () => [{ id: "k" }] };
  game.user.targets = new Set([{ id: "t1" }, { id: "t2" }]);
  const s = fakeSequencer(new Set(["cone.ember", "burst.ember"]));
  await fx.playFx({ id: "c", item, actor }, { templates: [{ shapes: [{ x: 100, y: 100, rotation: 90, radius: 300, angle: 53, type: "cone" }] }] }, s.Sequencer);
  assert.deepEqual(s.log, ["effect"]);
  assert.deepEqual(s.calls[0].filter((c) => ["atLocation", "stretchTo"].includes(c[0])), [["atLocation", { x: 100, y: 100 }], ["stretchTo", { x: 100, y: 400 }]]);
  const t = fakeSequencer(new Set(["cone.ember", "burst.ember"]));
  await fx.playFx({ id: "b", item, actor }, { templates: [{ shapes: [{ x: 7, y: 8, rotation: 0, radius: 200, type: "circle" }] }] }, t.Sequencer);
  assert.deepEqual(t.log, ["effect"]);
  assert.deepEqual(t.calls[0].filter((c) => ["atLocation", "size"].includes(c[0])), [["atLocation", { x: 7, y: 8 }], ["size", 400]]);
  game.user.targets = new Set();
});

test("sound: a plain key picks the distance variant that the travel video's own range picks; a key with no variants plays as it is", () => {
  const v = new Set(["05ft", "15ft", "30ft", "60ft", "90ft"].map((d) => `sound.bolt-ember-${d}`));
  const pick = (squares, key = "sound.bolt-ember", known = v) => fx.plan({ sound: key }, { targets: [], templates: [], known, durations: {}, mode: "on", squares })[0].db;
  assert.equal(pick(1), "sound.bolt-ember-05ft");
  assert.equal(pick(2), "sound.bolt-ember-15ft");
  assert.equal(pick(4.9), "sound.bolt-ember-15ft");
  assert.equal(pick(5), "sound.bolt-ember-30ft");
  assert.equal(pick(9), "sound.bolt-ember-60ft");
  assert.equal(pick(40), "sound.bolt-ember-90ft");
  assert.equal(pick(6, "sound.bolt-ember-30ft"), "sound.bolt-ember-30ft", "an exact key is used as named");
  assert.equal(pick(6, "sound.whoosh-1", new Set(["sound.whoosh-1"])), "sound.whoosh-1");
  assert.equal(pick(undefined), "sound.bolt-ember-30ft", "no distance known: the middle one");
  const some = new Set(["sound.bolt-ember-15ft", "sound.bolt-ember-60ft"]);
  assert.equal(pick(1, "sound.bolt-ember", some), "sound.bolt-ember-15ft", "the nearest one that exists covers the short end");
  assert.equal(pick(7, "sound.bolt-ember", some), "sound.bolt-ember-15ft");
});

test("playFx: the sound variant follows the distance to the first target (grid squares)", async () => {
  const item = { flags: { "ddt-vault": { fx: { a: { travel: "bolt.ember", sound: "sound.bolt-ember" } } } } };
  const keys = new Set(["bolt.ember", ...["05ft", "15ft", "30ft", "60ft", "90ft"].map((d) => `sound.bolt-ember-${d}`)]);
  const s = fakeSequencer(keys);
  game.user.targets = new Set([{ id: "t", center: { x: 1100, y: 100 } }]);
  await fx.playFx({ id: "a", item, actor: { getActiveTokens: () => [{ id: "k", center: { x: 100, y: 100 } }] } }, { templates: [] }, s.Sequencer);
  assert.deepEqual(s.calls.flatMap((r) => r.filter((c) => c[0] === "file")).find((c) => /sound\./.test(c[1])), ["file", "ddt-vault.sound.bolt-ember-60ft"], "10 squares");
  game.user.targets = new Set();
});

test("missingFamilies: a plain sound key stands for its distance-variant families", () => {
  const f = (id) => ({ id, tier: 0, files: [{ key: `fx/${id}/${id}-0123456789.ogg` }] });
  const list = [f("sound-bolt-ember-05ft"), f("sound-bolt-ember-30ft"), f("sound-bolt-frost-30ft"), f("sound-bolt-ember")];
  assert.deepEqual(fx.missingFamilies(new Set(["sound.bolt-ember"]), list, new Map(), {}).map((c) => c.id), ["sound-bolt-ember-05ft", "sound-bolt-ember-30ft", "sound-bolt-ember"]);
});

test("ready hook: the ready tree is registered on the ready hook too, for a client with no active scene", () => {
  fx.registerFx();
  assert.equal(typeof hooks.ready, "function");
  const old = globalThis.Sequencer;
  const db = fakeSequencerDatabase();
  globalThis.Sequencer = { Database: db };
  readySetting = { tree: { bolt: { ember: { file: "x.webm" } } } };
  hooks.ready();
  assert.deepEqual(db.registered.map((r) => r[0]), ["ddt-vault"]);
  assert.equal(db.entryExists("ddt-vault.bolt.ember"), true);
  globalThis.Sequencer = undefined;
  hooks.ready();
  assert.equal(db.registered.length, 1, "no Sequencer yet: nothing, and no error");
  globalThis.Sequencer = old;
  readySetting = null;
});

test("registerTree: the old ddt-vault entries are removed first (a smaller tree over a bigger one), other modules are left alone, and a failure never throws", () => {
  const seen = [];
  const db = {
    entries: { "ddt-vault": [1, 2, 3], other: [9] },
    flattenedEntries: ["ddt-vault.bolt.ember", "ddt-vault.bolt.frost", "ddt-vaultx.keep", "other.x"],
    flattenedEntriesAdvanced: [{ path: "ddt-vault.bolt.ember", file: "a" }, { path: "other.x", file: "b" }],
    inverseFlattenedEntries: new Map([["a", "ddt-vault.bolt.ember"], ["b", "other.x"]]),
    registerEntries(ns, tree, priv, override) { seen.push({ ns, override, ns_has: "ddt-vault" in this.entries, flat: [...this.flattenedEntries], adv: this.flattenedEntriesAdvanced.map((e) => e.path), inv: [...this.inverseFlattenedEntries.keys()] }); return true; },
  };
  assert.equal(fx.registerTree({ bolt: { ember: { file: "x" } } }, { Database: db }), true);
  assert.deepEqual(seen[0], { ns: "ddt-vault", override: true, ns_has: false, flat: ["ddt-vaultx.keep", "other.x"], adv: ["other.x"], inv: ["b"] });
  assert.deepEqual(Object.keys(db.entries), ["other"]);
  const boom = { Database: { entries: {}, flattenedEntries: [], registerEntries() { throw new Error("stale"); } } };
  assert.equal(fx.registerTree({ bolt: { ember: { file: "x" } } }, boom), false);
});

test("autoToast: the done toast is skipped when the caller shows its own", () => {
  const said = [];
  globalThis.ui = { notifications: { info: (m) => said.push(m) } };
  fx.autoToast({ families: 1, files: 2 }, true);
  assert.deepEqual(said, []);
  fx.autoToast({ families: 1, files: 2 }, false);
  assert.equal(said.length, 1);
  fx.autoToast(null, false);
  assert.equal(said.length, 1);
});

test("soundKey: distance variants win over a plain key Sequencer also reports (its partial-prefix match)", async () => {
  const { soundKey } = await import("../module/scripts/fx.mjs");
  const known = new Set(["sound.bolt-ember", "sound.bolt-ember-05ft", "sound.bolt-ember-15ft", "sound.bolt-ember-30ft", "sound.bolt-ember-60ft", "sound.bolt-ember-90ft"]);
  assert.equal(soundKey("sound.bolt-ember", known, 2), "sound.bolt-ember-15ft");
  assert.equal(soundKey("sound.bolt-ember", known, 5), "sound.bolt-ember-30ft");
  assert.equal(soundKey("sound.bolt-ember", known, 11), "sound.bolt-ember-60ft");
  assert.equal(soundKey("sound.burst-azure", new Set(["sound.burst-azure"]), 3), "sound.burst-azure");
  assert.equal(soundKey("sound.none", new Set(), 3), null);
});

/* ---- pre-release review findings ---- */

test("ensureFx: a family that fails still leaves the earlier ones registered (refresh runs, then the error is rethrown)", async () => {
  const items = [{ flags: { "ddt-vault": { fx: { "*": { impact: "burst.ember", sound: "sound.whoosh-1" } } } } }];
  const got = [];
  const deps = { families: fam2, have: new Map(), patron: {}, sequencer: true, download: async (c) => { got.push(c.id); if (c.id === "sound-whoosh-1") throw new Error("boom"); return 1; }, refresh: async () => { got.push("refresh"); } };
  await assert.rejects(fx.ensureFx(items, deps), /boom/);
  assert.deepEqual(got, ["burst-ember", "sound-whoosh-1", "refresh"]);
});

test("loadFx: a failed fetch is not remembered; the next call asks again, and a read manifest is kept", async () => {
  const oldFetch = globalThis.fetch;
  let calls = 0, ok = false;
  globalThis.fetch = async () => { calls++; if (!ok) throw new Error("offline"); return { ok: true, json: async () => fixture }; };
  try {
    fx.resetFx();
    assert.deepEqual(await fx.loadFx(), []);
    const first = calls;
    ok = true;
    assert.equal((await fx.loadFx()).length, 5, "retried after the failure");
    const n = calls;
    await fx.loadFx();
    assert.equal(calls, n, "a read manifest is cached");
    assert.ok(first >= 1);
  } finally { globalThis.fetch = oldFetch; fx.resetFx(); }
});

test("playFx: a cast from the sheet (no token) still plays the sound, and drops only the caster visuals", async () => {
  const item = { flags: { "ddt-vault": { fx: { a1: { cast: "disk.azure", sound: "sound.whoosh-1" } } } } };
  const s = fakeSequencer(new Set(["disk.azure", "sound.whoosh-1"]));
  assert.equal(await fx.playFx({ id: "a1", item, actor: { getActiveTokens: () => [] } }, { templates: [] }, s.Sequencer), true);
  assert.deepEqual(s.log, ["sound"]);
});

test("downloadFamily: an empty file, an error page or a wrong size is rejected and never uploaded", async () => {
  const f = fam("bolt-ember");
  const run = (blob) => fx.downloadFamily(f, "x", { have: async () => new Set(), folder: async () => {}, free: async () => blob, upload: async () => assert.fail("no upload") });
  await assert.rejects(run(new Blob([])), /Bolt|bolt/i);
  await assert.rejects(run(new Blob(["<html>"], { type: "text/html" })), /not a media file/);
  await assert.rejects(run(new Blob(["short"])), /does not match/);
  assert.equal(fx.badBlob(new Blob(["x".repeat(f.files[0].bytes)]), f.files[0]), null);
});

test("worldFxKeys: scanned once until an item or actor changes", () => {
  let scans = 0;
  const item = { flags: { "ddt-vault": { fx: { "*": { impact: "burst.ember" } } } } };
  game.items = { get contents() { scans++; return [item]; } };
  game.actors = { contents: [] };
  fx.registerFx();
  fx.resetFxKeys();
  assert.ok(fx.worldFxKeys().has("burst.ember"));
  fx.worldFxKeys(); fx.worldFxKeys();
  assert.equal(scans, 1);
  hooks.updateItem();
  fx.worldFxKeys();
  assert.equal(scans, 2);
});

/* ---- hand linking: preview, copy buttons, help, terms ---- */
test("sequencerName and filePaths: the key to use, and where the files sit in the data folder", () => {
  assert.equal(fx.sequencerName(fam("bolt-ember")), "ddt-vault.bolt.ember");
  const paths = fx.filePaths(fam("bolt-ember"), "ddt-vault/fx");
  assert.ok(paths.length === fam("bolt-ember").files.length && paths.every((p) => p.startsWith("ddt-vault/fx/bolt-ember/")));
});

test("fxCard: a downloaded family gets a muted looping preview and labelled copy buttons; others do not", () => {
  const have = new Map([["bolt-ember", new Set(fam("bolt-ember").files.map(base))]]);
  const html = fx.fxCard({ families: fx.usable(fixture), have, patron: {}, sequencer: true, root: "ddt-vault/fx" });
  assert.match(html, /<video[^>]*data-fx-preview[^>]*muted[^>]*loop|<video[^>]*loop[^>]*muted/);
  assert.match(html, /data-action="tk-fx-copy" data-copy="ddt-vault\.bolt\.ember"[^>]*aria-label="Copy the Sequencer name/);
  assert.match(html, /data-action="tk-fx-copy" data-copy="ddt-vault\/fx\/bolt-ember\//);
  assert.match(html, /picks the distance/i, "range family says Sequencer picks the variant");
  const rows = html.split("<li").filter((r) => r.includes('data-fx-row="disk-azure"'));
  assert.ok(rows.length === 1 && !/tk-fx-copy|<video/.test(rows[0]), "not downloaded: no copy, no preview");
});

test("fxCard: help line with the macro, Automated Animations and the site link; Terms disclosure", () => {
  const html = fx.fxCard({ families: [], have: new Map(), patron: {}, sequencer: true });
  assert.match(html, /new Sequence\(\)\.effect\(\)\.file\(&quot;ddt-vault\.bolt\.ember&quot;\)\.atLocation\(token\)\.stretchTo\(target\)\.play\(\)/);
  assert.match(html, /href="https:\/\/tavern\.woodlandwilds\.com\/workshop\/effects\/"/);
  assert.match(html, /<details[^>]*>\s*<summary>[^<]*Terms/);
  assert.match(html, /not for resale/);
});

test("copyText: clipboard when it works, a fallback when it does not, one toast; reduced motion is respected", async () => {
  const toasts = [];
  globalThis.ui = { notifications: { info: (m) => toasts.push(m), warn: (m) => toasts.push(`W${m}`) } };
  let got = null;
  Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async (t) => { got = t; } } }, configurable: true });
  assert.equal(await fx.copyText("a.b"), true);
  assert.equal(got, "a.b");
  assert.deepEqual(toasts, ["Copied"]);
  Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText: async () => { throw new Error("no"); } } }, configurable: true });
  let fell = null; globalThis.document = { createElement: () => ({ style: {}, select() {}, remove() {}, setAttribute() {} }), body: { append() {} }, execCommand: (c) => { fell = c; return true; } };
  toasts.length = 0;
  assert.equal(await fx.copyText("x"), true);
  assert.equal(fell, "copy");
  assert.deepEqual(toasts, ["Copied"]);
  const ok = await (async () => { globalThis.document.execCommand = () => false; toasts.length = 0; return fx.copyText("x"); })();
  assert.equal(ok, false);
  assert.match(toasts[0], /^W/);
  assert.deepEqual((await import("../module/scripts/toolkit.mjs")).target("tk-fx-copy"), { fxCopy: true });
});

test("terms text lives in en.json and LICENSE-EFFECTS.md carries the same words; the release zips it", () => {
  const t = ["Free", "Premium", "Credits"].map((k) => get(lang, `DDTVAULT.Toolkit.Fx.Terms.${k}`));
  assert.ok(t.every(Boolean));
  const md = fs.readFileSync(new URL("../LICENSE-EFFECTS.md", import.meta.url), "utf8");
  for (const p of t) assert.ok(md.includes(p), p.slice(0, 30));
  assert.match(fs.readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8"), /LICENSE-EFFECTS\.md/);
});

/* ---- transfer: from the first target to the second ---- */

test("fxOf keeps transfer and transferImpact steps", () => {
  const item = { flags: { "ddt-vault": { fx: { a: { transfer: "bolt.violet", transferImpact: ["burst.violet", "burst.ember"], impact: "burst.ember" } } } } };
  assert.deepEqual(fx.fxOf(item, { id: "a" }), { transfer: "bolt.violet", transferImpact: ["burst.violet", "burst.ember"], impact: "burst.ember" });
  assert.deepEqual([...fx.keysOf([item])].sort(), ["bolt.violet", "burst.ember", "burst.violet"]);
});

test("plan: transfer flies from the first target to the second, then bursts on the second", () => {
  const t1 = { id: "t1" }, t2 = { id: "t2" };
  const known = new Set(["bolt.violet", "burst.violet"]);
  const steps = fx.plan({ transfer: "bolt.violet", transferImpact: "burst.violet" }, { targets: [t1, t2], known, durations: { "bolt.violet": 1000 }, mode: "on" });
  assert.deepEqual(steps, [
    { role: "transfer", db: "bolt.violet", from: t1, to: t2, wait: -250 },
    { role: "transferImpact", db: "burst.violet", at: t2, scale: 0.5, wait: null },
  ]);
  const alone = fx.plan({ transfer: "bolt.violet" }, { targets: [t1, t2], known, durations: {}, mode: "on" });
  assert.deepEqual(alone.map((s) => [s.role, s.wait]), [["transfer", null]]);
});

test("plan: transfer with fewer than two targets is skipped silently; other steps still play", () => {
  const known = new Set(["bolt.violet", "burst.violet", "disk.azure"]);
  const flag = { cast: "disk.azure", transfer: "bolt.violet", transferImpact: "burst.violet" };
  assert.deepEqual(fx.plan(flag, { targets: [{ id: "t1" }], known, durations: {}, mode: "on" }).map((s) => s.role), ["cast"]);
  assert.deepEqual(fx.plan(flag, { targets: [], known, durations: {}, mode: "on" }).map((s) => s.role), ["cast"]);
});

test("plan: transfer steps use the first registered key of a fallback list", () => {
  const steps = fx.plan({ transfer: ["bolt.missing", "bolt.violet"] }, { targets: [{ id: "a" }, { id: "b" }], known: new Set(["bolt.violet"]), durations: {}, mode: "on" });
  assert.equal(steps[0].db, "bolt.violet");
});

test("playFx plays a transfer between the first two targets", async () => {
  const item = { flags: { "ddt-vault": { fx: { a: { transfer: "bolt.violet" } } } } };
  game.user.targets = new Set([{ id: "t1" }, { id: "t2" }]);
  const s = fakeSequencer(new Set(["bolt.violet"]));
  assert.equal(await fx.playFx({ id: "a", item, actor: { getActiveTokens: () => [] } }, { templates: [] }, s.Sequencer), true);
  assert.deepEqual(s.log, ["effect"]);
  assert.deepEqual(s.calls[0].filter((c) => ["atLocation", "stretchTo"].includes(c[0])), [["atLocation", { id: "t1" }], ["stretchTo", { id: "t2" }]]);
  game.user.targets = new Set();
});

test("refreshFx: any GM stores the ready tree (not only the active one); a player never does", async () => {
  const savedGame = { ...game }, savedFetch = globalThis.fetch;
  const writes = [];
  globalThis.fetch = async () => ({ ok: true, json: async () => fixture });
  globalThis.foundry = { ...globalThis.foundry, applications: { apps: { FilePicker: { implementation: { browse: async (_s, dir) => ({ files: (fam(dir.split("/").pop())?.files ?? []).map((f) => `${dir}/${base(f)}`) }) } } } } };
  game.settings = { get: (_m, k) => (k === "folder" ? "ddt-vault/tokens" : k === "live" ? false : k === "fxReady" ? {} : null), set: async (_m, k, v) => { writes.push([k, v]); } };
  game.modules = new Map([["ddt-vault", { flags: {} }]]);
  try {
    game.users = { activeGM: { isSelf: false } }; // another GM is the active one
    game.user = { isGM: true };
    fx.resetFx();
    await fx.refreshFx();
    assert.equal(writes.length, 1, "an assistant GM's download is shared");
    assert.equal(writes[0][0], "fxReady");
    writes.length = 0;
    game.user = { isGM: false };
    await fx.refreshFx();
    assert.equal(writes.length, 0, "a player never writes");
  } finally { Object.assign(game, savedGame); delete game.users; globalThis.fetch = savedFetch; }
});
