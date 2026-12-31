import test from "node:test";
import assert from "node:assert/strict";

globalThis.game = { i18n: { localize: (k) => k, format: (k) => k }, settings: { get: () => undefined } };
const g = await import("../module/scripts/guide-data.mjs");

const keys = { scenes: new Set(["town"]), journals: new Set(["notes"]), actors: new Set(["goblin"]) };
const guide = () => ({ title: "Setup", intro: "<p>Hi</p>", stages: [
  { id: "read", title: "Read", steps: [{ id: "book", html: "<p>Own the book.</p>", required: true }, { id: "notes", html: "<p>n</p>", action: { type: "openJournal", target: "notes", label: "Open" } }] },
  { id: "maps", title: "Maps", steps: [{ id: "town", html: "<p>t</p>", action: { type: "openScene", target: "town", label: "Open" } }, { id: "place", html: "x", action: { type: "placeTokens", target: "town", label: "Place" } },
    { id: "art", html: "x", action: { type: "applyArt", target: "*", label: "Art" } }, { id: "who", html: "x", action: { type: "assignPlayers", target: "*", label: "Assign" } },
    { id: "mode", html: "x", action: { type: "toggleDelivery", target: "bundle", label: "Switch" } }] }] });

test("validDelivery: modes are download and stream, the default is one of them", () => {
  assert.ok(g.validDelivery({ modes: ["download", "stream"], default: "download" }));
  assert.ok(g.validDelivery({ modes: ["download"], default: "download" }));
  for (const bad of [null, [], {}, { modes: [], default: "download" }, { modes: ["ftp"], default: "ftp" }, { modes: ["download"], default: "stream" }, { modes: ["download", "download"], default: "download" }, { modes: "download", default: "download" }])
    assert.ok(!g.validDelivery(bad), JSON.stringify(bad));
});

test("effectiveMode: stream only for a free pack whose bundle offers it; the default is download", () => {
  const both = { delivery: { modes: ["download", "stream"], default: "download" } };
  assert.equal(g.effectiveMode(both, undefined, 0), "download");
  assert.equal(g.effectiveMode(both, "stream", 0), "stream");
  assert.equal(g.effectiveMode(both, "stream", 1), "download", "premium files need the pass, so they are always downloaded");
  assert.equal(g.effectiveMode({ delivery: { modes: ["download"], default: "download" } }, "stream", 0), "download", "the bundle does not offer it");
  assert.equal(g.effectiveMode({}, "stream", 0), "download", "no delivery section means download only");
  assert.equal(g.effectiveMode({ delivery: { modes: ["download", "stream"], default: "stream" } }, undefined, 0), "stream", "the bundle's own default");
  assert.equal(g.effectiveMode(both, "carrier-pigeon", 0), "download");
});

test("pathMap: local paths for download, Vault addresses for stream", () => {
  const b = { files: { map: "t0/packs/p/map-0123456789.webp" } };
  assert.deepEqual(g.pathMap(b, "p", "download"), { map: "ddt-vault/packs/p/map-0123456789.webp" });
  assert.deepEqual(g.pathMap(b, "p", "stream"), { map: "https://vault.woodlandwilds.com/packs/free/t0/packs/p/map-0123456789.webp" });
});

test("validGuide accepts a full guide and refuses bad structure", () => {
  assert.ok(g.validGuide(guide(), keys));
  const bad = (edit) => { const x = guide(); edit(x); return g.validGuide(x, keys); };
  assert.ok(!bad((x) => { x.title = ""; }));
  assert.ok(!bad((x) => { x.stages = []; }));
  assert.ok(!bad((x) => { x.stages = "x"; }));
  assert.ok(!bad((x) => { x.stages[0].id = "Bad Id"; }));
  assert.ok(!bad((x) => { x.stages[0].steps[1].id = "book"; }), "step ids are unique");
  assert.ok(!bad((x) => { x.stages[0].steps[0].html = 5; }));
  assert.ok(!bad((x) => { x.stages[0].steps[0].required = "yes"; }));
  assert.ok(!bad((x) => { x.stages[0].steps[0].html = "x".repeat(20001); }));
  assert.ok(!bad((x) => { x.stages[0].steps[1].action.label = ""; }));
  assert.ok(!bad((x) => { x.stages[1].steps[0].action.target = "nowhere"; }), "an action names a scene the bundle has");
  assert.ok(!bad((x) => { x.stages[0].steps[1].action.target = "town"; }), "a journal action names a journal");
  assert.ok(!bad((x) => { x.stages[1].steps[2].action.target = "dragon"; }), "an art action names an actor or *");
  assert.ok(!bad((x) => { x.stages[1].steps[4].action.target = "elsewhere"; }));
  assert.ok(bad((x) => { x.stages[1].steps[2].action.target = "goblin"; }));
  assert.ok(bad((x) => { x.stages[0].steps[1].action = { type: "futureThing", target: "whatever", label: "Go" }; }), "an unknown action type still validates: it is shown as text");
  assert.ok(bad((x) => { delete x.intro; }));
});

