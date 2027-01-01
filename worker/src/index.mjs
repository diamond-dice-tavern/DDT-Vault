/**
 * The Vault's Patreon link, a Cloudflare Worker at patron.woodlandwilds.com.
 *
 * The Foundry module never sees a Patreon token or our client secret. It opens /login in a popup with a random nonce,
 * the patron signs in at Patreon, /callback checks their membership of our campaign and leaves a signed pass under that
 * nonce, and the module collects it from /pass with the short code the "Linked" page shows (so a sign-in link someone
 * else crafted cannot hand them the pass: they never see that page). The pass names a level (0 free member, 1 and up for paid tiers) and an
 * expiry; /art serves files from the private premium bucket to a valid pass whose level reaches the file's level
 * (keys start "t<level>/"); /alpha/art serves the staged copies under alpha/ the same way. /check renews a pass from the refresh token kept here, so the module can re-check
 * membership every couple of weeks without a new sign-in.
 *
 * Bindings: KV (short-lived states and nonces, refresh tokens), PREMIUM (private R2 bucket; also holds schedule/), VAULT (the public R2 bucket, written by the scheduled releases below).
 * Secrets: PATREON_CLIENT_ID, PATREON_CLIENT_SECRET, PASS_KEY (HMAC key). Secret NOTIFY_WEBHOOK (optional, Discord). Vars: CAMPAIGN_ID, CREATOR_ID, STAFF (optional comma list of Patreon user ids who may read /alpha/art), TIERS
 * (JSON { "<Patreon tier id>": level }), REDIRECT_URI, PATREON_PAGE.
 */
const PATREON = "https://www.patreon.com";
const PASS_DAYS = 14, RENEW_DAYS = 120, NONCE = /^[0-9a-f]{32}$/;
const enc = new TextEncoder();

