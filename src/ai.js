export const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GEMINI_MODEL = 'gemini-helium';
export const AI_KEY_STORAGE = 'castpad.geminiApiKey';

export const AI_PRESETS = {
  notes: [
    'Transcribe all handwritten text, formulas, and labels on this whiteboard into crisp, textbook-quality notes.',
    'Format smartly: short ## headings, concise bullet points, bold key terms, and clean math wrapped in $...$ or $$...$$.',
    'Finish with a 1-line **Key Takeaway**.',
  ].join(' '),
  math: [
    'Read the handwritten math on this whiteboard and present a smart, ultra-clear, textbook-quality response:',
    '1. `## Equation` — show the formula cleanly in $$...$$ and briefly define each symbol in one tight list.',
    '2. If numbers are given, solve step by step in minimal crisp steps and end with **Answer**. If no numbers are given, show a compact **Rearranged Forms** list isolating each variable in $$...$$ with 1-line intuition (no bloated repetition).',
    '3. `## Quick Example` — include one tiny realistic numerical example with the final answer so the student understands it instantly.',
    'Keep it concise, scannable, and easy to read.',
  ].join('\n'),
  explain: [
    'Explain the diagram, sketch, or concept on this whiteboard clearly like a great teacher.',
    'Use short ## headings: **What It Shows**, **How It Works** (3–4 crisp bullets), and **One-Line Summary**.',
  ].join(' '),
  quiz: [
    'Create 3 short multiple-choice quiz questions based on this whiteboard.',
    'Wrap inline math in $...$ and keep formulas clean (avoid redundant outer parentheses like (v - u) on a fraction bar).',
    'Format each question as `**1. Question text**`, each option on its own line as `A) ...`, `B) ...`, `C) ...`, `D) ...`, then `---` and `## Answer Key` with a numbered list of answers and brief 1-line explanations.',
  ].join(' '),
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
