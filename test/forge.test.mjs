import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const lang = read("module/lang/en.json");
const { creatures } = read("module/data/catalog.json");
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);

// Minimal Foundry stand-ins.
const settings = { folder: "ddt-vault/tokens", live: true };
const uploaded = [], created = [], folders = [];
const setProperty = (o, path, v) => { const ks = path.split("."); let t = o; for (const k of ks.slice(0, -1)) t = t[k] ??= {}; t[ks.at(-1)] = v; };
globalThis.foundry = {
  utils: { getRoute: (p) => `/${p}`, setProperty, getProperty: (o, path) => path.split(".").reduce((v, k) => v?.[k], o) },
  data: { operators: { ForcedDeletion: class {} } },
  applications: { apps: { FilePicker: { implementation: {
    browse: async () => ({ files: [] }), createDirectory: async () => ({}),
    upload: async (_s, _d, file) => { uploaded.push(file.name); return { path: "x", status: "success" }; },
  } } } },
};
globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(["x"]) });
globalThis.Folder = { create: async (d) => { const f = { id: `f${folders.length}`, ...d }; folders.push(f); return f; } };
const world = new Map();
// The AC schema of the stand-in actor: dnd5e 6 has attributes.ac.override; dnd5e 5.3 has only calc and flat.
let acShape = "override";
const acSchema = () => ({ getField: (p) => (p === "attributes.ac.override" && acShape === "override" ? {} : undefined) });
globalThis.Actor = { create: async (data) => {
  const actor = { id: `a${created.length}`, ...structuredClone(data), flags: data.flags ?? {}, prototypeToken: data.prototypeToken ?? {},
    system: { attributes: { hp: { max: data.system.attributes.hp.max }, ac: { value: 12 } }, ...data.system, schema: acSchema() },
    update: async (u) => { actor.updates.push(u); }, delete: async () => { world.delete(actor.id); }, updates: [] };
  created.push(actor); world.set(actor.id, actor); return actor;
} };
const guard = { _id: "g", name: "Guard", type: "npc", system: { details: { cr: 0.125, type: { value: "humanoid" } }, traits: { size: "med" }, attributes: { hp: { max: 11 }, ac: { value: 16 } } },
  items: [
    { name: "Spear", system: { activities: { a: { type: "attack", attack: { bonus: "" }, damage: { parts: [{ number: 1, denomination: 6, bonus: "", types: ["piercing"] }] } } } } },
    { name: "Multiattack", system: { activities: {} } },
  ] };
const index = [
  { _id: "g", name: "Guard", cr: 0.125, type: "humanoid", size: "med" }, { _id: "gc", name: "Guard Captain", cr: 4, type: "humanoid", size: "med" },
  { _id: "spy", name: "Spy", cr: 1, type: "humanoid", size: "med" }, { _id: "mage", name: "Mage", cr: 6, type: "humanoid", size: "med" },
  { _id: "w", name: "Wolf", cr: 0.25, type: "beast", size: "med" }, { _id: "dw", name: "Dire Wolf", cr: 1, type: "beast", size: "lg" },
  { _id: "ww", name: "Winter Wolf", cr: 3, type: "monstrosity", size: "lg" }, { _id: "c", name: "Commoner", cr: 0, type: "humanoid", size: "med" },
].map((e) => ({ id: e._id, name: e.name, cr: e.cr, type: e.type, size: e.size }));
const pack = {
  getIndex: async () => index.map((e) => ({ _id: e.id, name: e.name, type: "npc", system: { details: { cr: e.cr, type: { value: e.type } }, traits: { size: e.size } } })),
  getDocument: async () => ({ toObject: () => ({ _id: "g", ...structuredClone(guard) }) }),
};
globalThis.game = {
  user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt },
  settings: { get: (_m, k) => settings[k], register() {} },
  modules: new Map([["ddt-vault", { version: "0.1.0" }]]),
  packs: new Map([["dnd5e.actors24", pack]]), folders: { find: (fn) => folders.find(fn) }, actors: { get: (id) => world.get(id) },
};
const F = await import("../module/scripts/forge.mjs");

test("parse: species, role, level, flavour, and nothing typed is lost", () => {
  const p = F.parseRequest("a nervous halfling smuggler, level 4 who hums");
  assert.equal(p.species, "halfling"); assert.equal(p.role, "smuggler"); assert.equal(p.level, 4); assert.equal(p.size, "sm"); assert.equal(p.count, 1);
  assert.deepEqual(p.extra, ["hums"]);
  const w = F.parseRequest("frost wolf pack leader");
  assert.equal(w.creature, "wolf"); assert.equal(w.flavour, "cold"); assert.equal(w.leader, true); assert.equal(w.count, 1);
});

