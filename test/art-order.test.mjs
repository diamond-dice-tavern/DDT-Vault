import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);

// Stand-ins for the Foundry side: a core setting store, a confirm that answers as told, notifications and reload.
const store = new Map();
let answer = false, confirms = [], reloads = 0, notes = [];
let pkgs = [];
globalThis.game = {
  user: { isGM: true },
  system: { id: "dnd5e" },
  i18n: { localize: (k) => fmt(k), format: fmt },
  settings: { get: (ns, k) => structuredClone(store.get(`${ns}.${k}`) ?? {}), set: async (ns, k, v) => { store.set(`${ns}.${k}`, structuredClone(v)); return v; } },
  compendiumArt: { getPackages: () => pkgs },
};
globalThis.ui = { notifications: { info: (m) => notes.push(m), warn: (m) => notes.push(m) } };
globalThis.foundry = { applications: { api: { DialogV2: { confirm: async (o) => { confirms.push(o); return answer; } } }, settings: { SettingsConfig: { reloadConfirm: async () => { reloads++; } } } } };

const art = await import("../module/scripts/art-order.mjs");

// Core's default order: the system first, modules after (priorities as getPackages fills them in).
const defaults = () => [
  { packageId: "dnd5e", title: "D&D Fifth Edition", priority: 200000, portraits: true, tokens: true, items: true },
  { packageId: "other-art", title: "Other Art", priority: 300000, portraits: true, tokens: false, items: true },
  { packageId: "ddt-vault", title: "Diamond Dice Tavern Vault", priority: 400000, portraits: true, tokens: true, items: true },
];
const reset = () => { store.clear(); confirms = []; reloads = 0; notes = []; answer = false; pkgs = defaults(); };

test("artStatus: behind by default, first when above dnd5e or dnd5e has no mapping, missing when ours is not registered", () => {
  assert.deepEqual(art.artStatus(defaults()), { state: "behind", off: false });
  const [d, o, v] = defaults();
  assert.equal(art.artStatus([v, d, o]).state, "first");
  assert.equal(art.artStatus([o, v]).state, "first");
  assert.equal(art.artStatus([d, o]).state, "missing");
  assert.equal(art.artStatus([d, { ...v, portraits: false, tokens: false }]).off, true);
});

test("reorder and oursFirst: the Vault lands just above dnd5e, others keep their places and ticks, inputs untouched", () => {
  const cfg = defaults(), stored = { "other-art": { tokens: false, extra: 1 } };
  const before = JSON.stringify([cfg, stored]);
  assert.deepEqual(art.reorder(cfg), ["ddt-vault", "dnd5e", "other-art"]);
  const next = art.oursFirst(cfg, stored);
  assert.deepEqual(next, {
    "ddt-vault": { portraits: true, tokens: true, items: true, priority: 100000 },
    dnd5e: { portraits: true, tokens: true, items: true, priority: 200000 },
    "other-art": { tokens: false, extra: 1, portraits: true, items: true, priority: 300000 },
  });
  assert.equal(JSON.stringify([cfg, stored]), before);
  // Core sorts by priority: the result reads back as ours first.
  const back = cfg.map((c) => ({ ...c, ...next[c.packageId] })).sort((a, b) => a.priority - b.priority);
  assert.equal(art.artStatus(back).state, "first");
  // A module above dnd5e already stays above it.
  const [d, o, v] = defaults();
  assert.deepEqual(art.reorder([o, d, v]), ["other-art", "ddt-vault", "dnd5e"]);
});

test("srdArtCard: status line, button only when behind, Undo only with a backup, Configure button always", () => {
  const behind = art.srdArtCard({ status: { state: "behind" } });
  assert.match(behind, /Our art first: no/);
  assert.match(behind, /data-action="tk-art-first"/);
  assert.doesNotMatch(behind, /tk-art-undo/);
  assert.match(behind, /data-action="tk-art-config"/);
  const first = art.srdArtCard({ status: { state: "first" }, canUndo: true });
  assert.match(first, /Our art first: yes/);
  assert.doesNotMatch(first, /tk-art-first/);
  assert.match(first, /data-action="tk-art-undo"/);
  assert.match(art.srdArtCard({ status: { state: "missing" } }), /not registered/);
});

test("useOursFirst: cancelling the confirm changes nothing", async () => {
  reset();
  await art.useOursFirst();
  assert.equal(confirms.length, 1);
  assert.equal(store.size, 0);
  assert.equal(reloads, 0);
});

test("useOursFirst: the confirm lists the order before and after; yes saves the old value, sets the new one and asks to reload", async () => {
  reset();
  store.set("core.compendiumArtConfiguration", { "other-art": { tokens: false } });
  answer = true;
  await art.useOursFirst();
  const html = confirms[0].content;
  assert.match(html, /<ol><li>D&amp;D Fifth Edition<\/li><li>Other Art<\/li><li>Diamond Dice Tavern Vault<\/li><\/ol>/);
  assert.match(html, /<ol><li>Diamond Dice Tavern Vault<\/li><li>D&amp;D Fifth Edition<\/li><li>Other Art<\/li><\/ol>/);
  assert.deepEqual(store.get("ddt-vault.artOrderBackup").prev, { "other-art": { tokens: false } });
  assert.equal(store.get("core.compendiumArtConfiguration")["ddt-vault"].priority, 100000);
  assert.equal(reloads, 1);
});

test("useOursFirst: already first or a player: no confirm, no write", async () => {
  reset();
  const [d, o, v] = defaults(); pkgs = [v, d, o];
  await art.useOursFirst();
  assert.equal(confirms.length, 0); assert.equal(store.size, 0);
  reset(); game.user.isGM = false;
  await art.useOursFirst(); await art.undoArtOrder();
  game.user.isGM = true;
  assert.equal(confirms.length, 0); assert.equal(store.size, 0);
});

test("undoArtOrder: restores exactly the saved value after a confirm, then clears the backup; nothing saved warns", async () => {
  reset();
  await art.undoArtOrder();
  assert.equal(confirms.length, 0);
  assert.match(notes[0], /no saved art order/);
  const prev = { dnd5e: { priority: 5, portraits: true, tokens: true } };
  store.set("core.compendiumArtConfiguration", { "ddt-vault": { priority: 1 } });
  store.set("ddt-vault.artOrderBackup", art.makeBackup(prev, "2026-01-01T00:00:00Z"));
  await art.undoArtOrder();
  assert.deepEqual(store.get("core.compendiumArtConfiguration"), { "ddt-vault": { priority: 1 } }, "no answer, no change");
  answer = true;
  await art.undoArtOrder();
  assert.deepEqual(store.get("core.compendiumArtConfiguration"), prev);
  assert.equal(art.canUndo(), false);
  assert.equal(reloads, 1);
  // A world that never had the setting goes back to core's default (an empty object).
  store.set("ddt-vault.artOrderBackup", art.makeBackup(undefined, "2026-01-01T00:00:00Z"));
  await art.undoArtOrder();
  assert.deepEqual(store.get("core.compendiumArtConfiguration"), {});
});

test("every SRD art string exists in en.json", () => {
  for (const k of ["Title", "Text", "State.first", "State.behind", "State.missing", "Off", "Button", "Undo", "Open", "ConfirmTitle", "ConfirmBody", "Before", "After", "ConfirmUndo", "Done", "UndoTitle", "UndoBody", "Undone", "NothingToUndo"]) {
    assert.ok(get(lang, `DDTVAULT.Toolkit.SrdArt.${k}`), k);
  }
});
