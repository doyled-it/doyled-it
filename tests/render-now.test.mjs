import { test } from "node:test";
import assert from "node:assert/strict";
import { renderNowWritingSvg, renderNowListeningSvg } from "../scripts/render-now.mjs";

const NOW = new Date("2026-05-01T12:00:00Z");

test("renderNowWritingSvg renders posts with title and date", () => {
  const svg = renderNowWritingSvg({
    posts: [
      { title: "First", link: "https://doyled-it.com/words/first/", isoDate: "2026-04-22T00:00:00Z" },
      { title: "Second", link: "https://doyled-it.com/words/second/", isoDate: "2026-03-30T00:00:00Z" },
    ],
    now: NOW,
  });
  assert.match(svg, /<svg[^>]+viewBox="0 0 430 180"/, "uses standard 430x180 canvas");
  assert.match(svg, /▸ now writing/, "titlebar present");
  assert.match(svg, /refreshed 2026-05-01/, "refresh date in titlebar");
  assert.match(svg, /First/, "first post title");
  assert.match(svg, /2026-04-22/, "first post date");
  assert.match(svg, /Second/, "second post title");
  assert.match(svg, /2026-03-30/, "second post date");
  assert.match(svg, /↗ \/words/, "footer link hint");
});

test("renderNowWritingSvg shows a post with no date without throwing", () => {
  const svg = renderNowWritingSvg({ posts: [{ title: "Undated", link: "https://doyled-it.com/words/undated/", isoDate: null }], now: NOW });
  assert.match(svg, /Undated/);
  assert.doesNotMatch(svg, /Invalid|NaN|1970/);
});

test("renderNowWritingSvg empty state", () => {
  const svg = renderNowWritingSvg({ posts: [], now: NOW });
  assert.match(svg, /no posts yet/i);
  assert.match(svg, /↗ \/words/);
});

test("renderNowListeningSvg renders last played track and most played artist", () => {
  const svg = renderNowListeningSvg({
    listen: { artist: "Phoebe Bridgers", track: "Punisher" },
    topArtist: { name: "Boygenius", plays: 9, of: 30 },
    now: NOW,
  });
  assert.match(svg, /▸ now listening/);
  assert.match(svg, /refreshed 2026-05-01/);
  assert.match(svg, /last played/);
  assert.match(svg, /Phoebe Bridgers/);
  assert.match(svg, /Punisher/);
  assert.match(svg, /most played lately/);
  assert.match(svg, /Boygenius/);
  assert.match(svg, /9 of last 30 plays/);
  assert.doesNotMatch(svg, /heavy rotation/);
  assert.match(svg, /↗ \/music/);
  assert.doesNotMatch(svg, /played \d+ (minute|hour|day)/, "Apple gives no play time, so no relative time");
  assert.doesNotMatch(svg, /\u2014/, "no em dashes in card copy");
});

test("renderNowListeningSvg shows the top artist line alone when there is no last played track", () => {
  const svg = renderNowListeningSvg({ listen: null, topArtist: { name: "Morning Band", plays: 5, of: 30 }, now: NOW });
  assert.match(svg, /Morning Band/);
  assert.doesNotMatch(svg, /last played/);
  assert.doesNotMatch(svg, /no recent listens/i);
});

test("renderNowListeningSvg escapes markup in titles", () => {
  const svg = renderNowListeningSvg({
    listen: { artist: "A & B", track: "<script>" },
    topArtist: null,
    now: NOW,
  });
  assert.match(svg, /A &amp; B/);
  assert.match(svg, /&lt;script&gt;/);
});

test("renderNowListeningSvg empty state", () => {
  const svg = renderNowListeningSvg({ listen: null, topArtist: null, now: NOW });
  assert.match(svg, /no recent listens/i);
  assert.match(svg, /↗ \/music/);
});

test("renderNowListeningSvg clipping never splits a surrogate pair", () => {
  const track = "a".repeat(21) + "😀😀"; // the emoji straddles the cut at index 22
  const svg = renderNowListeningSvg({ listen: { artist: "X", track }, topArtist: null, now: NOW });
  assert.doesNotMatch(svg, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, "no lone high surrogate");
  assert.doesNotMatch(svg, /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/, "no lone low surrogate");
});
