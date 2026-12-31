import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const lang = JSON.parse(fs.readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
globalThis.game = { i18n: { localize: (k) => get(lang, k) ?? k, format: (k) => get(lang, k) ?? k }, settings: { get: () => "" } };
const news = await import("../module/scripts/news.mjs");

const item = (o = {}) => ({ id: "a", date: "2026-12-01", kind: "release", title: "Vault 0.9", text: "Adventures.", url: "https://tavern.woodlandwilds.com/x/", ...o });

test("parseNews: keeps good items, newest first, drops bad ones", () => {
  const out = news.parseNews({ schema: 1, items: [item({ id: "old", date: "2026-11-01" }), item(), item({ id: "bad", url: "http://tavern.woodlandwilds.com/" }), item({ id: "evil", url: "https://evil.example.net/" }), item({ id: "js", url: "javascript:alert(1)" }), item({ id: "kind", kind: "ad" }), { nope: 1 }, null] });
  assert.deepEqual(out.map((i) => i.id), ["a", "old"]);
});

test("parseNews: bad input gives nothing, never throws", () => {
  for (const j of [null, undefined, "x", [], {}, { items: "no" }, { schema: 99, items: [item()] }]) assert.deepEqual(news.parseNews(j), []);
});

test("parseNews: caps the list and lengths", () => {
  const many = Array.from({ length: 30 }, (_, i) => item({ id: `n${i}`, date: `2026-12-${String(i + 1).padStart(2, "0")}` }));
  assert.equal(news.parseNews({ items: many }).length, news.MAX_ITEMS);
  assert.equal(news.parseNews({ items: [item({ title: "x".repeat(500) })] }).length, 0);
});

test("safeUrl: https and our domains only", () => {
  assert.ok(news.safeUrl("https://tavern.woodlandwilds.com/a"));
  assert.ok(news.safeUrl("https://vault.woodlandwilds.com/a"));
  assert.ok(news.safeUrl("https://www.patreon.com/c/example"));
  assert.ok(news.safeUrl("https://github.com/diamond-dice-tavern/DDT-Vault/releases"));
  assert.equal(news.safeUrl("https://github.com/someone-else/x"), false);
  assert.equal(news.safeUrl("https://tavern.woodlandwilds.com.evil.example/"), false);
  assert.equal(news.safeUrl("https://user:pw@tavern.woodlandwilds.com/"), false);
  assert.equal(news.safeUrl("not a url"), false);
});

test("unseen: newer than the last visit; first visit shows the newest few", () => {
  const items = news.parseNews({ items: [item({ id: "1", date: "2026-12-01" }), item({ id: "2", date: "2026-12-10" }), item({ id: "3", date: "2026-12-20" })] });
  assert.deepEqual(news.unseen(items, "2026-12-05").map((i) => i.id), ["3", "2"]);
  assert.deepEqual(news.unseen(items, "2026-12-20"), []);
  assert.equal(news.unseen(items, "").length, 3);
  assert.deepEqual(news.unseen(items, "garbage").map((i) => i.id), ["3", "2", "1"]);
});

test("filterNews: Patreon items drop when opted out", () => {
  const items = news.parseNews({ items: [item({ id: "p", kind: "patreon", url: "https://www.patreon.com/c/example" }), item()] });
  assert.equal(news.filterNews(items, { patreon: false }).length, 1);
  assert.equal(news.filterNews(items, { patreon: true }).length, 2);
});

test("newsStrip: GM only, escaped, safe links, empty when nothing is new or opted out", () => {
  const items = news.parseNews({ items: [item({ title: "A <b>bold</b> & \"q\"", text: "<img src=x onerror=alert(1)>" })] });
  const html = news.newsStrip(items, { gm: true });
  assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.equal(news.newsStrip(items, { gm: false }), "");
  assert.equal(news.newsStrip([], { gm: true }), "");
  assert.match(html, /data-action="tk-news-seen"/);
});

test("loadNews: silent on every failure, and sends nothing identifying", async () => {
  const calls = [];
  const bad = [async () => { throw new Error("offline"); }, async () => ({ ok: false }), async () => ({ ok: true, json: async () => { throw new Error("bad json"); } }), async () => ({ ok: true, json: async () => ({ items: "x" }) })];
  for (const f of bad) assert.deepEqual(await news.loadNews(f), []);
  const f = async (url, opts) => { calls.push([url, opts]); return { ok: true, json: async () => ({ items: [item()] }) }; };
  assert.equal((await news.loadNews(f)).length, 1);
  assert.equal(calls[0][0], news.NEWS_URL);
  assert.equal(calls[0][1].credentials, "omit");
  assert.equal(calls[0][1].referrerPolicy, "no-referrer");
  assert.ok(calls[0][1].signal, "has a timeout signal");
});

test("every news string exists in en.json", () => {
  for (const k of ["Title", "Seen", "OptNews", "OptNewsHint", "OptPatreon", "OptPatreonHint"]) assert.ok(get(lang, `DDTVAULT.News.${k}`) ?? get(lang, `DDTVAULT.Settings.News.${k}`), k);
});

test("the news file is read from the bucket host, which sends the CORS header (the site's copy does not)", () => {
  assert.equal(news.NEWS_URL, "https://vault.woodlandwilds.com/news.json");
  assert.ok(news.safeUrl(news.NEWS_URL));
});

test("unseen: a later item from the same day still shows after Seen (6)", () => {
  const first = news.parseNews({ items: [item({ id: "1", date: "2026-12-20" })] });
  const seen = news.seenValue(first);
  assert.deepEqual(news.unseen(first, seen), []);
  const later = news.parseNews({ items: [item({ id: "2", date: "2026-12-20" }), item({ id: "1", date: "2026-12-20" })] });
  assert.deepEqual(news.unseen(later, seen).map((i) => i.id), ["2"]);
  assert.deepEqual(news.unseen(later, "2026-12-19").map((i) => i.id).sort(), ["1", "2"], "an old stored date still works");
  assert.match(news.seenValue([]), /^\d{4}-\d{2}-\d{2}$/);
});
