import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";

import { fetchPosts, latestPosts } from "./posts.mjs";
import {
  mintDeveloperToken,
  fetchRecentTracks,
  summarizeRecent,
  AppleMusicAuthError,
  SIGN_IN_HINT,
} from "./apple-music.mjs";
import { renderNowWritingSvg, renderNowListeningSvg } from "./render-now.mjs";

// Fewer recent plays than this say nothing about a favourite, so the card omits the line.
const MIN_PLAYS_FOR_TOP_ARTIST = 5;

const REQUIRED_ENV = [
  "APPLE_MUSIC_KEY_ID",
  "APPLE_MUSIC_TEAM_ID",
  "APPLE_MUSIC_PRIVATE_KEY",
  "APPLE_MUSIC_USER_TOKEN",
];

function readJson(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  } catch {
    return null;
  }
}

/**
 * Refresh the now cards. Returns { exitCode }. Logs only status text and error
 * messages from our own modules; secrets and tokens are never interpolated.
 *
 * Exit 1 when: a secret is missing, the key cannot be parsed, or any source failed
 * (including Apple rejecting the credentials, where the owner must sign in again).
 * Sources that did succeed are still written first.
 */
export async function refresh({ env, fetcher = fetch, now = new Date(), rootDir, log = console }) {
  const missing = REQUIRED_ENV.filter((name) => !env[name]);
  if (missing.length > 0) {
    log.error(`error: missing required secrets: ${missing.join(", ")}`);
    return { exitCode: 1 };
  }

  let developerToken;
  try {
    developerToken = mintDeveloperToken({
      keyId: env.APPLE_MUSIC_KEY_ID,
      teamId: env.APPLE_MUSIC_TEAM_ID,
      privateKey: env.APPLE_MUSIC_PRIVATE_KEY,
      nowSec: Math.floor(now.getTime() / 1000),
    });
  } catch (err) {
    log.error(`error: ${err.message}`);
    return { exitCode: 1 };
  }
  const userToken = env.APPLE_MUSIC_USER_TOKEN;

  const writingPath = path.join(rootDir, "assets", "now-writing.svg");
  const listeningPath = path.join(rootDir, "assets", "now-listening.svg");
  const dataPath = path.join(rootDir, "data", "now.json");

  const settled = await Promise.allSettled([
    fetchPosts({ fetcher, token: env.GITHUB_TOKEN }),
    fetchRecentTracks({ developerToken, userToken, fetcher }),
  ]);
  const [postsResult, recentResult] = settled;

  if (settled.every((s) => s.status === "rejected")) {
    log.error(`error: all data sources failed: ${settled.map((s) => s.reason?.message).join("; ")}`);
    return { exitCode: 1 };
  }

  // Any failed source turns the run red, so a card that stops updating is never silent.
  let exitCode = 0;
  const appleResults = [recentResult];
  // One endpoint can answer 401 for its own reasons while the others work, so the
  // token-expired hint is only printed when every Apple call was rejected.
  const allAppleRejected = appleResults.every((r) => r.status === "rejected" && r.reason instanceof AppleMusicAuthError);
  for (const [label, r] of [["github posts", postsResult], ["apple music recent tracks", recentResult]]) {
    if (r.status !== "rejected") continue;
    exitCode = 1;
    log.error(`error: ${label} failed: ${r.reason?.message}`);
  }
  if (allAppleRejected) log.error(`error: ${SIGN_IN_HINT}`);

  const previous = readJson(dataPath) ?? {};
  mkdirSync(path.dirname(dataPath), { recursive: true });

  // A failed source keeps its previous value instead of showing a false empty state.
  let posts = previous.posts ?? [];
  if (postsResult.status === "fulfilled") {
    posts = latestPosts(postsResult.value, 2);
    writeFileSync(writingPath, renderNowWritingSvg({ posts, now }) + "\n", "utf8");
  }

  let listen = previous.listen ?? null;
  let topArtist = previous.topArtist ?? null;
  if (recentResult.status === "fulfilled") {
    const summary = summarizeRecent(recentResult.value);
    listen = summary.listen;
    topArtist = summary.topArtist && summary.topArtist.of >= MIN_PLAYS_FOR_TOP_ARTIST ? summary.topArtist : null;
    writeFileSync(listeningPath, renderNowListeningSvg({ listen, topArtist, now }) + "\n", "utf8");
  }

  writeFileSync(
    dataPath,
    JSON.stringify({ posts, listen, topArtist, updatedAt: now.toISOString() }, null, 2) + "\n",
    "utf8",
  );

  log.info(exitCode === 0 ? "now block updated" : "now block partly updated; see the error above");
  return { exitCode };
}
