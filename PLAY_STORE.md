# CastPad — Android & Google Play Store Release Guide

- **App Name:** CastPad
- **Package ID:** `app.castpad.board` *(permanent once uploaded to Google Play — edit `appId` in `capacitor.config.json` and `applicationId` / `namespace` in `android/app/build.gradle` before your first upload if you want a custom ID like `com.yourname.castpad`.)*
- **Debug APK:** `android/app/build/outputs/apk/debug/app-debug.apk`
- **Play Store Bundle (AAB):** Build a signed release AAB in Android Studio (**Build → Generate Signed App Bundle / APK → Android App Bundle**).

## Daily Workflow (after changing web code)
```powershell
npm run android:sync   # builds dist/ and copies it into android/
npm run android:open   # opens the Android project in Android Studio
```

## Build a Signed Play Store Bundle (AAB)
1. Run `npm run android:sync` and `npm run android:open`.
2. In Android Studio: **Build → Generate Signed App Bundle / APK…**
3. Select **Android App Bundle** and click **Next**.
4. Click **Create new…** to create your upload keystore (store the `.jks` file and passwords safely offline — losing it blocks future updates unless Play App Signing resets it).
5. Choose **release** build variant and click **Finish**.
6. Output bundle: `android/app/release/app-release.aab`.

## Before Uploading to Google Play Console
1. **Bump version** before every upload in `android/app/build.gradle`:
   - `versionCode` (integer, must increase each release: `1`, `2`, `3`, …)
   - `versionName` (e.g. `"1.0.0"`, `"1.1.0"`)
2. **Privacy Policy URL:** Google Play requires a public HTTPS privacy policy URL because CastPad declares the `CAMERA` permission (for optional Air Draw). State clearly that drawings and camera frames stay on-device and are never uploaded.
3. **Data Safety form:**
   - No personal data collected or shared.
   - Camera video is processed locally on-device only.
   - Lecture Mode relays strokes only to the user's chosen server/room.
4. **Store Listing Assets:**
   - App icon: `512×512` PNG (export from `public/icon.svg`).
   - Feature graphic: `1024×500` PNG.
   - Screenshots: at least 2 phone screenshots (and optional tablet/landscape screenshots).
5. **Security note for production:** `android:usesCleartextTraffic="true"` is enabled in `android/app/src/main/AndroidManifest.xml` so Lecture Mode can connect to local Wi-Fi/hotspot servers (`ws://172.20.10.3:5173`). If you host a permanent HTTPS lecture server (`wss://...`) and drop LAN `ws://` support, you can remove `usesCleartextTraffic` and `allowMixedContent`.
6. **Personal Play Developer account:** Google requires a 12-tester closed test for 14 continuous days before requesting production access.

## Using Lecture Mode from the Android App
1. Start CastPad on your laptop (`npm run dev` or `npm start`).
2. On the laptop, click **Lecture → Show on this screen** and note the server address (e.g. `172.20.10.3:5173`) and 4-digit room code.
3. On the Android app, tap **Lecture**, enter the **Server** address once (saved automatically) and the **Room code**, then tap **Connect**.
