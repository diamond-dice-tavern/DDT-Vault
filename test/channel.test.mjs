import test from "node:test";
import assert from "node:assert/strict";

let channel, patronSaved = {};
const registered = {};
globalThis.game = {
  settings: {
    get: (_m, k) => { if (k === "patron") return patronSaved; if (k === "contentChannel") { if (channel instanceof Error) throw channel; return channel; } return undefined; },
    set: async (_m, _k, v) => { patronSaved = v; },
    register: (_m, k, cfg) => { registered[k] = cfg; },
  },
  modules: new Map([["ddt-vault", { version: "0.14.0" }]]),
};
const c = await import("../module/scripts/channel.mjs");
const p = await import("../module/scripts/patron.mjs");
const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body, blob: async () => new Blob(["x"]) });
const pass = (level) => `${Buffer.from(JSON.stringify({ sub: "u", level, iat: Date.now(), exp: Date.now() + 864e5 })).toString("base64url")}.sig`;

test("channel: only exactly 'alpha' is alpha; unset, stray values and a throwing settings store are release", () => {
  for (const v of [undefined, "", "release", "ALPHA", "alpha/", "ddt-vault/tokens", true]) { channel = v; assert.equal(c.contentChannel(), "release", String(v)); }
  channel = new Error("not registered"); assert.equal(c.contentChannel(), "release");
  channel = "alpha"; assert.equal(c.contentChannel(), "alpha");
});

test("hostBase and workerArtPath: release keeps today's addresses, alpha adds the alpha/ prefix", () => {
  assert.equal(c.hostBase("release"), "https://vault.woodlandwilds.com/");
  assert.equal(c.hostBase("alpha"), "https://vault.woodlandwilds.com/alpha/");
  assert.equal(c.workerArtPath("release"), "/art/");
  assert.equal(c.workerArtPath("alpha"), "/alpha/art/");
  channel = "release"; assert.equal(c.hostBase(), "https://vault.woodlandwilds.com/");
  channel = "alpha"; assert.equal(c.hostBase(), "https://vault.woodlandwilds.com/alpha/");
});

test("the setting is listed only on an alpha build or with ?ddt-alpha", () => {
  assert.equal(c.channelVisible({ version: "0.13.0" }), false);
  assert.equal(c.channelVisible({ version: "0.14.0-rc.1" }), false);
  assert.equal(c.channelVisible({ version: "0.13.0", search: "?join=1" }), false);
  assert.equal(c.channelVisible({ version: "0.14.0-alpha.1" }), true);
  assert.equal(c.channelVisible({ version: "0.14.0-alpha" }), true);
  assert.equal(c.channelVisible({ version: "0.13.0", search: "?ddt-alpha" }), true);
  assert.equal(c.channelVisible({}), false);
  c.registerChannelSetting({ version: "0.13.0", search: "" });
  const s = registered.contentChannel;
  assert.deepEqual([s.scope, s.config, s.restricted, s.default, s.requiresReload, Object.keys(s.choices)], ["world", false, true, "release", true, ["release", "alpha"]]);
  c.registerChannelSetting({ version: "0.14.0-alpha.2", search: "" });
  assert.equal(registered.contentChannel.config, true);
});

test("changing the content channel forgets the live keys", () => {
  c.registerChannelSetting({ version: "0.14.0-alpha.2", search: "" });
  c.resetLiveKeys(); c.noteLiveKeys({ liveKeys: ["fx.abc.json"] });
  channel = "alpha";
  assert.equal(c.prefixFor("alpha", "fx.abc.json"), "");
  registered.contentChannel.onChange("release");
  assert.equal(c.prefixFor("alpha", "fx.abc.json"), "alpha/");
});

test("patron lists and files follow the channel; release URLs are unchanged", async () => {
  const urls = [];
  const fetcher = async (u) => { urls.push(u); return res(200, { packs: [], creatures: [], tiers: [] }); };
  channel = "release";
  p.resetPremium(); p.resetFree();
  await p.loadPremium({ fetcher }); await p.loadFree({ fetcher });
  assert.deepEqual(urls.splice(0), [p.PREMIUM_CATALOG, p.FREE_INDEX]);
  channel = "alpha";
  p.resetPremium(); p.resetFree();
  await p.loadPremium({ fetcher }); await p.loadFree({ fetcher });
  assert.deepEqual(urls.splice(0), ["https://vault.woodlandwilds.com/alpha/premium.json", "https://vault.woodlandwilds.com/alpha/packs/free/index.json"]);
  await p.fetchFree({ files: { bundle: "t0/packs/starter/bundle-0123456789.json" } }, "bundle", { fetcher });
  assert.equal(urls.pop(), "https://vault.woodlandwilds.com/alpha/packs/free/t0/packs/starter/bundle-0123456789.json");
  assert.equal(p.freeBase(), "https://vault.woodlandwilds.com/alpha/packs/free");
});

