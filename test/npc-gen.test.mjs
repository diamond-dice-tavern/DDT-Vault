import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
const ng = await import("../module/scripts/npc-gen.mjs");
const forge = await import("../module/scripts/forge.mjs");
const nm = await import("../module/scripts/names.mjs");
const EMOJI = /\p{Extended_Pictographic}/u;

const text = (c) => Object.values(c.lines).join(" ");

test("the same seed gives the same card; another seed another; every line is plain text", () => {
  const a = ng.buildCard({}, 7), b = ng.buildCard({}, 7), c = ng.buildCard({}, 8);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.lines, c.lines);
  for (const k of ng.LINES) assert.ok(typeof a.lines[k] === "string" && a.lines[k].length > 2, k);
  assert.ok(!EMOJI.test(text(a)));
});

test("every role with every attitude and a range of seeds fills all lines, with no blocked words and no emoji", () => {
  for (const role of ng.ROLES) for (const attitude of ng.ATTITUDES) for (let seed = 1; seed <= 6; seed++) {
    const c = ng.buildCard({ role, attitude, style: nm.PEOPLES[seed % nm.PEOPLES.length] }, seed);
    assert.equal(c.role, role); assert.equal(c.attitude, attitude);
    for (const k of ng.LINES) assert.ok(c.lines[k], `${role} ${k}`);
    assert.ok(!nm.blocked(c.lines.name) && !text(c).toLowerCase().split(/[^a-z]+/).some((w) => nm.BLOCKLIST.includes(w)) && !EMOJI.test(text(c)));
  }
  for (const role of ng.ROLES) assert.ok(get(lang, `DDTVAULT.Npc.Role.${role}`), role);
});

test("options are used: people set the name and species, gender the given name, Any picks a role and attitude from the lists", () => {
  const e = ng.buildCard({ style: "elf", gender: "feminine", role: "mage" }, 3);
  assert.match(e.lines.name, /^(Ael|Ili|Lae|Mir|Nae|Sil|Tha|Vae)/);
  assert.match(e.lines.appearance, /elf/);
  const any = ng.buildCard({}, 11);
  assert.ok(ng.ROLES.includes(any.role) && ng.ATTITUDES.includes(any.attitude));
  assert.deepEqual(ng.cleanOpts({ style: "nope", gender: "x", role: "y", attitude: "z", level: 99 }), { style: "human-north", gender: "any", role: "any", attitude: "any", level: 20 });
});

test("reroll one line changes only that line; reroll all changes them; a pinned line keeps its text through both", () => {
  const s = ng.newNpcGen();
  Object.assign(s, { role: "guard", attitude: "wary", seed: 5 });
  const before = ng.cardWith(s).lines;
  assert.equal(ng.rerollLine(s, "voice"), true);
  const one = ng.cardWith(s).lines;
  assert.notEqual(one.voice, before.voice);
  for (const k of ng.LINES.filter((x) => x !== "voice")) assert.equal(one[k], before[k], k);
  ng.togglePin(s, "motive");
  assert.equal(s.pinned.motive, true);
  assert.equal(ng.rerollLine(s, "motive"), false, "a pinned line is not rerolled");
  const pinnedText = ng.cardWith(s).lines.motive;
  for (let i = 0; i < 5; i++) { ng.rerollAll(s); assert.equal(ng.cardWith(s).lines.motive, pinnedText); }
  assert.notDeepEqual(ng.cardWith(s).lines.name, before.name);
  ng.togglePin(s, "motive");
  assert.equal(s.pinned.motive, undefined);
});

test("copy as text and the biography: the secret is marked GM only and sits in the secret section alone", () => {
  const c = ng.buildCard({ role: "innkeeper" }, 2);
  const t = ng.cardText(c);
  assert.ok(t.startsWith(`${c.lines.name} (Innkeeper)`));
  assert.ok(t.includes(`Secret (GM only): ${c.lines.secret}`));
  const html = ng.biographyHtml(c, "<p>notes</p>");
  const [pub, sec] = html.split('<section class="secret">');
  assert.ok(!pub.includes(c.lines.secret) || c.lines.secret === c.lines.rumour);
  assert.ok(sec.includes(c.lines.secret) && sec.includes("<p>notes</p>"));
  assert.ok(pub.includes(c.lines.motive) && pub.includes(c.lines.rumour));
  assert.doesNotMatch(ng.biographyHtml({ ...c, lines: { ...c.lines, voice: "<script>x</script>" } }), /<script>/);
});

