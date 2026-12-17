/** Column width from the longest cell, so short columns stay narrow and long ones wrap. */
export function columnWidth(cells: string[]) {
  // Approximate East Asian wide/fullwidth glyphs as two Latin character widths.
  const wide = /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
  let longest = 1;
  for (const cell of cells) {
    let width = 0;
    for (const char of cell) width += wide.test(char) ? 2 : 1;
    longest = Math.max(longest, width);
  }
  return Math.min(Math.max(longest * 8 + 24, 64), 260);
}

export type MarkdownBlock =
  | { kind: "paragraph" | "quote"; text: string }
  | { kind: "heading"; text: string; level: number }
  | {
      kind: "list";
      text: string;
      marker: string;
      indent: number;
      checked?: boolean;
    }
  | { kind: "code"; text: string; language: string }
  | { kind: "rule" }
  | {
      kind: "table";
      headers: string[];
      rows: string[][];
      align: ("left" | "center" | "right")[];
    };

/**
 * A ui/app fence is inline UI that a plugin (genui) renders live in the host
 * session view; timeline transformers never run inside flowly's preview, so
 * SessionMarkdown shows a notice instead of the code. Matching follows genui's
 * rule: the fence's first language word, case-insensitive.
 */
export function isInlineUiFence(language: string): boolean {
  const first = language.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return first === "ui" || first === "app";
}

function tableCells(line: string) {
  let trimmed = line.trim().replace(/^\|/, "");
  if (trimmed.endsWith("|") && trimmed.at(-2) !== "\\")
    trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cell = "",
    code = false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (trimmed[i] === "`") {
      code = !code;
      cell += "`";
    } else if (trimmed[i] === "|" && !code) {
      cells.push(cell.trim());
      cell = "";
    } else cell += trimmed[i];
  }
  cells.push(cell.trim());
  return cells;
}

const fence = (line: string) => line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
const heading = (line: string) =>
  line.match(/^\s{0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
const list = (line: string) => line.match(/^(\s*)([-+*]|\d+[.)])\s+(.*)$/);
const rule = (line: string) =>
  /^\s{0,3}(?:\*\s*){3,}$|^\s{0,3}(?:-\s*){3,}$|^\s{0,3}(?:_\s*){3,}$/.test(
    line,
  );
function startsBlock(line: string) {
  return (
    !line.trim() ||
    fence(line) ||
    heading(line) ||
    list(line) ||
    rule(line) ||
    /^\s*>/.test(line)
  );
}
function isTable(lines: string[], i: number) {
  if (!lines[i]?.includes("|") || !lines[i + 1]?.includes("|")) return false;
  const delimiter = tableCells(lines[i + 1]);
  return (
    delimiter.length === tableCells(lines[i]).length &&
    delimiter.every((cell) => /^:?-+:?$/.test(cell))
  );
}
function tableAlign(cell: string) {
  const left = cell.startsWith(":"),
    right = cell.endsWith(":");
  return left && right ? "center" : right ? "right" : "left";
}

/** A bounded native preview subset; incomplete syntax remains readable while streaming. */
export function parseSessionMarkdown(text: string): MarkdownBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"),
    blocks: MarkdownBlock[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const start = fence(line);
    if (start) {
      const content: string[] = [],
        marker = start[1];
      i++;
      while (i < lines.length) {
        const end = fence(lines[i]);
        if (
          end &&
          end[1][0] === marker[0] &&
          end[1].length >= marker.length &&
          !end[2].trim()
        ) {
          i++;
          break;
        }
        content.push(lines[i++]);
      }
      blocks.push({
        kind: "code",
        language: start[2].trim(),
        text: content.join("\n"),
      });
      continue;
    }
    if (isTable(lines, i)) {
      const headers = tableCells(line),
        align = tableCells(lines[i + 1]).map(tableAlign),
        rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim())
        rows.push(tableCells(lines[i++]));
      blocks.push({ kind: "table", headers, rows, align });
      continue;
    }
    const h = heading(line),
      item = list(line);
    if (h) {
      blocks.push({ kind: "heading", level: h[1].length, text: h[2] });
      i++;
    } else if (rule(line)) {
      blocks.push({ kind: "rule" });
      i++;
    } else if (item) {
      const checkbox = item[3].match(/^\[([ xX])\]\s+(.*)$/);
      blocks.push({
        kind: "list",
        marker: item[2],
        indent: Math.min(item[1].length, 8),
        text: checkbox ? checkbox[2] : item[3],
        checked: checkbox ? checkbox[1] !== " " : undefined,
      });
      i++;
    } else if (/^\s*>/.test(line)) {
      const content: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]))
        content.push(lines[i++].replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", text: content.join("\n") });
    } else {
      const content = [line];
      i++;
      while (i < lines.length && !startsBlock(lines[i]) && !isTable(lines, i))
        content.push(lines[i++]);
      blocks.push({ kind: "paragraph", text: content.join("\n") });
    }
  }
  return blocks;
}

