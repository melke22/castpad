import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { pinchGap, isPinching, penPoint } from './gesture.js';
import { clientToCanvasPoint, isPointerContactActive } from './pointer.js';
import {
  sanitizeRoomCode,
  generateRoomCode,
  buildWsUrl,
  buildJoinUrl,
  isLocalHostName,
  fitAspectRect,
  clampViewport,
  localToPage,
  viewportRenderRect,
} from './lecture.js';
import { Strokes } from './strokes.js';
import { recognizeShape } from './shapes.js';
import { AI_KEY_STORAGE, AI_PRESETS, analyzeBoardWithGemini } from './ai.js';
import { renderRichText, formatPlainText } from './format.js';
import './style.css';

const $ = (id) => document.getElementById(id);
const video = $('video'), live = $('live'), board = $('board'), paperLayer = $('paper-layer'), pad = $('pad');
const liveCtx = live.getContext('2d'), boardCtx = board.getContext('2d'), paperCtx = paperLayer.getContext('2d');
const mainEl = document.querySelector('main');
const dialog = $('lecture-dialog');
const privacyDialog = $('privacy-dialog');
const aiDialog = $('ai-dialog');
const SERVER_STORAGE_KEY = 'castpad.lectureServer';
const strokes = new Strokes();
const base = import.meta.env.BASE_URL;

const SCREEN_SMOOTHING = 0.2;
const READY_TEXT = 'Ready to write — touch, pen, or mouse.';
const ERASER_SCALE = 3;

let tracker, pinching = false, lastTime = -1;
let cameraRunning = false, rafId = 0;
let activePointerId = null, activePointerType = null;
let panLast = null; // { x, y } in client px while Move tool is dragging
let tool = 'pen';
let autoShape = true;
let currentPaper = 'ruled';
let geminiApiKey = '';
let lastAiMarkdown = '';
try { geminiApiKey = localStorage.getItem(AI_KEY_STORAGE) ?? ''; } catch {}
let localStrokeSeq = 0;
let activeLocalStrokeId = null;

// Lecture mode state
let lectureRole = null; // 'view' | 'pad' | null
let lectureRoom = null;
let lectureServer = '';
try { lectureServer = localStorage.getItem(SERVER_STORAGE_KEY) ?? ''; } catch {}
let ws = null;
let reconnectTimer = 0;
let shouldReconnect = false;
let laptopAspect = null; // received by phone ('pad') so phone matches full laptop screen
let viewport = { x: 0, y: 0, zoom: 1 };
let remoteCursor = null; // { x, y, erase }

const say = (text) => { if ($('status').textContent !== text) $('status').textContent = text; };

function currentDpr() {
  return cameraRunning ? 1 : Math.min(window.devicePixelRatio || 1, 2);
}

/** Visible white page area inside the canvas. Laptop ('view') ALWAYS uses 100% of its screen. */
function currentFitRect() {
  if (lectureRole === 'pad' && laptopAspect) {
    return fitAspectRect(board.width, board.height, laptopAspect);
  }
  return { x: 0, y: 0, w: board.width, h: board.height };
}

/** Full 0..1 page transform rect (scaled/shifted on phone when zoomed). */
function currentRenderRect() {
  const fit = currentFitRect();
  if (lectureRole === 'pad' && viewport.zoom > 1) {
    return viewportRenderRect(fit, viewport);
  }
  return fit;
}

function updateZoomUi() {
  $('zoom-label').textContent = `${viewport.zoom}×`;
  const zoomed = viewport.zoom > 1;
  $('pan-left').disabled = !zoomed || viewport.x <= 0.001;
  $('pan-right').disabled = !zoomed || viewport.x >= 1 - 1 / viewport.zoom - 0.001;
  $('tool-pan').hidden = lectureRole !== 'pad' || !zoomed;
  if (!zoomed && tool === 'pan') setTool('pen');
}

function setViewport(next) {
  viewport = clampViewport(next);
  updateZoomUi();
  renderAll();
}

