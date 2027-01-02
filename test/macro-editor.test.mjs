import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const ed = await import("../module/scripts/macro-editor.mjs");
const { MACROS } = await import("../module/scripts/macros.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const world = () => ({
  sequencer: true,
  paths: ["ddt-vault.cone.ember", "ddt-vault.cone.frost", "ddt-vault.bolt.ember", "ddt-vault.arrow.steel.05ft", "ddt-vault.arrow.steel.30ft", "jb2a.fireball.explosion.orange"],
  families: ["ddt-vault.cone.verdant", "ddt-vault.disk.gold"].map((f) => f.replace("ddt-vault.", "")),
  modules: { sequencer: true, JB2A_DnD5e: true, autoanimations: false },
  names: { actors: ["Bramble", "Goblin Boss"], scenes: ["Tavern"], items: ["Torch"] },
});
const W = () => { const w = world(); w.families = ["cone.verdant", "disk.gold"]; return w; };

test("a known-good macro passes with nothing to report", () => {
  const src = `const t = canvas.tokens.controlled[0];
if (!t) return ui.notifications.warn("Select a token");
await new Sequence().effect().file("ddt-vault.cone.ember").atLocation(t).play();
const a = game.actors.getName("Bramble");
await a?.update({});`;
  assert.deepEqual(ed.checkScript(src, W()), []);
  assert.match(ed.problemsHtml([]), /nothing wrong|No problems/i);
});

test("every included macro passes the check in a world that has what it uses", () => {
  const w = W(); w.paths.push("ddt-vault.pulse.ember", "ddt-vault.burst.violet", "ddt-vault.disk.gold", "ddt-vault.glint.silver");
  w.modules["ddt-vault"] = true; w.names.actors = []; w.families = [];
  return import("../module/scripts/macros.mjs").then(({ commandOf }) => { for (const m of MACROS) assert.deepEqual(ed.checkScript(commandOf(m), w), [], m.id); });
});

test("a Sequencer path that does not exist is an error on its line, naming what is there", () => {
  const src = `// effect\nnew Sequence().effect().file("ddt-vault.cone.emberx").play();`;
  const p = ed.checkScript(src, W());
  assert.equal(p.length, 1);
  assert.deepEqual([p[0].line, p[0].severity, p[0].code], [2, "error", "sequencer-path"]);
  assert.match(p[0].message, /ddt-vault\.cone\.emberx does not exist in Sequencer/);
  assert.match(p[0].message, /ddt-vault\.cone has: ember, frost/);
  // a parent that exists is fine (Sequencer picks a child); a partial segment is not
  assert.deepEqual(ed.checkScript(`s.file("ddt-vault.arrow.steel")`, W()), []);
  assert.equal(ed.checkScript(`s.file("ddt-vault.arrow.ste")`, W())[0].code, "sequencer-path");
  assert.equal(ed.checkScript(`s.file("jb2a.fireball.explosion.blue")`, W())[0].code, "sequencer-path", "another database's key too");
});

test("a Vault effect family we publish but this world has not downloaded is a warning, not an error", () => {
  const p = ed.checkScript(`s.file("ddt-vault.cone.verdant")`, W());
  assert.deepEqual([p[0].severity, p[0].code], ["warning", "fx-not-downloaded"]);
  assert.match(p[0].message, /not downloaded/);
});

test("a missing or switched-off module is a warning with a note, once per module", () => {
  const w = W(); w.sequencer = false; w.modules.sequencer = false;
  const p = ed.checkScript(`const a = new Sequence();\nnew Sequence();\nAutomatedAnimations.playAnimation();`, w);
  assert.deepEqual(p.map((x) => [x.line, x.code, x.severity]), [[1, "module-sequencer", "warning"], [3, "module-autoanimations", "warning"]]);
  assert.match(p[0].message, /Sequencer.*switched off/);
  const gone = W(); delete gone.modules.sequencer; gone.sequencer = false;
  assert.match(ed.checkScript(`new Sequence()`, gone)[0].message, /not installed/);
  const jb = W(); jb.modules.JB2A_DnD5e = false;
  assert.ok(ed.checkScript(`s.file("jb2a.fireball.explosion.orange")`, jb).some((x) => x.code === "module-jb2a"));
  assert.ok(ed.checkScript(`game.modules.get("nope")`, W()).some((x) => x.code === "module-unknown"));
  assert.deepEqual(ed.checkScript(`game.modules.get("sequencer")`, W()), []);
});