test("parse: groups and explicit CR, in digits and words, with plurals", () => {
  assert.equal(F.parseRequest("pack of 4 wolves").count, 4);
  assert.equal(F.parseRequest("pack of 4 wolves").creature, "wolf");
  assert.equal(F.parseRequest("three guards").count, 3);
  assert.equal(F.parseRequest("3 guards").role, "guard");
  assert.equal(F.parseRequest("99 guards").count, F.MAX_GROUP);
  assert.equal(F.parseRequest("mage CR 1/2").cr, 0.5);
  assert.equal(F.parseRequest("bandit cr3").cr, 3);
});

test("parse: goblin alone is the monster, with a role it is a species", () => {
  assert.equal(F.parseRequest("goblin").creature, "goblin");
  const p = F.parseRequest("goblin guard");
  assert.equal(p.species, "goblin"); assert.equal(p.role, "guard"); assert.equal(p.size, "sm");
  assert.equal(F.parseRequest("").role, null);
});

test("CR ladder and targets: level is about half CR, shift words move along the ladder", () => {
  assert.equal(F.nearestCr(0.3), 0.25); assert.equal(F.stepCr(0.25, 1), 0.5); assert.equal(F.stepCr(0, -3), 0); assert.equal(F.stepCr(30, 5), 30);
  assert.equal(F.targetCr(F.parseRequest("spy level 4"), 1), 2);
  assert.equal(F.targetCr(F.parseRequest("spy cr 3"), 1), 3);
  assert.equal(F.targetCr(F.parseRequest("tough guard"), 0.125), 0.25);
  assert.equal(F.targetCr(F.parseRequest("guard"), 0.125), 0.125);
});

test("scaling maths: no change at the same CR; up grows, down shrinks; capped; proficiency taken out", () => {
  const same = F.scaleDeltas(2, 2);
  assert.deepEqual([same.hp, same.ac, same.attack, same.dc, same.damage], [0, 0, 0, 0, 0]);
  const up = F.scaleDeltas(1, 3);
  assert.equal(up.hp, 32); assert.equal(up.damage, 12); assert.equal(up.capped, false);
  assert.equal(up.attack, 1); // +1 from the curve, proficiency is still +2
  const across = F.scaleDeltas(4, 5); // proficiency 2 -> 3: the attack bonus rises by it, so the extra is trimmed
  assert.equal(across.attack, 0);
  const down = F.scaleDeltas(3, 1);
  assert.ok(down.hp < 0 && down.damage < 0);
  const big = F.scaleDeltas(0.125, 8);
  assert.equal(big.capped, true); assert.equal(big.cr, 4.125);
  assert.equal(F.scaleDeltas(1, 3, 2).damage, 6);
  assert.equal(F.profFor(4), 2); assert.equal(F.profFor(5), 3); assert.equal(F.profFor(9), 4); assert.equal(F.profFor(0.5), 2);
});

test("scaleItems: attack bonus, damage bonus, flavour damage and save DC, and anything missing is skipped", () => {
  const data = { items: [
    { system: { activities: { a: { type: "attack", attack: { bonus: "" }, damage: { parts: [{ bonus: "2", types: ["slashing"] }] } } } } },
    { system: { activities: { s: { type: "save", save: { dc: { calculation: "con", formula: "" } }, damage: { parts: [{ bonus: "" }] } } } } },
    { system: {} }, { name: "no system" },
  ] };
  const r = F.scaleItems(data, { attack: 2, dc: -1, damage: 3 }, "cold");
  assert.deepEqual(r, { attacks: 1, saves: 1 });
  const atk = data.items[0].system.activities.a;
  assert.equal(atk.attack.bonus, "2"); assert.equal(atk.damage.parts[0].bonus, "2 + 3");
  assert.deepEqual(atk.damage.parts[1].types, ["cold"]);
  const sv = data.items[1].system.activities.s.save.dc;
  assert.equal(sv.formula, "@abilities.con.dc - 1"); assert.equal(sv.calculation, "");
});

