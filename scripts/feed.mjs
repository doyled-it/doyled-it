import Parser from "rss-parser";

export function latestPosts(parsedFeed, n) {
  const items = parsedFeed?.items ?? [];
  return items.slice(0, n).map((it) => ({
    title: it.title,
    link: it.link,
    isoDate: it.isoDate,
  }));
}

// Cloudflare refuses requests that carry the bare Node user agent (403 on the runner).
// Send a browser-like prefix and say who we are after it.
export const FEED_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; doyled-it-profile-bot/1.0; +https://github.com/doyled-it/doyled-it)",
  Accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.5",
};

export async function fetchFeed(url, { fetcher = fetch } = {}) {
  const res = await fetcher(url, { headers: FEED_HEADERS });
  if (!res.ok) throw new Error(`feed fetch: ${res.status}`);
  const xml = await res.text();
  const parser = new Parser();
  return parser.parseString(xml);
}