test("a syntax error is an error at the line the parser breaks, and the script is never run", () => {
  globalThis.__ran = false;
  const p = ed.checkScript(`globalThis.__ran = true;\nconst a = ;\nconst b = 2;`, W());
  assert.equal(globalThis.__ran, false, "Check never executes the script");
  assert.deepEqual([p[0].line, p[0].severity, p[0].code], [2, "error", "syntax"]);
  assert.match(p[0].message, /Unexpected token/);
  const open = ed.checkScript(`if (true) {\n  const a = 1;\n`, W());
  assert.equal(open[0].code, "syntax"); assert.equal(open[0].line, 3, "an unclosed block is reported at the end of the text");
  assert.deepEqual(ed.checkScript(`return 5; // top level return is fine in a macro`, W()), []);
  assert.equal(ed.checkScript("x".repeat(ed.MAX_SRC + 1), W())[0].code, "size");
});

test("an actor, scene or item name that is not in this world is a warning", () => {
  const p = ed.checkScript(`const a = game.actors.getName("Nobody");\nconst s = game.scenes.getName('Tavern');\nconst i = game.items.find((i) => i.name === "Sword");`, W());
  assert.deepEqual(p.map((x) => [x.line, x.code, x.severity]), [[1, "name", "warning"], [3, "name", "warning"]]);
  assert.match(p[0].message, /No actor named "Nobody" in this world/);
  assert.match(p[1].message, /No item named "Sword"/);
});

test("problems sort by line, errors first on a line; the counts and gutter marks match; no emoji", () => {
  const p = ed.checkScript(`game.actors.getName("X"); s.file("ddt-vault.cone.nope");\nconst = 1;`, W());
  assert.deepEqual(p.map((x) => [x.line, x.severity]), [[1, "error"], [1, "warning"], [2, "error"]]);
  assert.equal(p[0].severity, "error");
  assert.deepEqual(ed.summary(p), { errors: p.filter((x) => x.severity === "error").length, warnings: p.filter((x) => x.severity === "warning").length });
  const g = ed.gutterHtml("a\nb\nc", [{ line: 2, severity: "warning" }, { line: 2, severity: "error" }]);
  assert.match(g, /<span>1<\/span>/); assert.match(g, /class="ddt-me-error"[^>]*>2/);
  const html = ed.editorHtml({ ...ed.newEditor(), src: "a", problems: p });
  assert.doesNotMatch(html + ed.problemsHtml(p) + JSON.stringify(lang.DDTVAULT.MacroEd), EMOJI);
  assert.match(html, /Save anyway/);
  assert.match(ed.editorHtml(ed.newEditor()), />\s*Save\s*</);
  assert.match(ed.problemsHtml(p), /Line 1/);
});

test("completion: the next Sequencer path segments inside a string, ours and other databases", () => {
  const w = W();
  const at = (src) => ed.completions(src, src.length, w);
  let c = at(`new Sequence().effect().file("`);
  assert.deepEqual(c.items.map((i) => i.label), ["ddt-vault", "jb2a"]);
  c = at(`s.file("ddt-vault.`);
  assert.deepEqual(c.items.map((i) => i.label), ["arrow", "bolt", "cone"]);
  c = at(`s.file("ddt-vault.co`);
  assert.deepEqual(c.items.map((i) => i.label), ["cone"]);
  c = at(`s.file("ddt-vault.cone.`);
  assert.deepEqual(c.items.map((i) => [i.label, i.kind]), [["ember", "path"], ["frost", "path"]]);
  c = at(`s.file("ddt-vault.arrow.steel.`);
  assert.deepEqual(c.items.map((i) => i.label), ["05ft", "30ft"]);
  assert.equal(at(`s.file("nonsense.`).items.length, 0);
  const src = `s.file("ddt-vault.co`, done = ed.applyCompletion(src, src.length, ed.completions(src, src.length, w), 0);
  assert.equal(done.src, `s.file("ddt-vault.cone`); assert.equal(done.cursor, done.src.length);
  const mid = `s.file("ddt-vault.cone.`, picked = ed.applyCompletion(mid, mid.length, at(mid), 1);
  assert.equal(picked.src, `s.file("ddt-vault.cone.frost`);
});

