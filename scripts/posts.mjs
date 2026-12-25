// Published posts, read from the site repo through the GitHub contents API.
// The words workflow copies each published post to src/words/<slug>/index.md, and the
// site serves it at /words/<slug>/ (see wordsPermalink in the site's lib/words.mjs).
// Reading from GitHub avoids the Cloudflare 403 that the runner gets on the site feed.

const API = "https://api.github.com/repos/doyled-it/doyled-it.github.io/contents/src/words";
const SITE = "https://doyled-it.com/words";

function scalar(raw) {
  let v = raw.trim();
  const quoted = v.match(/^(["'])(.*?)\1(?:\s+#.*)?$/);
  if (quoted) return quoted[2];
  return v.replace(/\s+#.*$/, "").trim();
}

/**
 * Read title, date and published from the leading front matter block.
 * Only top-level `key: value` lines count; block scalars (intro: |-) are skipped.
 * Returns null when there is no front matter block.
 */
export function parseFrontMatter(markdown) {
  const m = String(markdown)
    .replace(/^\uFEFF/, "")
    .match(/^---\r?\n(?:([\s\S]*?)\r?\n)??---[ \t]*(?:\r?\n|$)/);
  if (!m) return null;
  const out = { title: undefined, date: undefined, published: false };
  for (const line of (m[1] ?? "").split(/\r?\n/)) {
    const kv = line.match(/^(title|date|published):[ \t]+(.*)$/);
    if (!kv) continue;
    const value = scalar(kv[2]);
    if (kv[1] === "published") out.published = /^true$/i.test(value);
    else out[kv[1]] = value;
  }
  return out;
}

function headers(token, accept) {
  const h = { Accept: accept, "User-Agent": "doyled-it-profile-bot", "X-GitHub-Api-Version": "2022-11-28" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

const time = (post) => (post.isoDate ? Date.parse(post.isoDate) : -Infinity); // undated sort last

/** Published posts, newest first: [{ title, link, isoDate }]. Throws when GitHub cannot be read. */
export async function fetchPosts({ fetcher = fetch, token } = {}) {
  const listRes = await fetcher(API, { headers: headers(token, "application/vnd.github+json") });
  if (!listRes.ok) throw new Error(`github posts list: ${listRes.status}`);
  const slugs = (await listRes.json()).filter((e) => e.type === "dir").map((e) => e.name);

  const posts = await Promise.all(slugs.map(async (slug) => {
    const res = await fetcher(`${API}/${encodeURIComponent(slug)}/index.md`, {
      headers: headers(token, "application/vnd.github.raw+json"),
    });
    if (!res.ok) throw new Error(`github posts ${slug}: ${res.status}`);
    const fm = parseFrontMatter(await res.text());
    // The site publishes on `published: true` alone, so a missing title or date must not hide a post.
    if (!fm?.published) return null;
    const dated = !Number.isNaN(Date.parse(fm.date));
    return { title: fm.title || slug, link: `${SITE}/${slug}/`, isoDate: dated ? fm.date : null };
  }));

  return posts
    .filter(Boolean)
    .sort((a, b) => time(b) - time(a) || b.link.localeCompare(a.link));
}

export function latestPosts(posts, n) {
  return posts.slice(0, n);
}
