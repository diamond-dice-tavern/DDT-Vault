import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
globalThis.game = { i18n: { localize: (k) => get(lang, k) ?? k, format: (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k) }, settings: { get: () => "" } };
const fs8 = await import("../module/scripts/first-steps.mjs");
const tk = await import("../module/scripts/toolkit.mjs");

test("eight steps, each with its strings, and a button that goes somewhere", () => {
  assert.equal(fs8.STEPS.length, 8);
  assert.equal(new Set(fs8.STEPS.map((s) => s.id)).size, 8);
  for (const s of fs8.STEPS) {
    assert.ok(get(lang, `DDTVAULT.FirstSteps.Step.${s.id}`), s.id);
    assert.ok(s.action || s.url, `${s.id} has an action or a link`);
    if (s.action) assert.ok(tk.target(s.action), `${s.id}: ${s.action} is a known Toolkit target`);
    if (s.url) assert.match(s.url, /^https:\/\/tavern\.woodlandwilds\.com\//);
  }
});

test("detect: install always, Dawnkeeper from the pack records", () => {
  assert.equal(fs8.detect({ records: {} }).install, true);
  assert.equal(fs8.detect({ records: {} }).dawnkeeper, undefined);
  assert.equal(fs8.detect({ records: { dawnkeeper: { rev: "r1" } } }).dawnkeeper, true);
});

test("progress: manual ticks and detected ones both count", () => {
  const p = fs8.progress({ scan: true }, { install: true, dawnkeeper: true });
  assert.equal(p.done, 3);
  assert.equal(p.total, 8);
  assert.equal(p.complete, false);
  assert.equal(fs8.progress(Object.fromEntries(fs8.STEPS.map((s) => [s.id, true])), {}).complete, true);
});

test("card: GM only, hidden when dismissed, escapes nothing it should not", () => {
  const html = fs8.firstStepsCard({ ticks: {}, auto: { install: true }, dismissed: false });
  assert.equal([...html.matchAll(/data-step="/g)].length >= 8, true);
  assert.match(html, /data-action="tk-step-go"/);
  assert.match(html, /data-action="tk-steps-dismiss"/);
  assert.match(html, /1 of 8/);
  assert.equal(fs8.firstStepsCard({ ticks: {}, auto: {}, dismissed: true }), "");
  assert.doesNotMatch(html, /href=/, "step links open from the click handler with noopener, never as raw anchors");
});

test("toolkitTab: the card shows for the GM only, and not once dismissed", () => {
  const patron = { linked: false, level: -1 };
  assert.match(tk.toolkitTab({ gm: true, patron, firstSteps: { ticks: {}, auto: {}, dismissed: false } }), /ddt-tk-firststeps/);
  assert.doesNotMatch(tk.toolkitTab({ gm: false, patron, firstSteps: { ticks: {}, auto: {}, dismissed: false } }), /ddt-tk-firststeps/);
  assert.doesNotMatch(tk.toolkitTab({ gm: true, patron, firstSteps: { ticks: {}, auto: {}, dismissed: true } }), /ddt-tk-firststeps/);
  assert.doesNotMatch(tk.toolkitTab({ gm: true, patron }), /ddt-tk-firststeps/);
});

test("toolkitTab: the news strip sits first, GM only", () => {
  const patron = { linked: false, level: -1 };
  const strip = '<aside class="ddt-vault-news">x</aside>';
  assert.ok(tk.toolkitTab({ gm: true, patron, newsHtml: strip }).indexOf("ddt-vault-news") < tk.toolkitTab({ gm: true, patron, newsHtml: strip }).indexOf("ddt-vault-tk-cards"));
  assert.doesNotMatch(tk.toolkitTab({ gm: false, patron, newsHtml: strip }), /ddt-vault-news/);
});
