import React, { useMemo } from 'react';
import { marked } from 'marked';
import katex from 'katex';
import 'katex/dist/katex.min.css';

marked.setOptions({
  gfm: true,
  breaks: true
});

function renderLatex(tex, displayMode) {
  try {
    return katex.renderToString(tex.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false
    });
  } catch {
    return displayMode ? `$$${tex}$$` : `$${tex}$`;
  }
}

function renderMarkdownWithMath(source) {
  if (!source) return '';
  let text = String(source).replace(/\r\n/g, '\n');

  const codeSlots = [];
  const mathSlots = [];

  text = text.replace(/```[\s\S]*?```/g, (m) => {
    const id = codeSlots.length;
    codeSlots.push(m);
    return `KXCODESLOT${id}XK`;
  });
  text = text.replace(/`[^`\n]+`/g, (m) => {
    const id = codeSlots.length;
    codeSlots.push(m);
    return `KXCODESLOT${id}XK`;
  });

  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
    const id = mathSlots.length;
    mathSlots.push(`<div class="md-math-block">${renderLatex(tex, true)}</div>`);
    return `KXMATHSLOT${id}XK`;
  });

  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => {
    const id = mathSlots.length;
    mathSlots.push(`<div class="md-math-block">${renderLatex(tex, true)}</div>`);
    return `KXMATHSLOT${id}XK`;
  });

  text = text.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex) => {
    const id = mathSlots.length;
    mathSlots.push(renderLatex(tex, false));
    return `KXMATHSLOT${id}XK`;
  });

  text = text.replace(
    /(^|[^\\$])\$(?!\$)([^$\n]+?)(?<!\\)\$(?!\$)/g,
    (full, prefix, rawTex) => {
      const trimmed = rawTex.trim();
      if (!trimmed) return full;
      if (/^\d[\d,.]*(?:\s|$)/.test(trimmed) && !/[\\^_{}=+\-*/<>|]/.test(trimmed)) {
        return full;
      }
      const id = mathSlots.length;
      mathSlots.push(renderLatex(trimmed, false));
      return `${prefix}KXMATHSLOT${id}XK`;
    }
  );

  text = text.replace(/KXCODESLOT(\d+)XK/g, (_, i) => codeSlots[Number(i)]);
  let html = marked.parse(text);
  html = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  html = html.replace(/KXMATHSLOT(\d+)XK/g, (_, i) => mathSlots[Number(i)]);
  return html;
}

export function MarkdownMath({ content, className = '', style = undefined }) {
  const html = useMemo(() => renderMarkdownWithMath(content), [content]);
  if (!html) return null;
  return (
    <div
      className={`md-body ${className}`.trim()}
      style={style}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