function paintPaperLayer() {
  const w = paperLayer.width;
  const h = paperLayer.height;
  if (!w || !h) return;
  const fit = currentFitRect();
  const rect = currentRenderRect();
  const isLetterboxed = fit.x > 1 || fit.y > 1;
  paperCtx.clearRect(0, 0, w, h);
  if (isLetterboxed) {
    paperCtx.fillStyle = '#cbd5e1';
    paperCtx.fillRect(0, 0, w, h);
  }

  paperCtx.save();
  paperCtx.beginPath();
  paperCtx.rect(fit.x, fit.y, fit.w, fit.h);
  paperCtx.clip();
  paperCtx.fillStyle = '#fffdf8';
  paperCtx.fillRect(fit.x, fit.y, fit.w, fit.h);

  const scale = rect.h / 720;
  if (currentPaper === 'ruled') {
    const step = Math.max(18, 36 * scale);
    paperCtx.strokeStyle = 'rgba(29, 78, 216, 0.16)';
    paperCtx.lineWidth = Math.max(1, scale * 0.8);
    for (let y = rect.y + step; y < rect.y + rect.h; y += step) {
      if (y < fit.y - 2 || y > fit.y + fit.h + 2) continue;
      paperCtx.beginPath();
      paperCtx.moveTo(fit.x, y);
      paperCtx.lineTo(fit.x + fit.w, y);
      paperCtx.stroke();
    }
    const marginX = rect.x + Math.max(24, 48 * scale);
    if (marginX >= fit.x && marginX <= fit.x + fit.w) {
      paperCtx.strokeStyle = 'rgba(220, 38, 38, 0.22)';
      paperCtx.beginPath();
      paperCtx.moveTo(marginX, fit.y);
      paperCtx.lineTo(marginX, fit.y + fit.h);
      paperCtx.stroke();
    }
  } else if (currentPaper === 'grid') {
    const step = Math.max(16, 32 * scale);
    paperCtx.strokeStyle = 'rgba(20, 33, 61, 0.09)';
    paperCtx.lineWidth = Math.max(1, scale * 0.8);
    for (let x = rect.x + step; x < rect.x + rect.w; x += step) {
      if (x < fit.x - 2 || x > fit.x + fit.w + 2) continue;
      paperCtx.beginPath();
      paperCtx.moveTo(x, fit.y);
      paperCtx.lineTo(x, fit.y + fit.h);
      paperCtx.stroke();
    }
    for (let y = rect.y + step; y < rect.y + rect.h; y += step) {
      if (y < fit.y - 2 || y > fit.y + fit.h + 2) continue;
      paperCtx.beginPath();
      paperCtx.moveTo(fit.x, y);
      paperCtx.lineTo(fit.x + fit.w, y);
      paperCtx.stroke();
    }
  }
  paperCtx.restore();

  if (isLetterboxed) {
    paperCtx.strokeStyle = 'rgba(20, 33, 61, 0.28)';
    paperCtx.lineWidth = 2;
    paperCtx.strokeRect(fit.x, fit.y, fit.w, fit.h);
  }
}

function renderBoard() {
  const fit = currentFitRect();
  const rect = currentRenderRect();
  boardCtx.clearRect(0, 0, board.width, board.height);
  boardCtx.save();
  boardCtx.beginPath();
  boardCtx.rect(fit.x, fit.y, fit.w, fit.h);
  boardCtx.clip();
  strokes.render(boardCtx, rect);
  if (remoteCursor) {
    const cx = rect.x + remoteCursor.x * rect.w;
    const cy = rect.y + remoteCursor.y * rect.h;
    boardCtx.beginPath();
    boardCtx.arc(cx, cy, remoteCursor.erase ? 12 : 6, 0, Math.PI * 2);
    boardCtx.fillStyle = remoteCursor.erase ? 'rgba(220, 38, 38, 0.25)' : 'rgba(220, 38, 38, 0.8)';
    boardCtx.fill();
    if (remoteCursor.erase) {
      boardCtx.strokeStyle = '#dc2626';
      boardCtx.lineWidth = 2;
      boardCtx.stroke();
    }
  }
  boardCtx.restore();
}

function renderAll() {
  paintPaperLayer();
  renderBoard();
}

