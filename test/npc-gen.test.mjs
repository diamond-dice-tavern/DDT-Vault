import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => ({}) }, modules: new Map() };
game.packs = new Map();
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


test("Roll a random NPC fills the Forge's own state: request text, card and identity, so the normal preview finds the base", () => {
  const f = forge.newForge();
  f.rnd = { style: "dwarf", role: "guard" };
  const card = ng.rollNpc(f, 9);
  assert.equal(f.text, "dwarf guard level 3");
  assert.equal(f.npc, card);
  assert.equal(f.identity.name, card.lines.name);
  assert.equal(f.identity.quirk, card.lines.personality);
  assert.equal(f.seed, 9);
  assert.deepEqual(ng.rollNpc(forge.newForge(), 9).lines, ng.rollNpc(forge.newForge(), 9).lines, "same seed, same card");
  const index = [{ id: "g", name: "Guard", cr: 0.125, type: "humanoid", size: "med" }];
  const plan = forge.makePlan(f, [], index);
  assert.equal(plan.base.name, "Guard");
  assert.equal(plan.identity.name, card.lines.name, "the preview shows the card's name");
});

test("the Forge tab has the button, the options and the card with the secret tagged GM only; typing over the text drops the card", async () => {
  const f = forge.newForge();
  const blank = forge.forgeTab(f, { index: [], plan: null }, false);
  assert.match(blank, /data-forge-act="random"/);
  assert.match(blank, /Roll a random NPC/);
  for (const k of ["rnd-style", "rnd-gender", "rnd-role", "rnd-attitude", "rnd-level"]) assert.match(blank, new RegExp(`data-forge="${k}"`));
  assert.doesNotMatch(blank, /ddt-forge-npc/);
  await forge.forgeClick(f, { dataset: { forgeAct: "random" } }, []);
  assert.ok(f.npc);
  const html = forge.forgeTab(f, { index: [], plan: null }, false);
  assert.match(html, /ddt-forge-npc/);
  assert.match(html, /GM only/);
  assert.match(html, /data-forge-act="npc-copy"/);
  assert.ok(!EMOJI.test(html));
  forge.forgeInput(f, { dataset: { forge: "rnd-role" }, value: "priest" }, "change");
  assert.equal(f.rnd.role, "priest");
  await forge.forgeClick(f, { dataset: { forgeAct: "random" } }, []);
  assert.equal(f.npc.role, "priest");
  assert.match(f.text, /priest level/);
  const first = f.npc.lines.name;
  let changed = false;
  for (let i = 0; i < 5 && !changed; i++) { await forge.forgeClick(f, { dataset: { forgeAct: "reroll" } }, []); changed = f.npc.lines.name !== first; }
  assert.ok(changed, "Re-roll with nothing made yet rolls a new NPC");
  forge.forgeInput(f, { dataset: { forge: "text" }, value: "a nervous halfling smuggler" }, "input");
  assert.equal(f.npc, null);
  assert.equal(f.identity, null);
});

test("copy as text and Create: the card goes in the biography, the Forge's notes and attribution stay in the secret part", async () => {
  const f = forge.newForge();
  ng.rollNpc(f, 3);
  const copied = [];
  assert.equal(await ng.copyCard(f, { copy: async (t) => { copied.push(t); return true; } }), true);
  assert.ok(copied[0].includes("(GM only)"));
  const updates = [];
  const actor = { system: { details: { biography: { value: '<p>q</p><section class="secret"><h4>Forge notes</h4><p>SRD attribution here</p></section>' } } }, update: async (u) => { updates.push(u); } };
  await ng.applyCard(actor, f.npc);
  const bio = updates[0]["system.details.biography.value"];
  assert.ok(bio.includes(f.npc.lines.appearance) && bio.includes("SRD attribution here"));
  assert.ok(bio.indexOf(f.npc.lines.secret) > bio.indexOf('<section class="secret">'));
  assert.ok(!bio.slice(0, bio.indexOf('<section class="secret">')).includes(f.npc.lines.secret));
  assert.equal(updates[0]["flags.ddt-vault.npcGen"].seed, 3);
});

test("there is no separate NPC generator in the Toolkit or the navigation", async () => {
  const tk = await import("../module/scripts/toolkit.mjs"), nav = await import("../module/scripts/nav.mjs");
  assert.equal(tk.target("tk-npcs"), null);
  assert.ok(!tk.CARDS.some((c) => c.id === "npcs"));
  assert.equal(nav.advancedOf("npcgen"), null);
});