test("completion: names from this world, Foundry and Sequencer calls, nothing for short words", () => {
  const w = W();
  let src = `const a = game.actors.getName("Gob`;
  assert.deepEqual(ed.completions(src, src.length, w).items.map((i) => [i.label, i.kind]), [["Goblin Boss", "name"]]);
  src = `game.scenes.getName("`;
  assert.deepEqual(ed.completions(src, src.length, w).items.map((i) => i.label), ["Tavern"]);
  src = `new Seq`;
  assert.equal(ed.completions(src, src.length, w).items[0].label, "new Sequence()");
  src = `canvas.tokens.c`;
  assert.equal(ed.completions(src, src.length, w).items[0].insert, "canvas.tokens.controlled");
  src = `s.ef`;
  assert.equal(ed.completions(src, src.length, w).items[0].label, ".effect()");
  assert.equal(ed.completions("a", 1, w).items.length, 0);
  assert.deepEqual(ed.completions(`const x = "plain text`, 20, w).items, []);
  const ui = ed.compHtml(ed.completions("new Seq", 7, w), 0);
  assert.match(ui, /role="listbox"/); assert.match(ui, /data-me-pick="0"/);
});

test("My Macros: the list holds only macros this tool tagged and the user owns, apart from the included library", () => {
  const m = (id, name, flags, owned = true, author = "u1") => ({ id, name, flags, isOwner: owned, author: { id: author }, command: "x" });
  const all = [m("1", "Zed", { "ddt-vault": { myMacro: true } }), m("2", "Alpha", { "ddt-vault": { myMacro: true } }), m("3", "Included copy", { "ddt-vault": { macro: "torch" } }), m("4", "Plain", {}), m("5", "Not mine", { "ddt-vault": { myMacro: true } }, false, "u2")];
  const r = ed.splitMacros(all, { id: "u1", isGM: false });
  assert.deepEqual(r.mine.map((x) => x.name), ["Alpha", "Zed"]);
  assert.equal(r.included.length, 12);
  const gm = ed.splitMacros(all, { id: "g", isGM: true });
  assert.deepEqual(gm.mine.map((x) => x.name), ["Alpha", "Zed"], "a macro the user does not own is never listed");
  const html = ed.myMacrosHtml(r.mine);
  for (const a of ["me-edit", "me-run", "me-hotbar", "me-copy", "me-delete", "me-new"]) assert.match(html, new RegExp(`data-action="${a}"`));
  assert.match(ed.myMacrosHtml([]), /No macros of your own yet/);
  assert.doesNotMatch(html, EMOJI);
});