test("every role finds a real SRD base through the Forge (Commoner, Guard, Noble, Priest, Spy, Scout, Mage, Bandit Captain ...)", () => {
  const index = ["Commoner", "Guard", "Guard Captain", "Noble", "Priest Acolyte", "Priest", "Spy", "Scout", "Mage", "Bandit", "Bandit Captain"].map((name, i) => ({ id: `i${i}`, name, cr: i / 8, type: "humanoid", size: "med" }));
  for (const role of ng.ROLES) {
    const card = ng.buildCard({ role, style: "dwarf" }, 1);
    const plan = forge.makePlan({ text: ng.forgeText(card), over: {}, seed: 1, identity: { name: "x", quirk: "y", motive: "z" } }, [], index);
    assert.ok(plan.base, `${role}: ${ng.forgeText(card)}`);
  }
  const b = (role) => forge.makePlan({ text: ng.forgeText(ng.buildCard({ role }, 1)), over: {}, seed: 1 }, [], index).base.name;
  assert.equal(b("innkeeper"), "Commoner");
  assert.equal(b("bandit"), "Bandit Captain");
  assert.equal(b("noble"), "Noble");
});

test("Create actor is GM only; it goes through the Forge with the card's name, and the card replaces the biography with the Forge's notes kept in the secret part", async () => {
  const s = ng.newNpcGen();
  Object.assign(s, { role: "guard", style: "dwarf", seed: 9 });
  await assert.rejects(ng.createNpcActor(s, { user: { isGM: false } }), /Only the GM/);
  assert.equal(await ng.npcGenClick(s, { dataset: { npgAct: "create" } }, { user: { isGM: false } }), true);
  assert.match(s.msg, /Only the GM/);
  const updates = [], asked = [];
  const actor = { name: "Forged", system: { details: { biography: { value: '<p>q</p><section class="secret"><h4>Forge notes</h4><p>SRD attribution here</p></section>' } } }, update: async (u) => { updates.push(u); } };
  const deps = { user: { isGM: true }, list: [], loadIndex: async () => [{ id: "g", name: "Guard", cr: 0.125, type: "humanoid", size: "med" }], createActors: async (f, plan) => { asked.push({ f, plan }); return { actors: [actor], warnings: ["token missing"] }; } };
  const r = await ng.createNpcActor(s, deps);
  const card = ng.cardWith(s);
  assert.equal(asked[0].f.text, "dwarf guard level 3");
  assert.equal(asked[0].f.identity.name, card.lines.name);
  assert.equal(asked[0].plan.base.name, "Guard");
  const bio = updates[0]["system.details.biography.value"];
  assert.ok(bio.includes(card.lines.appearance));
  assert.ok(bio.includes("SRD attribution here"), "the Forge's attribution stays");
  assert.ok(bio.indexOf(card.lines.secret) > bio.indexOf('<section class="secret">'));
  assert.deepEqual(r.warnings, ["token missing"]);
  const s2 = ng.newNpcGen();
  await assert.rejects(ng.createNpcActor({ ...s2, role: "any" }, { ...deps, loadIndex: async () => [] }), /./, "no base means an error, no actor");
});

test("the tab: options, a card with a reroll and pin for each line, the secret tagged GM only, Copy, Create for the GM only; no emoji", () => {
  const s = ng.newNpcGen();
  const gm = ng.npcGenTab(s, { gm: true }), pl = ng.npcGenTab(s, { gm: false });
  for (const k of ["style", "gender", "role", "attitude", "level"]) assert.match(gm, new RegExp(`data-npg="${k}"`));
  for (const k of ["personality", "voice", "motive", "secret", "rumour", "appearance", "role"]) assert.match(gm, new RegExp(`data-npg-act="line" data-line="${k}"`));
  assert.match(gm, /data-npg-act="create"/);
  assert.doesNotMatch(pl, /data-npg-act="create"/);
  assert.match(gm, /GM only/);
  assert.ok(!EMOJI.test(gm));
  assert.equal(ng.npcGenInput(s, { dataset: { npg: "role" }, value: "priest" }), true);
  assert.equal(s.role, "priest");
  assert.equal(ng.npcGenInput(s, { dataset: { npg: "role" }, value: "nonsense" }), true);
  assert.equal(s.role, "any");
});

test("the Toolkit has a card for it, and it opens the tab", async () => {
  const tk = await import("../module/scripts/toolkit.mjs");
  assert.deepEqual(tk.target("tk-npcs"), { tab: "npcgen" });
  assert.ok(tk.CARDS.find((c) => c.id === "npcs" && c.gm));
  const nav = await import("../module/scripts/nav.mjs");
  assert.equal(nav.advancedOf("npcgen"), "toolkit");
  assert.equal(nav.allowed("npcgen", false), false);
});
