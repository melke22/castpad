import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinchGap, isPinching, penPoint } from '../src/gesture.js';
import { clientToCanvasPoint, isPointerContactActive } from '../src/pointer.js';
import {
  sanitizeRoomCode,
  buildWsUrl,
  buildJoinUrl,
  fitAspectRect,
  clampViewport,
  localToPage,
  viewportRenderRect,
} from '../src/lecture.js';
import { encodeFrame, decodeFrames, normalizeRoom } from '../server/relay.js';
import { recognizeShape } from '../src/shapes.js';
import { buildGeminiRequest, extractInteractionText, analyzeBoardWithGemini, GEMINI_MODEL } from '../src/ai.js';
import { renderRichText, renderLatex, formatPlainText } from '../src/format.js';
import { Strokes } from '../src/strokes.js';

const hand = (tipX) => {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  lm[0] = { x: 0.5, y: 0.9 };
  lm[8] = { x: tipX, y: 0.5 };
  return lm;
};

test('gap grows as fingers open', () => {
  assert.equal(pinchGap(hand(0.5)), 0);
  assert.ok(pinchGap(hand(0.8)) > 0.5);
});
test('hysteresis holds the pen down', () => {
  assert.equal(isPinching(0.3, false), false);
  assert.equal(isPinching(0.3, true), true);
});
test('pen point is mirrored', () => assert.ok(penPoint(hand(0.7)).x < 0.5));
test('lifting starts a new stroke, undo removes it', () => {
  const s = new Strokes();
  s.draw({ x: 0, y: 0 }, 'red', 4);
  s.draw({ x: 1, y: 1 }, 'red', 4);
  s.lift();
  s.draw({ x: 1, y: 0 }, 'red', 4);
  assert.equal(s.list.length, 2);
  assert.deepEqual(s.list[0].points[1], { x: 0.5, y: 0.5 });
  s.undo();
  assert.equal(s.list.length, 1);
});
test('maps pointer coordinates with object-fit contain letterboxing and clamping', () => {
  const rect = { left: 10, top: 20, width: 1600, height: 900 };
  assert.deepEqual(clientToCanvasPoint(810, 470, rect, 1280, 720), { x: 0.5, y: 0.5 });
  // Portrait 900x900 canvas inside 1600x900 box leaves 350px pillarbox on each side.
  assert.deepEqual(clientToCanvasPoint(10 + 350, 20, rect, 900, 900), { x: 0, y: 0 });
  assert.deepEqual(clientToCanvasPoint(10 + 1250, 920, rect, 900, 900), { x: 1, y: 1 });
  assert.deepEqual(clientToCanvasPoint(0, 0, rect, 900, 900), { x: 0, y: 0 });
});
test('stops drawing when mouse or pen is no longer pressed', () => {
  assert.equal(isPointerContactActive('mouse', 1, 0.5), true);
  assert.equal(isPointerContactActive('mouse', 0, 0.5), false);
  assert.equal(isPointerContactActive('pen', 1, 0), true);
  assert.equal(isPointerContactActive('pen', 0, 0.3), true);
  assert.equal(isPointerContactActive('pen', 0, 0), false);
  assert.equal(isPointerContactActive('touch', 0, 0), true);
});
test('eraser strokes are flagged separately and can be undone', () => {
  const s = new Strokes();
  s.draw({ x: 0.1, y: 0.1 }, '#14213d', 4);
  s.lift();
  s.draw({ x: 0.2, y: 0.2 }, '#14213d', 12, 0.2, true);
  assert.equal(s.list[0].erase, undefined);
  assert.equal(s.list[1].erase, true);
  s.undo();
  assert.equal(s.list.length, 1);
});
test('lecture room codes and URLs are normalized safely', () => {
  assert.equal(sanitizeRoomCode(' ab-12 '), 'AB12');
  assert.equal(sanitizeRoomCode('12'), null);
  assert.equal(normalizeRoom('4821'), '4821');
  assert.equal(normalizeRoom('bad code!'), null);
  assert.equal(buildWsUrl({ protocol: 'http:', host: '192.168.1.5:5173' }, '4821', 'pad'), 'ws://192.168.1.5:5173/ws?room=4821&role=pad');
  assert.equal(buildWsUrl({ protocol: 'https:', host: 'example.com' }, '4821', 'view'), 'wss://example.com/ws?room=4821&role=view');
  assert.equal(buildWsUrl({ protocol: 'https:', host: 'localhost' }, '4821', 'pad', '172.20.10.3:5173'), 'ws://172.20.10.3:5173/ws?room=4821&role=pad');
  assert.equal(buildWsUrl({ protocol: 'https:', host: 'localhost' }, '4821', 'pad', 'https://castpad.app/'), 'wss://castpad.app/ws?room=4821&role=pad');
  assert.equal(buildJoinUrl('http://192.168.1.5:5173', '4821', 'pad', '/'), 'http://192.168.1.5:5173/?room=4821&role=pad');
});
test('fitAspectRect centers phone page without stretching', () => {
  assert.deepEqual(fitAspectRect(1600, 900, 1), { x: 350, y: 0, w: 900, h: 900 });
  assert.deepEqual(fitAspectRect(800, 800, 2), { x: 0, y: 200, w: 800, h: 400 });
});
test('zoomed phone viewport clamps and maps coordinates onto full laptop page', () => {
  assert.deepEqual(clampViewport({ x: 0.9, y: -1, zoom: 2 }), { x: 0.5, y: 0, zoom: 2 });
  assert.deepEqual(localToPage({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0, zoom: 2 }), { x: 0.75, y: 0.25 });
  assert.deepEqual(
    viewportRenderRect({ x: 0, y: 100, w: 400, h: 200 }, { x: 0.5, y: 0, zoom: 2 }),
    { x: -400, y: 100, w: 800, h: 400 },
  );
});
test('remote strokes sync and replace cleanly', () => {
  const s = new Strokes();
  s.startRemote('r1', { x: 0.1, y: 0.2 }, '#1d4ed8', 0.01, false);
  s.addRemotePoint('r1', { x: 0.3, y: 0.4 });
  s.endRemote('r1');
  assert.equal(s.list.length, 1);
  assert.equal(s.list[0].points.length, 2);
  s.replaceAll([{ colour: '#111111', widthRatio: 0.02, points: [{ x: 0, y: 0 }] }]);
  assert.equal(s.list.length, 1);
  assert.equal(s.list[0].colour, '#111111');
});
test('relay encodes and decodes masked and unmasked WebSocket frames', () => {
  const msg = JSON.stringify({ type: 'start', id: 's1', text: 'x'.repeat(200) });
  const unmasked = encodeFrame(msg);
  const decoded = decodeFrames(unmasked);
  assert.equal(decoded.error, null);
  assert.equal(decoded.frames.length, 1);
  assert.equal(decoded.frames[0].payload.toString('utf8'), msg);

  // Build a masked short frame (as sent by browsers).
  const body = Buffer.from('{"type":"clear"}', 'utf8');
  const mask = Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const maskedBody = Buffer.from(body.map((b, i) => b ^ mask[i & 3]));
  const maskedFrame = Buffer.concat([Buffer.from([0x81, 0x80 | body.length]), mask, maskedBody]);
  const decodedMasked = decodeFrames(maskedFrame);
  assert.equal(decodedMasked.error, null);
  assert.equal(decodedMasked.frames[0].payload.toString('utf8'), '{"type":"clear"}');
});
test('on-device Auto-Shape recognizes line, circle, and rectangle', () => {
  const line = Array.from({ length: 12 }, (_, i) => ({ x: 0.1 + i * 0.06, y: 0.2 + i * 0.01 }));
  assert.equal(recognizeShape(line, 1)?.shape, 'line');

  const circle = Array.from({ length: 32 }, (_, i) => {
    const a = (i / 31) * Math.PI * 2;
    return { x: 0.5 + Math.cos(a) * 0.2, y: 0.5 + Math.sin(a) * 0.2 };
  });
  assert.equal(recognizeShape(circle, 1)?.shape, 'circle');

  const rect = [];
  const corners = [[0.2, 0.2], [0.7, 0.2], [0.7, 0.6], [0.2, 0.6], [0.2, 0.2]];
  for (let i = 0; i < 4; i++) {
    for (let s = 0; s < 8; s++) {
      const t = s / 8;
      rect.push({
        x: corners[i][0] + (corners[i + 1][0] - corners[i][0]) * t,
        y: corners[i][1] + (corners[i + 1][1] - corners[i][1]) * t,
      });
    }
  }
  rect.push({ x: 0.2, y: 0.2 });
  assert.equal(recognizeShape(rect, 1)?.shape, 'rectangle');

  const squiggle = Array.from({ length: 20 }, (_, i) => ({ x: 0.1 + i * 0.03, y: 0.5 + (i % 2 === 0 ? -0.15 : 0.15) }));
  assert.equal(recognizeShape(squiggle, 1), null);
});
test('Gemini AI helper builds privacy-safe Interactions API requests and parses output', async () => {
  const body = buildGeminiRequest('Clean notes', 'abc123');
  assert.equal(body.model, GEMINI_MODEL);
  assert.equal(body.store, false);
  assert.equal(body.input[1].mime_type, 'image/png');
  assert.equal(body.input[1].data, 'abc123');

  const text = extractInteractionText({
    steps: [
      { type: 'user_input', content: [{ type: 'text', text: 'hi' }] },
      { type: 'model_output', content: [{ type: 'text', text: 'Clean summary.' }] },
    ],
  });
  assert.equal(text, 'Clean summary.');

  let sentHeaders = null;
  const result = await analyzeBoardWithGemini({
    apiKey: 'test-key',
    prompt: 'Explain',
    dataUrl: 'data:image/png;base64,ZmFrZQ==',
    fetchImpl: async (_url, init) => {
      sentHeaders = init.headers;
      return {
        ok: true,
        json: async () => ({ output_text: 'Equation: y = mx + b' }),
      };
    },
  });
  assert.equal(result, 'Equation: y = mx + b');
  assert.equal(sentHeaders['x-goog-api-key'], 'test-key');
  assert.equal(sentHeaders['Api-Revision'], undefined);
  await assert.rejects(() => analyzeBoardWithGemini({ apiKey: '', prompt: 'Hi', dataUrl: 'data:image/png;base64,AA==' }));
});
test('rich AI formatter renders stacked fractions, headings, and escapes HTML', () => {
  const frac = renderLatex('a = \\frac{v - u}{t}');
  assert.ok(frac.includes('class="frac"'));
  assert.ok(frac.includes('<span class="num">v − u</span>'));
  assert.ok(frac.includes('<span class="den">t</span>'));

  const html = renderRichText('## Overview\n### **Answers**\n$$v = u + at$$\n**1. What is $u$?**\nA) Velocity\nB) $v = \\frac{a}{t} + u$\n* **a** = acceleration\n<script>alert(1)</script>');
  assert.ok(html.includes('<h3>Overview</h3>'));
  assert.ok(html.includes('<h4>Answers</h4>'));
  assert.ok(html.includes('class="quiz-question"'));
  assert.ok(html.includes('class="quiz-option"'));
  assert.ok(html.includes('<div class="math-block">v = u + at</div>'));
  assert.ok(html.includes('<strong>a</strong>'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));

  const cleanFrac = renderLatex('a = \\frac{(v - u)}{t}');
  assert.ok(cleanFrac.includes('<span class="num">v − u</span>'));

  const plain = formatPlainText('### **Answers**\nSpeed $3\\text{ m/s}^2$, $a = \\frac{25 - 10}{5}$');
  assert.ok(!plain.includes('\\frac'));
  assert.ok(!plain.includes('\\text'));
  assert.ok(plain.includes('3 m/s²'));
  assert.ok(plain.includes('(25 - 10) / 5'));
});
