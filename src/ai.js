export const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GEMINI_MODEL = 'gemini-helium';
export const GEMINI_REVISION = '2026-05-20';
export const AI_KEY_STORAGE = 'castpad.geminiApiKey';

export const AI_PRESETS = {
  notes: 'Transcribe all handwritten text, formulas, and labels on this whiteboard into clean, well-structured notes in plain Markdown. Preserve bullet points and headings. If something is unclear, note it briefly.',
  math: 'Read the handwritten math equation(s) or problem on this whiteboard. First restate what is written clearly, then solve it step by step in a clear, student-friendly way.',
  explain: 'Describe and clearly explain the diagram, sketch, or concept drawn on this whiteboard as a concise teaching summary.',
  quiz: 'Based on the content on this whiteboard, write 3 short multiple-choice quiz questions with answers at the end so a teacher can quickly test students.',
};

/** Build the Interactions API JSON request body for a canvas PNG snapshot. */
export function buildGeminiRequest(prompt, base64Png, model = GEMINI_MODEL) {
  return {
    model,
    store: false,
    input: [
      { type: 'text', text: String(prompt ?? '').trim() || AI_PRESETS.notes },
      { type: 'image', data: base64Png, mime_type: 'image/png' },
    ],
  };
}

/** Extract the final text output from an Interactions API JSON response. */
export function extractInteractionText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  const chunks = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const textParts = step.content
        .filter((item) => item?.type === 'text' && typeof item.text === 'string')
        .map((item) => item.text);
      if (textParts.length) chunks.unshift(textParts.join(''));
    } else if (chunks.length) {
      break;
    }
  }
  return chunks.join('\n').trim();
}

/** Call Gemini Interactions API directly using the user's own API key (BYOK). */
export async function analyzeBoardWithGemini({ apiKey, prompt, dataUrl, fetchImpl = fetch }) {
  const key = String(apiKey ?? '').trim();
  if (!key) throw new Error('Paste your Gemini API key first.');
  const base64 = String(dataUrl ?? '').replace(/^data:image\/png;base64,/, '');
  if (!base64) throw new Error('Could not capture the writing pad image.');

  const res = await fetchImpl(GEMINI_ENDPOINT, {
    method: 'POST',
    headers: {
      'x-goog-api-key': key,
      'Content-Type': 'application/json',
      'Api-Revision': GEMINI_REVISION,
    },
    body: JSON.stringify(buildGeminiRequest(prompt, base64)),
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {}

  if (!res.ok) {
    const msg = payload?.error?.message || `Gemini API error (HTTP ${res.status})`;
    throw new Error(msg);
  }
  const text = extractInteractionText(payload);
  if (!text) throw new Error('Gemini returned an empty response. Try adding more writing to the board.');
  return text;
}