const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function hmac(env, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(env.PASS_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
/** Constant-time compare of two strings. */
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function makePass(env, sub, level, now = Date.now()) {
  const body = b64u(enc.encode(JSON.stringify({ sub, level, iat: now, exp: now + PASS_DAYS * 864e5 })));
  return `${body}.${await hmac(env, body)}`;
}
/** The pass's claims when its signature holds; null otherwise. Expiry is the caller's business. */
export async function readPass(env, pass) {
  if (typeof pass !== "string" || pass.length > 1000) return null;
  const [body, sig] = pass.split(".");
  if (!body || !sig || !same(sig, await hmac(env, body))) return null;
  try { return JSON.parse(new TextDecoder().decode(unb64u(body))); } catch { return null; }
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400" };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
const page = (title, text, status = 200) => new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>body{font-family:Georgia,serif;background:#141217;color:#e8dcc4;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:32rem;padding:2rem;text-align:center}h1{color:#d9a441}</style></head>
<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
const bearer = (req) => (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");

/** Patreon's token endpoint: a code or a refresh token in, tokens out. */
async function tokens(env, params) {
  const res = await fetch(`${PATREON}/api/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...params, client_id: env.PATREON_CLIENT_ID, client_secret: env.PATREON_CLIENT_SECRET }),
  });
  if (!res.ok) throw new Error(`token ${res.status}`);
  return res.json();
}

/** The user's id and level in our campaign, from Patreon's identity endpoint. */
export async function membership(env, accessToken) {
  const q = new URLSearchParams({ include: "memberships.currently_entitled_tiers,memberships.campaign", "fields[member]": "patron_status", "fields[user]": "vanity" });
  const res = await fetch(`${PATREON}/api/oauth2/v2/identity?${q}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`identity ${res.status}`);
  const j = await res.json(), id = j?.data?.id;
  if (!id) throw new Error("identity: no user");
  const tiers = JSON.parse(env.TIERS || "{}"), top = Math.max(0, ...Object.values(tiers));
  if (env.CREATOR_ID && id === env.CREATOR_ID) return { id, level: top, member: true };
  const included = j.included ?? [];
  const memberIds = (j.data.relationships?.memberships?.data ?? []).map((m) => m.id);
  let level = -1;
  for (const m of included.filter((x) => x.type === "member" && memberIds.includes(x.id))) {
    if (m.relationships?.campaign?.data?.id !== env.CAMPAIGN_ID) continue;
    const entitled = (m.relationships?.currently_entitled_tiers?.data ?? []).map((t) => tiers[t.id]).filter((n) => typeof n === "number");
    // Free members follow the campaign with no paid tier; a lapsed paid patron is "former_patron" or "declined_patron".
    const paid = m.attributes?.patron_status === "active_patron" ? Math.max(0, ...entitled) : 0;
    level = Math.max(level, paid);
  }
  return { id, level, member: level >= 0 };
}

/** The OAuth state: the nonce and an expiry, signed. Nothing is stored before sign-in, so /login costs no KV write. */
export async function makeState(env, nonce, now = Date.now()) {
  const body = b64u(enc.encode(`${nonce}.${now + 600_000}`));
  return `${body}.${await hmac(env, `state:${body}`)}`;
}
export async function readState(env, state, now = Date.now()) {
  if (typeof state !== "string" || state.length > 300) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig || !same(sig, await hmac(env, `state:${body}`))) return null;
  try {
    const [nonce, exp] = new TextDecoder().decode(unb64u(body)).split(".");
    return NONCE.test(nonce) && Number(exp) > now ? nonce : null;
  } catch { return null; }
}

async function login(req, env, url) {
  const nonce = url.searchParams.get("nonce") ?? "";
  if (!NONCE.test(nonce)) return page("Link failed", "This link is missing its code. Start again from the Vault in Foundry.", 400);
  const state = await makeState(env, nonce);
  const q = new URLSearchParams({ response_type: "code", client_id: env.PATREON_CLIENT_ID, redirect_uri: env.REDIRECT_URI, scope: "identity identity.memberships", state });
  return Response.redirect(`${PATREON}/oauth2/authorize?${q}`, 302);
}

/** A short code for the patron to type into the Vault: no look-alike letters, shown as ABC-DEF. */
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", MAX_TRIES = 5;
export function makeCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}
const showCode = (c) => `${c.slice(0, 3)}-${c.slice(3)}`;
const linkedPage = (code, member, env) => page(member ? "Linked" : "Linked, not a member yet",
  `${member ? "Your Patreon is linked." : `You are signed in, but not a member of our Patreon yet. <a href="${env.PATREON_PAGE}" style="color:#d9a441">Join here</a>, then press Check Patreon in the Vault.`}
  Type this code into the Vault in Foundry to finish:</p><p style="font:700 34px/1.2 Consolas,monospace;letter-spacing:.12em;color:#f0d08c;margin:18px 0">${showCode(code)}</p><p style="font-size:14px;opacity:.75">Only type it into a Vault you opened yourself. If you did not start this, close this window: nothing is linked without the code.`);

async function callback(req, env, url) {
  const state = url.searchParams.get("state") ?? "", code = url.searchParams.get("code") ?? "";
  const nonce = await readState(env, state);
  if (!nonce) return page("Link expired", "That sign-in took too long. Start again from the Vault in Foundry.", 400);
  // A pass already waiting for this code means the sign-in finished once: a reload must not mint another.
  const waiting = await env.KV.get(`nonce:${nonce}`, "json");
  if (waiting?.code) return linkedPage(waiting.code, waiting.member, env);
  if (!code) return page("Not linked", "Patreon did not allow the link. You can close this window.", 400);
  try {
    const t = await tokens(env, { grant_type: "authorization_code", code, redirect_uri: env.REDIRECT_URI });
    const m = await membership(env, t.access_token);
    if (t.refresh_token) await env.KV.put(`user:${m.id}`, JSON.stringify({ refresh: t.refresh_token }), { expirationTtl: RENEW_DAYS * 86400 });
    const pass = await makePass(env, m.id, m.level), linkCode = makeCode();
    await env.KV.put(`nonce:${nonce}`, JSON.stringify({ pass, code: linkCode, member: m.member, tries: 0 }), { expirationTtl: 600 });
    return linkedPage(linkCode, m.member, env);
  } catch {
    return page("Link failed", "Patreon could not be reached just now. Close this window and try again in a minute.", 502);
  }
}

/**
 * Without a code: 202 while the sign-in is still going, then 200 { ready: true }. With the code the "Linked" page
 * showed: the pass, once. A wrong code is counted; after five, the waiting pass is thrown away.
 */
async function collect(req, env, url) {
  const nonce = url.searchParams.get("nonce") ?? "", code = (url.searchParams.get("code") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!NONCE.test(nonce)) return json({ error: "bad nonce" }, 400);
  const w = await env.KV.get(`nonce:${nonce}`, "json");
  if (!w?.pass) return json({ pending: true }, 202);
  if (!code) return json({ ready: true });
  if (!same(code, w.code)) {
    if (++w.tries >= MAX_TRIES) { await env.KV.delete(`nonce:${nonce}`); return json({ error: "expired" }, 410); }
    await env.KV.put(`nonce:${nonce}`, JSON.stringify(w), { expirationTtl: 600 });
    return json({ error: "code", left: MAX_TRIES - w.tries }, 403);
  }
  await env.KV.delete(`nonce:${nonce}`);
  return json({ pass: w.pass });
}

async function check(req, env) {
  const claims = await readPass(env, bearer(req));
  if (!claims || Date.now() - claims.iat > RENEW_DAYS * 864e5) return json({ error: "relink" }, 401);
  const saved = await env.KV.get(`user:${claims.sub}`, "json");
  if (!saved?.refresh) return json({ error: "relink" }, 401);
  try {
    const t = await tokens(env, { grant_type: "refresh_token", refresh_token: saved.refresh });
    const m = await membership(env, t.access_token);
    await env.KV.put(`user:${m.id}`, JSON.stringify({ refresh: t.refresh_token ?? saved.refresh }), { expirationTtl: RENEW_DAYS * 86400 });
    return json({ pass: await makePass(env, m.id, m.level) });
  } catch (e) {
    return /token 4/.test(e.message) ? json({ error: "relink" }, 401) : json({ error: "patreon unavailable" }, 502);
  }
}

/**
 * /art/<key> serves the live object <key>; /alpha/art/<key> serves the staged copy alpha/<key> (the test server's alpha
 * channel), for staff only (staged work must not reach paying patrons), with the same pass and level checks: the level still comes from the key's own t<level>/ start.
 */
/** Staff: the creator, plus the Patreon user ids in the STAFF var (comma list). Staged work is theirs alone. */
export const isStaff = (env, sub) => !!sub && (sub === env.CREATOR_ID || String(env.STAFF ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(sub));

async function art(req, env, url, prefix = "") {
  let key;
  try { key = decodeURIComponent(url.pathname.slice(`/${prefix}art/`.length)); } catch { return json({ error: "not found" }, 404); }
  const m = /^t(\d)\/[a-z0-9-]+(\/[a-z0-9-]+)*\.(webm|png|webp|json)$/.exec(key);
  if (!m) return json({ error: "not found" }, 404);
  const claims = await readPass(env, bearer(req));
  if (!claims || claims.exp < Date.now()) return json({ error: "relink" }, 401);
  if (prefix && !isStaff(env, claims.sub)) return json({ error: "staff only" }, 403);
  if (claims.level < Number(m[1])) return json({ error: "tier" }, 403);
  const obj = await env.PREMIUM.get(`${prefix}${key}`);
  if (!obj) return json({ error: "not found" }, 404);
  const headers = new Headers(CORS);
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "private, max-age=3600");
  return new Response(obj.body, { headers });
}

// ---- Scheduled releases (cron every 5 minutes) -------------------------------------------------------------------------
// tools/release/schedule.mjs push --go leaves schedule/<id>.json in the PRIVATE bucket: the merged lists (each with the sha256 of
// the live list it was built from), the news item and the GM's approval. Here, when "at" has come: re-check the approval, refuse
// if a live list changed since (and say so), write the lists then the news item to the PUBLIC bucket (binding VAULT), and post to
// the Discord webhook NOTIFY_WEBHOOK (optional). A T-24h reminder names the Patreon post. Due entries that failed for a passing
// reason are retried on every tick for two hours; every write is idempotent (a list already equal to its body is left alone).
// schedule/status.json records what happened (states: pending, released, retrying, refused, expired).
const SCHEDULE_LISTS = ["fx.json", "packs/free/index.json", "premium.json"];
const RETRY_MS = 2 * 3600_000, REMIND_MS = 24 * 3600_000, LIST_CACHE = "public, max-age=300";
class Refusal extends Error {}
async function sha256(text) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join(""); }

async function notify(env, text) {
  if (!env.NOTIFY_WEBHOOK) return;
  try { await fetch(env.NOTIFY_WEBHOOK, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: text.slice(0, 1900) }) }); } catch { /* a missed notice must not stop a release */ }
}