test("base choice: nearest CR among the role's bases; flavour pair has its own base; unknown gives none", () => {
  assert.equal(F.chooseBase(F.parseRequest("guard cr 4"), index).base.name, "Guard Captain");
  assert.equal(F.chooseBase(F.parseRequest("guard"), index).base.name, "Guard");
  assert.equal(F.chooseBase(F.parseRequest("frost wolf pack leader"), index).base.name, "Winter Wolf");
  assert.equal(F.chooseBase(F.parseRequest("halfling"), index).base.name, "Commoner");
  assert.equal(F.chooseBase(F.parseRequest("beholder"), index).base, null);
  assert.equal(F.chooseBase(F.parseRequest("beholder"), index, "mage").base.name, "Mage");
});

const tok = (slug, name, o = {}) => ({ slug, name, also: [], type: "humanoid", size: "med", cr: 1, books: [], adventures: [], files: {}, ...o });
test("token scoring: exact first, then keywords, type, size and CR; named characters, vehicles and premium never offered", () => {
  const list = [tok("wolf", "Wolf", { type: "beast", cr: 0.25 }), tok("dire", "Dire Wolf", { type: "beast", size: "lg", cr: 1 }), tok("guard", "Guard", { cr: 0.125 }),
    tok("pip", "Pip Stonehill", { type: null }), tok("ship", "Galley", { type: "vehicle" }), tok("prem", "Wolf Lord", { type: "beast", premium: true }), tok("bandit", "Bandit", { cr: 0.125 })];
  const exact = F.rankTokens(list, { exact: ["wolf"], words: ["wolf"], type: "beast", size: "med", cr: 0.25 });
  assert.equal(exact[0].c.slug, "wolf"); assert.equal(exact[0].exact, true); assert.equal(exact[1].c.slug, "dire");
  const names = exact.map((r) => r.c.slug);
  for (const bad of ["pip", "ship", "prem"]) assert.ok(!names.includes(bad), bad);
  const loose = F.rankTokens(list, { exact: [], words: ["smuggler"], type: "humanoid", size: "sm", cr: 1 });
  assert.ok(loose.length > 0 && loose.every((r) => !r.exact));
  assert.equal(loose.fallback, true);
  assert.equal(F.rankTokens([], { words: ["x"] }).length, 0);
  assert.equal(F.rankTokens(list, { exact: ["Pip Stonehill"] }).some((r) => r.c.slug === "pip"), false);
  assert.ok(F.rankTokens(list, { words: ["wolf"] }, 2).length <= 2);
});

test("token scoring on the real catalog: wolf is exact, a smuggler gets a humanoid, never a named character", () => {
  const w = F.rankTokens(creatures, { exact: ["wolf"], words: ["wolf"], type: "beast", size: "med", cr: 0.25 });
  assert.equal(w[0].c.slug, "wolf");
  const s = F.rankTokens(creatures, { exact: ["spy"], words: ["halfling", "smuggler", "spy"], type: "humanoid", size: "sm", cr: 2 });
  assert.ok(s.length === 5 && s.every((r) => r.c.type != null));
});

test("identity: seeded, so the same seed repeats and a new one changes", () => {
  const p = F.parseRequest("halfling smuggler");
  const a = F.makeIdentity(p, 5), b = F.makeIdentity(p, 5), c = F.makeIdentity(p, 6);
  assert.deepEqual(a, b); assert.notDeepEqual(a, c); assert.match(a.name, / /);
  assert.doesNotMatch(F.makeIdentity(F.parseRequest("wolf"), 3).name, / /);
});

test("overrides: typed chips win over the parse", () => {
  const p = F.applyOverrides(F.parseRequest("frost wolves"), { cr: 2, count: "5", flavour: "none", size: "lg" });
  assert.equal(p.cr, 2); assert.equal(p.count, 5); assert.equal(p.flavour, null); assert.equal(p.size, "lg");
  assert.equal(F.parseCrText("1/2"), 0.5); assert.equal(F.parseCrText("abc"), ""); assert.equal(F.parseCrText("40"), "");
});

