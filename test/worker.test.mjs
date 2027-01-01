import test from "node:test";
import assert from "node:assert/strict";
import worker, { makePass, readPass, membership, makeState, readState } from "../worker/src/index.mjs";

const kv = () => {
  const m = new Map();
  return { m, get: async (k, type) => (m.has(k) ? (type === "json" ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } };
};
const env = (extra = {}) => ({
  KV: kv(), PASS_KEY: "test-key", PATREON_CLIENT_ID: "cid", PATREON_CLIENT_SECRET: "secret", CAMPAIGN_ID: "c1", CREATOR_ID: "creator",
  TIERS: JSON.stringify({ free: 0, t1: 1, t2: 2 }), REDIRECT_URI: "https://patron.example/callback", PATREON_PAGE: "https://www.patreon.com/x",
  PREMIUM: { get: async (k) => (k === "t1/art/gate-guardian-0123456789.webm" ? { body: "VIDEO", writeHttpMetadata: (h) => h.set("Content-Type", "video/webm") }
    : /^t[12]\/(packs\/lost-ancients\/(bundle|map-gate)|art\/varrin-actor)-0123456789\.(json|webp)$/.test(k) ? { body: k, writeHttpMetadata: (h) => h.set("Content-Type", k.endsWith(".json") ? "application/json" : "image/webp") } : null) },
  ...extra,
});
const call = (e, path, init) => worker.fetch(new Request(`https://patron.example${path}`, init), e);
const identity = (id, members = []) => ({
  data: { id, relationships: { memberships: { data: members.map((m) => ({ id: m.id, type: "member" })) } } },
  included: members.map((m) => ({ id: m.id, type: "member", attributes: { patron_status: m.status }, relationships: { campaign: { data: { id: m.campaign } }, currently_entitled_tiers: { data: m.tiers.map((t) => ({ id: t })) } } })),
});
function patreon(ident, { tokenStatus = 200 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith("/api/oauth2/token")) return new Response(JSON.stringify({ access_token: "at", refresh_token: "rt2" }), { status: tokenStatus });
    if (String(url).includes("/api/oauth2/v2/identity")) return new Response(JSON.stringify(ident), { status: 200 });
    throw new Error(`unexpected ${url} ${init?.method}`);
  };
  return calls;
}

test("a pass signs and verifies, and a changed pass does not", async () => {
  const e = env(), pass = await makePass(e, "u1", 2);
  assert.equal((await readPass(e, pass)).level, 2);
  const [body, sig] = pass.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "u1", level: 9, iat: Date.now(), exp: Date.now() + 1e9 })).toString("base64url");
  assert.equal(await readPass(e, `${forged}.${sig}`), null);
  assert.equal(await readPass(env({ PASS_KEY: "other" }), pass), null);
  assert.equal(await readPass(e, `${body}`), null);
});

test("membership: tiers map to levels; former patrons, other campaigns and strangers do not count", async () => {
  const e = env();
  patreon(identity("u1", [{ id: "m1", status: "active_patron", campaign: "c1", tiers: ["t2"] }]));
  assert.deepEqual(await membership(e, "at"), { id: "u1", level: 2, member: true });
  patreon(identity("u2", [{ id: "m2", status: "former_patron", campaign: "c1", tiers: ["t2"] }]));
  assert.equal((await membership(e, "at")).level, 0, "a lapsed patron still follows: free level");
  patreon(identity("u3", [{ id: "m3", status: "active_patron", campaign: "other", tiers: ["t2"] }]));
  assert.deepEqual(await membership(e, "at"), { id: "u3", level: -1, member: false });
  patreon(identity("creator"));
  assert.equal((await membership(e, "at")).level, 2, "the creator sees everything");
});

