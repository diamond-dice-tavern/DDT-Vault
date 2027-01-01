/**
 * The Patreon link. Premium tokens are our own creations, for patrons of Diamond Dice Tavern; everything built on
 * official material stays free in the main catalog. The module holds only a signed pass from our sign-in service
 * (patron.woodlandwilds.com): never a Patreon password or token. The pass names a level (0 free member, 1 and up for
 * paid tiers) and lasts two weeks; the Vault renews it quietly when it runs out, and "Check Patreon" renews it now.
 * What a GM downloaded while linked stays in their data folder after a membership ends.
 */
import { hostBase, workerArtPath, noteLiveKeys } from "./channel.mjs";

const ID = "ddt-vault";
export const AUTH = "https://patron.woodlandwilds.com";
export const PREMIUM_CATALOG = "https://vault.woodlandwilds.com/premium.json";
/** Free packs (tier 0): a public index and files, fetched with no pass and no Patreon link. */
export const FREE_BASE = "https://vault.woodlandwilds.com/packs/free";
export const FREE_INDEX = `${FREE_BASE}/index.json`;
/** The same three addresses for the world's content channel (release: the constants above; alpha: under alpha/). */
export const premiumCatalogUrl = (ch) => `${hostBase(ch)}premium.json`;
export const freeBase = (ch) => `${hostBase(ch)}packs/free`;
export const freeIndexUrl = (ch) => `${freeBase(ch)}/index.json`;
/** One free pack file (a list-native key such as t0/packs/<slug>/...): its live address when the alpha list marks it live. */
export const freeFileUrl = (key, ch) => `${hostBase(ch, key)}packs/free/${key}`;
// A pass can take up to a minute to become readable after the sign-in (Cloudflare KV caches a miss): keep asking
// that long after the Patreon window closes.
const POLL_MS = 2000, POLL_FOR = 5 * 60_000, AFTER_CLOSE = 70_000;

const get = () => game.settings.get(ID, "patron") ?? {};
const put = (v) => game.settings.set(ID, "patron", v);

/** The pass's claims, read without checking the signature (the server checks it on every use). */
export function claims(pass) {
  try {
    const body = String(pass).split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const c = JSON.parse(atob(body));
    return typeof c.level === "number" && typeof c.exp === "number" ? c : null;
  } catch { return null; }
}

/** { linked, level, exp, expired, checkedAt } for the window. Level -1: linked but not a member. */
export function status(now = Date.now()) {
  const s = get(), c = s.pass ? claims(s.pass) : null;
  if (!c) return { linked: false, level: -1 };
  return { linked: true, level: c.level, exp: c.exp, expired: c.exp <= now, checkedAt: s.checkedAt ?? c.iat };
}
/** The level a creature needs is in reach. */
export const unlocked = (c, st = status()) => st.linked && !st.expired && st.level >= (c.tier ?? 1);

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * Sign in at Patreon in a popup, then collect the pass the service leaves under our random code, with the short code
 * the "Linked" page shows (askCode asks the GM for it; it resolves with the text, or null when they cancel). Resolves with the new
 * status, or throws when the window closed with no pass, or the sign-in ran out of time. The Foundry desktop app sends
 * the address to the system browser and gives no window back: then it simply keeps asking until the pass comes.
 */