test("premium files: alpha asks the sign-in service's /alpha/art/ path with the same pass", async () => {
  patronSaved = { pass: pass(1) };
  const c1 = { files: { webm: "t1/art/gate-guardian-0123456789.webm" } };
  let seen;
  const fetcher = async (u, init) => { seen = [u, init.headers.Authorization]; return res(200); };
  channel = "alpha";
  await p.fetchPremium(c1, "webm", { fetcher });
  assert.equal(seen[0], "https://patron.woodlandwilds.com/alpha/art/t1/art/gate-guardian-0123456789.webm");
  assert.match(seen[1], /^Bearer /);
  channel = "release";
  await p.fetchPremium(c1, "webm", { fetcher });
  assert.equal(seen[0], "https://patron.woodlandwilds.com/art/t1/art/gate-guardian-0123456789.webm");
});

// ---- live keys: an alpha list may name files that exist only at their live key (the workshop did not upload them again) ----
test("live keys: an alpha list's liveKeys are read from the live address, the rest from alpha/; release ignores them", async () => {
  const KEY = "t0/packs/starter/bundle-0123456789.json", NEW = "t0/packs/starter/thumb-0123456789.webp";
  const fetcher = async () => res(200, { packs: [], liveKeys: [KEY] });
  const urls = [], get = async (u) => { urls.push(u); return res(200); };
  channel = "alpha";
  c.resetLiveKeys(); p.resetFree();
  await p.loadFree({ fetcher });
  await p.fetchFree({ files: { bundle: KEY, thumb: NEW } }, "bundle", { fetcher: get });
  await p.fetchFree({ files: { bundle: KEY, thumb: NEW } }, "thumb", { fetcher: get });
  assert.deepEqual(urls.splice(0), [`https://vault.woodlandwilds.com/packs/free/${KEY}`, `https://vault.woodlandwilds.com/alpha/packs/free/${NEW}`]);
  assert.equal(p.freeFileUrl(KEY), `https://vault.woodlandwilds.com/packs/free/${KEY}`);
  assert.equal(c.hostBase("alpha", "fx/a.webm"), "https://vault.woodlandwilds.com/alpha/");
  c.noteLiveKeys({ liveKeys: ["fx/a.webm"] });
  assert.equal(c.hostBase("alpha", "fx/a.webm"), "https://vault.woodlandwilds.com/");
  assert.equal(c.hostBase("release", "fx/b.webm"), "https://vault.woodlandwilds.com/");
  assert.equal(c.workerArtPath("alpha", "fx/a.webm"), "/art/");
  assert.equal(c.workerArtPath("alpha", "fx/b.webm"), "/alpha/art/");
  channel = "release";
  assert.equal(p.freeFileUrl(NEW), `https://vault.woodlandwilds.com/packs/free/${NEW}`);
});

test("live keys: premium files named live go through /art/, the others /alpha/art/", async () => {
  patronSaved = { pass: pass(1) };
  const L1 = "t1/art/old-0123456789.webm", N1 = "t1/art/new-0123456789.webm";
  c.resetLiveKeys(); c.noteLiveKeys({ liveKeys: [L1] });
  const seen = [], fetcher = async (u) => { seen.push(u); return res(200); };
  channel = "alpha";
  await p.fetchPremium({ files: { webm: L1 } }, "webm", { fetcher });
  await p.fetchPremium({ files: { webm: N1 } }, "webm", { fetcher });
  assert.deepEqual(seen, [`https://patron.woodlandwilds.com/art/${L1}`, `https://patron.woodlandwilds.com/alpha/art/${N1}`]);
  channel = "release";
});

test("live keys: only clean keys are accepted, anything else (a path trick, an alpha/ key, a non-string) is dropped", () => {
  c.resetLiveKeys();
  c.noteLiveKeys({ liveKeys: ["fx/ok-0123456789.webm", "../x", "fx/../x", "alpha/fx/x", "/abs", "a b", 7, null, "x\\y", ""] });
  channel = "alpha";
  assert.equal(c.hostBase("alpha", "fx/ok-0123456789.webm"), "https://vault.woodlandwilds.com/");
  for (const k of ["../x", "fx/../x", "alpha/fx/x", "/abs", "a b", "x\\y", ""]) assert.equal(c.hostBase("alpha", k), "https://vault.woodlandwilds.com/alpha/", k);
  c.noteLiveKeys(null); c.noteLiveKeys({ liveKeys: "fx/zz" });
  channel = "release";
});