test("create flow: a scaled, named actor in the Vault Forge folder with notes, attribution and a token; undo removes it", async () => {
  const f = F.newForge(); f.text = "a nervous halfling guard, cr 2"; f.seed = 11;
  const list = [tok("guard", "Guard", { cr: 0.125, scale: 1.3, lock: true, files: { webm: "art/guard-aaaaaaaaaa.webm", png: "art/guard-bbbbbbbbbb.png" } })];
  const plan = F.makePlan(f, list, await F.loadIndex());
  assert.equal(plan.base.name, "Guard"); assert.equal(plan.target, 2); assert.equal(plan.size, "sm");
  const { actors, warnings } = await F.createActors(f, plan, list);
  assert.equal(actors.length, 1); assert.deepEqual(warnings, []);
  const a = actors[0];
  assert.equal(folders[0].name, "Vault Forge"); assert.equal(a.folder, folders[0].id);
  assert.equal(a.system.details.cr, 2); assert.equal(a.system.traits.size, "sm");
  assert.match(a.system.details.biography.value, /Challenge rating|challenge rating/); assert.match(a.system.details.biography.value, /System Reference Document 5\.2\.1/);
  assert.match(a.system.details.biography.value, /secret/);
  assert.equal(a.flags["ddt-vault"].forge.base, "Guard");
  const hp = a.updates.find((u) => "system.attributes.hp.max" in u);
  assert.ok(hp["system.attributes.hp.max"] > 11);
  assert.ok(Number.isInteger(hp["system.attributes.ac.override"])); assert.ok(!("system.attributes.ac.calc" in hp));
  const art = a.updates.find((u) => "prototypeToken.texture.src" in u);
  assert.ok(art && uploaded.includes("guard-aaaaaaaaaa.webm"));
  f.last = actors.map((x) => x.id);
  assert.equal(await F.undo(f), 1); assert.equal(world.size, 0); assert.deepEqual(f.last, []);
});

test("create flow: a group makes several different actors, the first the leader; a missing token leaves the actor made with a warning", async () => {
  const f = F.newForge(); f.text = "pack of 3 wolf leader"; f.seed = 3;
  const plan = F.makePlan(f, [], await F.loadIndex());
  assert.equal(plan.parsed.count, 3);
  const { actors, warnings } = await F.createActors(f, plan, []);
  assert.equal(actors.length, 3); assert.equal(new Set(actors.map((a) => a.name)).size, 3);
  assert.ok(actors[0].system.details.cr > actors[1].system.details.cr);
  assert.equal(warnings.length, 0);
  const bad = F.makePlan({ ...f, text: "guard" }, [tok("guard", "Guard", { files: { webm: "art/guard-aaaaaaaaaa.webm", png: "art/guard-bbbbbbbbbb.png" } })], await F.loadIndex());
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500 });
  const r = await F.createActors({ ...f, text: "guard" }, bad, [bad.tokens[0].c]);
  globalThis.fetch = realFetch;
  assert.equal(r.actors.length, 1); assert.equal(r.warnings.length, 1);
});

test("tab: understood chips, preview, buttons off while busy; unknown request asks for a base; strings exist", async () => {
  const f = F.newForge(); f.text = "guard";
  const list = [tok("guard", "Guard", { cr: 0.125, files: { thumb: "art/g.webp" }, thumb: "thumbs/g.webp" })];
  const prep = await F.prepareForge(f, list);
  const html = F.forgeTab(f, prep, false);
  assert.match(html, /data-forge="cr"/); assert.match(html, /data-forge-pick="guard"/); assert.match(html, /data-forge-act="create"/);
  assert.match(F.forgeTab(f, prep, true), /data-forge-act="create"[^>]*disabled/);
  const g = F.newForge(); g.text = "beholder";
  assert.match(F.forgeTab(g, await F.prepareForge(g, list), false), /No SRD base fits that/);
  assert.match(F.forgeTab(F.newForge(), await F.prepareForge(F.newForge(), list), false), /Items, spells and player characters come later/);
  const el = (key, value) => ({ dataset: { forge: key }, value });
  const h = F.newForge();
  assert.equal(F.forgeInput(h, el("text", "mage"), "input"), false);
  assert.equal(F.forgeInput(h, el("text", "mage"), "change"), false);
  assert.equal(F.forgeInput(h, el("cr", "1/2"), "change"), true); assert.equal(h.over.cr, 0.5);
});

test("names: no sample names from the player's handbook ship", () => {
  const all = Object.values(F.NAMES).flat(2).map((n) => n.toLowerCase());
  const banned = ["clethtinthiallor", "daardendrian", "kepeshkmolik", "myastan", "nemmonis", "yarjerit", "verthisathurgiesh", "kriv", "medrash", "rhogar", "balasar", "ghesh",
    "underbough", "perrin", "zook", "mordai", "sorrow", "ielenna", "thrain", "torvald", "thalion"];
  for (const b of banned) assert.ok(!all.includes(b), b);
  assert.ok(Object.keys(F.NAMES).includes("dragonborn") && F.NAMES.dragonborn.every((l) => l.length >= 7));
});

