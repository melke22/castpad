const LATEX_SYMBOLS = [
  [/\\neq/g, '≠'],
  [/\\leq|\\le\b/g, '≤'],
  [/\\geq|\\ge\b/g, '≥'],
  [/\\approx/g, '≈'],
  [/\\times/g, '×'],
  [/\\cdot/g, '·'],
  [/\\div/g, '÷'],
  [/\\pm/g, '±'],
  [/\\mp/g, '∓'],
  [/\\infty/g, '∞'],
  [/\\rightarrow|\\to\b/g, '→'],
  [/\\Rightarrow/g, '⇒'],
  [/\\leftrightarrow/g, '↔'],
  [/\\Delta/g, 'Δ'],
  [/\\Sigma/g, 'Σ'],
  [/\\Omega/g, 'Ω'],
  [/\\alpha/g, 'α'],
  [/\\beta/g, 'β'],
  [/\\gamma/g, 'γ'],
  [/\\theta/g, 'θ'],
  [/\\lambda/g, 'λ'],
  [/\\mu/g, 'μ'],
  [/\\pi/g, 'π'],
  [/\\rho/g, 'ρ'],
  [/\\sigma/g, 'σ'],
  [/\\omega/g, 'ω'],
  [/\\degree|\^\\circ/g, '°'],
  [/\\left|\\right/g, ''],
  [/\\text\{([^}]*)\}/g, '$1'],
  [/\\mathrm\{([^}]*)\}/g, '$1'],
  [/\\,/g, ' '],
  [/\\;/g, ' '],
  [/\\quad/g, '  '],
];

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Convert simple LaTeX math (including nested \frac, \sqrt, superscripts/subscripts) to safe HTML. */
export function renderLatex(raw) {
  let s = String(raw ?? '').trim();
  for (const [re, rep] of LATEX_SYMBOLS) s = s.replace(re, rep);
  // Replace minus between spaces/tokens with typographic minus sign for cleaner look
  s = s.replace(/(?<=[\s=(])- (?=[\w(])/g, '− ');

  // Convert \frac{a}{b} (iteratively handles simple nesting)
  const fracRe = /\\frac\{([^{}]+)\}\{([^{}]+)\}/g;
  for (let i = 0; i < 4 && fracRe.test(s); i++) {
    s = s.replace(fracRe, (_m, num, den) => `\uE000${num}\uE001${den}\uE002`);
  }
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');

  // Escape everything safely before emitting trusted HTML tags
  s = escapeHtml(s);

  // Restore fractions as real stacked fraction HTML
  while (s.includes('\uE000')) {
    s = s.replace(
      /\uE000([^\uE001\uE002]*)\uE001([^\uE002]*)\uE002/g,
      '<span class="frac"><span class="num">$1</span><span class="den">$2</span></span>',
    );
  }

  // Superscripts & subscripts
  s = s
    .replace(/\^\{([^}]+)\}/g, '<sup>$1</sup>')
    .replace(/\^([a-zA-Z0-9+-])/g, '<sup>$1</sup>')
    .replace(/_\{([^}]+)\}/g, '<sub>$1</sub>')
    .replace(/_([a-zA-Z0-9])/g, '<sub>$1</sub>');

  return s;
}

function renderInline(line) {
  // Stash display/inline math and inline code so markdown formatting never corrupts them
  const slots = [];
  const stash = (html) => {
    const token = `\uE010${slots.length}\uE011`;
    slots.push(html);
    return token;
  };

  let s = String(line ?? '');
  s = s.replace(/`([^`]+)`/g, (_m, code) => stash(`<code>${escapeHtml(code)}</code>`));
  s = s.replace(/\$([^$\n]+)\$/g, (_m, expr) => stash(`<span class="math-inline">${renderLatex(expr)}</span>`));

  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  return s.replace(/\uE010(\d+)\uE011/g, (_m, idx) => slots[Number(idx)] ?? '');
}

/**
 * Safely convert Gemini Markdown + LaTeX into clean, textbook-quality HTML.
 * All untrusted text is escaped; only trusted structural tags are emitted.
 */
export function renderRichText(markdown) {
  const lines = String(markdown ?? '').replaceAll('\r\n', '\n').split('\n');
  const out = [];
  let listTag = null;
  let inMathBlock = false;
  let mathBuf = [];

  const closeList = () => {
    if (listTag) {
      out.push(`</${listTag}>`);
      listTag = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (inMathBlock) {
      const endIdx = trimmed.indexOf('$$');
      if (endIdx !== -1) {
        mathBuf.push(trimmed.slice(0, endIdx));
        out.push(`<div class="math-block">${renderLatex(mathBuf.join(' '))}</div>`);
        mathBuf = [];
        inMathBlock = false;
        const rest = trimmed.slice(endIdx + 2).trim();
        if (rest) out.push(`<p>${renderInline(rest)}</p>`);
      } else {
        mathBuf.push(trimmed);
      }
      continue;
    }

    if (!trimmed) {
      closeList();
      continue;
    }

    // Single-line display math $$...$$
    if (trimmed.startsWith('$$')) {
      closeList();
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        out.push(`<div class="math-block">${renderLatex(trimmed.slice(2, -2))}</div>`);
      } else {
        inMathBlock = true;
        mathBuf = [trimmed.slice(2)];
      }
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList();
      out.push('<hr>');
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeList();
      const tag = hMatch[1].length <= 2 ? 'h3' : 'h4';
      out.push(`<${tag}>${renderInline(hMatch[2])}</${tag}>`);
      continue;
    }

    // Unordered list item
    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listTag !== 'ul') {
        closeList();
        out.push('<ul>');
        listTag = 'ul';
      }
      out.push(`<li>${renderInline(ulMatch[1])}</li>`);
      continue;
    }

    // Ordered list item
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listTag !== 'ol') {
        closeList();
        out.push('<ol>');
        listTag = 'ol';
      }
      out.push(`<li>${renderInline(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    out.push(`<p>${renderInline(trimmed)}</p>`);
  }

  closeList();
  if (inMathBlock && mathBuf.length) {
    out.push(`<div class="math-block">${renderLatex(mathBuf.join(' '))}</div>`);
  }
  return out.join('\n');
}
