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
};
const NOW = new Date("2026-12-24T13:00:00Z");
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
<item><title>Hello</title><link>https://doyled-it.com/words/hello/</link><pubDate>Mon, 21 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>`;

function setup(previous) {
  const dir = mkdtempSync(path.join(tmpdir(), "refresh-"));
  mkdirSync(path.join(dir, "assets"));
  mkdirSync(path.join(dir, "data"));
  writeFileSync(path.join(dir, "assets", "now-listening.svg"), "OLD-LISTENING\n");
  writeFileSync(path.join(dir, "assets", "now-writing.svg"), "OLD-WRITING\n");
  if (previous) writeFileSync(path.join(dir, "data", "now.json"), JSON.stringify(previous));
  return dir;
}

/** Route by url. Each entry is [status, body]. */
function router({ feed = [200, RSS], recent = [200, { data: [] }], heavy = [200, { data: [] }] }) {
  const seen = [];
  const f = async (url, init) => {
    seen.push({ url: String(url), init });
    const u = String(url);
    const [status, body] = u.includes("feed.xml") ? feed : u.includes("recent/played") ? recent : heavy;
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

const SONG = { data: [{ type: "songs", attributes: { name: "Punisher", artistName: "Phoebe Bridgers" } }] };
const ALBUM = { data: [{ type: "albums", attributes: { name: "Saturn Returns", artistName: "Boygenius" } }] };

test("success writes both cards and data and exits 0", async () => {
  const { result, dir, fetcher } = await run({ routes: { recent: [200, SONG], heavy: [200, ALBUM] } });
  assert.equal(result.exitCode, 0);
  assert.match(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), /Punisher/);
  assert.match(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), /Hello/);
  const data = JSON.parse(readFileSync(path.join(dir, "data/now.json"), "utf8"));
  assert.deepEqual(data.listen, { artist: "Phoebe Bridgers", track: "Punisher" });
  assert.equal(data.heavyRotation.name, "Saturn Returns");
  const apple = fetcher.seen.filter((c) => c.url.includes("api.music.apple.com"));
  assert.equal(apple.length, 2);
  assert.match(apple[0].init.headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
});

test("an empty feed renders the honest empty writing card, not an error", async () => {
  const empty = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title></channel></rss>`;
  const { result, dir } = await run({ routes: { feed: [200, empty], recent: [200, SONG], heavy: [200, ALBUM] } });
  assert.equal(result.exitCode, 0);
  assert.match(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), /no posts yet/);
});

test("every source failing exits 1 with a clear message and writes nothing", async () => {
  const { result, dir, logs } = await run({ routes: { feed: [403, ""], recent: [500, {}], heavy: [500, {}] } });
  assert.equal(result.exitCode, 1);
  assert.match(logs.join("\n"), /all data sources failed/);
  assert.equal(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), "OLD-LISTENING\n");
  assert.equal(existsSync(path.join(dir, "data/now.json")), false);
});

test("an expired user token exits 1 with a sign-in message, keeps the old listening card, still refreshes writing", async () => {
  const { result, dir, logs } = await run({ routes: { recent: [403, {}], heavy: [403, {}] } });
  assert.equal(result.exitCode, 1);
  const out = logs.join("\n");
  assert.match(out, /APPLE_MUSIC_USER_TOKEN/);
  assert.match(out, /sign in/i);
  assert.equal(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), "OLD-LISTENING\n");
  assert.match(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), /Hello/);
});

test("both music sources failing for a non-auth reason keeps the old card and exits 1", async () => {
  const { result, dir, logs } = await run({ routes: { recent: [500, {}], heavy: [500, {}] } });
  assert.equal(result.exitCode, 1, "a frozen card must turn the run red");
  assert.equal(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), "OLD-LISTENING\n");
  assert.match(logs.join("\n"), /apple music recent/i);
});

test("a feed failure alone exits 1, keeps the old writing card and still refreshes listening", async () => {
  const { result, dir, logs } = await run({ routes: { feed: [403, ""], recent: [200, SONG], heavy: [200, ALBUM] } });
  assert.equal(result.exitCode, 1);
  assert.match(logs.join("\n"), /feed fetch: 403/);
  assert.equal(readFileSync(path.join(dir, "assets/now-writing.svg"), "utf8"), "OLD-WRITING\n");
  assert.match(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), /Punisher/);
});

test("one music source failing exits 1 and keeps that line's previous value", async () => {
  const previous = { posts: [], listen: { artist: "Old", track: "Song" }, heavyRotation: { name: "Old Album", artist: "Old Band" } };
  const { result, dir } = await run({ previous, routes: { recent: [200, SONG], heavy: [500, {}] } });
  assert.equal(result.exitCode, 1);
  const svg = readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8");
  assert.match(svg, /Punisher/, "fresh line");
  assert.match(svg, /Old Album/, "previous line kept, not nulled");
  const data = JSON.parse(readFileSync(path.join(dir, "data/now.json"), "utf8"));
  assert.equal(data.heavyRotation.name, "Old Album");
});

test("an empty heavy rotation is not a failure and clears that line", async () => {
  const previous = { posts: [], listen: null, heavyRotation: { name: "Old Album", artist: "Old Band" } };
  const { result, dir } = await run({ previous, routes: { recent: [200, SONG], heavy: [200, { data: [] }] } });
  assert.equal(result.exitCode, 0);
  assert.doesNotMatch(readFileSync(path.join(dir, "assets/now-listening.svg"), "utf8"), /Old Album/);
});

test("missing secrets exit 1 naming the variables, never their values", async () => {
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
    { recent: [200, SONG], heavy: [200, ALBUM] },
    { recent: [401, {}], heavy: [401, {}] },
    { feed: [403, ""], recent: [500, {}], heavy: [500, {}] },
  ]) {
    const { logs, fetcher } = await run({ routes });
    const out = logs.join("\n");
    assert.doesNotMatch(out, /USER-TOKEN-SECRET/);
    assert.doesNotMatch(out, /PRIVATE KEY/);
    assert.doesNotMatch(out, /KEYID12345|TEAMID1234/);
    const bearer = fetcher.seen.find((c) => c.init?.headers?.Authorization)?.init.headers.Authorization.slice(7);
    if (bearer) assert.equal(out.includes(bearer), false);
  }
});