test("saving: a normal script Macro tagged myMacro, saved whatever the check found; updating only your own; permission needed", async () => {
  const made = [];
  const Macro = { create: async (d) => { made.push(d); return { id: "m1", ...d }; } };
  const e = { ...ed.newEditor(), name: "  My   torch ", src: `const = ;` };
  const r = await ed.saveMine(e, { user: { isGM: true }, Macro, macros: [] });
  assert.equal(r.flags["ddt-vault"].myMacro, true); assert.equal(made[0].type, "script"); assert.equal(made[0].name, "My torch");
  assert.equal(made[0].command, "const = ;", "saved anyway, even with a syntax error");
  await assert.rejects(ed.saveMine(e, { user: { isGM: false, hasPermission: () => false }, Macro, macros: [] }), /permission/i);
  assert.equal((await ed.saveMine({ ...e, name: "" }, { user: { isGM: false, hasPermission: (p) => p === "MACRO_SCRIPT" }, Macro, macros: [] })).name, "Untitled macro");
  const updates = [], own = { id: "a", flags: { "ddt-vault": { myMacro: true } }, isOwner: true, update: async (u) => updates.push(u) }, other = { id: "b", flags: { "ddt-vault": { macro: "torch" } }, isOwner: true, update: async () => { throw new Error("never"); } };
  const list = [own, other]; list.get = (id) => list.find((x) => x.id === id);
  await ed.saveMine({ ...e, id: "a" }, { user: { isGM: true }, Macro, macros: list });
  assert.deepEqual(updates[0], { name: "My torch", command: "const = ;" });
  await assert.rejects(ed.saveMine({ ...e, id: "b" }, { user: { isGM: true }, Macro, macros: list }), /not one of yours|not yours/i);
});

test("deleting: only your own tagged macros; an included macro's copy is not deletable here", async () => {
  let deleted = 0;
  const own = { id: "a", flags: { "ddt-vault": { myMacro: true } }, isOwner: true, delete: async () => deleted++ }, inc = { id: "b", flags: { "ddt-vault": { macro: "door" } }, isOwner: true, delete: async () => deleted++ };
  const list = [own, inc]; list.get = (id) => list.find((x) => x.id === id);
  assert.equal(await ed.deleteMine("a", { macros: list }), true); assert.equal(deleted, 1);
  await assert.rejects(ed.deleteMine("b", { macros: list }), /yours/);
  await assert.rejects(ed.deleteMine("zz", { macros: list }), /yours/);
  assert.equal(deleted, 1);
});

test("Copy to My Macros: an included macro opens as a new editor named My ..., the library stays unchanged", () => {
  const door = MACROS.find((x) => x.id === "door"), before = JSON.stringify(door.fn.toString());
  const e = ed.editorFor({ included: door });
  assert.equal(e.id, null); assert.equal(e.name, "My Open or close the door under the cursor"); assert.equal(e.copyOf, "door");
  assert.match(e.src, /Diamond Dice Tavern Vault/);
  assert.equal(JSON.stringify(door.fn.toString()), before);
  const mine = ed.editorFor({ mine: { id: "q", name: "N", command: "abc" } });
  assert.deepEqual([mine.id, mine.name, mine.src], ["q", "N", "abc"]);
});

test("Test runs only on an explicit call, in memory, and only for a user who may run scripts", async () => {
  const ran = [];
  class M { constructor(d) { this.d = d; } async execute() { ran.push(this.d); return "ok"; } }
  ed.checkScript("return 1", W());
  assert.equal(ran.length, 0, "Check never runs it");
  assert.equal(await ed.testScript("return 1", "n", { user: { isGM: true, id: "u" }, Macro: M }), "ok");
  assert.deepEqual([ran[0].type, ran[0].command, ran[0].author], ["script", "return 1", "u"]);
  await assert.rejects(ed.testScript("return 1", "n", { user: { isGM: false, hasPermission: () => false }, Macro: M }), /permission/i);
});

test("the world snapshot reads modules, names and the Sequencer database", () => {
  const g = { modules: new Map([["sequencer", { active: true }], ["old", { active: false }]]), actors: { contents: [{ name: "A" }] }, scenes: { contents: [] } };
  const s = ed.worldSnapshot(["cone.ember"], g, { Database: { flattenedEntries: ["ddt-vault.cone.ember", 5] } });
  assert.deepEqual(s.modules, { sequencer: true, old: false });
  assert.deepEqual(s.names.actors, ["A"]); assert.deepEqual(s.paths, ["ddt-vault.cone.ember"]); assert.deepEqual(s.families, ["ddt-vault.cone.ember"]); assert.equal(s.sequencer, true);
  assert.equal(ed.worldSnapshot([], g, undefined).sequencer, false);
});
