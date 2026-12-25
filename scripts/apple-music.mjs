import { createPrivateKey, sign } from "node:crypto";

const API = "https://api.music.apple.com";
const MAX_LIFETIME_SEC = 15_777_000; // Apple's limit: six months.
const DEFAULT_LIFETIME_SEC = 600;

export const SIGN_IN_HINT =
  "The Music User Token has most likely expired: sign in again with `npm run apple-music-signin` " +
  "and update the APPLE_MUSIC_USER_TOKEN secret. " +
  "If the token is new, check APPLE_MUSIC_KEY_ID, APPLE_MUSIC_TEAM_ID and APPLE_MUSIC_PRIVATE_KEY.";

/**
 * Thrown when Apple rejects the credentials (HTTP 401 or 403). The message is neutral:
 * one endpoint can answer 401 for its own reasons while others work, so the caller adds
 * SIGN_IN_HINT only when every Apple call was rejected.
 */
export class AppleMusicAuthError extends Error {
  constructor(status, endpoint) {
    super(`Apple Music rejected the request to ${endpoint} (HTTP ${status}).`);
    this.name = "AppleMusicAuthError";
    this.status = status;
  }
}

function b64url(value) {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

function loadKey(privateKey) {
  // GitHub secrets keep newlines, but a value pasted on one line may carry literal "\n".
  const pem = String(privateKey ?? "").replace(/\\n/g, "\n").trim();
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    // Never include the key text in the message.
    throw new Error("Apple Music private key could not be parsed. Expected the full .p8 file text.");
  }
  if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("Apple Music private key must be an EC P-256 key (the MusicKit .p8 file).");
  }
  return key;
}

/**
 * Mint an ES256 developer token for the Apple Music API.
 * The key text is only used to sign and never appears in an error message.
 */
export function mintDeveloperToken({
  keyId, teamId, privateKey,
  nowSec = Math.floor(Date.now() / 1000),
  lifetimeSec = DEFAULT_LIFETIME_SEC,
}) {
  if (lifetimeSec > MAX_LIFETIME_SEC) {
    throw new Error("Developer token lifetime exceeds Apple's six month limit.");
  }
  const key = loadKey(privateKey);
  const signingInput = `${b64url({ alg: "ES256", kid: keyId, typ: "JWT" })}.${b64url({
    iss: teamId, iat: nowSec, exp: nowSec + lifetimeSec,
  })}`;
  const signature = sign("sha256", Buffer.from(signingInput), { key, dsaEncoding: "ieee-p1363" });
  return `${signingInput}.${signature.toString("base64url")}`;
}

async function getJson(path, { developerToken, userToken, fetcher }) {
  const res = await fetcher(`${API}${path}`, {
    headers: {
      Authorization: `Bearer ${developerToken}`,
      "Music-User-Token": userToken,
      Accept: "application/json",
    },
  });
  const endpoint = path.split("?")[0];
  if (res.status === 401 || res.status === 403) throw new AppleMusicAuthError(res.status, endpoint);
  if (!res.ok) throw new Error(`apple music ${endpoint}: ${res.status}`);
  return res.json();
}

/** Last played songs, newest first: [{ artist, track }]. Apple does not return play times. */
export async function fetchRecentTracks({ developerToken, userToken, fetcher = fetch }) {
  const body = await getJson("/v1/me/recent/played/tracks?limit=30&types=songs,library-songs", { developerToken, userToken, fetcher });
  return (body?.data ?? [])
    .filter((song) => song?.attributes?.name)
    .map((song) => ({ artist: song.attributes.artistName ?? "unknown", track: song.attributes.name }));
}

/**
 * Newest track plus the most played artist among the tracks given.
 * Ties go to the artist played most recently. Artists group case-insensitively.
 */
export function summarizeRecent(tracks) {
  if (tracks.length === 0) return { listen: null, topArtist: null };
  const counts = new Map();
  for (const t of tracks) {
    const key = t.artist.toLowerCase();
    const entry = counts.get(key) ?? { name: t.artist, plays: 0 };
    entry.plays += 1;
    counts.set(key, entry);
  }
  let top = null;
  for (const entry of counts.values()) {
    if (!top || entry.plays > top.plays) top = entry; // Map keeps insertion order: newest first wins ties
  }
  return { listen: tracks[0], topArtist: { name: top.name, plays: top.plays, of: tracks.length } };
}
