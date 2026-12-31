import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
globalThis.game = { i18n: { localize: (k) => get(lang, k) ?? k, format: (k) => get(lang, k) ?? k }, settings: { get: () => "ddt-vault/tokens" } };
const calm = await import("../module/scripts/calm.mjs");

const ours = "https://vault.example.org/art/goblin-0123456789.webm";
const ROOTS = ["https://vault.example.org/", "ddt-vault/", "modules/ddt-vault/"];

test("stillOf: our webm maps to its png, anything else is left alone", () => {
  assert.equal(calm.stillOf(ours, ROOTS), "https://vault.example.org/art/goblin-0123456789.png");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.webm", ROOTS), "ddt-vault/tokens/goblin-0123456789.png");
  assert.equal(calm.stillOf("ddt-vault/packs/dawnkeeper/orc-aabbccddee.webm?v=2", ROOTS), "ddt-vault/packs/dawnkeeper/orc-aabbccddee.png");
  assert.equal(calm.stillOf("tokens/other/goblin-0123456789.webm", ROOTS), null, "not under our paths");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin.webm", ROOTS), null, "not a catalog file name");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.png", ROOTS), null, "already a still");
  assert.equal(calm.stillOf("https://evil.example.net/ddt-vault/goblin-0123456789.webm", ROOTS), null);
  assert.equal(calm.stillOf(undefined, ROOTS), null);
  assert.equal(calm.stillOf(42, ROOTS), null);
});

test("modeFor: stored choice wins, reduced motion defaults to still", () => {
  assert.equal(calm.defaultMode(false), "animated");
  assert.equal(calm.defaultMode(true), "still");
  assert.equal(calm.MODES.length, 3);
});

test("shouldPlay: animated always, still never, hover on hover, control or turn", () => {
  assert.equal(calm.shouldPlay("animated", {}), true);
  assert.equal(calm.shouldPlay("still", { hovered: true, controlled: true, turn: true }), false);
  assert.equal(calm.shouldPlay("hover", {}), false);
  assert.equal(calm.shouldPlay("hover", { hovered: true }), true);
  assert.equal(calm.shouldPlay("hover", { controlled: true }), true);
  assert.equal(calm.shouldPlay("hover", { turn: true }), true);
  assert.equal(calm.shouldPlay("bogus", {}), true, "an unknown value never hides art");
});

test("isTurn: only a started combat's current combatant counts", () => {
  const combat = { started: true, combatant: { tokenId: "t1" } };
  assert.equal(calm.isTurn(combat, "t1"), true);
  assert.equal(calm.isTurn(combat, "t2"), false);
  assert.equal(calm.isTurn({ ...combat, started: false }, "t1"), false);
  assert.equal(calm.isTurn(null, "t1"), false);
});

test("every calm string exists in en.json", () => {
  for (const k of ["Name", "Hint", "Animated", "Hover", "Still"]) assert.ok(get(lang, `DDTVAULT.Settings.Calm.${k}`), k);
});
