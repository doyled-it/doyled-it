import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { refresh } from "../scripts/refresh.mjs";

const PEM = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" });
const ENV = {
  APPLE_MUSIC_KEY_ID: "KEYID12345",
  APPLE_MUSIC_TEAM_ID: "TEAMID1234",
  APPLE_MUSIC_PRIVATE_KEY: PEM,
  APPLE_MUSIC_USER_TOKEN: "USER-TOKEN-SECRET",
  GITHUB_TOKEN: "GH-TOKEN-SECRET",
};
const NOW = new Date("2026-12-24T13:00:00Z");
const POST_MD = "---\ntitle: About this blog\ndate: 2026-12-24\npublished: true\n---\nBody\n";

function setup(previous) {
  const dir = mkdtempSync(path.join(tmpdir(), "refresh-"));
  mkdirSync(path.join(dir, "assets"));
  mkdirSync(path.join(dir, "data"));
  writeFileSync(path.join(dir, "assets", "now-listening.svg"), "OLD-LISTENING\n");
  writeFileSync(path.join(dir, "assets", "now-writing.svg"), "OLD-WRITING\n");
  if (previous) writeFileSync(path.join(dir, "data", "now.json"), JSON.stringify(previous));
  return dir;
}

const OK_LIST = [200, [{ name: "about-this-blog", type: "dir" }]];
const NO_POSTS = [200, [{ name: "words.11tydata.js", type: "file" }]];

/** Route by url. Each entry is [status, body]. */
function router({ list = OK_LIST, post = [200, POST_MD], recent = [200, { data: [] }] }) {
  const seen = [];
  const f = async (url, init) => {
    seen.push({ url: String(url), init });
    const u = String(url);
    const [status, body] = u.includes("api.github.com") && u.endsWith("/src/words")
      ? list
      : u.includes("api.github.com") ? post : recent;
    return { ok: status < 300, status, text: async () => body, json: async () => body };
  };
  f.seen = seen;
  return f;
}

async function run(overrides) {
  const dir = setup(overrides.previous);
  const logs = [];
  const log = { info: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) };
  const fetcher = router(overrides.routes ?? {});
  const result = await refresh({ env: overrides.env ?? ENV, fetcher, now: NOW, rootDir: dir, log });
  return { result, dir, logs, fetcher };
}

const song = (name, artistName) => ({ type: "songs", attributes: { name, artistName } });
const RECENT = {
  data: [
    song("Punisher", "Phoebe Bridgers"), song("Kyoto", "Phoebe Bridgers"), song("Souvenir", "Phoebe Bridgers"),
    song("Emily", "Boygenius"), song("Cool About It", "Boygenius"), song("Solo", "Someone"),
  ],
};

test("success writes both cards and data and exits 0; the writing card shows the GitHub post", async () => {
  const { result, dir, fetcher } = await run({ routes: { recent: [200, RECENT] } });
  assert.equal(result.exitCode, 0);
  const listening = readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8");
  assert.match(listening, /Punisher/);
  assert.match(listening, /most played lately/);
  assert.match(listening, /3 of last 6 plays/);
  assert.match(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), /About this blog/);
  const data = JSON.parse(readFileSync(path.join(dir, "data/now.json"), "utf8"));
  assert.deepEqual(data.listen, { artist: "Phoebe Bridgers", track: "Punisher" });
  assert.deepEqual(data.topArtist, { name: "Phoebe Bridgers", plays: 3, of: 6 });
  assert.equal(data.posts[0].link, "https://doyled-it.com/words/about-this-blog/");
  assert.equal(fetcher.seen.filter((c) => c.url.includes("api.music.apple.com")).length, 1, "one Apple call");
  assert.equal(fetcher.seen.some((c) => c.url.includes("doyled-it.com/feed.xml")), false, "the site feed is no longer fetched");
  const apple = fetcher.seen.find((c) => c.url.includes("api.music.apple.com"));
  assert.match(apple.init.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
});

test("no published posts renders the honest empty writing card, not an error", async () => {
  const { result, dir } = await run({ routes: { list: NO_POSTS, recent: [200, RECENT] } });
  assert.equal(result.exitCode, 0);
  assert.match(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), /no posts yet/);
});

test("a short history shows the track but no top artist line", async () => {
  const { result, dir } = await run({ routes: { recent: [200, { data: [song("Solo", "Someone"), song("Two", "Someone")] }] } });
  assert.equal(result.exitCode, 0);
  const svg = readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8");
  assert.match(svg, /Solo/);
  assert.doesNotMatch(svg, /most played lately/);
});

