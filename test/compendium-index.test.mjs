import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const ix = await import("../module/scripts/compendium-index.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const item = (name, gp, extra = {}) => ({ _id: name.replace(/\W/g, "").slice(0, 8), name, type: "loot", img: "x.webp", system: { price: { value: gp, denomination: "gp" }, weight: { value: 1 }, rarity: extra.rarity ?? "" } });
const npc = (name, cr, type = "beast") => ({ _id: name.replace(/\W/g, "").slice(0, 8), name, type: "npc", img: "y.webp", system: { details: { cr, type: { value: type } } } });
const mkPack = (collection, documentName, rows, { version = "1", fail = false, onIndex } = {}) => ({ collection, title: collection, documentName, metadata: { packageVersion: version }, calls: [], async getIndex(o) { this.calls.push(o.fields); await onIndex?.(this); if (fail) throw new Error("x"); return rows; } });
const world = () => [mkPack("dnd5e.items", "Item", [item("Torch", 1)]), mkPack("world.mine", "Item", [item("Moonblade", 5000)]), mkPack("dnd5e.actors24", "Actor", [npc("Wolf", 0.25), { ...npc("Bob", 1), type: "character" }]), mkPack("world.beasts", "Actor", [npc("Ogre Boss", 2, "giant")])];
const make = (packs, extra = {}) => {
  const clock = { t: 1_000_000 }, slept = [];
  const api = ix.createIndex({ packs: () => packs, world: () => "w", store: ix.memoryStore(), now: () => clock.t, sleep: async (ms) => { slept.push(ms); }, enabled: () => extra.on !== false, ...extra.deps });
  return { api, clock, slept };
};

test("rows keep uuid, price, rarity and creature details; actors only when NPCs; SRD vs mine", async () => {
  const p = world(), { api } = make(p);
  await api.ensure();
  const rows = api.snapshot().rows;
  const torch = rows.find((r) => r.name === "Torch"), wolf = rows.find((r) => r.name === "Wolf"), ogre = rows.find((r) => r.name === "Ogre Boss");
  assert.equal(torch.uuid, "Compendium.dnd5e.items.Item.Torch");
  assert.equal(torch.price, 1);
  assert.equal(torch.src, "srd");
  assert.equal(wolf.uuid, "Compendium.dnd5e.actors24.Actor.Wolf");
  assert.deepEqual([wolf.cr, wolf.ctype, wolf.kind], [0.25, "beast", "Actor"]);
  assert.equal(ogre.src, "mine");
  assert.ok(!rows.some((r) => r.name === "Bob"), "a player character is not a creature row");
  assert.deepEqual(p[0].calls[0], ix.FIELDS, "only the fields we use are asked for");
});

test("SRD packs are read first, and the build pauses between packs (throttled)", async () => {
  const order = [], p = world().map((x) => { const o = x.getIndex.bind(x); x.getIndex = (a) => { order.push(x.collection); return o(a); }; return x; });
  const { api, slept } = make(p);
  await api.ensure();
  assert.equal(order.slice(0, 2).every(ix.isSrdPack), true);
  assert.equal(slept.length, 3, "a pause between each of the four packs");
  assert.ok(slept.every((ms) => ms === ix.THROTTLE_MS));
});

test("a fresh index (under 24 hours, same packs) is reused; older, changed packs or a partial one are rebuilt", async () => {
  const p = world(), { api, clock } = make(p);
  await api.ensure();
  const reads = () => p[0].calls.length;
  assert.equal(reads(), 1);
  await api.ensure();
  assert.equal(reads(), 1, "younger than a day: no new reading");
  clock.t += 23 * 3600e3;
  await api.ensure();
  assert.equal(reads(), 1);
  clock.t += 2 * 3600e3;
  await api.ensure();
  assert.equal(reads(), 2, "older than a day: rebuilt");
  p.push(mkPack("world.new", "Item", [item("Rope", 1)]));
  await api.ensure();
  assert.equal(reads(), 3, "a new pack is a changed set");
  p[1].metadata.packageVersion = "2";
  await api.ensure();
  assert.equal(reads(), 4, "a new pack version is a changed set");
});

test("the stored copy survives a restart: a new manager on the same store reads nothing", async () => {
  const p = world(), store = ix.memoryStore(), a = ix.createIndex({ packs: () => p, world: () => "w", store, sleep: async () => {} });
  await a.ensure();
  const b = ix.createIndex({ packs: () => p, world: () => "w", store, sleep: async () => {} });
  await b.ensure();
  assert.equal(p[0].calls.length, 1);
  assert.equal(b.snapshot().rows.length, a.snapshot().rows.length);
  const other = ix.createIndex({ packs: () => p, world: () => "other", store, sleep: async () => {} });
  await other.ensure();
  assert.equal(p[0].calls.length, 2, "another world has its own index");
});

test("Resync rebuilds even when fresh", async () => {
  const p = world(), { api } = make(p);
  await api.ensure();
  await api.resync();
  assert.equal(p[0].calls.length, 2);
});

test("Stop keeps what was read so far and marks it partial; only Resync rebuilds it", async () => {
  const p = world();
  const second = p.find((x) => x.collection === "dnd5e.actors24");
  const { api } = make(p);
  second.getIndex = async function () { this.calls.push(1); api.stop(); return [npc("Wolf", 0.25)]; };
  const seen = [];
  api.onChange((s) => seen.push(s.syncing));
  await api.ensure();
  const s = api.status();
  assert.equal(s.syncing, false);
  assert.equal(s.partial, true);
  assert.ok(s.count >= 1 && s.count < 4, "some rows kept");
  assert.ok(seen.includes(true) && seen.at(-1) === false);
  assert.ok(ix.syncBarHtml(s).includes("data-ix-act=\"resync\""));
  second.getIndex = async () => [npc("Wolf", 0.25)];
  await api.ensure();
  assert.equal(api.status().partial, true, "a stopped sync is not restarted by a later ensure");
  await api.resync();
  assert.equal(api.status().partial, false, "Resync rebuilds it");
});

test("after Stop the redraw's rowsFor does not restart a sync, and a stopped sync never replaces a stored full index with partial rows", async () => {
  const p = world(), store = ix.memoryStore();
  const mk = () => ix.createIndex({ packs: () => p, world: () => "w", store, now: () => 1_000_000, sleep: async () => {}, enabled: () => true });
  const full = mk();
  await full.ensure();
  const all = full.status().count;
  assert.equal(full.status().partial, false);
  const again = mk(), second = p.find((x) => x.collection === "dnd5e.actors24");
  const calls = () => p.reduce((n, x) => n + x.calls.length, 0);
  second.getIndex = async function () { this.calls.push(1); again.stop(); return [npc("Wolf", 0.25)]; };
  await again.resync();
  assert.equal(again.status().stopped, true);
  assert.equal(again.status().count, all, "the old full rows are kept");
  assert.equal(again.status().partial, false, "and not marked partial");
  assert.equal((await store.get("index:w")).rows.length, all, "the stored copy is the full one");
  const before = calls();
  await again.rowsFor({ kind: "Item", mine: true });
  await again.rowsFor({ kind: "Actor", mine: true });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(calls(), before, "no new sync after Stop");
  assert.equal(again.status().syncing, false);
  second.getIndex = async function () { this.calls.push(1); return [npc("Wolf", 0.25)]; };
  await again.resync();
  assert.equal(again.status().stopped, false, "Resync clears the stop");
  assert.ok(calls() > before);
});

test("a pack that fails to read is skipped, not fatal", async () => {
  const p = world();
  p[1] = mkPack("world.mine", "Item", [], { fail: true });
  const { api } = make(p);
  await api.ensure();
  assert.ok(api.snapshot().rows.some((r) => r.name === "Torch"));
});

test("setting off: nothing is indexed or stored, and Include my compendiums is refused", async () => {
  const p = world(), { api } = make(p, { on: false });
  await api.ensure();
  assert.equal(p.find((x) => x.collection === "world.mine").calls.length, 0, "no background reading");
  const rows = await api.rowsFor({ kind: "Item", mine: true });
  assert.deepEqual(rows.map((r) => r.name), ["Torch"], "SRD only, even when mine is asked for");
  assert.equal(p.find((x) => x.collection === "world.mine").calls.length, 0);
  const html = ix.includeMineHtml({ checked: true, enabled: false, attr: 'data-it="mine"', label: "Include my compendiums" });
  assert.match(html, /disabled/);
  assert.doesNotMatch(html, /checked/);
  assert.match(html, /Index my compendiums/);
  assert.match(ix.syncBarHtml(api.status()), /switched off/);
  assert.doesNotMatch(ix.includeMineHtml({ checked: true, enabled: true, attr: 'data-it="mine"', label: "x" }), /disabled/);
});

test("rowsFor filters by kind and source, and starts a first sync when there is nothing yet", async () => {
  const p = world(), { api } = make(p);
  assert.deepEqual((await api.rowsFor({ kind: "Actor" })).map((r) => r.name), ["Wolf"]);
  assert.deepEqual((await api.rowsFor({ kind: "Actor", mine: true })).map((r) => r.name).sort(), ["Ogre Boss", "Wolf"]);
  assert.deepEqual((await api.rowsFor({ kind: "Item" })).map((r) => r.name), ["Torch"]);
});

test("age words and the sync bar: age, Resync link, progress with Stop; no emoji", () => {
  const n = 10_000_000;
  assert.equal(ix.ageLabel(n - 20_000, n), "just now");
  assert.equal(ix.ageLabel(n - 12 * 60_000, n), "12 min ago");
  assert.equal(ix.ageLabel(n - 3 * 3600e3, n), "3 h ago");
  assert.equal(ix.ageLabel(n - 3 * 86400e3, n), "3 d ago");
  const idle = ix.syncBarHtml({ enabled: true, syncing: false, at: n - 3 * 3600e3, partial: false, count: 10 }, n);
  assert.match(idle, /Indexed 3 h ago/);
  assert.match(idle, /data-ix-act="resync"/);
  assert.match(idle, /Resync my compendiums/);
  const busy = ix.syncBarHtml({ enabled: true, syncing: true, done: 2, total: 9 }, n);
  assert.match(busy, /2 of 9/);
  assert.match(busy, /data-ix-act="stop"/);
  assert.doesNotMatch(busy, /resync/);
  for (const h of [idle, busy, ix.infoButtonHtml("Compendium.a.Item.b", "Torch")]) assert.ok(!EMOJI.test(h));
});

test("the info icon opens the sheet of the uuid", async () => {
  const opened = [];
  const doc = { sheet: { render: (o) => opened.push(o) } };
  assert.equal(await ix.openInfo("Compendium.a.Item.b", { fromUuid: async (u) => (u === "Compendium.a.Item.b" ? doc : null) }), true);
  assert.equal(opened[0].force, true);
  assert.equal(await ix.openInfo("Compendium.gone", { fromUuid: async () => null }), false);
  assert.match(ix.infoButtonHtml("Compendium.a.Item.b", "Torch"), /data-ix-info="Compendium.a.Item.b"/);
});

test("the Index my compendiums setting has an onChange: on restarts indexing and redraws, off stops it and redraws", async () => {
  const src = fs.readFileSync(new URL("../module/scripts/compendium-index.mjs", import.meta.url), "utf8");
  assert.match(src, /register\(ID, SETTING, \{[^\n]*onChange:/, "registered with onChange");
  const calls = [], index = { ensure: async () => { calls.push("ensure"); }, stop: () => calls.push("stop"), resume: () => calls.push("resume") };
  ix.applyIndexSetting(true, { index, rerender: () => calls.push("render") });
  ix.applyIndexSetting(false, { index, rerender: () => calls.push("render") });
  assert.deepEqual(calls, ["resume", "ensure", "render", "stop", "render"]);
});

test("sync progress updates only the sync status line, and a full redraw never happens while a field has focus", () => {
  const bars = [{ outerHTML: "old" }, { outerHTML: "old" }];
  const root = { querySelectorAll: (q) => (q === ".ddt-ix-sync" ? bars : []), contains: (n) => n === field || n === plain };
  const s = { enabled: true, syncing: true, stopped: false, partial: false, at: 0, count: 0, done: 2, total: 5 };
  assert.equal(ix.refreshSyncBars(root, s, 0), 2);
  assert.ok(bars.every((b) => /Reading|2/.test(b.outerHTML) && b.outerHTML.includes('data-ix="syncing"')));
  const field = { matches: (q) => /input|textarea/.test(q) }, plain = { matches: () => false };
  assert.equal(ix.typingIn(root, { activeElement: field }), true, "a text field has focus");
  assert.equal(ix.typingIn(root, { activeElement: plain }), false);
  assert.equal(ix.typingIn(root, { activeElement: { matches: () => true } }), false, "focus outside the window does not count");
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /refreshSyncBars\(/);
  assert.doesNotMatch(src, /compIndex\.onChange\(\(\) => \{ if \(this\.rendered && !this\.#ixTimer\) this\.#ixTimer = setTimeout\(\(\) => \{ this\.#ixTimer = null; if \(this\.rendered\) this\.render\(\)/, "no blind redraw twice a second");
});

test("sync progress updates the text in place: the bar, its live region and a focused button are kept", () => {
  const mk = (mode) => { const text = { textContent: "old" }, el = { dataset: { ix: mode }, querySelector: (q) => (q === ".ddt-ix-text" ? text : null), text, outerHTML: "keep", contains: () => true }; return el; };
  const a = mk("syncing"), b = mk("idle");
  const root = { querySelectorAll: () => [a, b], querySelector: () => null };
  const s = { enabled: true, syncing: true, stopped: false, partial: false, at: 0, count: 0, done: 3, total: 5 };
  ix.refreshSyncBars(root, s, 0);
  assert.equal(a.outerHTML, "keep", "same mode: not replaced");
  assert.match(a.text.textContent, /3/);
  assert.notEqual(b.outerHTML, "keep", "mode changed: replaced");
  let focused = null;
  const btn = { focus: () => { focused = "resync"; } };
  const c = { ...mk("syncing"), contains: () => true }, root2 = { querySelectorAll: () => [c], querySelector: (q) => (q === '.ddt-ix-sync [data-ix-act="resync"]' ? btn : null) };
  c.querySelector = (q) => (q === ".ddt-ix-text" ? c.text : null);
  ix.refreshSyncBars(root2, { ...s, syncing: false, at: 5 }, 10, { activeElement: { dataset: { ixAct: "resync" } } });
  assert.equal(focused, "resync", "focus restored after a swap");
  assert.match(ix.syncBarHtml(s, 0), /class="ddt-ix-text"/);
});

test("the Vault window forgets the sync flags on close and redraws on blur, not on the next click", () => {
  const src = fs.readFileSync(new URL("../module/scripts/vault.mjs", import.meta.url), "utf8");
  assert.match(src, /_onClose[\s\S]*this\.#ixSyncing = false; this\.#ixEnded = false/);
  assert.match(src, /addEventListener\("focusout"/);
});
