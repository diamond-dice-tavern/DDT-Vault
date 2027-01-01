import test from "node:test";
import assert from "node:assert/strict";

let saved = {};
globalThis.game = { settings: { get: (_m, k) => (k === "patron" ? saved : undefined), set: async (_m, _k, v) => { saved = v; } } };
const p = await import("../module/scripts/patron.mjs");
const pass = (level, exp = Date.now() + 864e5) => `${Buffer.from(JSON.stringify({ sub: "u", level, iat: Date.now(), exp })).toString("base64url")}.sig`;
const res = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body, blob: async () => new Blob(["x"]) });

test("status and unlocked follow the pass: level, expiry, not linked", () => {
  saved = {};
  assert.equal(p.status().linked, false);
  saved = { pass: pass(1) };
  assert.deepEqual([p.status().linked, p.status().level, p.status().expired], [true, 1, false]);
  assert.equal(p.unlocked({ tier: 1 }), true);
  assert.equal(p.unlocked({ tier: 2 }), false);
  saved = { pass: pass(2, Date.now() - 1) };
  assert.equal(p.unlocked({ tier: 1 }), false, "an expired pass unlocks nothing until checked");
  saved = { pass: "garbage" };
  assert.equal(p.status().linked, false);
});

test("link: opens the sign-in with a random code, then stores the pass it collects", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  saved = {};
  let opened, polls = 0;
  const asked = [];
  const fetcher = async (url) => {
    if (url.includes("&code=")) return url.endsWith("code=K7Q-4MX") ? res(200, { pass: pass(1, 9e12) }) : res(403, { error: "code" });
    assert.match(url, /\/pass\?nonce=[0-9a-f]{32}$/);
    return ++polls < 2 ? res(202, { pending: true }) : res(200, { ready: true });
  };
  const askCode = async (wrong) => { asked.push(wrong); return asked.length === 1 ? "WRONG1" : "K7Q-4MX"; };
  const done = p.link({ open: (u) => { opened = u; return { closed: false }; }, fetcher, askCode });
  for (let i = 0; i < 3; i++) { await Promise.resolve(); t.mock.timers.tick(2000); await new Promise((r) => setImmediate(r)); }
  const st = await done;
  assert.match(opened, /^https:\/\/patron\.woodlandwilds\.com\/login\?nonce=[0-9a-f]{32}$/);
  assert.equal(st.level, 1);
  assert.equal(p.claims(saved.pass).level, 1);
  assert.deepEqual(asked, [false, true], "asked again after a wrong code");
  // The desktop app opens the system browser and returns no window: keep asking until the pass comes.
  saved = {}; polls = 0;
  asked.length = 0;
  const desk = p.link({ open: () => null, fetcher, askCode });
  for (let i = 0; i < 3; i++) { await Promise.resolve(); t.mock.timers.tick(2000); await new Promise((r) => setImmediate(r)); }
  assert.equal((await desk).level, 1);
});

test("check: renews, forgets a dead link, and keeps access when Patreon is unreachable", async () => {
  saved = { pass: pass(1) };
  assert.equal(await p.check({ fetcher: async (_u, init) => { assert.match(init.headers.Authorization, /^Bearer /); return res(200, { pass: pass(2) }); } }), "ok");
  assert.equal(p.status().level, 2);
  assert.equal(await p.check({ fetcher: async () => { throw new Error("offline"); } }), "offline");
  assert.equal(p.status().level, 2, "offline keeps the pass");
  assert.equal(await p.check({ fetcher: async () => res(401, {}) }), "relink");
  assert.equal(p.status().linked, true, "a refusal keeps a pass that is still good (another tab may have renewed it)");
  saved = { pass: pass(1, Date.now() - 1) };
  assert.equal(await p.check({ fetcher: async () => res(401, {}) }), "relink");
  assert.equal(p.status().linked, false, "an expired, refused pass is forgotten");
});

test("premium catalog: only well-formed entries; files need the pass and the tier", async () => {
  p.resetPremium();
  const good = { slug: "gate-guardian", name: "Gate Guardian", rev: "1", tier: 1, scale: 1.4, lock: true, files: { webm: "t1/art/gate-guardian-0123456789.webm", png: "t1/art/gate-guardian-0123456789.png", thumb: "premium/gate-guardian-0123456789.webp" } };
  const bad = { ...good, slug: "sneaky", files: { ...good.files, webm: "art/sneaky-0123456789.webm" } };
  const cat = await p.loadPremium({ fetcher: async () => res(200, { tiers: [{ level: 1, title: "Adventurer" }], creatures: [good, bad] }) });
  assert.deepEqual(cat.creatures.map((c) => c.slug), ["gate-guardian"]);
  assert.equal(cat.creatures[0].premium, true);
  saved = {};
  await assert.rejects(p.fetchPremium(good, "webm", { fetcher: async () => res(200) }), /relink/);
  saved = { pass: pass(1) };
  await assert.rejects(p.fetchPremium(good, "webm", { fetcher: async () => res(403) }), /tier/);
  const blob = await p.fetchPremium(good, "webm", { fetcher: async (url, init) => { assert.equal(url, "https://patron.woodlandwilds.com/art/t1/art/gate-guardian-0123456789.webm"); assert.match(init.headers.Authorization, /^Bearer /); return res(200); } });
  assert.ok(blob instanceof Blob);
});