function sendLecture(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function sendLaptopMeta() {
  if (lectureRole !== 'view' || !board.width || !board.height) return;
  sendLecture({ type: 'meta', aspect: board.width / board.height, paper: currentPaper });
}

function sendSnapshot() {
  if (!board.width || !board.height) return;
  const serialized = strokes.list.map((s) => ({
    colour: s.colour,
    width: s.width,
    widthRatio: s.widthRatio ?? s.width / Math.max(1, board.height),
    ...(s.erase ? { erase: true } : {}),
    points: s.points,
  }));
  sendLecture({
    type: 'sync',
    paper: currentPaper,
    aspect: lectureRole === 'view' ? board.width / board.height : laptopAspect ?? board.width / board.height,
    strokes: serialized,
  });
}

function syncBoardSize() {
  if (cameraRunning) return;
  const rect = pad.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const nextW = Math.round(rect.width * dpr);
  const nextH = Math.round(rect.height * dpr);
  if (board.width !== nextW || board.height !== nextH) {
    board.width = paperLayer.width = nextW;
    board.height = paperLayer.height = nextH;
    renderAll();
    if (lectureRole === 'view') sendLaptopMeta();
  }
}

function setTool(next) {
  tool = next;
  $('tool-pen').setAttribute('aria-pressed', String(tool === 'pen'));
  $('tool-eraser').setAttribute('aria-pressed', String(tool === 'eraser'));
  $('tool-pan').setAttribute('aria-pressed', String(tool === 'pan'));
  board.classList.toggle('eraser', tool === 'eraser');
  board.classList.toggle('pan', tool === 'pan');
}

function setPaper(next, broadcast = true) {
  currentPaper = next;
  $('paper').value = next;
  pad.dataset.paper = next;
  paintPaperLayer();
  if (broadcast) sendLecture({ type: 'paper', paper: next });
}

function strokeWidth() {
  const baseSize = Number($('size').value);
  return tool === 'eraser' ? baseSize * ERASER_SCALE : baseSize;
}

function strokeScale() {
  return strokeWidth() * currentDpr();
}

function clientToPagePoint(clientX, clientY) {
  const box = board.getBoundingClientRect();
  const fit = currentFitRect();
  const fitBox = {
    left: box.left + (fit.x / Math.max(1, board.width)) * box.width,
    top: box.top + (fit.y / Math.max(1, board.height)) * box.height,
    width: (fit.w / Math.max(1, board.width)) * box.width,
    height: (fit.h / Math.max(1, board.height)) * box.height,
  };
  const local = clientToCanvasPoint(clientX, clientY, fitBox, fit.w, fit.h);
  return lectureRole === 'pad' ? localToPage(local, viewport) : local;
}

function drawPointerEvent(e) {
  const p = clientToPagePoint(e.clientX, e.clientY);
  const render = currentRenderRect();
  const widthPx = strokeScale();
  const widthRatio = widthPx / Math.max(1, render.h);
  const erase = tool === 'eraser';
  const result = strokes.draw(p, $('colour').value, widthPx, SCREEN_SMOOTHING, erase, widthRatio);
  renderBoard();

  if (result.started) {
    activeLocalStrokeId = `${Date.now()}-${++localStrokeSeq}`;
    sendLecture({
      type: 'start',
      id: activeLocalStrokeId,
      p: result.point,
      colour: $('colour').value,
      widthRatio,
      erase,
    });
  } else {
    sendLecture({
      type: 'move',
      id: activeLocalStrokeId,
      p: result.point,
    });
  }
}

function resetPointer() {
  if (activePointerId === null) return;
  const finishedStrokeId = activeLocalStrokeId;
  const finishedTool = tool;
  if (finishedStrokeId !== null) {
    // On-device AI shape cleanup when finishing a pen stroke
    if (autoShape && finishedTool === 'pen' && strokes.list.length > 0) {
      const last = strokes.list.at(-1);
      const render = currentRenderRect();
      const aspect = render.w / Math.max(1, render.h);
      const snapped = last && !last.erase ? recognizeShape(last.points, aspect) : null;
      if (snapped) {
        strokes.replaceLastPoints(snapped.points);
        renderBoard();
        sendLecture({ type: 'replaceLast', points: snapped.points });
        say(`Snapped to ${snapped.shape}`);
      }
    }
    sendLecture({ type: 'end', id: finishedStrokeId });
    activeLocalStrokeId = null;
  }
  activePointerId = null;
  activePointerType = null;
  panLast = null;
  strokes.lift();
  if (!cameraRunning && !lectureRole && $('status').textContent === 'Writing') say(READY_TEXT);
}

function endPointer(e) {
  if (e.pointerId !== activePointerId) return;
  resetPointer();
}

board.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (!isPointerContactActive(e.pointerType, e.buttons, e.pressure)) return;
  if (activePointerId !== null) {
    if (e.pointerType === 'pen' && activePointerType === 'touch') {
      if (activeLocalStrokeId !== null) sendLecture({ type: 'end', id: activeLocalStrokeId });
      activeLocalStrokeId = null;
      panLast = null;
      strokes.lift();
    } else {
      return;
    }
  }
  e.preventDefault();
  activePointerId = e.pointerId;
  activePointerType = e.pointerType;
  try { board.setPointerCapture?.(e.pointerId); } catch {}
  if (tool === 'pan') {
    panLast = { x: e.clientX, y: e.clientY };
    return;
  }
  drawPointerEvent(e);
  if (!lectureRole) say(tool === 'eraser' ? 'Erasing' : 'Writing');
});

