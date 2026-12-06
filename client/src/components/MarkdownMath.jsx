import React, { useMemo } from 'react';
import { marked } from 'marked';
import katex from 'katex';
import 'katex/dist/katex.min.css';

marked.setOptions({
  gfm: true,
  breaks: true
});

function renderMathHtml(expr, displayMode) {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      strict: false
    });
  } catch {
    return expr;
  }
}

/**
 * Renders Markdown + LaTeX math ($$...$$, \[...\], $...$, \(...\)) cleanly,
 * including OJ-style inline formulas with leading/trailing spaces like `$ n$` or `$ 12 \times n+1$`,
 * while preserving fenced/inline code blocks and escaped `\$`.
 */
export function renderMarkdownWithMath(rawText) {
  if (!rawText) return '';
  let text = String(rawText).replace(/\r\n/g, '\n');

  // 1. Stash fenced & inline code blocks so math regex won't touch code
  const codeSlots = [];
  text = text.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    const idx = codeSlots.length;
    codeSlots.push(match);
    return `KXCODESLOT${idx}XK`;
  });

  // 2. Render math expressions and stash their HTML with markdown-inert alphanumeric tokens
  const mathSlots = [];
  const stashMath = (expr, displayMode) => {
    if (!expr || !expr.trim()) return displayMode ? '$$$$' : '$$';
    const idx = mathSlots.length;
    const html = renderMathHtml(expr, displayMode);
    mathSlots.push(displayMode ? `<div class="md-math-block">${html}</div>` : html);
    return `KXMATHSLOT${idx}XK`;
  };

  // Display math: $$...$$ and \[...\]
  text = text.replace(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, (_, expr) => stashMath(expr, true));
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr) => stashMath(expr, true));

  // Inline math: \(...\) and $...$ (allows optional spaces inside delimiters like "$ n$" or "$ 12 \times n+1$")
  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, expr) => stashMath(expr, false));
  text = text.replace(/(?<!\\)\$(?!\$)([^$\n]+?)(?<!\\)\$/g, (full, expr) => {
    if (!expr.trim()) return full;
    return stashMath(expr, false);
  });

  // Unescape literal \$ outside math
  text = text.replace(/\\\$/g, '$');

  // 3. Restore code blocks before Markdown parsing
  text = text.replace(/KXCODESLOT(\d+)XK/g, (_, idx) => codeSlots[Number(idx)] ?? '');

  // 4. Parse Markdown to HTML
  let html = marked.parse(text);

  // 5. Restore rendered KaTeX math HTML
  html = html.replace(/KXMATHSLOT(\d+)XK/g, (_, idx) => mathSlots[Number(idx)] ?? '');

  return html;
}

export function MarkdownMath({ content, className = '' }) {
  const html = useMemo(() => renderMarkdownWithMath(content), [content]);
  if (!content) return null;
  return (
    <div
      className={`md-body ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
