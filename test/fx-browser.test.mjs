import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` } };
globalThis.game = { user: { isGM: true, targets: new Set() }, i18n: { localize: (k) => fmt(k), format: fmt }, modules: new Map(), settings: { get: () => "ddt-vault/tokens" } };
const B = await import("../module/scripts/fx-browser.mjs");
const base = (x) => x.key.split("/").pop();
const mk = (id, kind, files, extra = {}) => {
  const [family, ...rest] = id.split("-");
  return { id, family, colour: rest.join("-"), title: id, kind, tier: 0, rev: "1", files: files.map(([name, distance]) => ({ key: `fx/${id}/${name}-0123456789.${kind === "sound" ? "ogg" : "webm"}`, type: kind === "sound" ? "audio" : "video", ...(distance ? { distance } : {}), duration: 1000, bytes: 10 })), ...extra };
};
const list = [
  mk("bolt-ember", "projectile", [["a", 30], ["b", 60]]), mk("bolt-frost", "projectile", [["a", 30]]), mk("disk-azure", "disk", [["a"]]),
  mk("burst-verdant", "burst", [["a"]]), mk("cone-grave", "cone", [["a"]], { tags: ["spooky"] }), mk("burst-gold", "burst", [["a"]], { tier: 1 }),
  mk("sound-bolt-ember-30ft", "sound", [["a"]]), mk("sound-bolt-ember-60ft", "sound", [["a"]]), mk("sound-whoosh-1", "sound", [["a"]]),
  mk("sound-disk-azure", "sound", [["a"]]),
];
const have = (...ids) => new Map(ids.map((id) => [id, new Set(list.find((c) => c.id === id).files.map(base))]));

test("damage types: colours map to damage tags; manifest tags are added", () => {
  assert.deepEqual(B.tagsOf(list[0]), ["fire"]);
  assert.deepEqual(B.tagsOf(list[2]), ["lightning"]);
  assert.deepEqual(B.tagsOf(list[3]), ["poison", "acid"]);
  assert.deepEqual(B.tagsOf({ colour: "silver" }), ["force", "radiant"]);
  assert.deepEqual(B.tagsOf(list[4]), ["spooky", "necrotic"]);
  assert.deepEqual(B.tagsOf({ colour: "nothing" }), []);
});

test("companions: sound families named for a visual effect are hidden from the grid; stand-alone sounds stay", () => {
  assert.deepEqual(B.companionsOf(list[0], list).map((c) => c.id), ["sound-bolt-ember-30ft", "sound-bolt-ember-60ft"]);
  assert.deepEqual(B.companionsOf(list[2], list).map((c) => c.id), ["sound-disk-azure"]);
  assert.deepEqual(B.companionsOf(list[1], list), []);
  assert.deepEqual(B.browsable(list).map((c) => c.id), ["bolt-ember", "bolt-frost", "disk-azure", "burst-verdant", "cone-grave", "burst-gold", "sound-whoosh-1"]);
});

test("filter: text matches title, family, colour, damage type and tags; kind and colour narrow it", () => {
  const ids = (q) => B.filterFx(B.browsable(list), q).map((c) => c.id);
  assert.deepEqual(ids({ text: "fire" }), ["bolt-ember"]);
  assert.deepEqual(ids({ text: "acid" }), ["burst-verdant"]);
  assert.deepEqual(ids({ text: "BOLT" }), ["bolt-ember", "bolt-frost"]);
  assert.deepEqual(ids({ text: "spooky necrotic" }), ["cone-grave"]);
  assert.deepEqual(ids({ kind: "burst" }), ["burst-verdant", "burst-gold"]);
  assert.deepEqual(ids({ kind: "burst", colour: "gold" }), ["burst-gold"]);
  assert.deepEqual(ids({ text: "zzz" }), []);
  assert.equal(ids({}).length, 7);
});

test("facets: only kinds and colours that exist, in a steady order", () => {
  const fc = B.fxFacets(B.browsable(list));
  assert.deepEqual(fc.kinds, ["projectile", "disk", "burst", "cone", "sound"]);
  assert.deepEqual(fc.colours, ["azure", "ember", "frost", "gold", "grave", "verdant"]);
});

test("suggestions: effects first, then kinds, colours, damage types; capped; empty text gives none", () => {
  const g = B.fxSuggestions(B.browsable(list), "fr");
  assert.deepEqual(g.map((x) => x.kind), ["effect", "colour"]);
  assert.deepEqual(B.fxSuggestions(B.browsable(list), "fi").map((x) => [x.kind, x.items[0].value]), [["damage", "fire"]]);
  assert.deepEqual(B.fxSuggestions(B.browsable(list), ""), []);
  const k = B.fxSuggestions(B.browsable(list), "burst");
  assert.ok(k.find((x) => x.kind === "kind").items[0].value === "burst");
  const c = B.fxSuggestions(B.browsable(list), "gold");
  assert.deepEqual(c.find((x) => x.kind === "colour").items.map((i) => i.value), ["gold"]);
  assert.ok(B.fxSuggestions(B.browsable(list), "o", { effect: 2, kind: 1, colour: 1, damage: 1 }).every((x) => x.items.length <= 2));
});

test("sources: video by distance, the matching sound beside it, nothing that is not downloaded, no sound unless mode is on", () => {
  const h = have("bolt-ember", "sound-bolt-ember-30ft", "sound-bolt-ember-60ft");
  const s30 = B.sourcesOf(list[0], list, h, "ddt-vault/fx", { distance: 30, mode: "on" });
  assert.equal(s30.video, "ddt-vault/fx/bolt-ember/a-0123456789.webm");
  assert.equal(s30.audio, "ddt-vault/fx/sound-bolt-ember-30ft/a-0123456789.ogg");
  assert.deepEqual(s30.distances, [30, 60]);
  const s60 = B.sourcesOf(list[0], list, h, "ddt-vault/fx", { distance: 60, mode: "on" });
  assert.equal(s60.video, "ddt-vault/fx/bolt-ember/b-0123456789.webm");
  assert.equal(s60.audio, "ddt-vault/fx/sound-bolt-ember-60ft/a-0123456789.ogg");
  assert.equal(B.sourcesOf(list[0], list, h, "r", { distance: 30, mode: "silent" }).audio, null);
  assert.equal(B.sourcesOf(list[0], list, h, "r", { distance: 30, mode: "off" }).audio, null);
  const none = B.sourcesOf(list[0], list, new Map(), "r", { mode: "on" });
  assert.deepEqual([none.video, none.audio], [null, null]);
  const dflt = B.sourcesOf(list[0], list, h, "r", { mode: "on" });
  assert.equal(dflt.distance, 30, "no distance asked: the first one");
  const own = B.sourcesOf(list[8], list, have("sound-whoosh-1"), "r", { mode: "on" });
  assert.deepEqual([own.video, own.audio], [null, "r/sound-whoosh-1/a-0123456789.ogg"]);
});

test("needed families: the effect and its sounds, minus what is there, minus premium the patron cannot get", () => {
  const h = have("sound-bolt-ember-30ft");
  assert.deepEqual(B.toFetch(list[0], list, h, {}).map((c) => c.id), ["bolt-ember", "sound-bolt-ember-60ft"]);
  assert.deepEqual(B.toFetch(list[5], list, new Map(), {}), []);
  assert.deepEqual(B.toFetch(list[5], list, new Map(), { linked: true, level: 1, exp: Date.now() + 1e6 }).map((c) => c.id), ["burst-gold"]);
});

test("steps: a sensible default per kind, and the key for each step", () => {
  const d = (k) => B.defaultStep(k);
  assert.deepEqual(["projectile", "burst", "impact", "aura", "disk", "pulse", "cone", "sound", "wall"].map(d), ["travel", "impact", "impact", "cast", "cast", "cast", "impact", "sound", "impact"]);
  assert.equal(B.keyOf(list[0]), "bolt.ember");
  assert.equal(B.keyOf(list[6]), "sound.bolt-ember", "a distance variant is named by its parent key");
  assert.equal(B.keyOf(list[8]), "sound.whoosh-1");
  assert.equal(B.soundKeyFor(list[0], list), "sound.bolt-ember");
  assert.equal(B.soundKeyFor(list[2], list), "sound.disk-azure");
  assert.equal(B.soundKeyFor(list[1], list), null);
});

test("attach: merges into the activity, keeps other steps, other activities and a list-valued step; the scale is clamped", () => {
  const old = { a1: { cast: "disk.azure", travel: ["bolt.ember", "bolt.frost"], scale: 2 }, b2: { impact: "burst.ember" } };
  const next = B.attachFx(old, { activity: "a1", step: "impact", key: "burst.gold" });
  assert.deepEqual(next, { a1: { cast: "disk.azure", travel: ["bolt.ember", "bolt.frost"], impact: "burst.gold", scale: 2 }, b2: { impact: "burst.ember" } });
  assert.deepEqual(old.a1.impact, undefined, "the input is not touched");
  assert.equal(B.attachFx({}, { activity: "*", step: "cast", key: "disk.azure", scale: 9 })["*"].scale, 4);
  assert.equal(B.attachFx({}, { activity: "*", step: "cast", key: "disk.azure", scale: 0.01 })["*"].scale, 0.25);
  assert.equal("scale" in B.attachFx({}, { activity: "*", step: "cast", key: "disk.azure" })["*"], false);
  assert.equal(B.attachFx(null, { activity: "x", step: "sound", key: "sound.bolt-ember" }).x.sound, "sound.bolt-ember");
  assert.throws(() => B.attachFx({}, { activity: "x", step: "bogus", key: "a.b" }));
  assert.throws(() => B.attachFx({}, { activity: "x", step: "cast", key: "bad key" }));
  assert.throws(() => B.attachFx({}, { activity: "", step: "cast", key: "a.b" }));
});

test("remove: one step, or the whole entry; an empty entry disappears", () => {
  const old = { a1: { cast: "disk.azure", impact: "burst.gold", scale: 2 }, b2: { impact: "x.y" } };
  assert.deepEqual(B.removeFx(old, { activity: "a1", step: "cast" }), { a1: { impact: "burst.gold", scale: 2 }, b2: { impact: "x.y" } });
  assert.deepEqual(B.removeFx(old, { activity: "a1" }), { b2: { impact: "x.y" } });
  assert.deepEqual(B.removeFx({ a1: { cast: "disk.azure", scale: 2 } }, { activity: "a1", step: "cast" }), {});
});

test("update data: writes the new entries, deletes what is gone, and sets Automated Animations' opt-out only when adding", () => {
  const old = { a1: { cast: "disk.azure", impact: "burst.gold" }, b2: { impact: "x.y" } };
  const next = { a1: { impact: "burst.gold" } };
  const u = B.fxUpdate(old, next);
  assert.deepEqual(u["flags.ddt-vault.fx"], { a1: { impact: "burst.gold", "-=cast": null }, "-=b2": null });
  assert.equal("flags.autoanimations.killAnim" in u, false);
  const w = B.fxUpdate({}, { a1: { cast: "x.y" } }, { optOut: true });
  assert.equal(w["flags.autoanimations.killAnim"], true);
  assert.equal(w["flags.autoanimations.version"], 5);
  assert.deepEqual(B.fxUpdate({ a1: { cast: "x.y" } }, {})["flags.ddt-vault.fx"], { "-=a1": null });
});

test("preview text shows exactly the entry that will be saved", () => {
  const next = B.attachFx({}, { activity: "a1", step: "cast", key: "disk.azure", scale: 1.5 });
  assert.equal(B.previewText(next, "a1"), JSON.stringify({ cast: "disk.azure", scale: 1.5 }, null, 1));
  assert.equal(B.previewText({}, "a1"), "");
});

test("items and activities: choices come from what the user may change; activities from a Map or a Collection", () => {
  const mkItem = (id, name, acts, can = true, parent = null) => ({ uuid: `Item.${id}`, id, name, parent, canUserModify: () => can, system: { activities: new Map(acts.map(([i, n]) => [i, { id: i, name: n, type: "attack" }])) }, flags: {} });
  const actor = { name: "Torvi" };
  const items = [mkItem("w1", "Rod", [["a", "Zap"]]), mkItem("w2", "Locked", [["b", "x"]], false)];
  const own = [mkItem("t1", "Staff", [["c", "Bolt"]], true, actor)];
  const ch = B.itemChoices({ world: items, selected: own, user: { id: "u" } });
  assert.deepEqual(ch.map((c) => [c.uuid, c.group]), [["Item.t1", "Torvi"], ["Item.w1", ""]]);
  assert.deepEqual(B.activitiesOf(items[0]), [{ id: "a", name: "Zap" }]);
  assert.deepEqual(B.activitiesOf({ system: { activities: { contents: [{ id: "z", name: "N" }] } } }), [{ id: "z", name: "N" }]);
  assert.deepEqual(B.activitiesOf({ system: {} }), []);
  assert.equal(B.itemChoices({ world: items, selected: [], user: {}, text: "rod" }).length, 1);
  assert.equal(B.itemChoices({ world: items, selected: [], user: {}, text: "nomatch" }).length, 0);
});

test("canvas flag: one step by kind, with the effect's sound; a travel effect needs a target", () => {
  assert.deepEqual(B.canvasFlag(list[0], list, { distance: 30 }), { travel: "bolt.ember", sound: "sound.bolt-ember" });
  assert.deepEqual(B.canvasFlag(list[2], list, {}), { cast: "disk.azure", sound: "sound.disk-azure" });
  assert.deepEqual(B.canvasFlag(list[3], list, {}), { impact: "burst.verdant" });
  assert.deepEqual(B.canvasFlag(list[8], list, {}), { sound: "sound.whoosh-1" });
});

/* ---- rendering ---- */

const ctx = (o = {}) => ({ list, have: have("bolt-ember", "sound-bolt-ember-30ft", "sound-bolt-ember-60ft", "burst-verdant"), root: "ddt-vault/fx", patron: {}, mode: "on", sequencer: true, gm: true, reduced: false, ...o });

test("tab: search box is an accessible combobox, tiles show state and the right buttons", () => {
  const html = B.fxbTab(B.newFxb(), ctx());
  assert.match(html, /role="combobox"/);
  assert.match(html, /aria-autocomplete="list"/);
  assert.match(html, /<label for="ddt-fxb-q"/);
  assert.match(html, /<select[^>]+data-fxb="kind"[^>]+aria-label=/);
  assert.match(html, /<select[^>]+data-fxb="colour"[^>]+aria-label=/);
  assert.equal((html.match(/<li class="ddt-fxb-tile"/g) ?? []).length, 7);
  // a downloaded tile loops a muted preview; a missing one offers Download and no video
  const tile = (id) => html.split('<li class="ddt-fxb-tile"').find((t) => t.includes(`data-fx="${id}"`));
  assert.match(tile("bolt-ember"), /<video[^>]+data-fxb-preview[^>]+muted/);
  assert.doesNotMatch(tile("bolt-ember"), /autoplay/, "tiles do not play until hovered or focused");
  assert.match(tile("bolt-ember"), /data-fxb-act="play"/);
  assert.doesNotMatch(tile("bolt-frost"), /<video/);
  assert.match(tile("bolt-frost"), /data-fxb-act="get"/);
  assert.match(tile("burst-gold"), /disabled|aria-disabled|Premium/, "premium without a pass cannot be downloaded");
  assert.doesNotMatch(tile("burst-gold"), /data-fxb-act="get"/);
});

test("tab: reduced motion shows a still frame, not a looping video", () => {
  const html = B.fxbTab(B.newFxb(), ctx({ reduced: true }));
  assert.doesNotMatch(html, /autoplay/);
  assert.match(html, /preload="metadata"/);
});

test("tab: text is escaped and filters apply; an empty result says so", () => {
  const s = B.newFxb(); s.text = "<img onerror=x>";
  const html = B.fxbTab(s, ctx());
  assert.doesNotMatch(html, /<img onerror/);
  assert.match(html, /data-empty/);
  const t = B.newFxb(); t.kind = "burst";
  assert.equal((B.fxbTab(t, ctx()).match(/<li class="ddt-fxb-tile"/g) ?? []).length, 2);
});

test("tab: no more than the page size of tiles, with a Show more button", () => {
  const big = Array.from({ length: 40 }, (_, i) => mk(`burst-c${i}`, "burst", [["a"]]));
  const html = B.fxbTab(B.newFxb(), ctx({ list: big, have: new Map() }));
  assert.equal((html.match(/<li class="ddt-fxb-tile"/g) ?? []).length, 24);
  assert.match(html, /data-fxb-act="more"/);
});

test("tab: suggestions list is a listbox with options and the active one marked", () => {
  const s = B.newFxb(); s.text = "bo"; s.sugOpen = true; s.sugIndex = 1;
  const html = B.fxbTab(s, ctx());
  assert.match(html, /role="listbox"/);
  assert.match(html, /aria-activedescendant="ddt-fxb-sugg-1"/);
  assert.match(html, /id="ddt-fxb-sugg-1" aria-selected="true"/);
});

test("player: in-window video and audio, distance picker for range families, sound off in silent mode, buttons by role", () => {
  const s = B.newFxb(); s.play = { id: "bolt-ember", distance: 60 };
  const html = B.fxbTab(s, ctx());
  assert.match(html, /<video[^>]+data-fxb-video[^>]+muted/);
  assert.match(html, /<audio[^>]+data-fxb-audio[^>]+sound-bolt-ember-60ft/);
  assert.match(html, /<select[^>]+data-fxb="distance"/);
  assert.match(html, /data-fxb-act="canvas"/);
  assert.match(html, /data-fxb-act="attach"/);
  const silent = B.fxbTab(s, ctx({ mode: "silent" }));
  assert.doesNotMatch(silent, /<audio/);
  assert.match(silent, /data-silent/);
  const player = B.fxbTab(s, ctx({ gm: false }));
  assert.doesNotMatch(player, /data-fxb-act="canvas"/);
  assert.doesNotMatch(player, /data-fxb-act="attach"/);
  const noSeq = B.fxbTab(s, ctx({ sequencer: false }));
  assert.doesNotMatch(noSeq, /data-fxb-act="canvas"/);
});

test("attach panel: item and activity pickers, step prefilled by kind, preview of what is written, save and cancel", () => {
  const item = { uuid: "Item.w1", id: "w1", name: "Rod", parent: null, flags: {}, canUserModify: () => true, system: { activities: new Map([["a", { id: "a", name: "Zap" }]]) } };
  const s = B.newFxb(); s.play = { id: "bolt-ember", distance: 30 };
  s.attach = { id: "bolt-ember", uuid: "Item.w1", activity: "a", step: "travel", scale: "", withSound: true, text: "" };
  const html = B.fxbTab(s, ctx({ choices: [{ uuid: "Item.w1", name: "Rod", group: "" }], items: new Map([["Item.w1", item]]) }));
  assert.match(html, /data-fxb="attachItem"/);
  assert.match(html, /data-fxb="attachActivity"/);
  assert.match(html, /<option value="\*"/);
  assert.match(html, /data-fxb="attachStep"[\s\S]*<option value="travel" selected/);
  assert.match(html, /data-fxb-act="attach-save"/);
  assert.match(html, /data-fxb-act="attach-cancel"/);
  assert.match(html, /bolt\.ember/);
  assert.match(html, /sound\.bolt-ember/);
  assert.match(html, /<pre[^>]*data-fxb-entry/);
  assert.doesNotMatch(html, /<pre[^>]*data-fxb-preview/);
});

test("attach panel: an item that already has effects shows Remove", () => {
  const item = { uuid: "Item.w1", id: "w1", name: "Rod", flags: { "ddt-vault": { fx: { a: { cast: "disk.azure" } } } }, canUserModify: () => true, system: { activities: new Map([["a", { id: "a", name: "Zap" }]]) } };
  const s = B.newFxb(); s.play = { id: "bolt-ember" };
  s.attach = { id: "bolt-ember", uuid: "Item.w1", activity: "a", step: "travel", scale: "", withSound: false, text: "" };
  const html = B.fxbTab(s, ctx({ choices: [{ uuid: "Item.w1", name: "Rod", group: "" }], items: new Map([["Item.w1", item]]) }));
  assert.match(html, /data-fxb-act="remove"/);
  assert.match(html, /disk\.azure/);
});

test("keys: arrows move through suggestions, Enter picks, Escape closes", () => {
  const s = B.newFxb(); s.text = "bo"; s.sugOpen = true;
  const ev = (key) => ({ key, preventDefault() {}, stopPropagation() {}, target: { value: "bo" } });
  assert.deepEqual(B.fxbKey(s, ev("ArrowDown"), 3), { render: true });
  assert.equal(s.sugIndex, 1);
  B.fxbKey(s, ev("ArrowUp"), 3); B.fxbKey(s, ev("ArrowUp"), 3);
  assert.equal(s.sugIndex, 2, "wraps");
  assert.deepEqual(B.fxbKey(s, ev("Enter"), 3), { pick: 2 });
  assert.deepEqual(B.fxbKey(s, ev("Escape"), 3), { render: true });
  assert.equal(s.sugOpen, false);
  assert.equal(B.fxbKey(s, ev("a"), 3), null);
});

test("picking a suggestion sets the right filter", () => {
  const s = B.newFxb(); s.text = "x"; s.sugOpen = true;
  B.pickSuggestion(s, { kind: "kind", value: "burst" }); assert.deepEqual([s.kind, s.text, s.sugOpen], ["burst", "", false]);
  B.pickSuggestion(s, { kind: "colour", value: "gold" }); assert.equal(s.colour, "gold");
  B.pickSuggestion(s, { kind: "damage", value: "fire", label: "fire" }); assert.equal(s.text, "fire");
  B.pickSuggestion(s, { kind: "effect", value: "bolt-ember", label: "Ember bolt" }); assert.equal(s.text, "Ember bolt");
});

test("every string the tab uses exists in en.json", () => {
  const src = fs.readFileSync(new URL("../module/scripts/fx-browser.mjs", import.meta.url), "utf8");
  const keys = new Set([...src.matchAll(/L\(\s*"([A-Za-z.]+)"/g)].map((m) => m[1]));
  const dyn = [...src.matchAll(/L\(`([A-Za-z.]+)\$\{/g)].map((m) => m[1]);
  assert.ok(keys.size > 30);
  for (const k of keys) assert.ok(get(lang, `DDTVAULT.${k}`) !== undefined, `missing DDTVAULT.${k}`);
  for (const p of dyn) assert.ok(get(lang, `DDTVAULT.${p.replace(/\.$/, "")}`), `missing DDTVAULT.${p}`);
});

