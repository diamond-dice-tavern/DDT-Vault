import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const manifest = JSON.parse(fs.readFileSync(new URL("../module/module.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replace(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}` }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt } };
const R = await import("../module/scripts/report.mjs");
const tk = await import("../module/scripts/toolkit.mjs");

test("sanitise: removes URLs, hosts, IPs, tokens, key values and user paths; keeps our module paths", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcDEF123_-xyz";
  const input = [
    `Error at https://my.secret-host.example.com:30000/modules/ddt-vault/scripts/vault.mjs:12:3`,
    `fetch https://foundry.mygame.net/api?token=abc123&x=1 failed`,
    `from 192.168.0.10:30000 and 2001:db8::ff00:42:8329`,
    `C:\\Users\\Jane Doe\\AppData\\Foundry\\Data\\x.json and /home/jane/foundry/data`,
    `pass=hunter2 Authorization: Bearer abcdefghij1234567890 ${jwt}`,
    `host foundry.example-table.com`,
  ].join("\n");
  const out = R.sanitise(input);
  assert.match(out, /modules\/ddt-vault\/scripts\/vault\.mjs:12:3/);
  for (const bad of ["secret-host", "mygame", "192.168", "30000", "2001:db8", "Jane", "jane", "hunter2", "abc123", "abcdefghij1234567890", "eyJ", "example-table"]) assert.ok(!out.includes(bad), `${bad} left in: ${out}`);
});

test("sanitise: e-mail addresses, forward-slash and network drive paths, more host endings", () => {
  const out = R.sanitise(["mail jane.doe@example.com now", "C:/Users/Jane/AppData/x.json", "\\\\NAS01\\share\\foundry", "host my-table.games:30000 and foundry.mytable.tech"].join("\n"));
  assert.equal(out.split("\n").length, 4);
  for (const bad of ["jane", "Jane", "NAS01", "my-table", "mytable", "30000"]) assert.ok(!out.includes(bad), `${bad} left in: ${out}`);
  assert.equal(R.sanitise("lib-wrapper@1.13.5 game.world.id canvas.scene"), "lib-wrapper@1.13.5 game.world.id canvas.scene");
});

test("sanitise: leaves ordinary text, versions and file names alone", () => {
  const t = "Foundry: 14.371 (build 371)\ndnd5e 5.3.3\nvault.mjs settings.json game.settings";
  assert.equal(R.sanitise(t), t);
});

test("sanitise: four-part versions survive when ip4 is off, addresses with ports never do", () => {
  assert.equal(R.sanitise("mod 1.2.3.4", { ip4: false }), "mod 1.2.3.4");
  assert.equal(R.sanitise("mod 1.2.3.4"), "mod [ip]");
  assert.equal(R.sanitise("at 10.0.0.5:30000", { ip4: false }), "at [ip]");
});

test("errorEntry keeps the message and only our own stack frames, without the host", () => {
  const e = new Error("boom at /home/jane/x");
  e.stack = "Error: boom\n    at a (https://h.example.com/modules/ddt-vault/scripts/vault.mjs:1:2)\n    at b (https://h.example.com/modules/other/x.js:3:4)\n    at c (https://h.example.com/modules/ddt-lmop/y.mjs:5:6)";
  const out = R.errorEntry(e);
  assert.match(out, /^boom at \[path\]/);
  assert.match(out, /at a \(modules\/ddt-vault\/scripts\/vault\.mjs:1:2\)|at modules\/ddt-vault/);
  assert.ok(!out.includes("other/x.js"), "other modules' frames are dropped");
  assert.ok(!out.includes("example.com"));
});

test("error buffer keeps the last 10 only, and isOurs ignores other modules", () => {
  const b = R.createBuffer();
  for (let i = 0; i < 15; i++) b.push({ text: `e${i}` });
  assert.deepEqual(b.list().map((x) => x.text), Array.from({ length: 10 }, (_, i) => `e${i + 5}`));
  assert.ok(R.isOurs("ddt-vault | catalog failed"));
  assert.ok(R.isOurs({ stack: "at x (http://h/modules/ddt-vault/scripts/a.mjs:1:1)" }));
  assert.ok(!R.isOurs("midi-qol | something", { stack: "at x (http://h/modules/midi-qol/a.js:1:1)" }));
});

const io = {
  foundry: "14.371", build: "371", system: { id: "dnd5e", version: "5.3.3" }, patron: { linked: true, level: 2 }, locale: "en", browser: "Chrome 131",
  modules: [{ id: "ddt-vault", version: "0.9.0", active: true }, { id: "off-mod", version: "1", active: false }, { id: "midi-qol", version: "13.0.1.2", active: true }],
  errors: ["first", "second"],
};

test("gatherReport: versions, active modules only, patron yes/no and level, no token", () => {
  const r = R.gatherReport(io);
  assert.match(r.versions, /Foundry: 14\.371 \(build 371\)/);
  assert.match(r.versions, /System: dnd5e 5\.3\.3/);
  assert.match(r.versions, /ddt-vault: 0\.9\.0/);
  assert.match(r.versions, /Patreon linked: yes, level 2/);
  assert.match(r.versions, /midi-qol 13\.0\.1\.2/, "four-part module versions are kept");
  assert.ok(!r.versions.includes("off-mod"));
  assert.equal(r.errors, "first\n\nsecond");
  assert.equal(R.gatherReport({ ...io, errors: [] }).errors, "(none recorded)");
});

test("issueUrl: uses the template and field ids from bug_report.yml, under the limit", () => {
  const yml = fs.readFileSync(new URL("../.github/ISSUE_TEMPLATE/bug_report.yml", import.meta.url), "utf8");
  for (const id of Object.values(R.FIELDS)) assert.match(yml, new RegExp(`id: ${id}\\b`));
  const { url, truncated } = R.issueUrl({ title: "[ddt-vault 0.9.0] it broke", what: "Clicked & failed", versions: "Foundry: 14", errors: "boom" });
  assert.deepEqual(truncated, []);
  const u = new URL(url);
  assert.equal(`${u.origin}${u.pathname}`, "https://github.com/diamond-dice-tavern/DDT-Vault/issues/new");
  assert.equal(u.searchParams.get("template"), "bug_report.yml");
  assert.equal(u.searchParams.get("what"), "Clicked & failed");
  assert.equal(u.searchParams.get("versions"), "Foundry: 14");
  assert.equal(u.searchParams.get("errors"), "boom");
  assert.equal(u.searchParams.get("title"), "[ddt-vault 0.9.0] it broke");
});

test("issueUrl: too long drops errors first, then versions, and says so", () => {
  const big = "x ".repeat(2500);
  const a = R.issueUrl({ title: "t", what: "w", versions: "v", errors: big });
  assert.deepEqual(a.truncated, ["errors"]);
  assert.ok(a.url.length <= R.MAX_URL);
  const b = R.issueUrl({ title: "t", what: "w", versions: big, errors: big });
  assert.deepEqual(b.truncated, ["errors", "versions"]);
  assert.ok(b.url.length <= R.MAX_URL);
  const c = R.issueUrl({ title: "t", what: big.repeat(3), versions: big, errors: big });
  assert.ok(c.url.length <= R.MAX_URL);
  assert.ok(c.truncated.includes("what"));
});

test("issueTitle cuts the description to 60 characters", () => {
  assert.equal(R.issueTitle("0.9.0", "a".repeat(100)), `[ddt-vault 0.9.0] ${"a".repeat(60)}`);
});

test("discordText fits Discord's size, with a note when the errors are cut", () => {
  const out = R.discordText({ title: "T", what: "w", versions: "v".repeat(300), errors: "e".repeat(5000) });
  assert.ok(out.length <= R.DISCORD_MAX);
  assert.match(out, /cut to fit Discord/);
  const small = R.discordText({ title: "T", what: "w", versions: "v", errors: "e" });
  assert.doesNotMatch(small, /cut to fit/);
});

test("knownIssuesFor: only installed modules, not already fixed, not from a later version, safe links", () => {
  const list = [
    { module: "ddt-vault", title: "A", fixedIn: "0.9.1", url: "https://github.com/diamond-dice-tavern/DDT-Vault/issues/1" },
    { module: "ddt-vault", title: "B fixed", fixedIn: "0.9.0" },
    { module: "ddt-vault", title: "C later", since: "1.0.0" },
    { module: "ddt-other", title: "D not installed" },
    { module: "ddt-vault", title: "E open, no fix" },
    { module: "ddt-vault", title: "F bad link", url: "javascript:alert(1)" },
    { module: "ddt-vault" }, null, "x",
  ];
  assert.deepEqual(R.knownIssuesFor(list, new Map([["ddt-vault", "0.9.0"]])).map((i) => i.title), ["A", "E open, no fix"]);
  assert.deepEqual(R.knownIssuesFor(undefined, new Map()), []);
  assert.deepEqual(R.knownIssuesFor({ not: "a list" }, new Map([["ddt-vault", "1"]])), []);
});

test("loadKnownIssues: missing, failing or malformed lists mean nothing", async () => {
  R.resetKnownIssues();
  assert.deepEqual(await R.loadKnownIssues(async () => ({ ok: false })), []);
  R.resetKnownIssues();
  assert.deepEqual(await R.loadKnownIssues(async () => { throw new Error("offline"); }), []);
  R.resetKnownIssues();
  assert.deepEqual(await R.loadKnownIssues(async () => ({ ok: true, json: async () => ({ issues: [{ module: "m", title: "t" }] }) })), [{ module: "m", title: "t" }]);
  R.resetKnownIssues();
});

test("knownIssuesCard: empty is nothing; titles and workarounds are escaped", () => {
  assert.equal(R.knownIssuesCard([]), "");
  const html = R.knownIssuesCard([{ title: "<img onerror=x>", workaround: "a & b", url: "https://github.com/diamond-dice-tavern/DDT-Vault/issues/2" }]);
  assert.ok(!html.includes("<img"));
  assert.match(html, /a &amp; b/);
  assert.match(html, /rel="noopener"/);
});

test("reportHtml: consent text, labelled editable boxes, two buttons, content escaped", () => {
  const html = R.reportHtml({ report: { versions: "<b>v</b>", errors: "e" } });
  assert.match(html, /Nothing is sent until you press a button/);
  assert.equal([...html.matchAll(/<textarea/g)].length, 3);
  for (const id of ["what", "versions", "errors"]) assert.match(html, new RegExp(`<label for="ddt-rep-${id}"`));
  assert.match(html, /data-action="github"/);
  assert.match(html, /data-action="discord"/);
  assert.ok(!html.includes("<b>v</b>"));
});

test("manifest: bugs link and Bug Reporter flag; the toolkit card is GM only and wired", () => {
  assert.equal(manifest.bugs, "https://github.com/diamond-dice-tavern/DDT-Vault/issues");
  assert.equal(manifest.flags.allowBugReporter, true);
  assert.deepEqual(tk.target("tk-report"), { report: true });
  const gm = tk.toolkitTab({ gm: true, patron: { linked: false, level: -1 } });
  const player = tk.toolkitTab({ gm: false, patron: { linked: false, level: -1 }, known: [{ title: "x" }] });
  assert.match(gm, /data-action="tk-report"/);
  assert.doesNotMatch(player, /tk-report|ddt-tk-known/);
  for (const k of Object.keys(lang.DDTVAULT.Report)) assert.ok(lang.DDTVAULT.Report[k], k);
});
