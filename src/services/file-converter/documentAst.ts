import { marked } from 'marked';

export interface DocInlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  underline?: boolean;
  link?: string;
}

export type DocBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; runs: DocInlineRun[] }
  | { type: 'paragraph'; runs: DocInlineRun[] }
  | { type: 'listItem'; ordered?: boolean; index?: number; runs: DocInlineRun[] }
  | { type: 'blockquote'; runs: DocInlineRun[] }
  | { type: 'codeBlock'; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'image'; dataUrl: string; width?: number; height?: number; caption?: string }
  | { type: 'hr' }
  | { type: 'pageBreak' };

/**
 * Normalizes whitespace in HTML text runs while preserving intentional single spaces.
 */
function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ');
}

function collectInlineRuns(node: Node, style: Partial<DocInlineRun> = {}): DocInlineRun[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = node.textContent || '';
    const cleaned = style.code ? raw : normalizeText(raw);
    if (!cleaned) return [];
    return [{ text: cleaned, ...style }];
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') {
    return [{ text: '\n', ...style }];
  }
  if (tag === 'script' || tag === 'style' || tag === 'noscript') {
    return [];
  }

  const nextStyle: Partial<DocInlineRun> = { ...style };
  if (tag === 'strong' || tag === 'b') nextStyle.bold = true;
  if (tag === 'em' || tag === 'i') nextStyle.italic = true;
  if (tag === 'u' || tag === 'ins') nextStyle.underline = true;
  if (tag === 'code' || tag === 'kbd' || tag === 'samp') nextStyle.code = true;
  if (tag === 'a') {
    const href = el.getAttribute('href');
    if (href && /^https?:|^mailto:/i.test(href)) {
      nextStyle.link = href;
      nextStyle.underline = true;
    }
  }

  const runs: DocInlineRun[] = [];
  el.childNodes.forEach((child) => {
    runs.push(...collectInlineRuns(child, nextStyle));
  });
  return runs;
}

function trimRuns(runs: DocInlineRun[]): DocInlineRun[] {
  const merged: DocInlineRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(r.bold) &&
      Boolean(prev.italic) === Boolean(r.italic) &&
      Boolean(prev.code) === Boolean(r.code) &&
      Boolean(prev.underline) === Boolean(r.underline) &&
      prev.link === r.link
    ) {
      prev.text += r.text;
    } else {
      merged.push({ ...r });
    }
  }
  if (merged.length > 0) {
    merged[0].text = merged[0].text.replace(/^\s+/, '');
    const last = merged[merged.length - 1];
    last.text = last.text.replace(/\s+$/, '');
  }
  return merged.filter((r) => r.text.length > 0);
}

function parseTableElement(tableEl: Element): DocBlock | null {
  const headers: string[] = [];
  const rows: string[][] = [];

  const theadRows = Array.from(tableEl.querySelectorAll('thead > tr'));
  const allRows = Array.from(tableEl.querySelectorAll('tr'));

  if (allRows.length === 0) return null;

  const firstIsHeader =
    theadRows.length > 0 || allRows[0].querySelectorAll('th').length > 0;

  allRows.forEach((tr, rowIndex) => {
    const cells = Array.from(tr.querySelectorAll('th, td')).map((cell) =>
      normalizeText(cell.textContent || '').trim()
    );
    if (cells.length === 0) return;

    if (rowIndex === 0 && firstIsHeader) {
      headers.push(...cells);
    } else {
      rows.push(cells);
    }
  });

  if (headers.length === 0 && rows.length > 0) {
    const colCount = Math.max(...rows.map((r) => r.length));
    for (let i = 0; i < colCount; i++) {
      headers.push(`Column ${i + 1}`);
    }
  }

  return headers.length > 0 || rows.length > 0 ? { type: 'table', headers, rows } : null;
}

/**
 * Parses HTML string into a clean structured array of DocBlocks.
 */