test("login -> callback -> pass: the nonce gets one pass, once", async () => {
  const e = env(), nonce = "ab".repeat(16);
  const r1 = await call(e, `/login?nonce=${nonce}`);
  assert.equal(r1.status, 302);
  const to = new URL(r1.headers.get("Location"));
  assert.equal(to.origin + to.pathname, "https://www.patreon.com/oauth2/authorize");
  assert.equal(to.searchParams.get("scope"), "identity identity.memberships");
  assert.ok(!to.toString().includes("secret"));
  const state = to.searchParams.get("state");
  assert.equal((await call(e, `/pass?nonce=${nonce}`)).status, 202, "pending before the sign-in");
  patreon(identity("u1", [{ id: "m1", status: "active_patron", campaign: "c1", tiers: ["t1"] }]));
  const r2 = await call(e, `/callback?state=${state}&code=xyz`);
  assert.equal(r2.status, 200);
  const html = await r2.text(), code = JSON.parse(e.KV.m.get(`nonce:${nonce}`)).code;
  assert.match(html, /Linked/);
  assert.ok(html.includes(`${code.slice(0, 3)}-${code.slice(3)}`), "the Linked page shows the code");
  assert.deepEqual(await (await call(e, `/pass?nonce=${nonce}`)).json(), { ready: true }, "no pass without the code");
  const wrong = await call(e, `/pass?nonce=${nonce}&code=AAAAAA`);
  assert.equal(wrong.status, 403);
  assert.equal((await wrong.json()).left, 4);
  const r3 = await call(e, `/pass?nonce=${nonce}&code=${code.slice(0, 3)}-${code.slice(3).toLowerCase()}`);
  const { pass } = await r3.json();
  assert.equal((await readPass(e, pass)).level, 1);
  assert.equal((await call(e, `/pass?nonce=${nonce}&code=${code}`)).status, 202, "a pass is handed out once");
  assert.equal(JSON.parse(e.KV.m.get("user:u1")).refresh, "rt2");
  assert.equal([...e.KV.m.keys()].filter((k) => k.startsWith("state:")).length, 0, "/login stores nothing");
});

test("state: signed, expires in 10 minutes, and a changed state is refused; a reload before collection mints no second pass", async () => {
  const e = env(), nonce = "ef".repeat(16);
  const st = await makeState(e, nonce);
  assert.equal(await readState(e, st), nonce);
  assert.equal(await readState(e, st, Date.now() + 601_000), null, "expired");
  assert.equal(await readState(env({ PASS_KEY: "other" }), st), null, "signed with another key");
  const [, sig] = st.split(".");
  assert.equal(await readState(e, `${Buffer.from(`${"00".repeat(16)}.${Date.now() + 1e6}`).toString("base64url")}.${sig}`), null, "another nonce, same signature");
  patreon(identity("u1", [{ id: "m1", status: "active_patron", campaign: "c1", tiers: ["t1"] }]));
  assert.equal((await call(e, `/callback?state=${st}&code=a`)).status, 200);
  const first = e.KV.m.get(`nonce:${nonce}`);
  const again = await call(e, `/callback?state=${st}&code=a`);
  assert.equal(again.status, 200);
  assert.equal(e.KV.m.get(`nonce:${nonce}`), first, "the waiting pass is kept, not replaced");
  const c = JSON.parse(first).code;
  assert.ok((await again.text()).includes(`${c.slice(0, 3)}-${c.slice(3)}`), "a reload shows the same code");
  for (let i = 0; i < 5; i++) await call(e, `/pass?nonce=${nonce}&code=WRONG${i}`);
  assert.equal((await call(e, `/pass?nonce=${nonce}&code=${c}`)).status, 202, "five wrong codes throw the pass away");
  assert.equal((await call(e, "/callback?state=garbage&code=a")).status, 400);
  assert.equal((await call(e, "/art/%E0", {})).status, 404, "a malformed path is a plain 404");
});

test("login refuses a missing or malformed nonce", async () => {
  assert.equal((await call(env(), "/login")).status, 400);
  assert.equal((await call(env(), "/login?nonce=../../x")).status, 400);
  assert.equal((await call(env(), "/pass?nonce=zz")).status, 400);
});

test("art: needs a valid, unexpired pass at the file's level", async () => {
  const e = env(), key = "/art/t1/art/gate-guardian-0123456789.webm";
  assert.equal((await call(e, key)).status, 401);
  const low = await makePass(e, "u", 0), ok = await makePass(e, "u", 1), old = await makePass(e, "u", 2, Date.now() - 30 * 864e5);
  assert.equal((await call(e, key, { headers: { Authorization: `Bearer ${low}` } })).status, 403);
  assert.equal((await call(e, key, { headers: { Authorization: `Bearer ${old}` } })).status, 401);
  const r = await call(e, key, { headers: { Authorization: `Bearer ${ok}` } });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "VIDEO");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal((await call(e, "/art/t1/../secret.json", { headers: { Authorization: `Bearer ${ok}` } })).status, 404);
  assert.equal((await call(e, "/art/t1/art/missing-0123456789.webm", { headers: { Authorization: `Bearer ${ok}` } })).status, 404);
});

