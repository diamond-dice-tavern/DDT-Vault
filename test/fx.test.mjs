import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] = f), once: (n, f) => (hooks[`once:${n}`] = f) };
let mode = "on";
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` } };
globalThis.game = { user: { isGM: true, targets: new Set() }, i18n: { localize: (k) => fmt(k), format: fmt }, modules: new Map(),
  settings: { get: (_m, k) => (k === "fx" ? mode : k === "folder" ? "ddt-vault/tokens" : null) } };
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

// A fake Sequencer: every call on a section returns the section; the sections made are logged.
function fakeSequencer(keys) {
  const log = [];
  const section = (kind) => { log.push(kind); const p = new Proxy({}, { get: (_, n) => (n === "then" ? undefined : () => p) }); return p; };
  const seqObj = { effect: () => section("effect"), sound: () => section("sound"), play: async () => { seqObj.played = true; } };
  return { log, seqObj, Sequencer: { Sequence: function Sequence() { return seqObj; }, Database: { entryExists: (k) => keys.has(k.replace("ddt-vault.", "")) } } };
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

test("aaConflict: our flag plus Automated Animations still on for the item", () => {
  const item = (aa) => ({ flags: { "ddt-vault": { fx: { a1: flag } }, ...(aa === undefined ? {} : { autoanimations: { isEnabled: aa } }) } });
  game.modules = new Map([["autoanimations", { active: true }]]);
  assert.equal(fx.aaConflict(item(undefined)), true);
  assert.equal(fx.aaConflict(item(true)), true);
  assert.equal(fx.aaConflict(item(false)), false);
  game.modules = new Map();
  assert.equal(fx.aaConflict(item(undefined)), false, "AA is not installed");
});

test("downloadFamily: skips files already in the folder, fetches the rest (free from the host, premium with the pass), uploads each", async () => {
  const f = fam("bolt-ember");
  const sent = [];
  const ops = { have: async () => new Set([base(f.files[0])]), folder: async () => {}, free: async (url) => new Blob([url]), premium: async () => assert.fail("free family"), upload: async (name, blob, dir) => { sent.push([name, dir, blob.size > 0]); } };
  const n = await fx.downloadFamily(f, "ddt-vault/fx", ops);
  assert.equal(n, 2);
  assert.deepEqual(sent.map((s) => s[0]), [base(f.files[1]), base(f.files[2])]);
  assert.equal(sent[0][1], "ddt-vault/fx/bolt-ember");
  const p = fam("burst-silver"), keys = [];
  const n2 = await fx.downloadFamily(p, "x", { have: async () => new Set(), folder: async () => {}, free: async () => assert.fail("premium"), premium: async (c, kind) => { keys.push(c.files[kind]); return new Blob(["a"]); }, upload: async () => {} });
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

test("the real manifest (120 families, all free) validates", { skip: !fs.existsSync("C:/Development/DiamondDiceTavern/homebrew/vfx/fx.json") && "manifest not on this machine" }, () => {
  const real = JSON.parse(fs.readFileSync("C:/Development/DiamondDiceTavern/homebrew/vfx/fx.json", "utf8"));
  const ok = fx.usable(real);
  assert.equal(ok.length, real.families.length);
  assert.equal(ok.length, 120);
  assert.ok(ok.every((c) => c.tier === 0));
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
