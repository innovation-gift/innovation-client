# Innovation Offline

Play one human against one to three bots on Android. The static release includes Base and all five expansions. No account or running game server is needed.

## Install from a Mac

1. Connect one unlocked Android phone with Chrome and authorized Android Debug Bridge (ADB). The Mac needs Python 3 and Android platform-tools. A USB connection works without internet.
2. Open `Install.command` on the Mac. Keep the matching `Innovation-Offline.zip` beside it, or use the copy inside the extracted folder alongside `site/`.
3. Leave Chrome open through the initial download of about 153 MiB. The game menu appears once the files are stored. In Chrome, choose **⋮ → Add to Home screen → Install** and approve the icon if prompted. The exact wording depends on Chrome. Some devices create a standalone shortcut.
4. Launch the icon once. Press Return in the Mac window to stop the local installer. You can disconnect and play in airplane mode.

The installer forwards Android loopback port 47329 to a temporary server on the Mac. It serves only the game directory, never publishes the game, and removes its forwarding rule when it exits. With multiple attached devices you can run `ANDROID_SERIAL=your-device-id ./Install.command` from the extracted directory.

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
