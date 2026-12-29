# CastPad

**CastPad** is a distraction-free digital writing pad, phone-to-laptop live lecture whiteboard, and optional camera air-draw canvas. All drawings and optional camera frames stay on your device.

- **Live Web App (PWA):** https://melke22.github.io/castpad/
- **Privacy Policy:** https://melke22.github.io/castpad/privacy.html

## Features
- **Writing Pad:** Smooth pen and eraser (`P` / `E`), ink swatches, custom colours, ruled / blank / grid paper, Undo (`U`), Clear (`C`), and Save (`S`).
- **Lecture Mode:** Write on your phone screen (with landscape full-width fit, 1×–4× zoom, and pan) and project live onto your laptop fullscreen (`F`).
- **Air Draw (optional):** Hand-tracking pinch draw via MediaPipe running locally in the browser.
- **Installable everywhere:** Add to Home Screen on iPhone/Android as a PWA, or build the native Android app with Capacitor (`android/`).

## Run Locally (Node 22+)
```bash
npm ci
npm run setup   # copies WASM runtime and downloads the hand model
npm run dev     # starts dev server + WebSocket lecture relay on port 5173
```

## Production Build & Self-Hosted Lecture Server
```bash
npm run setup
npm test
npm run build
npm start       # serves dist/ + WebSocket lecture relay on port 8080
```

## Android Build (Capacitor)
```bash
npm run android:sync
npm run android:open
```
See [PLAY_STORE.md](PLAY_STORE.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for release and licence details.

*Note: GitHub Pages hosts the static web app / PWA (writing pad + Air Draw). For live Lecture Mode over the internet, run `npm start` on a Node server or your laptop on local Wi-Fi.*
