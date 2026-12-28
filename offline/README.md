# Innovation Offline

Play one human against one to three bots on Android. The static release includes Base and all five expansions. No account or running game server is needed.

## Install from a Mac

1. Connect one unlocked Android phone with Chrome and authorized Android Debug Bridge (ADB). The Mac needs Python 3 and Android platform-tools. A USB connection works without internet.
2. Open `Install.command` on the Mac. Keep the matching `Innovation-Offline.zip` beside it, or use the copy inside the extracted folder alongside `site/`.
3. Leave Chrome open through the initial download of about 153 MiB. The game menu appears once the files are stored. In Chrome, choose **⋮ → Add to Home screen → Install** and approve the icon if prompted. The exact wording depends on Chrome. Some devices create a standalone shortcut.
4. Launch the icon once. Press Return in the Mac window to stop the local installer. You can disconnect and play in airplane mode.

The installer forwards Android loopback port 47329 to a temporary server on the Mac. It serves only the game directory, never publishes the game, and removes its forwarding rule when it exits. With multiple attached devices you can run `ANDROID_SERIAL=your-device-id ./Install.command` from the extracted directory.

## Update and enable turn alerts

1. Close the game and old installer tabs. Use the same Android Chrome profile. Keep the app installed and its site data intact.
2. Run the new installer with its matching ZIP. The previous menu may appear during the download. Wait for **Verified the installed version** on the Mac. Use the existing icon to reopen the game and select **Continue**. If disconnected before verification, reconnect and run the installer again.
3. At the table tap the bell and allow notifications. If blocked, check Android app notification settings for Innovation Offline and Chrome’s site permissions for `http://127.0.0.1:47329`. Tap the ringing bell to mute.
4. Switch away while the bots play. An alert returns you to the table. Android may freeze a background page. Closing or stopping the app pauses the bots. No online account or push service is involved.

Android can refresh an installed WebAPK icon later than the game files. If the old border remains, keep the installer connected, open `about://webapks` in Chrome and request an update for Innovation Offline if offered. A shortcut created by Chrome can retain Chrome’s badge.

## Play and resume

**Auto** selects v5 for a duel or v4 for three or four players. Base and expanded games use different weights. **Classic** uses the rule-based bot. Neural failures surface as errors. They never silently downgrade to Classic.

Each accepted move saves one match in Chrome's IndexedDB, including unanswered choices. Select **Continue** after a restart. **Replace game** overwrites that slot. Clearing this origin's Chrome data can erase both the save and the installation. Keep the same Chrome profile and origin for updates. No cloud backup or cross-device sync is included.

## Rebuild from source

In the client checkout, use Bun with built siblings `../innovation` and `../innovation-plugins` and a matching `../innobot` checkout. It needs the v4 and v5 Base and Ultimate model folders with their ONNX exports and matching card features. Those local weights are not included in git.

```sh
bun install --frozen-lockfile
bun run typecheck:offline
bun run build:offline
bun run test:offline
./offline/Install.command
```

The build produces `dist/offline/`. For a desktop preview use `bun run serve:offline`. For an independent HTTPS installation, serve the contents at the root of a dedicated origin with JavaScript and WebAssembly MIME types. Do not mount this service worker on the multiplayer origin. Keep saved games on the same origin. The normal client still uses `bun run start`.

## Verification

The offline Playwright suite uses a temporary Chrome profile. It disconnects after the first load, checks the opening hand survives a reload, exercises all 32 expansion selections, rejects a competing write from a stale tab and finishes five matches with replay checks. Neural runs are counted after successful inference. The test only passes when each neural model has run and Classic has run no inference.