board.addEventListener('pointermove', (e) => {
  if (e.pointerId !== activePointerId) return;
  if (!isPointerContactActive(e.pointerType, e.buttons, e.pressure)) {
    resetPointer();
    return;
  }
  e.preventDefault();
  if (tool === 'pan' && panLast) {
    const box = board.getBoundingClientRect();
    const fit = currentFitRect();
    const fitCssW = (fit.w / Math.max(1, board.width)) * box.width;
    const fitCssH = (fit.h / Math.max(1, board.height)) * box.height;
    const dx = (e.clientX - panLast.x) / Math.max(1, fitCssW * viewport.zoom);
    const dy = (e.clientY - panLast.y) / Math.max(1, fitCssH * viewport.zoom);
    panLast = { x: e.clientX, y: e.clientY };
    setViewport({ x: viewport.x - dx, y: viewport.y - dy, zoom: viewport.zoom });
    return;
  }
  const coalesced = e.getCoalescedEvents?.();
  const events = coalesced?.length ? coalesced : [e];
  for (const ev of events) {
    if (!isPointerContactActive(ev.pointerType ?? e.pointerType, ev.buttons, ev.pressure)) {
      resetPointer();
      return;
    }
    drawPointerEvent(ev);
  }
});

board.addEventListener('pointerleave', (e) => {
  if (e.pointerId === activePointerId && !board.hasPointerCapture?.(e.pointerId)) {
    resetPointer();
  }
});
board.addEventListener('pointerup', endPointer);
board.addEventListener('pointercancel', endPointer);
board.addEventListener('lostpointercapture', endPointer);
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);
window.addEventListener('blur', resetPointer);
document.addEventListener('visibilitychange', () => { if (document.hidden) resetPointer(); });

new ResizeObserver(syncBoardSize).observe(pad);
syncBoardSize();

// ---- Lecture Mode (Phone controls full-screen Laptop whiteboard) ----

function setPeerStatus(text, connected = false) {
  const el = $('lecture-peer');
  el.textContent = text;
  el.classList.toggle('connected', connected);
}

function updatePadHint() {
  if (lectureRole !== 'pad') return;
  if (viewport.zoom > 1) {
    say(`Zoomed ${viewport.zoom}× on laptop board — use ◀ ▶ or Move to slide.`);
  } else if (window.innerHeight > window.innerWidth) {
    say('Connected to laptop board — rotate sideways or tap + to write bigger.');
  } else {
    say(`Connected to room ${lectureRoom} — writing fills the laptop screen.`);
  }
}

async function populatePhoneLink(room) {
  let origin = location.origin;
  if (isLocalHostName(location.hostname)) {
    try {
      const res = await fetch(`${base}api/info`);
      if (res.ok) {
        const data = await res.json();
        if (data.addresses?.[0]) {
          origin = `${location.protocol}//${data.addresses[0]}${location.port ? `:${location.port}` : ''}`;
        }
      }
    } catch {}
  }
  $('lecture-link').value = buildJoinUrl(origin, room, 'pad', base);
}