test("art: serves a pack's bundle and maps and a creation's actor recipe at their level", async () => {
  const e = env(), ok = await makePass(e, "u", 1), auth = { headers: { Authorization: `Bearer ${ok}` } };
  for (const key of ["t1/packs/lost-ancients/bundle-0123456789.json", "t1/packs/lost-ancients/map-gate-0123456789.webp", "t1/art/varrin-actor-0123456789.json"]) {
    const r = await call(e, `/art/${key}`, auth);
    assert.equal(r.status, 200, key);
    assert.equal(await r.text(), key);
  }
  assert.equal((await call(e, "/art/t2/packs/lost-ancients/bundle-0123456789.json", auth)).status, 403, "a pack at a higher level needs that level");
  assert.equal((await call(e, "/art/t1/packs/lost-ancients/bundle-0123456789.json")).status, 401);
  assert.equal((await call(e, "/art/t1/packs/lost-ancients/bundle-0123456789.jpg", auth)).status, 404, "only the served kinds");
});

test("alpha art: staff only (the creator or STAFF ids); serves alpha/<key> with the level checks, never the live object", async () => {
  const asked = [];
  const e = env({ STAFF: "tester1, tester2", PREMIUM: { get: async (k) => { asked.push(k); return k === "alpha/t1/art/gate-guardian-0123456789.webm" ? { body: "ALPHA", writeHttpMetadata: () => {} } : null; } } });
  const key = "/alpha/art/t1/art/gate-guardian-0123456789.webm";
  // A paying patron who is not staff must not read staged work, whatever their level.
  for (const sub of ["u", "tester"]) {
    const p = await makePass(e, sub, 2);
    assert.equal((await call(e, key, { headers: { Authorization: `Bearer ${p}` } })).status, 403, `${sub} is not staff`);
  }
  assert.deepEqual(asked, [], "a non-staff pass never reaches the bucket");
  assert.equal((await call(env({ STAFF: undefined }), key, { headers: { Authorization: `Bearer ${await makePass(e, "tester1", 2)}` } })).status, 403, "no STAFF var: only the creator");
  assert.equal((await call(e, key, { headers: { Authorization: `Bearer ${await makePass(e, "tester2", 1)}` } })).status, 200, "a STAFF id works");
  asked.length = 0;
  const low = await makePass(e, "creator", 0), ok = await makePass(e, "creator", 1), old = await makePass(e, "creator", 2, Date.now() - 30 * 864e5);
  assert.equal((await call(e, key)).status, 401);
  assert.equal((await call(e, key, { headers: { Authorization: `Bearer ${low}` } })).status, 403);
  assert.equal((await call(e, key, { headers: { Authorization: `Bearer ${old}` } })).status, 401);
  const r = await call(e, key, { headers: { Authorization: `Bearer ${ok}` } });
  assert.equal(r.status, 200);
  assert.equal(await r.text(), "ALPHA");
  assert.deepEqual(asked, ["alpha/t1/art/gate-guardian-0123456789.webm"], "only the alpha copy is read");
  assert.equal((await call(e, "/art/t1/art/gate-guardian-0123456789.webm", { headers: { Authorization: `Bearer ${ok}` } })).status, 404, "the live path never reads an alpha object");
  for (const bad of ["/alpha/art/alpha/t1/art/x-0123456789.webm", "/alpha/art/t1/../x.json", "/alpha/art/%E0", "/alpha/t1/art/gate-guardian-0123456789.webm"])
    assert.equal((await call(e, bad, { headers: { Authorization: `Bearer ${ok}` } })).status, 404, bad);
});

test("check: renews from the stored refresh token; unknown or very old passes must relink", async () => {
  const e = env();
  e.KV.m.set("user:u1", JSON.stringify({ refresh: "rt1" }));
  patreon(identity("u1", [{ id: "m1", status: "active_patron", campaign: "c1", tiers: ["t2"] }]));
  const expired = await makePass(e, "u1", 1, Date.now() - 20 * 864e5);
  const r = await call(e, "/check", { method: "POST", headers: { Authorization: `Bearer ${expired}` } });
  assert.equal(r.status, 200);
  assert.equal((await readPass(e, (await r.json()).pass)).level, 2, "an upgrade shows at the next check");
  const stranger = await makePass(e, "nobody", 1);
  assert.equal((await call(e, "/check", { method: "POST", headers: { Authorization: `Bearer ${stranger}` } })).status, 401);
  const ancient = await makePass(e, "u1", 1, Date.now() - 200 * 864e5);
  assert.equal((await call(e, "/check", { method: "POST", headers: { Authorization: `Bearer ${ancient}` } })).status, 401);
  patreon(identity("u1"), { tokenStatus: 400 });
  assert.equal((await call(e, "/check", { method: "POST", headers: { Authorization: `Bearer ${expired}` } })).status, 401, "a revoked link relinks");
});