export function htmlToBlocks(html: string): DocBlock[] {
  if (typeof DOMParser === 'undefined') {
    return plainTextToBlocks(html.replace(/<[^>]+>/g, ' '));
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks: DocBlock[] = [];

  const walkBlockContainer = (container: Element) => {
    container.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = normalizeText(node.textContent || '').trim();
        if (text) {
          blocks.push({ type: 'paragraph', runs: [{ text }] });
        }
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as Element;
      const tag = el.tagName.toLowerCase();

      if (tag === 'script' || tag === 'style' || tag === 'head') return;

      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
        const lvlNum = Math.min(4, Number(tag[1])) as 1 | 2 | 3 | 4;
        const runs = trimRuns(collectInlineRuns(el));
        if (runs.length > 0) {
          blocks.push({ type: 'heading', level: lvlNum, runs });
        }
        return;
      }

      if (tag === 'p') {
        // Check for standalone images inside paragraph (common in Mammoth output)
        const imgs = Array.from(el.querySelectorAll('img'));
        const textRuns = trimRuns(collectInlineRuns(el));
        if (textRuns.length > 0) {
          blocks.push({ type: 'paragraph', runs: textRuns });
        }
        for (const img of imgs) {
          const src = img.getAttribute('src') || '';
          if (src.startsWith('data:image/')) {
            const wAttr = Number(img.getAttribute('width'));
            const hAttr = Number(img.getAttribute('height'));
            blocks.push({
              type: 'image',
              dataUrl: src,
              width: wAttr > 0 ? wAttr : undefined,
              height: hAttr > 0 ? hAttr : undefined,
            });
          }
        }
        return;
      }

      if (tag === 'ul' || tag === 'ol') {
        const isOrdered = tag === 'ol';
        let idx = 1;
        Array.from(el.children).forEach((child) => {
          if (child.tagName.toLowerCase() === 'li') {
            const runs = trimRuns(collectInlineRuns(child));
            if (runs.length > 0) {
              blocks.push({
                type: 'listItem',
                ordered: isOrdered,
                index: isOrdered ? idx++ : undefined,
                runs,
              });
            }
          }
        });
        return;
      }

      if (tag === 'blockquote') {
        const runs = trimRuns(collectInlineRuns(el));
        if (runs.length > 0) {
          blocks.push({ type: 'blockquote', runs });
        }
        return;
      }

      if (tag === 'pre') {
        const text = (el.textContent || '').replace(/\r\n/g, '\n').trimEnd();
        if (text) {
          blocks.push({ type: 'codeBlock', text });
        }
        return;
      }

      if (tag === 'table') {
        const tableBlock = parseTableElement(el);
        if (tableBlock) blocks.push(tableBlock);
        return;
      }

      if (tag === 'img') {
        const src = el.getAttribute('src') || '';
        if (src.startsWith('data:image/')) {
          const wAttr = Number(el.getAttribute('width'));
          const hAttr = Number(el.getAttribute('height'));
          blocks.push({
            type: 'image',
            dataUrl: src,
            width: wAttr > 0 ? wAttr : undefined,
            height: hAttr > 0 ? hAttr : undefined,
          });
        }
        return;
      }

      if (tag === 'hr') {
        blocks.push({ type: 'hr' });
        return;
      }

      // Container tags like div, section, article, main, header, footer, span-blocks
      walkBlockContainer(el);
    });
  };

  if (doc.body) {
    walkBlockContainer(doc.body);
  }

  return blocks;
}

/**
 * Converts Markdown into semantic HTML using marked.
 */
export function markdownToHtml(markdown: string): string {
  const bodyHtml = marked.parse(markdown, { async: false, gfm: true, breaks: true }) as string;
  return bodyHtml;
}

/**
 * Parses Markdown string into DocBlocks.
 */
export function markdownToBlocks(markdown: string): DocBlock[] {
  const html = markdownToHtml(markdown);
  return htmlToBlocks(html);
}

/**
 * Converts HTML into clean GitHub-Flavored Markdown via Turndown with GFM table support.
 */