function showLectureBar(room, role) {
  $('lecture-bar').hidden = false;
  $('lecture-room').textContent = room;
  $('lecture-badge').textContent = role === 'view' ? 'Laptop (Live View)' : 'Phone (Pad)';
  $('lecture-share').hidden = role !== 'view';
  $('lecture-fullscreen').hidden = role !== 'view';
  $('lecture-zoom').hidden = role !== 'pad';
  $('lecture-btn').setAttribute('aria-pressed', 'true');
  updateZoomUi();
  if (role === 'view') populatePhoneLink(room);
}

function disconnectLecture() {
  shouldReconnect = false;
  clearTimeout(reconnectTimer);
  if (ws) {
    const old = ws;
    ws = null;
    old.onclose = null;
    old.close();
  }
  lectureRole = null;
  lectureRoom = null;
  laptopAspect = null;
  viewport = { x: 0, y: 0, zoom: 1 };
  remoteCursor = null;
  $('lecture-bar').hidden = true;
  $('tool-pan').hidden = true;
  if (tool === 'pan') setTool('pen');
  $('lecture-btn').setAttribute('aria-pressed', 'false');
  renderAll();
  say(READY_TEXT);
}

function handleLectureMessage(msg) {
  if (!msg || typeof msg.type !== 'string') return;
  switch (msg.type) {
    case 'peers':
      if (lectureRole === 'view') {
        const hasPhone = msg.pads > 0;
        setPeerStatus(hasPhone ? `Phone connected (${msg.pads})` : 'Waiting for phone…', hasPhone);
        if (hasPhone) {
          sendLaptopMeta();
          say('Live from phone — press F for fullscreen.');
        }
      } else {
        setPeerStatus(msg.viewers > 0 ? `Laptop connected (${msg.viewers})` : 'Waiting for laptop…', msg.viewers > 0);
        if (msg.viewers > 0 && strokes.list.length > 0) sendSnapshot();
      }
      break;
    case 'meta':
      if (lectureRole === 'pad' && Number.isFinite(msg.aspect) && msg.aspect > 0) {
        laptopAspect = msg.aspect;
        if (msg.paper) setPaper(msg.paper, false);
        renderAll();
        updatePadHint();
      }
      break;
    case 'sync':
      if (lectureRole === 'pad' && Number.isFinite(msg.aspect) && msg.aspect > 0) {
        laptopAspect = msg.aspect;
      }
      if (msg.paper) setPaper(msg.paper, false);
      strokes.replaceAll(msg.strokes);
      remoteCursor = null;
      renderAll();
      break;
    case 'paper':
      if (msg.paper) setPaper(msg.paper, false);
      break;
    case 'start':
      strokes.startRemote(msg.id, msg.p, msg.colour, msg.widthRatio, !!msg.erase);
      remoteCursor = { x: msg.p.x, y: msg.p.y, erase: !!msg.erase };
      renderBoard();
      break;
    case 'move':
      strokes.addRemotePoint(msg.id, msg.p);
      remoteCursor = { x: msg.p.x, y: msg.p.y, erase: remoteCursor?.erase ?? false };
      renderBoard();
      break;
    case 'end':
      strokes.endRemote(msg.id);
      remoteCursor = null;
      renderBoard();
      break;
    case 'replaceLast':
      strokes.replaceLastPoints(msg.points);
      renderBoard();
      break;
    case 'undo':
      strokes.undo();
      renderBoard();
      break;
    case 'clear':
      strokes.clear();
      remoteCursor = null;
      renderBoard();
      break;
  }
}

