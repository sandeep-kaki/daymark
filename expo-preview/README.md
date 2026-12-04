# Preview Daymark on your phone or tablet

This development tool opens the current Daymark web build in the WebView included in Expo Go. The web app, themes and data model come from the same `web/` directory that GitHub Pages builds. Metro serves the app and its preview assets on one LAN port.

## First run on Windows

1. Install Expo Go on the device. Use a version compatible with SDK 58. Connect the device and laptop to the same trusted Wi-Fi network. [Expo Go downloads](https://expo.dev/go)
2. Open PowerShell in the standalone Daymark repository. Install the locked packages once with `npm.cmd ci --prefix web` and `npm.cmd ci --prefix expo-preview`. Use Node 24.
3. On a physical iPhone or iPad, sign into the same Expo account in the app and the CLI. In `expo-preview`, run `npx.cmd expo login` on the laptop. [Expo device instructions](https://docs.expo.dev/get-started/start-developing/)
4. From the repository root run `npm.cmd start --prefix expo-preview`. Leave this terminal running. On Android use **Expo Go → Scan QR code**. On iPhone or iPad use **Camera**, then open the Expo Go link. Allow local-network access if prompted.
5. Edit and save a web screen or stylesheet. After a successful rebuild, **Load updated Daymark** appears above the app. Finish or save your current input and tap it. The preview keeps its own local test workspace on that device. Press Ctrl+C in the terminal to stop the preview.

If a device cannot connect, check that both devices share Wi-Fi, that guest-network isolation or a VPN is not separating them, and that Windows permits Node on the private network. Scan the current terminal code again if the laptop address or port changed. A tablet uses the web app’s responsive layout for its width.

## What to test where

- **Expo Go** — navigation, visual changes, task and journal entry, and focus screens. The preview disables production sync, remote AI and the offline service worker. Use sample entries. The preview origin and its data are separate from the published app.
- **Published HTTPS app** — Google sign-in, cloud data, browser microphone permissions and installed PWA updates. Save open edits and tap **Reload Daymark** if offered. Closing all Daymark windows and reopening the canonical address also lets a waiting version activate. Clearing browser storage removes local work. [Daymark on GitHub Pages](https://sandeep-kaki.github.io/daymark/)
- **Native device build** — platform-specific lock-screen integration and native notification behavior require separate device testing.

The Expo LAN preview needs the laptop awake. The published URL works independently of the laptop.