export async function htmlToMarkdown(html: string): Promise<string> {
  const TurndownModule = await import('turndown');
  const TurndownService = TurndownModule.default;
  const service = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
  });

  // Add GFM table conversion rule
  service.addRule('tableBlock', {
    filter: 'table',
    replacement: (_content, node) => {
      const tableEl = node as Element;
      const parsed = parseTableElement(tableEl);
      if (!parsed || parsed.type !== 'table') return '';

      const escapeCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
      const headerRow = `| ${parsed.headers.map(escapeCell).join(' | ')} |`;
      const sepRow = `| ${parsed.headers.map(() => '---').join(' | ')} |`;
      const bodyRows = parsed.rows.map(
        (r) =>
          `| ${parsed.headers
            .map((_, idx) => escapeCell(r[idx] ?? ''))
            .join(' | ')} |`
      );
      return `\n\n${[headerRow, sepRow, ...bodyRows].join('\n')}\n\n`;
    },
  });

  return service.turndown(html).trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderRunsToHtml(runs: DocInlineRun[]): string {
  return runs
    .map((r) => {
      let out = escapeHtml(r.text).replace(/\n/g, '<br />');
      if (r.code) out = `<code>${out}</code>`;
      if (r.bold) out = `<strong>${out}</strong>`;
      if (r.italic) out = `<em>${out}</em>`;
      if (r.underline) out = `<u>${out}</u>`;
      if (r.link) out = `<a href="${escapeHtml(r.link)}">${out}</a>`;
      return out;
    })
    .join('');
}

/**
 * Serializes DocBlocks into a clean styled standalone HTML5 document.
 */
