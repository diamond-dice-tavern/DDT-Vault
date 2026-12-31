/**
 * What's new: a GM-only "New since your last visit" strip at the top of the Toolkit, read from news.json on the Vault host (the bucket copy sends the CORS header the site's copy lacks).
 * One GET with no cookies, no identifiers and no referrer; silent on any failure. The last-seen date is a client setting
 * that never leaves this browser. Every field is checked and escaped: the file comes from the network.
 */
import { ID, L, esc } from "./catalog.mjs";

export const NEWS_URL = "https://vault.woodlandwilds.com/news.json";
export const MAX_ITEMS = 12;
const KINDS = ["release", "tokens", "patreon", "theme", "adventure"];
const HOSTS = new Set(["tavern.woodlandwilds.com", "vault.woodlandwilds.com", "patreon.com", "www.patreon.com"]);
const FIRST_VISIT = 3;

/** https only, to our own domains (and our GitHub organisation). */
export function safeUrl(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== "https:" || x.username || x.password) return false;
    if (x.hostname === "github.com") return x.pathname.toLowerCase().startsWith("/diamond-dice-tavern/");
    return HOSTS.has(x.hostname);
  } catch { return false; }
}

const text = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max;
/** The usable items, newest first. Bad items are dropped one by one; a bad file gives an empty list. */
export function parseNews(j) {
  if (!j || typeof j !== "object" || Array.isArray(j) || !Array.isArray(j.items) || (j.schema ?? 1) > 1) return [];
  return j.items
    .filter((i) => i && typeof i === "object" && text(i.id, 60) && /^\d{4}-\d{2}-\d{2}/.test(i.date ?? "") && !Number.isNaN(Date.parse(i.date))
      && KINDS.includes(i.kind) && text(i.title, 120) && text(i.text, 300) && safeUrl(i.url))
    .map((i) => ({ id: i.id, date: i.date, kind: i.kind, title: i.title, text: i.text, url: i.url }))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, MAX_ITEMS);
}

const SEEN_IDS = "ids:";
/** What "seen" stores: the ids of the items shown (an old install may still hold a plain date, which unseen() also reads). */
export const seenValue = (items) => (items.length ? SEEN_IDS + items.map((i) => i.id).join(",") : new Date().toISOString().slice(0, 10));

/** Items newer than the last visit; with no valid last visit, the newest few. */
export function unseen(items, lastSeen) {
  if (typeof lastSeen === "string" && lastSeen.startsWith(SEEN_IDS)) { // ids seen: a later item of the same day still shows
    const have = new Set(lastSeen.slice(SEEN_IDS.length).split(","));
    return items.filter((i) => !have.has(i.id));
  }
  const t = Date.parse(lastSeen);
  if (!lastSeen) return items.slice(0, FIRST_VISIT);
  return Number.isNaN(t) ? items : items.filter((i) => Date.parse(i.date) > t);
}
export const filterNews = (items, { patreon = true } = {}) => (patreon ? items : items.filter((i) => i.kind !== "patreon"));

export function newsStrip(items, { gm }) {
  if (!gm || !items.length) return "";
  return `<aside class="ddt-vault-news" aria-labelledby="ddt-tk-news">
    <h3 id="ddt-tk-news"><i class="fa-solid fa-scroll" inert></i> ${esc(L("News.Title"))}</h3>
    <ul>${items.map((i) => `<li><a href="${esc(i.url)}" target="_blank" rel="noopener noreferrer"><strong>${esc(i.title)}</strong></a> <span class="ddt-vault-news-date">${esc(i.date.slice(0, 10))}</span><br>${esc(i.text)}</li>`).join("")}</ul>
    <button type="button" data-action="tk-news-seen">${esc(L("News.Seen"))}</button>
  </aside>`;
}

/** One GET, cookie-free and referrer-free, 4 s at most. Any failure gives an empty list. */
export async function loadNews(fetcher = fetch) {
  try {
    const res = await fetcher(NEWS_URL, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-cache", signal: AbortSignal.timeout(4000) });
    return res.ok ? parseNews(await res.json()) : [];
  } catch { return []; }
}

export const NEWS_STYLE = `
.ddt-vault-news { border:1px solid var(--brass); border-radius:4px; padding:8px 14px 10px; background:#221d16; }
.ddt-vault-news h3 { margin:0 0 4px; font-size:16px; }
.ddt-vault-news ul { margin:0 0 8px; padding-left:18px; font-size:13px; }
.ddt-vault-news a { color:#d9b46a; }
.ddt-vault-news-date { color:#b3a78f; font-size:12px; }
`;

/* ---------- Foundry side ---------- */

let cache = [];
/** Fetch once when a GM's world is ready (opt-out respected); the Toolkit reads the cache, so opening it never waits. */
export function startNews(onLoaded) {
  if (!game.user.isGM || game.settings.get(ID, "newsShow") === false) return;
  loadNews().then((items) => { cache = items; if (items.length) onLoaded?.(); });
}
export function currentNews() {
  if (!game.user.isGM || game.settings.get(ID, "newsShow") === false) return "";
  return newsStrip(unseen(filterNews(cache, { patreon: game.settings.get(ID, "newsPatreon") !== false }), game.settings.get(ID, "newsSeen")), { gm: true });
}
export const markNewsSeen = () => game.settings.set(ID, "newsSeen", seenValue(cache));
export function registerNews() {
  Hooks.once("init", () => {
    game.settings.register(ID, "newsShow", { name: "DDTVAULT.Settings.News.OptNews", hint: "DDTVAULT.Settings.News.OptNewsHint", scope: "client", config: true, type: Boolean, default: true });
    game.settings.register(ID, "newsPatreon", { name: "DDTVAULT.Settings.News.OptPatreon", hint: "DDTVAULT.Settings.News.OptPatreonHint", scope: "client", config: true, type: Boolean, default: true });
    game.settings.register(ID, "newsSeen", { scope: "client", config: false, type: String, default: "" });
  });
}