export async function link({ open = (u) => window.open(u, "ddt-vault-patreon", "width=520,height=760"), fetcher = fetch, askCode } = {}) {
  const nonce = hex(16);
  const popup = open(`${AUTH}/login?nonce=${nonce}`);
  const until = Date.now() + POLL_FOR;
  let closedAt = 0;
  while (Date.now() < until) {
    await wait(POLL_MS);
    const res = await fetcher(`${AUTH}/pass?nonce=${nonce}`, { cache: "no-store" }).catch(() => null);
    if (res?.status === 200) {
      // Signed in: now the code from the "Linked" page releases the pass (a wrong one may be typed again, up to five times).
      let wrong = false;
      for (;;) {
        const typed = await askCode?.(wrong);
        if (!typed) throw new Error("cancelled");
        const r = await fetcher(`${AUTH}/pass?nonce=${nonce}&code=${encodeURIComponent(typed)}`, { cache: "no-store" }).catch(() => null);
        if (r?.status === 200) {
          const { pass } = await r.json();
          if (!claims(pass)) throw new Error("bad pass");
          await put({ pass, checkedAt: Date.now() });
          return status();
        }
        if (r?.status === 403) { wrong = true; continue; }
        throw new Error(r?.status === 410 ? "expired" : "failed");
      }
    }
    // A closed popup may have finished just before closing: keep asking for a while.
    if (popup?.closed) { closedAt ||= Date.now(); if (Date.now() - closedAt > AFTER_CLOSE) throw new Error("closed"); }
  }
  throw new Error("timeout");
}

/** Renew the pass from the service (membership re-read at Patreon). "relink" when the link no longer works. */
export async function check({ fetcher = fetch } = {}) {
  const s = get();
  if (!s.pass) return "relink";
  let res;
  try { res = await fetcher(`${AUTH}/check`, { method: "POST", headers: { Authorization: `Bearer ${s.pass}` }, cache: "no-store" }); }
  catch { return "offline"; }
  // Refused: forget the pass only once it has run out (another tab may have renewed it a moment ago).
  if (res.status === 401) { if (status().expired) await put({}); return "relink"; }
  if (!res.ok) return "offline";
  const { pass } = await res.json();
  if (!claims(pass)) return "offline";
  await put({ pass, checkedAt: Date.now() });
  return "ok";
}

export const unlink = () => put({});

/** On load: renew a pass that has run out, quietly (about every two weeks). */
export async function autoCheck() {
  const st = status();
  if (st.linked && st.expired) return check();
  return null;
}

/** The premium catalog (public: names, levels and thumbnails only; the token files need a pass). */
const valid = (c) => !!c && typeof c.slug === "string" && /^[a-z0-9-]+$/.test(c.slug) && typeof c.name === "string" && typeof c.rev === "string"
  && Number.isInteger(c.tier) && c.tier >= 0 && c.tier <= 9
  && ["webm", "png"].every((k) => typeof c.files?.[k] === "string" && new RegExp(`^t${c.tier}/art/${c.slug}-[0-9a-f]{10}\\.${k}$`).test(c.files[k]))
  && typeof c.files.thumb === "string" && new RegExp(`^premium/${c.slug}-[0-9a-f]{10}\\.webp$`).test(c.files.thumb)
  && typeof c.scale === "number" && c.scale > 0 && c.scale <= 10 && typeof c.lock === "boolean"
  // An actor recipe is optional: a creation without one still downloads its token.
  && (c.files.actor == null || (typeof c.files.actor === "string" && new RegExp(`^t${c.tier}/art/${c.slug}-actor-[0-9a-f]{10}\\.json$`).test(c.files.actor)));
/** A premium pack: its bundle (scenes, actors, items, journal) needs the pass; its thumbnail is public. */
export const validPack = (p) => !!p && typeof p.slug === "string" && /^[a-z0-9-]+$/.test(p.slug) && typeof p.name === "string" && typeof p.rev === "string"
  && Number.isInteger(p.tier) && p.tier >= 0 && p.tier <= 9
  && typeof p.files?.bundle === "string" && new RegExp(`^t${p.tier}/packs/${p.slug}/bundle-[0-9a-f]{10}\\.json$`).test(p.files.bundle)
  && typeof p.files.thumb === "string" && new RegExp(`^premium/pack-${p.slug}-[0-9a-f]{10}\\.webp$`).test(p.files.thumb)
  // "owners": the packs whose items and journals this pack may share (the bundle's "owner" fields must name one of them)
  && (p.owners == null || (Array.isArray(p.owners) && p.owners.length <= 8 && p.owners.every((o) => typeof o === "string" && /^[a-z0-9-]+$/.test(o))));
