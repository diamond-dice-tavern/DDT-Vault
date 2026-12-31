import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.game = { i18n: { localize: (k) => fmt(k), format: fmt } };
const U = await import("../module/scripts/update-check.mjs");
const tested = JSON.parse(fs.readFileSync(new URL("../compat/tested.json", import.meta.url), "utf8"));

const mods = (o) => new Map(Object.entries(o).map(([id, v]) => [id, typeof v === "string" ? { version: v, active: true } : v]));
const ours5 = { core: "14.371", system: { id: "dnd5e", version: "5.3.3" },
  modules: mods({ "midi-qol": "14.0.21", dae: "14.0.23", "lib-wrapper": "1.13.5.1", socketlib: "1.1.4", autoanimations: "8.0.10", sequencer: "4.3.2", "ddb-importer": "7.4.12" }) };
const row = (r, id) => r.rows.find((x) => x.id === id);

test("compat/tested.json and the bundled copy are the same file", () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(new URL("../module/data/tested.json", import.meta.url), "utf8")), tested);
});

test("cmp compares part by part, not as text", () => {
  assert.equal(U.cmp("14.371", "14.371"), 0);
  assert.equal(U.cmp("14.10", "14.9"), 1);
  assert.equal(U.cmp("1.13.5.1", "1.13.5"), 1);
  assert.equal(U.cmp("v1.1.4", "1.1.4"), 0);
  assert.equal(U.cmp("5.3.3", "6.1.2"), -1);
});

test("inRange: a short 'to' covers the whole generation, no 'to' is open ended", () => {
  assert.ok(U.inRange("14.371", { from: "14.0", to: "14" }));
  assert.ok(!U.inRange("15.1", { from: "14.0", to: "14" }));
  assert.ok(U.inRange("2.0", { from: "1.0" }));
  assert.ok(!U.inRange("0.9", { from: "1.0" }));
  assert.ok(!U.inRange(null, { from: "1.0" }));
});

test("meets: simple comparisons and rejects junk", () => {
  assert.ok(U.meets("14.7.5", ">=14.7.0"));
  assert.ok(!U.meets("14.0.21", ">=14.7.0"));
  assert.ok(U.meets("5.3.3", "<6"));
  assert.ok(!U.meets("6.1.2", "<6"));
  assert.ok(!U.meets("1", "nonsense"));
});

test("our own 5.3 table matches its stack and every row is ok", () => {
  const r = U.assess(ours5, tested);
  assert.equal(r.stack.id, "v14-dnd5e5");
  assert.ok(r.rows.length >= 9);
  assert.deepEqual(r.rows.filter((x) => x.state !== "ok"), []);
  assert.equal(r.verdict, "ok");
});

test("a newer module build is flagged newer; an older one older", () => {
  const w = { ...ours5, modules: mods({ "midi-qol": "14.0.22", sequencer: "4.3.0" }) };
  const r = U.assess(w, tested);
  assert.equal(row(r, "midi-qol").state, "newer");
  assert.equal(row(r, "sequencer").state, "older");
  assert.equal(r.verdict, "warn");
});

test("the dnd5e 6 build of Midi on a dnd5e 5.3 world is known bad, with the reason", () => {
  const w = { ...ours5, modules: mods({ "midi-qol": "14.7.5" }) };
  const r = U.assess(w, tested);
  assert.equal(row(r, "midi-qol").state, "bad");
  assert.match(row(r, "midi-qol").why, /latest-v14/);
  assert.equal(r.verdict, "bad");
});

test("the same Midi build is not bad on a dnd5e 6 world; it is untested there", () => {
  const w = { core: "14.371", system: { id: "dnd5e", version: "6.1.2" }, modules: mods({ "midi-qol": "14.7.5" }) };
  const r = U.assess(w, tested);
  assert.equal(r.stack.id, "v14-dnd5e6");
  assert.equal(row(r, "midi-qol").state, "untested");
  assert.equal(row(r, "dnd5e").state, "ok");
});

test("an untested core or system pair matches no stack and says so", () => {
  const r = U.assess({ ...ours5, core: "14.380" }, tested);
  assert.equal(r.stack, null);
  assert.equal(r.verdict, "nostack");
  assert.equal(row(r, "core").state, "newer");
  const sys = U.assess({ ...ours5, system: { id: "pf2e", version: "7.0.0" } }, tested);
  assert.equal(sys.stack, null);
});

test("modules that are not installed or not active are left out", () => {
  const w = { ...ours5, modules: mods({ "midi-qol": { version: "14.0.21", active: false }, dae: "14.0.23" }) };
  const r = U.assess(w, tested);
  assert.equal(row(r, "midi-qol"), undefined);
  assert.equal(row(r, "sapling"), undefined);
  assert.ok(row(r, "dae"));
});