export function blocksToHtml(blocks: DocBlock[], title = 'Converted Document'): string {
  const chunks: string[] = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      chunks.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      chunks.push('</ol>');
      inOl = false;
    }
  };

  for (const b of blocks) {
    if (b.type !== 'listItem') {
      closeLists();
    }

    switch (b.type) {
      case 'heading':
        chunks.push(`<h${b.level}>${renderRunsToHtml(b.runs)}</h${b.level}>`);
        break;
      case 'paragraph':
        chunks.push(`<p>${renderRunsToHtml(b.runs)}</p>`);
        break;
      case 'listItem':
        if (b.ordered) {
          if (inUl) {
            chunks.push('</ul>');
            inUl = false;
          }
          if (!inOl) {
            chunks.push('<ol>');
            inOl = true;
          }
        } else {
          if (inOl) {
            chunks.push('</ol>');
            inOl = false;
          }
          if (!inUl) {
            chunks.push('<ul>');
            inUl = true;
          }
        }
        chunks.push(`<li>${renderRunsToHtml(b.runs)}</li>`);
        break;
      case 'blockquote':
        chunks.push(`<blockquote>${renderRunsToHtml(b.runs)}</blockquote>`);
        break;
      case 'codeBlock':
        chunks.push(`<pre><code>${escapeHtml(b.text)}</code></pre>`);
        break;
      case 'table': {
        const thead = `<thead><tr>${b.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${b.rows
          .map(
            (r) =>
              `<tr>${b.headers
                .map((_, i) => `<td>${escapeHtml(r[i] ?? '')}</td>`)
                .join('')}</tr>`
          )
          .join('')}</tbody>`;
        chunks.push(`<table>${thead}${tbody}</table>`);
        break;
      }
      case 'image':
        chunks.push(
          `<figure><img src="${b.dataUrl}" alt="${escapeHtml(b.caption || 'Embedded image')}" />${
            b.caption ? `<figcaption>${escapeHtml(b.caption)}</figcaption>` : ''
          }</figure>`
        );
        break;
      case 'hr':
        chunks.push('<hr />');
        break;
      case 'pageBreak':
        chunks.push('<hr class="page-break" />');
        break;
    }
  }
  closeLists();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.6; max-width: 820px; margin: 2.5rem auto; padding: 0 1.25rem; color: #18181b; }
    h1, h2, h3, h4 { color: #09090b; margin-top: 1.5em; margin-bottom: 0.5em; }
    h1 { font-size: 1.85rem; border-bottom: 1px solid #e4e4e7; padding-bottom: 0.35rem; }
    h2 { font-size: 1.4rem; }
    h3 { font-size: 1.15rem; }
    p { margin: 0.75em 0; }
    table { width: 100%; border-collapse: collapse; margin: 1.25em 0; font-size: 0.92rem; }
    th, td { border: 1px solid #d4d4d8; padding: 0.5rem 0.75rem; text-align: left; }
    th { background: #f4f4f5; font-weight: 600; }
    blockquote { border-left: 3px solid #71717a; padding: 0.25rem 1rem; margin: 1rem 0; color: #52525b; background: #fafafa; }
    pre { background: #18181b; color: #f4f4f5; padding: 1rem; border-radius: 0.5rem; overflow-x: auto; font-size: 0.875rem; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: #f4f4f5; padding: 0.12em 0.35em; border-radius: 0.25rem; }
    pre code { background: transparent; padding: 0; }
    img { max-width: 100%; height: auto; border-radius: 0.375rem; }
    hr { border: none; border-top: 1px solid #e4e4e7; margin: 1.5rem 0; }
  </style>
</head>
<body>
${chunks.join('\n')}
</body>
</html>`;
}

/**
 * Serializes DocBlocks to Markdown.
 */
export function blocksToMarkdown(blocks: DocBlock[]): string {
  const lines: string[] = [];

  const runsToMd = (runs: DocInlineRun[]) =>
    runs
      .map((r) => {
        let s = r.text;
        if (r.code) s = `\`${s}\``;
        if (r.bold) s = `**${s}**`;
        if (r.italic) s = `*${s}*`;
        if (r.link) s = `[${s}](${r.link})`;
        return s;
      })
      .join('');

  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        lines.push(`${'#'.repeat(b.level)} ${runsToMd(b.runs)}`, '');
        break;
      case 'paragraph':
        lines.push(runsToMd(b.runs), '');
        break;
      case 'listItem':
        lines.push(
          b.ordered ? `${b.index || 1}. ${runsToMd(b.runs)}` : `- ${runsToMd(b.runs)}`
        );
        break;
      case 'blockquote':
        lines.push(`> ${runsToMd(b.runs)}`, '');
        break;
      case 'codeBlock':
        lines.push('```', b.text, '```', '');
        break;
      case 'table': {
        const esc = (v: string) => v.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
        lines.push(`| ${b.headers.map(esc).join(' | ')} |`);
        lines.push(`| ${b.headers.map(() => '---').join(' | ')} |`);
        for (const r of b.rows) {
          lines.push(`| ${b.headers.map((_, i) => esc(r[i] ?? '')).join(' | ')} |`);
        }
        lines.push('');
        break;
      }
      case 'image':
        if (b.caption) lines.push(`![${b.caption}](image)`, '');
        break;
      case 'hr':
      case 'pageBreak':
        lines.push('---', '');
        break;
    }
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Serializes DocBlocks to clean plain text.
 */
export function blocksToPlainText(blocks: DocBlock[]): string {
  const parts: string[] = [];

  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        parts.push(b.runs.map((r) => r.text).join(''), '');
        break;
      case 'paragraph':
        parts.push(b.runs.map((r) => r.text).join(''), '');
        break;
      case 'listItem':
        parts.push(
          `${b.ordered ? `${b.index || 1}.` : '•'} ${b.runs.map((r) => r.text).join('')}`
        );
        break;
      case 'blockquote':
        parts.push(`" ${b.runs.map((r) => r.text).join('')} "`, '');
        break;
      case 'codeBlock':
        parts.push(b.text, '');
        break;
      case 'table':
        parts.push(b.headers.join('\t'));
        for (const row of b.rows) {
          parts.push(row.join('\t'));
        }
        parts.push('');
        break;
      case 'hr':
      case 'pageBreak':
        parts.push('----------------------------------------', '');
        break;
      case 'image':
        if (b.caption) parts.push(`[Image: ${b.caption}]`, '');
        break;
    }
  }

  return parts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Splits plain text into structured DocBlocks (preserving blank-line paragraphs & simple bullets).
 */
export function plainTextToBlocks(text: string): DocBlock[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawParagraphs = normalized.split(/\n{2,}/);
  const blocks: DocBlock[] = [];

  for (const raw of rawParagraphs) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const lines = trimmed.split('\n');
    // Check if consecutive lines are bullet points
    if (lines.every((l) => /^\s*([•\-*]|\d+[.)])\s+/.test(l))) {
      lines.forEach((l, i) => {
        const orderedMatch = l.match(/^\s*(\d+)[.)]\s+(.*)$/);
        if (orderedMatch) {
          blocks.push({
            type: 'listItem',
            ordered: true,
            index: Number(orderedMatch[1]) || i + 1,
            runs: [{ text: orderedMatch[2] }],
          });
        } else {
          blocks.push({
            type: 'listItem',
            ordered: false,
            runs: [{ text: l.replace(/^\s*[•\-*]\s+/, '') }],
          });
        }
      });
    } else {
      // Preserve intentional single newlines cleanly within paragraphs
      blocks.push({
        type: 'paragraph',
        runs: [{ text: lines.join('\n') }],
      });
    }
  }

  return blocks.length > 0 ? blocks : [{ type: 'paragraph', runs: [{ text: '' }] }];
}

