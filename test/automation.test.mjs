import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const preset = JSON.parse(fs.readFileSync(new URL("../module/data/automation-preset.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt } };
const A = await import("../module/scripts/automation.mjs");

const mods = (o) => new Map(Object.entries(o).map(([id, [version, active]]) => [id, { id, version, active }]));
/** A fake settings store: values by "module.key", scopes by default world. */
function store(values, scopes = {}) {
  const w = [];
  return { w, values,
    scope: (m, k) => (`${m}.${k}` in values ? scopes[`${m}.${k}`] ?? "world" : undefined),
    read: (m, k) => values[`${m}.${k}`],
    write: async (m, k, v) => { w.push([`${m}.${k}`, structuredClone(v)]); values[`${m}.${k}`] = structuredClone(v); } };
}
const allOn = mods({ "midi-qol": ["14.0.21", true], dae: ["14.0.23", true], autoanimations: ["8.0.10", true] });
const midi = (o = {}) => ({ autoRollAttack: true, autoRollDamage: "onHit", autoCheckHit: "all", autoCheckSaves: "all", autoApplyDamage: "yesCard", autoItemEffects: "applyRemove", autoTarget: "wallsBlockIgnoreDefeated", rangeTarget: "alwaysIgnoreDefeated", rollNPCSaves: "auto", mergeCardCondensed: true, v3DamageApplication: true, other: 7, ...o });
const good = () => ({ "midi-qol.ConfigSettings": midi(), "dae.DependentConditions": true, "dae.disableEffects": false, "autoanimations.disableAutoRec": false, "autoanimations.disableAEAnimations": false });

test("preset: 10 to 25 settings, each with a why; modules have urls; no secrets or tokens", () => {
  assert.ok(preset.settings.length >= 10 && preset.settings.length <= 25);
  for (const s of preset.settings) { assert.ok(s.why && s.label && s.module && s.key && "value" in s, s.id); }
  assert.equal(new Set(preset.settings.map((s) => s.id)).size, preset.settings.length);
  for (const m of preset.modules) assert.match(m.url, /^https:\/\/foundryvtt\.com\/packages\//);
  assert.doesNotMatch(JSON.stringify(preset), /token|secret|password|api[_-]?key/i);
  assert.equal(preset.modules.find((m) => m.id === "times-up").role, "avoid");
});

test("atLeast handles a leading v and unequal lengths", () => {
  assert.ok(A.atLeast("v1.1.4", "1.1.0"));
  assert.ok(A.atLeast("1.13.5.1", "1.13.0"));
  assert.ok(!A.atLeast("14.0.19", "14.0.20"));
});

test("compareModules: ok, old, inactive, missing, and avoid", () => {
  const rows = A.compareModules(preset, mods({ "midi-qol": ["14.0.10", true], dae: ["14.0.23", false], "times-up": ["13.1.9", true], "jb2a_patreon": ["0.7.7", true] }));
  const st = (id) => rows.find((r) => [r.id].flat().includes(id)).state;
  assert.equal(st("midi-qol"), "old");
  assert.equal(st("dae"), "inactive");
  assert.equal(st("socketlib"), "missing");
  assert.equal(st("times-up"), "avoid");
  assert.equal(st("jb2a_patreon"), "ok");
  assert.equal(A.compareModules(preset, mods({})).find((r) => r.id === "times-up").state, "ok", "avoid module absent is fine");
});

test("compareSettings: a matching world matches; a changed value and a Midi sub-key differ", () => {
  const io = store(good());
  assert.ok(A.compareSettings(preset, allOn, io).every((r) => r.state === "match"));
  const v = good(); v["midi-qol.ConfigSettings"] = midi({ autoRollDamage: "none" }); v["dae.disableEffects"] = true;
  const rows = A.compareSettings(preset, allOn, store(v));
  assert.deepEqual(rows.filter((r) => r.state === "differs").map((r) => r.id).sort(), ["dae.disableEffects", "midi.autoRollDamage"]);
  assert.equal(rows.find((r) => r.id === "midi.autoRollDamage").current, "none");
});

test("compareSettings: inactive modules, unregistered keys and client settings are never treated as changes", () => {
  const rows = A.compareSettings(preset, mods({ "midi-qol": ["14.0.21", true], autoanimations: ["8.0.10", false] }), store({ "midi-qol.ConfigSettings": midi({ mergeCardCondensed: false }), "midi-qol.x": 1 }, {}));
  assert.equal(rows.find((r) => r.id === "aa.disableAutoRec").state, "off");
  assert.equal(rows.find((r) => r.id === "dae.DependentConditions").state, "off");
  const client = A.compareSettings(preset, allOn, store(good(), { "dae.disableEffects": "client" }));
  assert.equal(client.find((r) => r.id === "dae.disableEffects").state, "client");
  const none = A.compareSettings(preset, allOn, store({}));
  assert.ok(none.every((r) => r.state === "unavailable"));
});

test("buildApplyList lists only differing rows and says why others are skipped", () => {
  const v = good(); v["midi-qol.ConfigSettings"] = midi({ mergeCardCondensed: false }); v["dae.disableEffects"] = true;
  const rows = A.compareSettings(preset, mods({ "midi-qol": ["14.0.21", true], dae: ["14.0.23", true] }), store(v, { "dae.disableEffects": "client" }));
  const { changes, skipped } = A.buildApplyList(rows);
  assert.deepEqual(changes.map((c) => [c.id, c.from, c.to]), [["midi.mergeCardCondensed", false, true]]);
  assert.ok(skipped.some((s) => s.id === "aa.disableAutoRec" && s.reason === "off"));
  assert.ok(skipped.some((s) => s.id === "dae.disableEffects" && s.reason === "client"));
});

test("applyChanges writes a Midi object once, keeps its other values, and records the old values", async () => {
  const v = good(); v["midi-qol.ConfigSettings"] = midi({ mergeCardCondensed: false, autoRollDamage: "none" });
  const io = store(v);
  const { changes } = A.buildApplyList(A.compareSettings(preset, allOn, io));
  const res = await A.applyChanges(changes, io);
  assert.equal(io.w.length, 1, "one write for the whole object");
  assert.equal(io.values["midi-qol.ConfigSettings"].other, 7, "untouched values kept");
  assert.equal(io.values["midi-qol.ConfigSettings"].mergeCardCondensed, true);
  assert.deepEqual(res.applied.map((a) => [a.id, a.from, a.to]).sort(), [["midi.autoRollDamage", "none", "onHit"], ["midi.mergeCardCondensed", false, true]]);
  assert.deepEqual(res.failed, []);
});

test("applyChanges refuses a setting that is not world scope and reports a failed write", async () => {
  const io = store({ "dae.disableEffects": true }, { "dae.disableEffects": "client" });
  const r1 = await A.applyChanges([{ id: "dae.disableEffects", module: "dae", key: "disableEffects", label: "x", from: true, to: false }], io);
  assert.equal(r1.failed.length, 1); assert.equal(io.w.length, 0);
  const bad = { ...store({ "dae.disableEffects": true }), write: async () => { throw new Error("denied"); } };
  const r2 = await A.applyChanges([{ id: "dae.disableEffects", module: "dae", key: "disableEffects", label: "x", from: true, to: false }], bad);
  assert.equal(r2.failed[0].error, "denied"); assert.equal(r2.applied.length, 0);
});

test("only the preset's named keys are ever read", () => {
  const seen = new Set();
  const io = { scope: (m, k) => (seen.add(`${m}.${k}`), "world"), read: (m, k) => (seen.add(`${m}.${k}`), {}) };
  A.compareSettings(preset, allOn, io);
  const named = new Set(preset.settings.map((s) => `${s.module}.${s.key}`));
  for (const k of seen) assert.ok(named.has(k), k);
});

test("undo restores the old values, and leaves a value the GM edited since", async () => {
  const v = good(); v["midi-qol.ConfigSettings"] = midi({ mergeCardCondensed: false, autoRollDamage: "none" }); v["dae.disableEffects"] = true;
  const io = store(v);
  const { changes } = A.buildApplyList(A.compareSettings(preset, allOn, io));
  const saved = await A.applyChanges(changes, io);
  io.values["midi-qol.ConfigSettings"].autoRollDamage = "always";
  const { restore, skipped } = A.buildUndoList(saved, io);
  assert.deepEqual(skipped.map((s) => s.id), ["midi.autoRollDamage"]);
  await A.undoChanges(restore, io);
  assert.equal(io.values["dae.disableEffects"], true);
  assert.equal(io.values["midi-qol.ConfigSettings"].mergeCardCondensed, false);
  assert.equal(io.values["midi-qol.ConfigSettings"].autoRollDamage, "always");
  assert.deepEqual(A.buildUndoList({}, io), { restore: [], skipped: [] });
});

test("buildBackup holds only named values and skips off or unavailable rows", () => {
  const rows = A.compareSettings(preset, mods({ "midi-qol": ["14.0.21", true] }), store({ "midi-qol.ConfigSettings": midi() }));
  const b = A.buildBackup(rows, { createdAt: "x" });
  assert.equal(b.values.length, 10);
  assert.ok(b.values.every((x) => x.module === "midi-qol"));
  assert.doesNotMatch(JSON.stringify(b), /"other"/);
});

test("window html: accessible tables, new-tab links, apply disabled when nothing differs, undo only when saved", () => {
  const io = store(good());
  const html = A.automationHtml(preset, A.compareModules(preset, allOn), A.compareSettings(preset, allOn, io), false);
  assert.match(html, /<th scope="col">/);
  assert.match(html, /target="_blank" rel="noopener"/);
  assert.match(html, /data-action="apply" disabled/);
  assert.match(html, /data-action="undo" disabled/);
  const v = good(); v["dae.disableEffects"] = true;
  const html2 = A.automationHtml(preset, [], A.compareSettings(preset, allOn, store(v)), true);
  assert.doesNotMatch(html2, /data-action="apply" disabled/);
  assert.doesNotMatch(html2, /data-action="undo" disabled/);
});

test("every automation string exists in en.json", () => {
  const html = A.automationHtml(preset, A.compareModules(preset, mods({})), A.compareSettings(preset, allOn, store({})), true);
  assert.doesNotMatch(html, /Automation\./, "no raw key shown");
  for (const k of ["Title", "Lead", "Export", "Undo", "Reload", "ConfirmTitle", "NothingToApply"]) assert.ok(lang.DDTVAULT.Automation[k], k);
  for (const s of Object.keys(A.CHIP)) assert.ok(lang.DDTVAULT.Automation.State[s], s);
  for (const r of ["required", "recommended", "avoid"]) assert.ok(lang.DDTVAULT.Automation.Role[r], r);
});

test("preset: only keys Midi 14.0.21 reads (mergeCardCondensed, not mergeCard), no removed v3DamageApplication, honest why text", () => {
  const paths = preset.settings.map((s) => s.path);
  assert.ok(!paths.includes("v3DamageApplication"), "v3DamageApplication was removed from Midi");
  assert.ok(!paths.includes("mergeCard"), "mergeCard is not read by Midi 14.0.21");
  assert.ok(paths.includes("mergeCardCondensed"));
  const by = (id) => preset.settings.find((s) => s.id === id);
  assert.match(by("midi.rangeTarget").why, /within .*range/i);
  assert.match(by("midi.rangeTarget").why, /walls/i);
  assert.match(by("midi.autoRollAttack").why, /player/i);
  assert.match(by("midi.autoRollDamage").why, /player/i);
  assert.match(by("dae.DependentConditions").why, /incapacitated/i);
});

test("backup: a second apply keeps the FIRST old value per id, and an apply that changed nothing writes nothing", () => {
  const first = { at: "t1", applied: [{ id: "a", from: 1, to: 2 }, { id: "b", from: "x", to: "y" }] };
  const second = [{ id: "a", from: 2, to: 3 }, { id: "c", from: 0, to: 1 }];
  const m = A.mergeBackup(first, second, "t2");
  assert.equal(m.at, "t2");
  assert.deepEqual(m.applied.map((e) => [e.id, e.from, e.to]), [["a", 1, 3], ["b", "x", "y"], ["c", 0, 1]]);
  assert.equal(A.mergeBackup(first, [], "t2"), null, "nothing applied: leave the saved list as it was");
  assert.equal(A.mergeBackup({}, [], "t"), null);
  assert.deepEqual(A.mergeBackup(undefined, [{ id: "z", from: 1, to: 2 }], "t").applied.length, 1);
});

test("undo: only entries that restored successfully leave the saved list (all fail keeps everything, partial keeps the failures)", async () => {
  const saved = { at: "t", applied: [{ id: "a", from: 1, to: 2 }, { id: "b", from: 3, to: 4 }] };
  assert.deepEqual(A.afterUndo(saved, { applied: [], failed: [{ id: "a" }, { id: "b" }] }), saved);
  assert.deepEqual(A.afterUndo(saved, { applied: [{ id: "a" }], failed: [{ id: "b" }] }).applied.map((e) => e.id), ["b"]);
  assert.deepEqual(A.afterUndo(saved, { applied: [{ id: "a" }, { id: "b" }], failed: [] }), {});
});

test("window: apply and undo both leave a report line in the window that asks for a reload", () => {
  const src = fs.readFileSync(new URL("../module/scripts/automation.mjs", import.meta.url), "utf8");
  const body = (name) => src.slice(src.indexOf(`static async #${name}()`), src.indexOf("\n  }\n", src.indexOf(`static async #${name}()`)));
  for (const name of ["apply", "undo"]) assert.match(body(name), /this\.#say\(`\$\{report\} \$\{L\("Automation\.Reload"\)\}`\)/, name);
});