test("a broken or empty tested file does not throw", () => {
  assert.equal(U.assess(ours5, null).verdict, "nostack");
  assert.equal(U.assess(ours5, {}).stack, null);
});

test("noticeKey: null when all ok, else a key that changes with the problem", () => {
  assert.equal(U.noticeKey(U.assess(ours5, tested)), null);
  const a = U.noticeKey(U.assess({ ...ours5, core: "14.380" }, tested));
  const b = U.noticeKey(U.assess({ ...ours5, core: "14.381" }, tested));
  assert.ok(a && b && a !== b);
  assert.equal(a, U.noticeKey(U.assess({ ...ours5, core: "14.380" }, tested)));
});

test("card html: escapes names, has labelled table, checklist, links open safely, no buttons", () => {
  const w = { ...ours5, modules: mods({ "midi-qol": "14.7.5" }) };
  const evil = structuredClone(tested);
  evil.stacks[0].label = "<b>x</b>";
  evil.knownBad[0].why = "<script>1</script>";
  const html = U.updateCheckHtml(U.assess(w, evil));
  assert.doesNotMatch(html, /<b>x|<script>/);
  assert.match(html, /aria-labelledby="ddt-tk-updates"/);
  assert.match(html, /<caption/);
  assert.match(html, /scope="col"/);
  assert.match(html, /target="_blank" rel="noopener"/);
  assert.doesNotMatch(html, /<button/);
  assert.equal([...html.matchAll(/<li class="ddt-vault-upd-step"/g)].length, U.CHECKLIST.length);
  assert.match(html, /&lt;b&gt;x/);
});

test("every update-check string exists in en.json", () => {
  const html = U.updateCheckHtml(U.assess(ours5, tested));
  assert.doesNotMatch(html, /DDTVAULT\./);
  for (const k of U.CHECKLIST) assert.ok(get(lang, `DDTVAULT.${k}`), k);
  for (const k of ["Settings.UpdateNotice", "Settings.UpdateNoticeHint", "Toolkit.Updates.Notice"]) assert.ok(get(lang, `DDTVAULT.${k}`), k);
});

test("toolkitTab shows the update card to the GM only", async () => {
  globalThis.Hooks = { on() {}, once() {} };
  globalThis.foundry = { utils: { getRoute: (p) => p }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
  const tk = await import("../module/scripts/toolkit.mjs");
  const res = U.assess(ours5, tested);
  assert.match(tk.toolkitTab({ gm: true, patron: {}, updates: res }), /id="ddt-tk-updates"/);
  assert.doesNotMatch(tk.toolkitTab({ gm: false, patron: {}, updates: res }), /ddt-tk-updates/);
});

test("maybeNotice: off by default does nothing; on notifies once per problem; players never", async () => {
  globalThis.foundry = { utils: { getRoute: (p) => p } };
  globalThis.fetch = async () => ({ json: async () => tested });
  const store = { updateNotice: false, updateNoticeSeen: "" };
  const said = [];
  const mk = (isGM, core) => ({ user: { isGM }, release: { version: core }, system: { id: "dnd5e", version: "5.3.3" }, modules: new Map(),
    settings: { get: (_m, k) => store[k], set: async (_m, k, v) => { store[k] = v; } } });
  const ui_ = { notifications: { info: (m) => said.push(m) } };
  await U.maybeNotice(mk(true, "14.380"), ui_);
  assert.equal(said.length, 0, "off by default");
  store.updateNotice = true;
  await U.maybeNotice(mk(false, "14.380"), ui_);
  assert.equal(said.length, 0, "players never");
  await U.maybeNotice(mk(true, "14.371"), ui_);
  assert.equal(said.length, 0, "tested world: silent");
  await U.maybeNotice(mk(true, "14.380"), ui_);
  await U.maybeNotice(mk(true, "14.380"), ui_);
  assert.equal(said.length, 1, "once per problem");
  await U.maybeNotice(mk(true, "14.381"), ui_);
  assert.equal(said.length, 2);
});

test("maybeNotice: a missing tested file announces nothing", async () => {
  globalThis.foundry = { utils: { getRoute: (p) => p } };
  globalThis.fetch = async () => { throw new Error("404"); };
  const fresh = await import("../module/scripts/update-check.mjs?missing");
  const said = [];
  const g = { user: { isGM: true }, release: { version: "14.380" }, system: { id: "dnd5e", version: "5.3.3" }, modules: new Map(),
    settings: { get: (_m, k) => (k === "updateNotice" ? true : ""), set: async () => {} } };
  await fresh.maybeNotice(g, { notifications: { info: (m) => said.push(m) } });
  assert.equal(said.length, 0);
});