function connectLecture(room, role, serverOverride = lectureServer) {
  const cleanRoom = sanitizeRoomCode(room);
  if (!cleanRoom) {
    $('lecture-error').textContent = 'Enter a room code (4–12 letters or numbers).';
    $('lecture-error').hidden = false;
    return;
  }
  let wsUrl;
  try {
    wsUrl = buildWsUrl(location, cleanRoom, role, serverOverride);
  } catch {
    $('lecture-error').textContent = 'Enter a valid server address, e.g. 172.20.10.3:5173';
    $('lecture-error').hidden = false;
    return;
  }
  lectureServer = String(serverOverride ?? '').trim();
  try {
    if (lectureServer) localStorage.setItem(SERVER_STORAGE_KEY, lectureServer);
    else localStorage.removeItem(SERVER_STORAGE_KEY);
  } catch {}

  $('lecture-error').hidden = true;
  if (ws) {
    ws.onclose = null;
    ws.close();
  }
  clearTimeout(reconnectTimer);

  lectureRoom = cleanRoom;
  lectureRole = role;
  shouldReconnect = true;
  if (role === 'view') {
    laptopAspect = null;
    viewport = { x: 0, y: 0, zoom: 1 };
  }
  showLectureBar(cleanRoom, role);
  setPeerStatus('Connecting…', false);
  renderAll();

  const socket = new WebSocket(wsUrl);
  ws = socket;

  socket.onopen = () => {
    setPeerStatus(role === 'view' ? 'Waiting for phone…' : 'Connected — ready to write', false);
    if (role === 'view') {
      sendLaptopMeta();
      say(`Presenting room ${cleanRoom}. Open the phone link to write.`);
    } else {
      updatePadHint();
    }
  };

  socket.onmessage = (event) => {
    try {
      handleLectureMessage(JSON.parse(event.data));
    } catch {}
  };

  socket.onclose = () => {
    if (ws !== socket) return;
    ws = null;
    if (!shouldReconnect) return;
    setPeerStatus('Reconnecting…', false);
    reconnectTimer = setTimeout(() => {
      if (shouldReconnect) connectLecture(cleanRoom, role);
    }, 1500);
  };

  socket.onerror = () => {
    if (lectureRole === role) {
      setPeerStatus('Connection error — retrying…', false);
    }
  };

  if (dialog.open) dialog.close();
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else pad.requestFullscreen?.();
}

$('zoom-in').onclick = () => {
  const next = Math.min(4, viewport.zoom + 1);
  setViewport({ ...viewport, zoom: next });
  updatePadHint();
};
$('zoom-out').onclick = () => {
  const next = Math.max(1, viewport.zoom - 1);
  setViewport({ ...viewport, zoom: next });
  updatePadHint();
};
$('zoom-fit').onclick = () => {
  setViewport({ x: 0, y: 0, zoom: 1 });
  updatePadHint();
};
$('pan-left').onclick = () => setViewport({ ...viewport, x: viewport.x - 0.5 / viewport.zoom });
$('pan-right').onclick = () => setViewport({ ...viewport, x: viewport.x + 0.5 / viewport.zoom });

$('lecture-server-input').value = lectureServer;
$('lecture-btn').onclick = () => {
  $('lecture-error').hidden = true;
  $('lecture-server-input').value = lectureServer;
  if (dialog.open) dialog.close();
  else dialog.showModal();
};
$('lecture-close').onclick = () => dialog.close();
$('privacy-btn').onclick = () => privacyDialog.showModal();
$('privacy-close').onclick = () => privacyDialog.close();
$('lecture-host').onclick = () => connectLecture(generateRoomCode(), 'view', $('lecture-server-input').value);
$('lecture-join-form').onsubmit = (e) => {
  e.preventDefault();
  connectLecture($('lecture-code-input').value, 'pad', $('lecture-server-input').value);
};
$('lecture-leave').onclick = disconnectLecture;
$('lecture-fullscreen').onclick = toggleFullscreen;
$('lecture-copy').onclick = async () => {
  const input = $('lecture-link');
  try {
    await navigator.clipboard.writeText(input.value);
    $('lecture-copy').textContent = 'Copied!';
    setTimeout(() => { $('lecture-copy').textContent = 'Copy link'; }, 1500);
  } catch {
    input.select();
    document.execCommand?.('copy');
  }
};

// Auto-join when opened via ?room=XXXX&role=pad (or view)
const params = new URLSearchParams(location.search);
const autoRoom = sanitizeRoomCode(params.get('room'));
if (autoRoom) {
  const autoRole = params.get('role') === 'view' ? 'view' : 'pad';
  connectLecture(autoRoom, autoRole);
}