test("cleanHtml keeps simple formatting and removes everything dangerous", () => {
  assert.equal(g.cleanHtml("<p>Hello <b>you</b> &amp; <em>me</em></p>"), "<p>Hello <b>you</b> &amp; <em>me</em></p>");
  assert.equal(g.cleanHtml('<p onclick="x()">a</p>'), "<p>a</p>", "no attributes");
  assert.equal(g.cleanHtml("<script>alert(1)</script><p>a</p>"), "<p>a</p>");
  assert.equal(g.cleanHtml("<style>p{}</style>b"), "b");
  assert.equal(g.cleanHtml('<img src=x onerror=alert(1)>t'), "t");
  assert.equal(g.cleanHtml("<iframe src='https://x'></iframe>t"), "t");
  assert.equal(g.cleanHtml("a < b & c > d"), "a &lt; b &amp; c &gt; d", "bare text is escaped");
  assert.equal(g.cleanHtml("&lt;script&gt;"), "&lt;script&gt;", "an escaped tag stays text");
  assert.equal(g.cleanHtml('<a href="https://example.org/x?a=1&b=2">go</a>'), '<a href="https://example.org/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">go</a>');
  assert.equal(g.cleanHtml('<a href="javascript:alert(1)">go</a>'), "go", "only https links");
  assert.equal(g.cleanHtml('<a href="http://example.org">go</a>'), "go");
  assert.equal(g.cleanHtml('<a href="https://x.org" onclick="y()">go</a>'), '<a href="https://x.org" target="_blank" rel="noopener noreferrer">go</a>');
  assert.equal(g.cleanHtml("<p><b>open"), "<p><b>open</b></p>", "unclosed tags are closed");
  assert.equal(g.cleanHtml("stray</p>"), "stray", "an unmatched close is dropped");
  assert.equal(g.cleanHtml("<!-- hi --><br>x"), "<br>x");
  assert.equal(g.cleanHtml(null), "");
  assert.equal(g.cleanHtml('<a href="https://x.org">"q"</a>'), '<a href="https://x.org" target="_blank" rel="noopener noreferrer">&quot;q&quot;</a>');
});

test("swapPaths replaces exact path strings anywhere and leaves the rest and the input alone", () => {
  const map = { "ddt-vault/packs/p/a.webp": "https://v/a.webp" };
  const input = { img: "ddt-vault/packs/p/a.webp", other: "ddt-vault/packs/p/a.webp.bak", deep: { list: ["x", "ddt-vault/packs/p/a.webp"] }, n: 3, nil: null };
  const copy = structuredClone(input);
  const r = g.swapPaths(input, map);
  assert.ok(r.changed);
  assert.deepEqual(r.value, { img: "https://v/a.webp", other: "ddt-vault/packs/p/a.webp.bak", deep: { list: ["x", "https://v/a.webp"] }, n: 3, nil: null });
  assert.deepEqual(input, copy, "the input is not changed");
  const same = g.swapPaths({ img: "mine.webp" }, map);
  assert.ok(!same.changed);
  assert.ok(!g.swapPaths("toString", map).changed, "inherited object keys are not paths");
});

test("progress and toggled count ticks of real steps only", () => {
  const x = guide();
  assert.deepEqual(g.progress(x, []), { done: 0, total: 7, required: 1, requiredDone: 0 });
  assert.deepEqual(g.progress(x, ["book", "town", "gone"]), { done: 2, total: 7, required: 1, requiredDone: 1 });
  assert.deepEqual(g.toggled(x, ["a"], "book", true).sort(), ["a", "book"]);
  assert.deepEqual(g.toggled(x, ["book"], "book", false), []);
  assert.deepEqual(g.toggled(x, [], "nope", true), [], "an unknown step is refused");
});
