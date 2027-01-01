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

// ---- scheduled releases ----
const bucket = (init = {}) => {
  const m = new Map(Object.entries(init)), puts = [];
  return {
    m, puts,
    get: async (k) => (m.has(k) ? { text: async () => m.get(k) } : null),
    put: async (k, v, o) => { m.set(k, v); puts.push({ k, o }); },
    list: async ({ prefix }) => ({ objects: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
};
async function sha(text) { return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString("hex"); }
const AT = "2027-01-14T10:00:00+00:00", AT_MS = Date.parse(AT);
async function sched(over = {}, liveText = '{"live":1}\n') {
  const body = '{"live":1,"new":2}\n';
  const doc = { schema: 1, id: "fair", at: AT, patreonPost: "Fair post", approved: true, pushed: "p1", news: { id: "fair", kind: "adventure", title: "Fair", text: "T", url: "https://www.patreon.com/x" },
    lists: [{ to: "premium.json", body, liveHash: await sha('{"live":1}\n') }], ...over };
  const premium = bucket({ "schedule/fair.json": JSON.stringify(doc) }), vault = bucket({ "premium.json": liveText, "news.json": JSON.stringify({ schema: 1, items: [{ id: "old", date: "2026-12-01" }] }) });
  const posts = [];
  globalThis.fetch = async (u, init) => { posts.push({ u: String(u), body: JSON.parse(init.body).content }); return new Response("", { status: 204 }); };
  return { env: env({ PREMIUM: premium, VAULT: vault, NOTIFY_WEBHOOK: "https://discord.example/hook" }), premium, vault, posts, body };
}
const state = (s) => JSON.parse(s.premium.m.get("schedule/status.json")).items.fair;

test("scheduled: nothing happens before the time; a T-24h reminder names the post, once", async () => {
  const { runSchedule } = await import("../worker/src/index.mjs");
  const s = await sched();
  await runSchedule(s.env, AT_MS - 3 * 864e5);
  assert.equal(s.vault.puts.length, 0);
  assert.equal(s.posts.length, 0, "too early for a reminder");
  await runSchedule(s.env, AT_MS - 3600_000);
  await runSchedule(s.env, AT_MS - 1800_000);
  assert.equal(s.posts.length, 1);
  assert.match(s.posts[0].body, /Reminder.*fair.*Fair post/);
  assert.equal(s.vault.puts.length, 0);
});

test("scheduled: at the time it writes the list with the same cache header, prepends the news dated by the entry, posts, and is idempotent", async () => {
  const { runSchedule } = await import("../worker/src/index.mjs");
  const s = await sched();
  await runSchedule(s.env, AT_MS + 60_000);
  assert.equal(s.vault.m.get("premium.json"), s.body);
  assert.equal(s.vault.puts.find((p) => p.k === "premium.json").o.httpMetadata.cacheControl, "public, max-age=300");
  const news = JSON.parse(s.vault.m.get("news.json"));
  assert.deepEqual(news.items.map((i) => i.id), ["fair", "old"]);
  assert.equal(news.items[0].date, "2027-01-14");
  assert.equal(state(s).state, "released");
  assert.match(s.posts.at(-1).body, /^released: fair/);
  const puts = s.vault.puts.length, posts = s.posts.length;
  await runSchedule(s.env, AT_MS + 10 * 60_000);
  assert.equal(s.vault.puts.length, puts, "a released entry is never written again");
  assert.equal(s.posts.length, posts);
});

test("scheduled: a live list that changed since the push is refused with an alert, nothing written", async () => {
  const { runSchedule } = await import("../worker/src/index.mjs");
  const s = await sched({}, '{"someone":"edited"}\n');
  await runSchedule(s.env, AT_MS + 60_000);
  assert.equal(s.vault.puts.length, 0);
  assert.equal(state(s).state, "refused");
  assert.match(s.posts[0].body, /^failed: fair: premium.json changed since/);
  await runSchedule(s.env, AT_MS + 600_000);
  assert.equal(s.posts.length, 1, "one alert, not one every tick");
});

test("scheduled: an entry no longer approved is not released", async () => {
  const { runSchedule } = await import("../worker/src/index.mjs");
  const s = await sched({ approved: false });
  await runSchedule(s.env, AT_MS + 60_000);
  assert.equal(s.vault.puts.length, 0);
  assert.match(state(s).reason, /no longer approved/);
});

test("scheduled: a passing failure is retried for two hours, then expires; a half-done release resumes", async () => {
  const { runSchedule } = await import("../worker/src/index.mjs");
  const s = await sched();
  let fail = true;
  const put = s.vault.put;
  s.vault.put = async (...a) => { if (fail) throw new Error("r2 down"); return put(...a); };
  await runSchedule(s.env, AT_MS + 60_000);
  assert.equal(state(s).state, "retrying");
  assert.match(s.posts[0].body, /failed: fair: r2 down \(retrying\)/);
  await runSchedule(s.env, AT_MS + 360_000);
  assert.equal(s.posts.length, 1, "the same reason is not announced again");
  fail = false;
  await runSchedule(s.env, AT_MS + 660_000);
  assert.equal(state(s).state, "released");
  const e = await sched();
  e.vault.put = async () => { throw new Error("r2 down"); };
  await runSchedule(e.env, AT_MS + 60_000);
  await runSchedule(e.env, AT_MS + 3 * 3600_000);
  assert.equal(state(e).state, "expired");
  assert.match(e.posts.at(-1).body, /not released within 2 hours/);
});

test("scheduled: no webhook is fine; pushing the entry again starts it fresh; the cron handler runs it", async () => {
  const { runSchedule } = await import("../worker/src/index.mjs");
  const past = new Date(Date.now() - 120_000).toISOString();
  const s = await sched({ at: past }, '{"x":1}\n');
  delete s.env.NOTIFY_WEBHOOK;
  await runSchedule(s.env, Date.parse(past) + 60_000);
  assert.equal(state(s).state, "refused");
  assert.equal(s.posts.length, 0);
  s.vault.m.set("premium.json", '{"live":1}\n');
  s.premium.m.set("schedule/fair.json", JSON.stringify({ ...JSON.parse(s.premium.m.get("schedule/fair.json")), pushed: "p2" }));
  const waits = [];
  await worker.scheduled({}, s.env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(state(s).state, "released", "re-pushed doc released (the entry is due by the real clock)");
});

test("scheduled: a news-only entry writes just the news; no lists and no news is refused", async () => {
  const { runSchedule } = await import("../worker/src/index.mjs");
  const s = await sched({ lists: [] });
  await runSchedule(s.env, AT_MS + 60_000);
  assert.deepEqual(s.vault.puts.map((p) => p.k), ["news.json"]);
  assert.equal(state(s).state, "released");
  const n = await sched({ lists: [], news: undefined });
  await runSchedule(n.env, AT_MS + 60_000);
  assert.equal(n.vault.puts.length, 0);
  assert.match(state(n).reason, /nothing to write/);
});