// ---- Optional Camera (Air Draw) ----

async function createTracker() {
  const files = await FilesetResolver.forVisionTasks(`${base}wasm`);
  const make = (delegate) => HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${base}models/hand_landmarker.task`, delegate },
    runningMode: 'VIDEO',
    numHands: 1,
  });
  return make('GPU').catch(() => make('CPU'));
}

function stopCamera() {
  cameraRunning = false;
  cancelAnimationFrame(rafId);
  const stream = video.srcObject;
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }
  pinching = false;
  lastTime = -1;
  strokes.lift();
  live.hidden = true;
  mainEl.classList.remove('with-camera');
  $('start').textContent = 'Air draw (camera)';
  $('start').disabled = false;
  syncBoardSize();
  say(READY_TEXT);
}

async function startCamera() {
  $('start').disabled = true;
  try {
    say('Waiting for camera permission');
    video.srcObject ??= await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
    });
    await video.play();
    say('Loading hand tracking');
    tracker ??= await createTracker();
    live.width = board.width = paperLayer.width = video.videoWidth;
    live.height = board.height = paperLayer.height = video.videoHeight;
    live.hidden = false;
    mainEl.classList.add('with-camera');
    renderAll();
    cameraRunning = true;
    $('start').textContent = 'Stop camera';
    $('start').disabled = false;
    rafId = requestAnimationFrame(frame);
  } catch (err) {
    console.error(err);
    say(err.name === 'NotAllowedError' ? 'Camera blocked. Allow it in your browser settings, then try again.'
      : err.name === 'NotFoundError' ? 'No camera found. Connect one, then try again.'
      : 'Could not start. Check your connection, then try again.');
    $('start').disabled = false;
  }
}

function frame() {
  if (!cameraRunning) return;
  rafId = requestAnimationFrame(frame);
  if (video.currentTime === lastTime) return;
  lastTime = video.currentTime;

  const lm = tracker.detectForVideo(video, performance.now()).landmarks[0];
  const pen = lm && penPoint(lm);
  if (activePointerId === null) {
    pinching = !!lm && isPinching(pinchGap(lm, live.width / live.height), pinching);
    if (pinching) {
      const widthPx = strokeScale();
      strokes.draw(pen, $('colour').value, widthPx, 0.5, tool === 'eraser', widthPx / Math.max(1, board.height));
    } else {
      strokes.lift();
    }
    say(!lm ? 'Show your hand to the camera' : pinching ? (tool === 'eraser' ? 'Erasing' : 'Writing') : 'Pinch to draw');
  } else {
    pinching = false;
  }

  renderBoard();
  liveCtx.save();
  liveCtx.scale(-1, 1);
  liveCtx.drawImage(video, -live.width, 0, live.width, live.height);
  liveCtx.restore();
  liveCtx.drawImage(board, 0, 0);
  if (pen) {
    liveCtx.fillStyle = pinching ? '#3ddc84' : '#ffffff';
    liveCtx.beginPath();
    liveCtx.arc(pen.x * live.width, pen.y * live.height, 8, 0, Math.PI * 2);
    liveCtx.fill();
  }
}

function renderBoardDataUrl() {
  const out = document.createElement('canvas');
  out.width = board.width;
  out.height = board.height;
  const ctx = out.getContext('2d');
  ctx.drawImage(paperLayer, 0, 0);
  ctx.drawImage(board, 0, 0);
  return out.toDataURL('image/png');
}

function save() {
  const a = Object.assign(document.createElement('a'), { href: renderBoardDataUrl(), download: `writing-${Date.now()}.png` });
  a.click();
}

async function runAi(promptText) {
  const errEl = $('ai-error');
  const wrapEl = $('ai-result-wrap');
  const resultEl = $('ai-result');
  const runBtn = $('ai-run');
  errEl.hidden = true;

  const key = ($('ai-key').value || geminiApiKey).trim();
  if (!key) {
    $('ai-key-details').open = true;
    errEl.textContent = 'Add your free Gemini API key first (stored only on this device).';
    errEl.hidden = false;
    return;
  }
  if (!strokes.list.length) {
    errEl.textContent = 'Write or draw something on the pad first.';
    errEl.hidden = false;
    return;
  }

  geminiApiKey = key;
  try { localStorage.setItem(AI_KEY_STORAGE, geminiApiKey); } catch {}
  runBtn.disabled = true;
  runBtn.textContent = 'Thinking…';
  wrapEl.hidden = true;
  try {
    const answer = await analyzeBoardWithGemini({
      apiKey: geminiApiKey,
      prompt: promptText,
      dataUrl: renderBoardDataUrl(),
    });
    lastAiMarkdown = answer;
    resultEl.innerHTML = renderRichText(answer);
    wrapEl.hidden = false;
  } catch (err) {
    errEl.textContent = err?.message || 'AI request failed. Check your key and connection.';
    errEl.hidden = false;
  } finally {
    runBtn.disabled = false;
    runBtn.textContent = 'Ask AI';
  }
}

const actions = {
  undo: () => { strokes.undo(); renderBoard(); sendLecture({ type: 'undo' }); },
  clear: () => { strokes.clear(); remoteCursor = null; renderBoard(); sendLecture({ type: 'clear' }); },
  save,
};

$('tool-pen').onclick = () => setTool('pen');
$('tool-eraser').onclick = () => setTool('eraser');
$('tool-pan').onclick = () => setTool('pan');
$('auto-shape').onclick = () => {
  autoShape = !autoShape;
  $('auto-shape').setAttribute('aria-pressed', String(autoShape));
  say(autoShape ? 'Auto-shape ON — rough lines, circles & boxes snap cleanly.' : 'Auto-shape OFF — freehand mode.');
};
$('ai-btn').onclick = () => {
  $('ai-error').hidden = true;
  $('ai-key').value = geminiApiKey;
  if (!geminiApiKey) $('ai-key-details').open = true;
  aiDialog.showModal();
};
$('ai-close').onclick = () => aiDialog.close();
$('ai-key-save').onclick = () => {
  geminiApiKey = $('ai-key').value.trim();
  try {
    if (geminiApiKey) localStorage.setItem(AI_KEY_STORAGE, geminiApiKey);
    else localStorage.removeItem(AI_KEY_STORAGE);
  } catch {}
  $('ai-error').hidden = true;
  $('ai-key-details').open = false;
};
$('ai-key-clear').onclick = () => {
  geminiApiKey = '';
  $('ai-key').value = '';
  try { localStorage.removeItem(AI_KEY_STORAGE); } catch {}
};
for (const btn of document.querySelectorAll('.ai-preset')) {
  btn.onclick = () => {
    const prompt = AI_PRESETS[btn.dataset.preset];
    $('ai-prompt').value = prompt;
    runAi(prompt);
  };
}
$('ai-form').onsubmit = (e) => {
  e.preventDefault();
  runAi($('ai-prompt').value.trim() || AI_PRESETS.notes);
};
$('ai-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(formatPlainText(lastAiMarkdown) || $('ai-result').innerText);
    $('ai-copy').textContent = 'Copied!';
    setTimeout(() => { $('ai-copy').textContent = 'Copy'; }, 1500);
  } catch {}
};
$('paper').onchange = (e) => setPaper(e.target.value, true);
for (const btn of document.querySelectorAll('.swatch')) {
  btn.onclick = () => { $('colour').value = btn.dataset.colour; setTool('pen'); };
}
$('start').onclick = () => (cameraRunning ? stopCamera() : startCamera());
for (const [id, run] of Object.entries(actions)) $(id).onclick = run;
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || dialog.open || privacyDialog.open || aiDialog.open) return;
  if (e.target.matches('input, select, textarea')) return;
  const key = e.key.toLowerCase();
  if (key === 'p') setTool('pen');
  else if (key === 'e') setTool('eraser');
  else if (key === 'f' && lectureRole === 'view') toggleFullscreen();
  else actions[{ u: 'undo', c: 'clear', s: 'save' }[key]]?.();
});
window.addEventListener('resize', updatePadHint);