test("scaleItems: a weapon's own damage (includeBase) gets the bonus once, riders stay; flavour is added to base-only attacks", () => {
  const data = { items: [
    { system: { damage: { base: { number: 1, denomination: 6, bonus: "", types: ["piercing"] } }, activities: {
      a: { type: "attack", attack: { bonus: "" }, damage: { includeBase: true, parts: [{ number: 2, denomination: 6, bonus: "", types: ["poison"] }] } },
      b: { type: "attack", attack: { bonus: "" }, damage: { includeBase: true, parts: [] } } } } },
    { system: { damage: { base: { number: 2, denomination: 6, bonus: "", types: ["piercing"] } }, activities: { a: { type: "attack", attack: { bonus: "" }, damage: { includeBase: true, parts: [] } } } } },
    { system: { activities: { s: { type: "save", save: { dc: { calculation: "initial", formula: "" } }, damage: { parts: [{ bonus: "" }, { bonus: "" }] } } } }, type: "spell" },
  ] };
  F.scaleItems(data, { attack: 1, dc: 1, damage: 6 }, "cold");
  const [spy, wolf, spell] = data.items;
  assert.equal(spy.system.damage.base.bonus, "6");
  assert.equal(spy.system.activities.a.damage.parts[0].bonus, "");
  assert.deepEqual(spy.system.activities.a.damage.parts.at(-1).types, ["cold"]);
  assert.equal(wolf.system.damage.base.bonus, "6");
  assert.deepEqual(wolf.system.activities.a.damage.parts.map((p) => p.types[0]), ["cold"]);
  const s = spell.system.activities.s;
  assert.equal(s.save.dc.formula, "@attributes.spell.dc + 1"); assert.equal(s.damage.parts[0].bonus, "6"); assert.equal(s.damage.parts[1].bonus, "");
});

test("scaleItems: a spellcasting save DC maps to the actor's spell DC, not a missing ability key", () => {
  const data = { items: [{ system: { activities: { s: { type: "save", save: { dc: { calculation: "spellcasting", formula: "" } } } } } }] };
  F.scaleItems(data, { attack: 0, dc: 2, damage: 0 }, null);
  assert.equal(data.items[0].system.activities.s.save.dc.formula, "@attributes.spell.dc + 2");
});

test("create flow: an actor that fails mid-group is still tracked, and a failed re-roll keeps the old set", async () => {
  const f = F.newForge(); f.text = "pack of 3 wolf"; f.seed = 5;
  const realCreate = globalThis.Actor.create;
  let n = 0;
  globalThis.Actor.create = async (d) => { if (++n === 3) throw new Error("boom"); return realCreate(d); };
  const before = world.size;
  await assert.rejects(F.forgeClick(f, { dataset: { forgeAct: "create" } }, []), /boom/);
  assert.equal(f.last.length, 2); assert.equal(world.size, before + 2);
  assert.equal(await F.undo(f), 2); assert.equal(world.size, before);
  globalThis.Actor.create = realCreate;
  await F.forgeClick(f, { dataset: { forgeAct: "create" } }, []);
  const old = [...f.last]; assert.equal(old.length, 3);
  n = 0; globalThis.Actor.create = async (d) => { if (++n === 2) throw new Error("boom"); return realCreate(d); };
  await assert.rejects(F.forgeClick(f, { dataset: { forgeAct: "reroll" } }, []), /boom/);
  globalThis.Actor.create = realCreate;
  for (const id of old) assert.ok(world.has(id), "old set kept");
  assert.equal(f.last.length, 4);
  await F.undo(f); assert.equal(world.size, before);
});

test("token pick: premium, vehicle and stale slugs are ignored; a pick from the shown tokens is honoured", async () => {
  const list = [tok("guard", "Guard", { cr: 0.125 }), tok("bandit", "Bandit", { cr: 0.125 }), tok("prem", "Guard Lord", { premium: true }), tok("ship", "Guard Ship", { type: "vehicle" })];
  const f = F.newForge(); f.text = "guard"; f.seed = 2;
  const plan = F.makePlan(f, list, await F.loadIndex());
  const first = plan.tokens[0].c.slug;
  for (const bad of ["prem", "ship", "nope"]) assert.equal((await F.createActors(f, plan, list, { choose: bad })).token.slug, first, bad);
  const other = plan.tokens.find((r) => r.c.slug !== first).c.slug;
  assert.equal((await F.createActors(f, plan, list, { choose: other })).token.slug, other);
});

