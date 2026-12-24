# Apple Music sign-in

One-time (and repeat when the token expires) sign-in that produces the Music User Token the `update-now` job needs.

1. Keep the MusicKit key file (`AuthKey_XXXXXXXXXX.p8`) on this machine, outside the repo.
2. From the repo root, with your key ID and team ID:

   ```sh
   APPLE_MUSIC_KEY_ID=XXXXXXXXXX APPLE_MUSIC_TEAM_ID=YYYYYYYYYY \
   APPLE_MUSIC_KEY_PATH=/path/to/AuthKey_XXXXXXXXXX.p8 \
   npm run apple-music-signin
   ```

3. Open the printed `http://127.0.0.1:8787/` address, press "Sign in to Apple Music" and approve the Apple sign-in.
4. Press "Copy to clipboard", then run `pbpaste | gh secret set APPLE_MUSIC_USER_TOKEN --repo doyled-it/doyled-it`.
5. Stop the helper with Ctrl+C.

The helper only listens on 127.0.0.1, mints a one hour developer token from the key file for the page, and never sends the key to the browser. Apple has no refresh call, so repeat these steps when the `update-now` job fails with "Music User Token has most likely expired".
