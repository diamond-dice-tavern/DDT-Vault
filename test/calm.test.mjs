import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
globalThis.game = { i18n: { localize: (k) => get(lang, k) ?? k, format: (k) => get(lang, k) ?? k }, settings: { get: () => "ddt-vault/tokens" } };
const calm = await import("../module/scripts/calm.mjs");

const ours = "https://vault.example.org/art/goblin-0123456789.webm";
const ROOTS = ["https://vault.example.org/", "ddt-vault/", "modules/ddt-vault/"];

const PAIRS = new Map([["goblin-0123456789.webm", "goblin-abcdef0123.png"], ["orc-aabbccddee.webm", "orc-1122334455.png"]]);

test("stillOf: our webm maps to its own png (a different hash), anything else is left alone", () => {
  assert.equal(calm.stillOf(ours, ROOTS, PAIRS), "https://vault.example.org/art/goblin-abcdef0123.png");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.webm", ROOTS, PAIRS), "ddt-vault/tokens/goblin-abcdef0123.png");
  assert.equal(calm.stillOf("ddt-vault/packs/dawnkeeper/orc-aabbccddee.webm?v=2", ROOTS, PAIRS), "ddt-vault/packs/dawnkeeper/orc-1122334455.png");
  assert.equal(calm.stillOf("ddt-vault/packs/lost-mine/token-ogre-0011223344.webm", ROOTS, PAIRS), null, "no still exists for pack tokens");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.webm", ROOTS, undefined), null, "no pairs yet");
  assert.equal(calm.stillOf("tokens/other/goblin-0123456789.webm", ROOTS, PAIRS), null, "not under our paths");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin.webm", ROOTS, PAIRS), null, "not a catalog file name");
  assert.equal(calm.stillOf("ddt-vault/tokens/goblin-0123456789.png", ROOTS, PAIRS), null, "already a still");
  assert.equal(calm.stillOf("https://evil.example.net/ddt-vault/goblin-0123456789.webm", ROOTS, PAIRS), null);
  assert.equal(calm.stillOf(undefined, ROOTS, PAIRS), null);
  assert.equal(calm.stillOf(42, ROOTS, PAIRS), null);
});

test("pairUp: catalog pairs first, then older downloads with exactly one png of that name", () => {
  const p = calm.pairUp([{ files: { webm: "art/goblin-0123456789.webm", png: "art/goblin-abcdef0123.png" } }, { files: {} }, null],
    new Set(["goblin-0123456789.webm", "old-1111111111.webm", "old-2222222222.png", "two-3333333333.webm", "two-4444444444.png", "two-5555555555.png"]));
  assert.equal(p.get("goblin-0123456789.webm"), "goblin-abcdef0123.png");
  assert.equal(p.get("old-1111111111.webm"), "old-2222222222.png");
  assert.equal(p.has("two-3333333333.webm"), false, "two stills of one name: ambiguous, left animated");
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