export type InlinePart = {
  text: string;
  kind: "text" | "bold" | "italic" | "code" | "link";
  url?: string;
};
// Keep intraword underscores literal, including beside other underscores.
function wordChar(char: string | undefined) {
  return (
    !!char &&
    (char === "_" || !/[\s\p{P}!-\/:-@[-^`{-~]/u.test(char))
  );
}
type CodeSpan = { start: number; end: number; part: InlinePart };

// Code span runs have to be paired by exact length.  Indexing the runs by
// length avoids repeatedly scanning to the end of the line for every
// unmatched backtick (which made long, unpaired runs quadratic).
function codeSpans(text: string): CodeSpan[] {
  const spans: CodeSpan[] = [];
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    const runs: { start: number; width: number }[] = [];
    for (let i = lineStart; i < lineEnd; ) {
      if (text[i] !== "`") {
        i++;
        continue;
      }
      let backslashes = 0;
      for (let p = i - 1; p >= lineStart && text[p] === "\\"; p--) backslashes++;
      if (backslashes % 2 === 1) {
        i++;
        continue;
      }
      let width = 0;
      while (i + width < lineEnd && text[i + width] === "`") width++;
      runs.push({ start: i, width });
      i += width;
    }
    const byWidth = new Map<number, number[]>();
    runs.forEach((run, index) => {
      const same = byWidth.get(run.width);
      if (same) same.push(index);
      else byWidth.set(run.width, [index]);
    });
    let r = 0;
    while (r < runs.length) {
      const open = runs[r];
      const same = byWidth.get(open.width)!;
      let lo = 0;
      let hi = same.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (same[mid] <= r) lo = mid + 1;
        else hi = mid;
      }
      if (lo === same.length) {
        r++;
        continue;
      }
      const close = runs[same[lo]];
      let content = text.slice(open.start + open.width, close.start);
      if (
        content.length > 1 &&
        content.startsWith(" ") &&
        content.endsWith(" ") &&
        content.trim()
      )
        content = content.slice(1, -1);
      spans.push({
        start: open.start,
        end: close.start + close.width,
        part: { kind: "code", text: content },
      });
      r = same[lo] + 1;
    }
    if (newline === -1) break;
    lineStart = newline + 1;
  }
  return spans;
}

function unescapeBackticks(text: string): string {
  return text.split("\\`").join("`");
}

export function parseSessionInline(text: string): InlinePart[] {
  const spans = codeSpans(text);
  const pattern =
    /\*\*([^*\n]+)\*\*|__([^_\n]+)__|\[([^\]\n]+)\]\((?:<([^>\n]+)>|((?:[^\s()]|\([^\s()]*\))+))(?:\s+"[^"\n]*")?\)|<(https?:\/\/[^\s<>]+)>|(https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]'"*_])|\*([^*\n]+)\*|_([^_\n]+)_/g;
  const parts: InlinePart[] = [];
  let cursor = 0;
  let spanIndex = 0;
  while (cursor < text.length) {
    while (spanIndex < spans.length && spans[spanIndex].start < cursor) spanIndex++;
    const code = spans[spanIndex];
    pattern.lastIndex = cursor;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text))) {
      const start = match.index;
      const end = start + match[0].length;
      if ((match[2] || match[9]) && (wordChar(text[start - 1]) || wordChar(text[end]))) {
        // Retry one character later so a following standalone emphasis still matches.
        pattern.lastIndex = start + 1;
        continue;
      }
      break;
    }
    if (code && (!match || code.start < match.index)) {
      if (code.start > cursor)
        parts.push({ kind: "text", text: unescapeBackticks(text.slice(cursor, code.start)) });
      parts.push(code.part);
      cursor = code.end;
      spanIndex++;
      continue;
    }
    if (!match) break;
    if (match.index > cursor)
      parts.push({ kind: "text", text: unescapeBackticks(text.slice(cursor, match.index)) });
    if (match[1] || match[2])
      parts.push({ kind: "bold", text: unescapeBackticks(match[1] || match[2]) });
    else if (match[3])
      parts.push({
        kind: "link",
        text: unescapeBackticks(match[3]),
        url: match[4] || match[5],
      });
    else if (match[6] || match[7]) {
      const url = match[6] || match[7];
      parts.push({ kind: "link", text: url, url });
    } else parts.push({ kind: "italic", text: unescapeBackticks(match[8] || match[9]) });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length)
    parts.push({ kind: "text", text: unescapeBackticks(text.slice(cursor)) });
  return parts;
}