test("transfer steps can be attached, and are offered in the picker", () => {
  const n = B.attachFx({ a: { impact: "burst.ember" } }, { activity: "a", step: "transfer", key: "bolt.ember" });
  assert.deepEqual(n.a, { impact: "burst.ember", transfer: "bolt.ember" });
  assert.deepEqual(B.attachFx(n, { activity: "a", step: "transferImpact", key: "burst.verdant" }).a.transferImpact, "burst.verdant");
  assert.deepEqual(B.STEPS, ["cast", "travel", "impact", "sound", "transfer", "transferImpact"]);
  const item = { uuid: "Item.w1", id: "w1", name: "Rod", flags: {}, canUserModify: () => true, system: { activities: new Map([["a", { id: "a", name: "Zap" }]]) } };
  const s = B.newFxb(); s.play = { id: "bolt-ember" };
  s.attach = { id: "bolt-ember", uuid: "Item.w1", activity: "a", step: "transfer", scale: "", withSound: false, text: "" };
  const html = B.fxbTab(s, ctx({ choices: [{ uuid: "Item.w1", name: "Rod", group: "" }], items: new Map([["Item.w1", item]]) }));
  assert.match(html, /<option value="transfer" selected/);
  assert.match(html, /<option value="transferImpact"/);
  assert.match(html, /&quot;transfer&quot;: &quot;bolt\.ember&quot;/);
});