/**
 * Extracts readable plain text from Rich Text Format (.rtf) markup.
 */
export function rtfToPlainText(rtf: string): string {
  const skipDestinations = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'header',
    'footer',
    'headerl',
    'headerr',
    'headerf',
    'footerl',
    'footerr',
    'footerf',
    'listtable',
    'listoverridetable',
    'revtbl',
    'rsidtbl',
  ]);

  let result = '';
  const stack: { uc: number; ignorable: boolean }[] = [];
  let ucCount = 1;
  let ignorable = false;
  let i = 0;

  while (i < rtf.length) {
    const ch = rtf[i];

    if (ch === '{') {
      stack.push({ uc: ucCount, ignorable });
      i++;
      continue;
    }

    if (ch === '}') {
      const prev = stack.pop();
      if (prev) {
        ucCount = prev.uc;
        ignorable = prev.ignorable;
      }
      i++;
      continue;
    }

    if (ch === '\\') {
      i++;
      if (i >= rtf.length) break;
      const next = rtf[i];

      if (next === '*' && !ignorable) {
        ignorable = true;
        i++;
        continue;
      }

      if (next === '\\' || next === '{' || next === '}') {
        if (!ignorable) result += next;
        i++;
        continue;
      }

      if (next === '\n' || next === '\r') {
        if (!ignorable) result += '\n';
        i++;
        continue;
      }

      if (next === "'") {
        const hex = rtf.slice(i + 1, i + 3);
        const code = parseInt(hex, 16);
        if (!isNaN(code) && !ignorable) {
          result += String.fromCharCode(code);
        }
        i += 3;
        continue;
      }

      if (next === '~') {
        if (!ignorable) result += ' ';
        i++;
        continue;
      }

      if (next === '-' || next === '_') {
        if (!ignorable && next === '_') result += '-';
        i++;
        continue;
      }

      // Control word
      const match = rtf.slice(i).match(/^([a-zA-Z]+)(-?\d+)? ?/);
      if (match) {
        const word = match[1];
        const param = match[2] !== undefined ? Number(match[2]) : null;
        i += match[0].length;

        if (skipDestinations.has(word)) {
          ignorable = true;
          continue;
        }

        if (word === 'uc' && param !== null) {
          ucCount = param;
          continue;
        }

        if (ignorable) continue;

        if (word === 'par' || word === 'line') {
          result += '\n';
        } else if (word === 'tab') {
          result += '\t';
        } else if (word === 'emdash') {
          result += '—';
        } else if (word === 'endash') {
          result += '–';
        } else if (word === 'lquote') {
          result += '‘';
        } else if (word === 'rquote') {
          result += '’';
        } else if (word === 'ldblquote') {
          result += '“';
        } else if (word === 'rdblquote') {
          result += '”';
        } else if (word === 'bullet') {
          result += '•';
        } else if (word === 'u' && param !== null) {
          const charCode = param < 0 ? param + 65536 : param;
          result += String.fromCodePoint(charCode);
          // Skip fallback ANSI characters
          let skipped = 0;
          while (skipped < ucCount && i < rtf.length && rtf[i] !== '\\' && rtf[i] !== '{' && rtf[i] !== '}') {
            i++;
            skipped++;
          }
        }
        continue;
      }

      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    if (!ignorable) {
      result += ch;
    }
    i++;
  }

  return result.trim();
}