/** Writes one due entry's lists and news. Throws Refusal for a reason that retrying will not cure. */
async function release(env, doc) {
  if (doc.approved !== true) throw new Refusal("no longer approved");
  if (!Array.isArray(doc.lists)) throw new Refusal("no lists");
  if (!doc.lists.length && !doc.news?.title) throw new Refusal("nothing to write: no lists and no news");
  const todo = [];
  for (const l of doc.lists) {
    if (!SCHEDULE_LISTS.includes(l?.to) || typeof l.body !== "string" || typeof l.liveHash !== "string") throw new Refusal(`bad list ${l?.to}`);
    const cur = await env.VAULT.get(l.to), text = cur ? await cur.text() : null;
    if (text === l.body) continue; // already written (a retry)
    if ((text === null ? "none" : await sha256(text)) !== l.liveHash) throw new Refusal(`${l.to} changed since this was scheduled: push it again`);
    todo.push(l);
  }
  for (const l of todo) await env.VAULT.put(l.to, l.body, { httpMetadata: { contentType: "application/json", cacheControl: LIST_CACHE } });
  const n = doc.news;
  if (n?.title) {
    const cur = await env.VAULT.get("news.json"), src = cur ? JSON.parse(await cur.text()) : { schema: 1, items: [] };
    const items = Array.isArray(src) ? src : src.items ?? [];
    if (!items.some((i) => i.id === (n.id ?? doc.id))) {
      const item = { id: n.id ?? doc.id, date: String(doc.at).slice(0, 10), kind: n.kind ?? "release", title: n.title, text: n.text, url: n.url };
      const out = Array.isArray(src) ? [item, ...items] : { ...src, items: [item, ...items] };
      await env.VAULT.put("news.json", JSON.stringify(out, null, 1) + "\n", { httpMetadata: { contentType: "application/json", cacheControl: LIST_CACHE } });
    }
  }
}