test("premium catalog: packs and actor recipes are read only when their keys are in the right folders", async () => {
  const creature = (extra = {}) => ({ slug: "varrin", name: "Varrin", rev: "r", tier: 1, scale: 1, lock: true,
    files: { webm: "t1/art/varrin-0123456789.webm", png: "t1/art/varrin-0123456789.png", thumb: "premium/varrin-0123456789.webp", ...extra } });
  const packOf = (extra = {}) => ({ slug: "demo", name: "Demo", rev: "r", tier: 1, files: { bundle: "t1/packs/demo/bundle-0123456789.json", thumb: "premium/pack-demo-0123456789.webp", ...extra } });
  p.resetPremium();
  const body = { tiers: [], creatures: [creature(), creature({ actor: "t1/art/varrin-actor-0123456789.json" }), { ...creature({ actor: "t1/art/other-actor-0123456789.json" }), slug: "varrin" }, { ...creature({ actor: "https://x.example/a.json" }), slug: "varrin" }],
    packs: [packOf(), packOf({ bundle: "t2/packs/demo/bundle-0123456789.json" }), { ...packOf({ bundle: "t1/packs/demo/../bundle-0123456789.json" }) }, { ...packOf(), slug: "Bad Slug" }] };
  const out = await p.loadPremium({ fetcher: async () => res(200, body) });
  assert.equal(out.creatures.length, 2, "a recipe key must be this creature's own, in its own level's art folder");
  assert.equal(out.creatures[1].files.actor, "t1/art/varrin-actor-0123456789.json");
  assert.equal(out.packs.length, 1);
  p.resetPremium();
  assert.deepEqual((await p.loadPremium({ fetcher: async () => res(404, {}) })).packs, [], "an unreachable catalog has no packs");
  p.resetPremium();
});

const freePack = { slug: "starter", name: "Starter", rev: "r1", tier: 0, files: { bundle: "t0/packs/starter/bundle-0123456789.json", thumb: "t0/packs/starter/thumb-0123456789.webp" } };

test("validFreePack: tier 0 only, files inside its own t0 folder", () => {
  assert.ok(p.validFreePack(freePack));
  assert.ok(p.validFreePack({ ...freePack, files: { bundle: freePack.files.bundle } }), "the thumbnail is optional");
  assert.ok(!p.validFreePack({ ...freePack, tier: 1 }), "a paid pack is never read from the free index");
  assert.ok(!p.validFreePack({ ...freePack, files: { bundle: "t1/packs/starter/bundle-0123456789.json" } }));
  assert.ok(!p.validFreePack({ ...freePack, files: { bundle: "t0/packs/other/bundle-0123456789.json" } }));
  assert.ok(!p.validFreePack({ ...freePack, slug: "../x" }));
  assert.ok(!p.validFreePack(null));
});

test("loadFree: keeps valid entries, and is empty (coming soon) when the index is missing or broken", async () => {
  p.resetFree();
  const urls = [];
  const ok = await p.loadFree({ fetcher: async (u) => { urls.push(u); return res(200, { packs: [freePack, { ...freePack, tier: 2 }, { nope: 1 }] }); } });
  assert.deepEqual(ok.packs.map((x) => x.slug), ["starter"]);
  assert.deepEqual(urls, ["https://vault.woodlandwilds.com/packs/free/index.json"]);
  for (const f of [async () => res(404), async () => { throw new Error("offline"); }, async () => res(200, { packs: "x" })]) {
    p.resetFree();
    assert.deepEqual((await p.loadFree({ fetcher: f })).packs, []);
  }
  p.resetFree();
});

test("fetchPack: tier 0 comes from the public bucket with no pass, paid tiers keep the pass", async () => {
  saved = {};
  let seen;
  const blob = await p.fetchPack(freePack, "bundle", { fetcher: async (u, init) => { seen = { u, init }; return res(200); } });
  assert.equal(seen.u, "https://vault.woodlandwilds.com/packs/free/t0/packs/starter/bundle-0123456789.json");
  assert.equal(seen.init.headers, undefined, "no Authorization header");
  assert.equal(await blob.text(), "x");
  await assert.rejects(p.fetchPack(freePack, "bundle", { fetcher: async () => res(404) }), /HTTP 404/);
  for (const bad of ["t1/packs/starter/b-0123456789.json", "t0/packs/starter/../../x.json", "https://evil.example/x.json"]) {
    await assert.rejects(p.fetchPack({ tier: 0, files: { bundle: bad } }, "bundle", { fetcher: async () => res(200) }), /bad key/);
  }
  await assert.rejects(p.fetchPack({ tier: 1, files: { bundle: "t1/packs/x/bundle-0123456789.json" } }, "bundle", { fetcher: async () => res(200) }), /relink/, "a paid pack with no pass is refused");
});

test("packs: an 'owners' list names the packs whose documents this pack may share; only real catalog slugs stay, never itself", async () => {
  const res = (status, body) => ({ status, ok: status < 400, json: async () => body });
  const mk = (slug, extra = {}) => ({ slug, name: slug, rev: "r", tier: 1, files: { bundle: `t1/packs/${slug}/bundle-0123456789.json`, thumb: `premium/pack-${slug}-0123456789.webp` }, ...extra });
  p.resetPremium();
  const out = await p.loadPremium({ fetcher: async () => res(200, { packs: [mk("lantern-fair-items"), mk("lantern-fair", { owners: ["lantern-fair-items", "not-in-catalog", "lantern-fair"] })] }) });
  assert.deepEqual(out.packs.find((x) => x.slug === "lantern-fair").owners, ["lantern-fair-items"]);
  assert.equal(out.packs.find((x) => x.slug === "lantern-fair-items").owners, undefined);
  p.resetPremium();
  assert.equal((await p.loadPremium({ fetcher: async () => res(200, { packs: [mk("a", { owners: "b" })] }) })).packs.length, 0, "owners must be a list of slugs");
  p.resetPremium();
  assert.equal((await p.loadPremium({ fetcher: async () => res(200, { packs: [mk("a", { owners: ["Bad Slug!"] })] }) })).packs.length, 0);
  p.resetPremium();
});