test("every source failing exits 1 with a clear message and writes nothing", async () => {
  const { result, dir, logs } = await run({ routes: { list: [403, {}], recent: [500, {}] } });
  assert.equal(result.exitCode, 1);
  assert.match(logs.join("\n"), /all data sources failed/);
  assert.equal(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), "OLD-LISTENING\n");
  assert.equal(existsSync(path.join(dir, "data/now.json")), false);
});

for (const status of [401, 403]) {
  test(`Apple ${status} (every Apple call rejected) exits 1 with the sign-in hint, keeps the old listening card, still refreshes writing`, async () => {
    const { result, dir, logs } = await run({ routes: { recent: [status, {}] } });
    assert.equal(result.exitCode, 1);
    const out = logs.join("\n");
    assert.match(out, /APPLE_MUSIC_USER_TOKEN/);
    assert.match(out, /sign in/i);
    assert.equal(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), "OLD-LISTENING\n");
    assert.match(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), /About this blog/);
  });
}

test("an Apple 500 exits 1 without the token-expired hint and keeps the old card", async () => {
  const { result, dir, logs } = await run({ routes: { recent: [500, {}] } });
  assert.equal(result.exitCode, 1);
  const out = logs.join("\n");
  assert.match(out, /apple music recent tracks failed/i);
  assert.doesNotMatch(out, /sign in|expired/i);
  assert.equal(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), "OLD-LISTENING\n");
});

test("a GitHub posts failure alone exits 1, keeps the old writing card and still refreshes listening", async () => {
  const { result, dir, logs } = await run({ routes: { list: [403, {}], recent: [200, RECENT] } });
  assert.equal(result.exitCode, 1);
  assert.match(logs.join("\n"), /github posts list: 403/);
  assert.equal(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), "OLD-WRITING\n");
  assert.match(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), /Punisher/);
});

test("the GitHub token is sent when present and the run works without it", async () => {
  const withToken = await run({ routes: { recent: [200, RECENT] } });
  const gh = withToken.fetcher.seen.find((c) => c.url.includes("api.github.com"));
  assert.equal(gh.init.headers.Authorization, "Bearer GH-TOKEN-SECRET");
  const { GITHUB_TOKEN, ...noToken } = ENV;
  const without = await run({ env: noToken, routes: { recent: [200, RECENT] } });
  assert.equal(without.result.exitCode, 0);
});

test("an empty Apple history is not a failure and clears the listening card lines", async () => {
  const previous = { posts: [], listen: { artist: "Old", track: "Song" }, topArtist: { name: "Old Band", plays: 9, of: 30 } };
  const { result, dir } = await run({ previous, routes: { recent: [200, { data: [] }] } });
  assert.equal(result.exitCode, 0);
  assert.match(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), /no recent listens/);
});

test("missing Apple secrets exit 1 naming the variables, never their values", async () => {
  const { result, logs } = await run({ env: { APPLE_MUSIC_KEY_ID: "KEYID12345" } });
  assert.equal(result.exitCode, 1);
  const out = logs.join("\n");
  assert.match(out, /APPLE_MUSIC_TEAM_ID/);
  assert.match(out, /APPLE_MUSIC_PRIVATE_KEY/);
  assert.match(out, /APPLE_MUSIC_USER_TOKEN/);
  assert.doesNotMatch(out, /KEYID12345/);
});

test("a bad private key exits 1 without printing the key", async () => {
  const { result, logs } = await run({ env: { ...ENV, APPLE_MUSIC_PRIVATE_KEY: "not-a-real-key-SECRETTEXT" } });
  assert.equal(result.exitCode, 1);
  assert.doesNotMatch(logs.join("\n"), /SECRETTEXT/);
  assert.match(logs.join("\n"), /private key/i);
});

test("no log line ever contains a secret or a minted token", async () => {
  for (const routes of [
    { recent: [200, RECENT] },
    { recent: [401, {}] },
    { list: [403, {}], recent: [500, {}] },
  ]) {
    const { logs, fetcher } = await run({ routes });
    const out = logs.join("\n");
    assert.doesNotMatch(out, /USER-TOKEN-SECRET|GH-TOKEN-SECRET/);
    assert.doesNotMatch(out, /PRIVATE KEY/);
    assert.doesNotMatch(out, /KEYID12345|TEAMID1234/);
    const bearer = fetcher.seen.find((c) => c.url.includes("music.apple.com"))?.init.headers.Authorization.slice(7);
    if (bearer) assert.equal(out.includes(bearer), false);
  }
});