/** A pack's owners that are not itself and are real slugs of this catalog (anything else cannot be shared from). */
const withRealOwners = (packs) => { const slugs = new Set(packs.map((x) => x.slug)); return packs.map((x) => (x.owners ? { ...x, owners: x.owners.filter((o) => o !== x.slug && slugs.has(o)) } : x)); };
let premium;
export async function loadPremium({ fetcher = fetch } = {}) {
  if (premium) return premium;
  try {
    const res = await fetcher(premiumCatalogUrl(), { cache: "no-cache" });
    const j = res.ok ? await res.json() : null;
    noteLiveKeys(j);
    premium = { tiers: Array.isArray(j?.tiers) ? j.tiers.filter((t) => Number.isInteger(t?.level) && typeof t.title === "string") : [],
      creatures: (Array.isArray(j?.creatures) ? j.creatures : []).filter(valid).map((c) => ({ ...c, premium: true })),
      packs: withRealOwners((Array.isArray(j?.packs) ? j.packs : []).filter(validPack)) };
  } catch { premium = { tiers: [], creatures: [], packs: [] }; }
  return premium;
}
export const resetPremium = () => { premium = undefined; };

/** One premium token file, with the pass. Throws "relink" or "tier" so the window can say why. */
export async function fetchPremium(c, kind, { fetcher = fetch } = {}) {
  const { pass } = get();
  if (!pass) throw new Error("relink");
  const res = await fetcher(`${AUTH}${workerArtPath(undefined, c.files[kind])}${c.files[kind]}`, { headers: { Authorization: `Bearer ${pass}` } });
  if (res.status === 401) throw new Error("relink");
  if (res.status === 403) throw new Error("tier");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

/** A free pack's index entry: tier 0, files under its own t0/packs/<slug>/ folder. */
export const validFreePack = (p) => !!p && typeof p.slug === "string" && /^[a-z0-9-]+$/.test(p.slug) && typeof p.name === "string" && typeof p.rev === "string"
  && p.tier === 0 && typeof p.files?.bundle === "string" && new RegExp(`^t0/packs/${p.slug}/bundle-[0-9a-f]{10}\\.json$`).test(p.files.bundle)
  && (p.notice == null || (typeof p.notice === "string" && p.notice.length <= 1000))
  && (p.files.thumb == null || (typeof p.files.thumb === "string" && new RegExp(`^t0/packs/${p.slug}/thumb-[0-9a-f]{10}\\.webp$`).test(p.files.thumb)));
let free;
/** The free index: { packs } with only the valid entries. Empty (so the card says "coming soon") when it is missing or unreadable. */
export async function loadFree({ fetcher = fetch } = {}) {
  if (free) return free;
  try {
    const res = await fetcher(freeIndexUrl(), { cache: "no-cache" });
    const j = res.ok ? await res.json() : null;
    noteLiveKeys(j);
    free = { packs: (Array.isArray(j?.packs) ? j.packs : []).filter(validFreePack) };
  } catch { free = { packs: [] }; }
  return free;
}
export const resetFree = () => { free = undefined; };

/** One file of a free pack: no pass, no credentials. Only keys inside the pack's own t0 folder are ever fetched. */
export async function fetchFree(c, kind, { fetcher = fetch } = {}) {
  const key = c.files?.[kind];
  if (typeof key !== "string" || !/^t0\/packs\/[a-z0-9-]+\/[a-z0-9.-]+$/.test(key) || key.includes("..")) throw new Error("bad key");
  const res = await fetcher(freeFileUrl(key), { credentials: "omit" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

/** Where a pack's files come from: tier 0 is free and public, anything else needs the pass. */
export const fetchPack = (c, kind, opts) => (c.tier === 0 ? fetchFree(c, kind, opts) : fetchPremium(c, kind, opts));