const media = (extra = {}) => { const m = { paused: true, calls: [], attrs: { src: "x.webm" }, play() { this.calls.push("play"); this.paused = false; return Promise.resolve(); }, pause() { this.calls.push("pause"); this.paused = true; }, load() { this.calls.push("load"); }, removeAttribute(k) { delete this.attrs[k]; this.calls.push(`rm:${k}`); }, ...extra }; return m; };
const tileEl = (v) => ({ querySelector: (sel) => (sel.includes("data-fxb-preview") ? v : null) });

test("tile preview: plays on hover or focus, pauses on leave, never with reduced motion", () => {
  const v = media();
  B.tilePreview(tileEl(v), true, false);
  assert.deepEqual(v.calls, ["play"]);
  B.tilePreview(tileEl(v), false, false);
  assert.deepEqual(v.calls, ["play", "pause"]);
  const w = media();
  B.tilePreview(tileEl(w), true, true);
  assert.deepEqual(w.calls, [], "reduced motion keeps the still frame");
  B.tilePreview(tileEl(null), true, false); // a tile without a video is fine
});

test("releaseMedia: pauses, clears the source and reloads every in-window player", () => {
  const a = media(), b = media();
  B.releaseMedia({ querySelectorAll: () => [a, b] });
  for (const m of [a, b]) { assert.deepEqual(m.calls, ["pause", "rm:src", "load"]); assert.equal(m.attrs.src, undefined); }
  B.releaseMedia(null);
});

