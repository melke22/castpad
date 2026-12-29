// Self-host the runtime and model so the app needs no third party at run time.
import { cp, mkdir, writeFile } from 'node:fs/promises';
const URL_ = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
await mkdir('public/models', { recursive: true });
await cp('node_modules/@mediapipe/tasks-vision/wasm', 'public/wasm', { recursive: true });
const res = await fetch(URL_);
if (!res.ok) throw new Error(`Model download failed: HTTP ${res.status}`);
await writeFile('public/models/hand_landmarker.task', Buffer.from(await res.arrayBuffer()));
console.log('Assets ready.');
