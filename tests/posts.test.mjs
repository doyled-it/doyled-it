import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontMatter, fetchPosts, latestPosts } from "../scripts/posts.mjs";

const md = (fm) => `---\n${fm}\n---\nBody text.\n`;

test("parseFrontMatter reads title, date and published, ignoring block scalars and the body", () => {
  const out = parseFrontMatter(md(`title: About this blog
date: 2026-12-24
published: true
description: how it works
intro: |-
  title: not this one
  published: false
body_by: ai`));
  assert.deepEqual(out, { title: "About this blog", date: "2026-12-24", published: true });
});

test("parseFrontMatter handles quotes, comments, CRLF, a BOM and case variants of true", () => {
  const body = md(`title: "Hello: world"  # c\ndate: '2026-03-01T10:00:00Z'\npublished: True`).replace(/\n/g, "\r\n");
  const out = parseFrontMatter("\uFEFF" + body);
  assert.equal(out.title, "Hello: world");
  assert.equal(out.date, "2026-03-01T10:00:00Z");
  assert.equal(out.published, true);
});

test("parseFrontMatter treats missing or non-true published as false and no block as null", () => {
  assert.equal(parseFrontMatter(md("title: X\ndate: 2026-01-01")).published, false);
  assert.equal(parseFrontMatter(md("title: X\npublished: false")).published, false);
  assert.equal(parseFrontMatter("no front matter"), null);
});

const POSTS = {
  "about-this-blog": md("title: About this blog\ndate: 2026-12-24\npublished: true"),
  "older-post": md("title: Older\ndate: 2026-03-30\npublished: true"),
  "a-draft": md("title: Draft\ndate: 2027-01-01\npublished: false"),
  "no-date": md("title: Nodate\npublished: true"),
  "no-title": md("date: 2026-05-05\npublished: true"),
};

function gh(overrides = {}, calls = []) {
  return async (url, init) => {
    calls.push({ url: String(url), init });
    const u = new URL(url);
    const listPath = "/repos/doyled-it/doyled-it.github.io/contents/src/words";
    if (u.pathname === listPath) {
      if (overrides.list) return overrides.list;
      const body = [
        ...Object.keys(POSTS).map((name) => ({ name, type: "dir" })),
        { name: "words.11tydata.js", type: "file" },
      ];
      return { ok: true, status: 200, json: async () => body };
    }
    const m = u.pathname.match(/contents\/src\/words\/([^/]+)\/index\.md$/);
    if (m && POSTS[m[1]] !== undefined) return { ok: true, status: 200, text: async () => POSTS[m[1]] };
    return { ok: false, status: 404, text: async () => "" };
  };
}

test("fetchPosts returns every published post newest first, undated last, titled by slug when untitled", async () => {
  const calls = [];
  const posts = await fetchPosts({ fetcher: gh({}, calls), token: "TOK" });
  assert.deepEqual(posts, [
    { title: "About this blog", link: "https://doyled-it.com/words/about-this-blog/", isoDate: "2026-12-24" },
    { title: "no-title", link: "https://doyled-it.com/words/no-title/", isoDate: "2026-05-05" },
    { title: "Older", link: "https://doyled-it.com/words/older-post/", isoDate: "2026-03-30" },
    { title: "Nodate", link: "https://doyled-it.com/words/no-date/", isoDate: null },
  ]);
  assert.equal(calls.some((c) => c.url.includes("words.11tydata.js")), false, "files are not fetched");
  assert.equal(calls[0].init.headers.Authorization, "Bearer TOK");
  assert.equal(calls[1].init.headers.Accept, "application/vnd.github.raw+json");
});

test("fetchPosts works without a token and sends no Authorization header", async () => {
  const calls = [];
  await fetchPosts({ fetcher: gh({}, calls) });
  assert.equal("Authorization" in calls[0].init.headers, false);
});

test("fetchPosts returns an empty list when no post is published (honest empty state)", async () => {
  const empty = { ok: true, status: 200, json: async () => [{ name: "words.11tydata.js", type: "file" }] };
  assert.deepEqual(await fetchPosts({ fetcher: gh({ list: empty }) }), []);
});

test("fetchPosts throws a status error and never includes the token", async () => {
  const bad = { ok: false, status: 403, json: async () => ({}) };
  await assert.rejects(
    fetchPosts({ fetcher: gh({ list: bad }), token: "SECRET-TOKEN" }),
    (err) => /github posts list: 403/.test(err.message) && !err.message.includes("SECRET-TOKEN"),
  );
});

test("fetchPosts fails when a post file cannot be read instead of silently dropping it", async () => {
  const fetcher = async (url) => {
    if (String(url).endsWith("/src/words")) return { ok: true, status: 200, json: async () => [{ name: "x", type: "dir" }] };
    return { ok: false, status: 500, text: async () => "" };
  };
  await assert.rejects(fetchPosts({ fetcher }), /github posts x: 500/);
});

test("latestPosts takes the first n", () => {
  assert.equal(latestPosts([1, 2, 3], 2).length, 2);
  assert.deepEqual(latestPosts([], 2), []);
});