/** One cron tick. Exported for tests; now and the webhook are injectable through env and the argument. */
export async function runSchedule(env, now = Date.now()) {
  const listing = await env.PREMIUM.list({ prefix: "schedule/" });
  const keys = (listing.objects ?? []).map((o) => o.key).filter((k) => k.endsWith(".json") && k !== "schedule/status.json");
  const stObj = await env.PREMIUM.get("schedule/status.json");
  const status = stObj ? JSON.parse(await stObj.text()) : { items: {} };
  status.items ??= {};
  let changed = false;
  const set = (id, patch) => { status.items[id] = { ...status.items[id], ...patch }; changed = true; };
  for (const key of keys) {
    const obj = await env.PREMIUM.get(key);
    if (!obj) continue;
    let doc;
    try { doc = JSON.parse(await obj.text()); } catch { continue; }
    const id = doc.id, at = Date.parse(doc.at);
    if (!id || Number.isNaN(at)) continue;
    let st = status.items[id];
    if (st && st.pushed !== doc.pushed) { delete status.items[id]; st = undefined; changed = true; } // pushed again: a fresh start
    if (["released", "refused", "expired"].includes(st?.state)) continue;
    if (!st) set(id, { state: "pending", at: doc.at, pushed: doc.pushed });
    if (now < at) {
      if (at - now <= REMIND_MS && !status.items[id].reminded) {
        set(id, { reminded: true });
        await notify(env, `Reminder: ${id} goes live at ${doc.at}. Post on Patreon: ${doc.patreonPost ?? "(no post named)"}.`);
      }
      continue;
    }
    if (now > at + RETRY_MS) { set(id, { state: "expired", reason: "not released within 2 hours" }); await notify(env, `failed: ${id} was not released within 2 hours of ${doc.at}`); continue; }
    try {
      await release(env, doc);
      set(id, { state: "released", releasedAt: new Date(now).toISOString(), reason: undefined });
      await notify(env, `released: ${id} is live (${doc.news?.title ?? id}). Patreon post: ${doc.patreonPost ?? "-"}`);
    } catch (e) {
      const reason = String(e.message ?? e).slice(0, 300), terminal = e instanceof Refusal, was = status.items[id].reason;
      set(id, { state: terminal ? "refused" : "retrying", reason });
      if (terminal || was !== reason) await notify(env, `failed: ${id}: ${reason}${terminal ? "" : " (retrying)"}`);
    }
  }
  if (changed) {
    status.checkedAt = new Date(now).toISOString();
    await env.PREMIUM.put("schedule/status.json", JSON.stringify(status), { httpMetadata: { contentType: "application/json" } });
  }
  return status;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method === "GET" && url.pathname === "/login") return login(req, env, url);
    if (req.method === "GET" && url.pathname === "/callback") return callback(req, env, url);
    if (req.method === "GET" && url.pathname === "/pass") return collect(req, env, url);
    if (req.method === "POST" && url.pathname === "/check") return check(req, env);
    if (req.method === "GET" && url.pathname.startsWith("/art/")) return art(req, env, url);
    if (req.method === "GET" && url.pathname.startsWith("/alpha/art/")) return art(req, env, url, "alpha/");
    if (url.pathname === "/") return page("Diamond Dice Tavern Vault", "This address links Patreon members to the Vault module in Foundry VTT. There is nothing to see here.");
    return json({ error: "not found" }, 404);
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(runSchedule(env)); },
};