test("typing does not re-render on blur, so a click on Create is not lost", () => {
  const f = F.newForge(); f.over = { cr: 3 }; f.pick = "x";
  const el = { dataset: { forge: "text" }, value: "mage" };
  assert.equal(F.forgeInput(f, el, "input"), false);
  assert.equal(f.text, "mage"); assert.deepEqual(f.over, {}); assert.equal(f.pick, null);
  assert.equal(F.forgeInput(f, el, "change"), false);
});

test("several role words: a caster role wins over a social or martial one, the others stay as description", () => {
  const p = F.parseRequest("fire cultist mage");
  assert.equal(p.role, "mage");
  assert.equal(p.flavour, "fire");
  assert.deepEqual(p.extra, ["cultist"]);
  assert.equal(F.parseRequest("mage cultist").role, "mage");
  assert.equal(F.parseRequest("noble priest").role, "priest");
  assert.equal(F.parseRequest("guard druid").role, "druid");
  assert.deepEqual(F.parseRequest("guard druid").extra, ["guard"]);
  assert.equal(F.parseRequest("guard captain").role, "guard", "two martial words: the first still wins");
  assert.equal(F.parseRequest("wizard sorcerer").role, "wizard", "two casters: the first");
});

test("AC: written to ac.override when the schema has it, else ac.calc flat + ac.flat (dnd5e 5.3)", async () => {
  const list = [tok("guard", "Guard", { cr: 0.125, scale: 1, lock: true, files: { png: "art/guard-bbbbbbbbbb.png" } })];
  const run = async (shape) => {
    acShape = shape;
    const f = F.newForge(); f.text = "a guard, cr 2"; f.seed = 3;
    const plan = F.makePlan(f, list, await F.loadIndex());
    const { actors } = await F.createActors(f, plan, list);
    return actors[0].updates.find((u) => "system.attributes.hp.max" in u);
  };
  try {
    const o = await run("override");
    assert.ok(Number.isInteger(o["system.attributes.ac.override"])); assert.ok(!("system.attributes.ac.flat" in o));
    const flat = await run("flat");
    assert.equal(flat["system.attributes.ac.calc"], "flat"); assert.ok(Number.isInteger(flat["system.attributes.ac.flat"]));
    assert.ok(!("system.attributes.ac.override" in flat));
  } finally { acShape = "override"; }
});

test("drow stays an accepted input word, but nothing the Forge creates says it", async () => {
  const p = F.parseRequest("a drow guard");
  assert.equal(p.species, "drow"); assert.equal(p.role, "guard");
  const list = [tok("guard", "Guard", { cr: 0.125, scale: 1, lock: true, files: { png: "art/guard-bbbbbbbbbb.png" } })];
  const f = F.newForge(); f.text = "a Drow guard who hums"; f.seed = 5;
  const plan = F.makePlan(f, list, await F.loadIndex());
  const { actors } = await F.createActors(f, plan, list);
  const a = actors[0];
  assert.ok(!/drow/i.test(JSON.stringify({ name: a.name, system: a.system, flags: a.flags, updates: a.updates })), "no drow in the actor");
  assert.equal(a.system.details.type.subtype, "Elf (dark elf)");
  assert.match(a.system.details.biography.value, /dark elf/);
});

test("typed 'dark elf' is the dark-elf species too (subtype set, 'dark' not read as flavour), and a priestess is a caster", async () => {
  const p = F.parseRequest("dark elf priestess");
  assert.equal(p.species, "dark elf"); assert.equal(p.role, "priestess"); assert.deepEqual(p.extra, []);
  const list = [tok("guard", "Guard", { cr: 0.125, scale: 1, lock: true, files: { png: "art/guard-bbbbbbbbbb.png" } })];
  const f = F.newForge(); f.text = "a dark elf guard"; f.seed = 5;
  const plan = F.makePlan(f, list, await F.loadIndex());
  const { actors } = await F.createActors(f, plan, list);
  assert.equal(actors[0].system.details.type.subtype, "Elf (dark elf)");
});

test("the Forge's main text input has an accessible name", async () => {
  const f = F.newForge(); f.text = "a guard";
  const html = F.forgeTab(f, await F.prepareForge(f, [tok("guard", "Guard", { cr: 0.125 })]), false);
  assert.match(html, /<input type="text" data-forge="text"[^>]*aria-label="[^"]+"/);
});
