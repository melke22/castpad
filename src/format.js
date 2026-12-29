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
  [/\\(?:d|t)?frac/g, '\\frac'],
  [/\\text\{([^}]*)\}/g, '$1'],
  [/\\mathrm\{([^}]*)\}/g, '$1'],
  [/\\,/g, ' '],
  [/\\;/g, ' '],
  [/\\quad/g, '  '],
];

const SUP_DIGITS = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻' };

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function replaceFractions(str, formatter) {
  let s = str;
  const fracRe = /\\frac\{([^{}]+)\}\{([^{}]+)\}/;
  for (let i = 0; i < 6; i++) {
    if (!fracRe.test(s)) break;
    s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, num, den) => formatter(num.trim(), den.trim()));
  }
  return s;
}

/** Convert simple LaTeX math (including nested \frac, \sqrt, superscripts/subscripts) to safe HTML. */
export function renderLatex(raw) {
  let s = String(raw ?? '').trim();
  for (const [re, rep] of LATEX_SYMBOLS) s = s.replace(re, rep);
  // Typographic minus between operands
  s = s.replace(/(?<=[\s=(])- (?=[\w(])/g, '− ');
  s = s.replace(/(\w)-(\w)/g, '$1 − $2');
  // Strip redundant outer parens inside a fraction numerator/denominator: \frac{(v - u)}{t} -> \frac{v - u}{t}
  s = replaceFractions(s, (num, den) => {
    const cleanNum = num.startsWith('(') && num.endsWith(')') && !num.slice(1, -1).includes('(') ? num.slice(1, -1) : num;
    const cleanDen = den.startsWith('(') && den.endsWith(')') && !den.slice(1, -1).includes('(') ? den.slice(1, -1) : den;
    return `\uE000${cleanNum}\uE001${cleanDen}\uE002`;
  });
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');

  s = escapeHtml(s);

  while (s.includes('\uE000')) {
    s = s.replace(
      /\uE000([^\uE001\uE002]*)\uE001([^\uE002]*)\uE002/g,
      '<span class="frac"><span class="num">$1</span><span class="den">$2</span></span>',
    );
  }

  s = s
    .replace(/\^\{([^}]+)\}/g, '<sup>$1</sup>')
    .replace(/\^([a-zA-Z0-9+-])/g, '<sup>$1</sup>')
    .replace(/_\{([^}]+)\}/g, '<sub>$1</sub>')
    .replace(/_([a-zA-Z0-9])/g, '<sub>$1</sub>');

  return s;
}

/** Convert Markdown + LaTeX into clean human-readable plain text for Copy/sharing. */
export function formatPlainText(markdown) {
  let s = String(markdown ?? '').replaceAll('\r\n', '\n');
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr) => expr);
  s = s.replace(/\\\(([^)]+?)\\\)/g, (_m, expr) => expr);
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr) => expr.trim());
  s = s.replace(/\$([^$\n]+)\$/g, (_m, expr) => expr);
  for (const [re, rep] of LATEX_SYMBOLS) s = s.replace(re, rep);
  s = replaceFractions(s, (num, den) => {
    const cleanNum = num.startsWith('(') && num.endsWith(')') && !num.slice(1, -1).includes('(') ? num.slice(1, -1) : num;
    const cleanDen = den.startsWith('(') && den.endsWith(')') && !den.slice(1, -1).includes('(') ? den.slice(1, -1) : den;
    const simpleNum = /^[a-zA-Z0-9]+$/.test(cleanNum) ? cleanNum : `(${cleanNum})`;
    const simpleDen = /^[a-zA-Z0-9]+$/.test(cleanDen) ? cleanDen : `(${cleanDen})`;
    return `${simpleNum} / ${simpleDen}`;
  });
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  s = s.replace(/\^([0-9+-])/g, (_m, ch) => SUP_DIGITS[ch] ?? `^${ch}`);
  s = s.replace(/\^\{([0-9+-]+)\}/g, (_m, grp) => grp.split('').map((c) => SUP_DIGITS[c] ?? c).join(''));
  s = s.replace(/^#{1,4}\s+\*{0,2}(.+?)\*{0,2}\s*$/gm, '$1');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/`([^`]+)`/g, '$1');
  return s.trim();
}

function renderInline(line) {
  const slots = [];
  const stash = (html) => {
    const token = `\uE010${slots.length}\uE011`;
    slots.push(html);
    return token;
  };

  let s = String(line ?? '');
  s = s.replace(/`([^`]+)`/g, (_m, code) => stash(`<code>${escapeHtml(code)}</code>`));
  s = s.replace(/\\\((.+?)\\\)/g, (_m, expr) => stash(`<span class="math-inline">${renderLatex(expr)}</span>`));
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
  const normalized = String(markdown ?? '')
    .replaceAll('\r\n', '\n')
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr) => `\n$$\n${expr.trim()}\n$$\n`);
  const lines = normalized.split('\n');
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
    const trimmed = lines[i].trim();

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

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList();
      out.push('<hr>');
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeList();
      const tag = hMatch[1].length <= 2 ? 'h3' : 'h4';
      const cleanHeading = hMatch[2].replace(/^\*\*(.+)\*\*$/, '$1').trim();
      out.push(`<${tag}>${renderInline(cleanHeading)}</${tag}>`);
      continue;
    }

    // Multiple-choice option row: A) ... / B. ...
    const optMatch = trimmed.match(/^([A-D])[).]\s+(.+)$/);
    if (optMatch) {
      closeList();
      out.push(`<div class="quiz-option"><span class="opt-key">${escapeHtml(optMatch[1])}</span><span class="opt-val">${renderInline(optMatch[2])}</span></div>`);
      continue;
    }

    // Bold numbered question card header: **1. ...**
    const qMatch = trimmed.match(/^\*\*(\d+)\.\s+(.+?)\*\*$/);
    if (qMatch) {
      closeList();
      out.push(`<p class="quiz-question"><span class="q-num">Q${escapeHtml(qMatch[1])}</span><span>${renderInline(qMatch[2])}</span></p>`);
      continue;
    }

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