test("undo hint says the Automated Animations opt-out is not restored", () => {
  const s = B.newFxb(); s.undo = { uuid: "x", from: {}, to: {} };
  assert.match(B.fxbTab(s, ctx()), /not the Automated Animations opt-out/);
});

test("carryTyping: a re-render started before the last keystrokes keeps what was typed and the caret", () => {
  const live = { value: "lightning", selectionStart: 9, setSelectionRange(a, b) { this.set = [a, b]; } };
  const fresh = { value: "l", setSelectionRange(a, b) { this.set = [a, b]; } };
  B.carryTyping(live, fresh);
  assert.equal(fresh.value, "lightning");
  assert.deepEqual(fresh.set, [9, 9]);
});
test("carryTyping: nothing to do when the box already says the same, or there is no old box", () => {
  const fresh = { value: "x", setSelectionRange() { throw new Error("no"); } };
  assert.doesNotThrow(() => B.carryTyping({ value: "x", selectionStart: 1 }, fresh));
  assert.doesNotThrow(() => B.carryTyping(null, fresh));
  assert.equal(fresh.value, "x");
});

test("the item chosen from Effects coverage is used once: Cancel and Close forget it", async () => {
  const btn = (act) => ({ dataset: { fxbAct: act }, closest: () => null });
  const x = { list: [{ id: "bolt-ember", kind: "projectile", family: "bolt", colour: "ember", title: "Ember bolt" }], have: new Map() };
  const s = B.newFxb();
  s.attachFor = "Item.x"; s.play = { id: "bolt-ember" };
  await B.fxbClick(s, btn("attach"), x);
  assert.equal(s.attach.uuid, "Item.x");
  await B.fxbClick(s, btn("attach-cancel"), x);
  assert.equal(s.attachFor, null);
  await B.fxbClick(s, btn("attach"), x);
  assert.equal(s.attach.uuid, "");
  s.attachFor = "Item.y";
  await B.fxbClick(s, btn("stop"), x);
  assert.equal(s.attachFor, null);
});
