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
  /** Marks around the part that its `kind` does not name (code in a link label, a link in bold). */
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
};
type Marks = Omit<InlinePart, "text" | "kind">;
function inlinePart(text: string, { url, code, bold, italic }: Marks): InlinePart {
  const kind = url !== undefined ? "link" : code ? "code" : bold ? "bold" : italic ? "italic" : "text";
  return {
    text,
    kind,
    ...(url !== undefined && { url }),
    ...(code && kind !== "code" && { code }),
    ...(bold && kind !== "bold" && { bold }),
    ...(italic && kind !== "italic" && { italic }),
  };
}
// Keep intraword underscores literal, including beside other underscores.
function wordChar(char: string | undefined) {
  return (
    !!char &&
    (char === "_" || !/[\s\p{P}!-\/:-@[-^`{-~]/u.test(char))
  );
}
const codeSpan = "`([^`\\n]+)`";
// The label may hold one level of brackets.
const markdownLink =
  String.raw`\[((?:[^[\]\n]|\[[^[\]\n]*\])+)\]\((?:<([^>\n]+)>|((?:[^\s()]|\([^\s()]*\))+))(?:\s+"[^"\n]*")?\)`;
const angleUrl = String.raw`<(https?:\/\/[^\s<>]+)>`;
// Only CJK sentence punctuation and brackets end a bare URL: 。「」，！？：；（）and the like.
// Other characters in those blocks (々, ＋, ＃) belong to the URL.
const wideStops = String.raw`—‘’“”…\u3001\u3002\u3008-\u3011\u3014-\u301b\u301d-\u301f\uff01\uff02\uff08\uff09\uff0c\uff1a\uff1b\uff1f\uff3b\uff3d\uff5b\uff5d\uff61-\uff64`;
const urlEnds = String.raw`\s<>${wideStops}`;
const bareUrl = (stops: string) =>
  String.raw`https?:\/\/[^${stops}${urlEnds}]*[^.,;:!?)\]'"*_${urlEnds}]`;
// Drops the punctuation closing the sentence around a URL; a ) whose ( is in the URL stays.
function trimUrl(url: string, trailing = /[.,;:!?)\]'"*_]/) {
  let unopened = url.split(")").length - url.split("(").length;
  let end = url.length;
  while (trailing.test(url[end - 1]) && (url[end - 1] !== ")" || unopened-- > 0)) end--;
  return url.slice(0, end);
}
// Code, links and URLs, whose own * and _ are text. A bare URL is group 6, not yet trimmed.
const atoms = new RegExp([codeSpan, markdownLink, angleUrl, String.raw`(https?:\/\/[^${urlEnds}]+)`].join("|"), "g");
// A * that may still belong to the URL around it, as in q=foo*bar or src/**/x.
const urlGoesOn = /^(?:[A-Za-z0-9\/?#&=%+~_-]|\.[A-Za-z0-9])/;
// Stars inside these are never emphasis.
const codeAndLinks = new RegExp([codeSpan, markdownLink, angleUrl].join("|"), "g");
// Text that a bare URL reaches: the URL itself, or \u0003 for one already cut.
const inUrl = new RegExp(String.raw`(?:\u0003|https?:\/\/[^${urlEnds}]*)$`);
/**
 * Pairs the emphasis star runs of `length` in `line`, in order; `next` is the
 * character after the line. `open`: emphasis is still open at its end.
 * `unpaired`: a run is left that could close emphasis opened before the line.
 */
function pairStars(line: string, length: number, next: string) {
  let open = false;
  let loose = false;
  let stray = false;
  for (const match of line.matchAll(/\*+/g)) {
    if (length === 1 ? match[0].length % 2 === 0 : match[0].length < 2) continue;
    const prev = line[match.index - 1] ?? " ";
    const rest = line.slice(match.index + match[0].length);
    // A star inside a URL is part of it, as in /src/**/index.
    const urlStar = inUrl.test(line.slice(0, match.index));
    if (urlStar && urlGoesOn.test(rest)) continue;
    const glued = !/\s/.test(prev);
    if (open && glued) open = false;
    // A URL's last star, and globs and operators in plain text (src/**, a*b),
    // neither open emphasis nor wait for an opener.
    else if (urlStar || prev === "/" || (/[A-Za-z0-9]/.test(prev) && urlGoesOn.test(rest))) continue;
    else if (!/\s/.test(rest[0] ?? next)) {
      open = true;
      loose = glued;
    } else if (glued) stray = true;
  }
  return { open, unpaired: stray || (open && loose) };
}
/**
 * Whether the `length` stars between `before` and `after` close emphasis: one is
 * open on this line, and the stars left after them pair up among themselves. In
 * `*see URL/foo*中文 now*` the last star is the closer, so the first stays in the URL.
 */
function starsClose(before: string, after: string, length: number) {
  return (
    pairStars(before.slice(before.lastIndexOf("\n") + 1), length, "h").open &&
    !pairStars(after.split("\n", 1)[0].replace(codeAndLinks, "x"), length, " ").unpaired
  );
}
/**
 * `text` with the * and _ of code, links and URLs hidden, so emphasis never opens
 * or closes inside one, and a URL's parentheses hidden, so it can end on one.
 */
function maskAtoms(text: string) {
  const hide = (atom: string) => atom.replace(/\*/g, "\u0001").replace(/_/g, "\u0002");
  const pattern = new RegExp(atoms);
  let masked = "";
  // `masked` with each atom as one character, to pair the stars around them.
  let outline = "";
  let from = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    let atom = match[6] ? trimUrl(match[6]) : match[0];
    // A scheme followed by punctuation only is not a URL.
    if (match[6] && /^https?:\/\/$/.test(atom)) continue;
    const gap = text.slice(from, match.index);
    masked += gap;
    outline += gap;
    if (match[6]) {
      // Stars end a bare URL only when they close emphasis opened before it.
      for (const stars of atom.matchAll(/\*+/g)) {
        const after = text.slice(match.index + stars.index + stars[0].length);
        if (urlGoesOn.test(after) || !starsClose(outline, after, stars[0].length)) continue;
        // Stars before the cut did not close anything, so they stay.
        atom = trimUrl(atom.slice(0, stars.index), /[.,;:!?)\]'"_]/);
        break;
      }
    }
    masked += match[6] ? hide(atom).replace(/\(/g, "\u0004").replace(/\)/g, "\u0005") : hide(atom);
    outline += match[6] ? "\u0003" : "`";
    from = match.index + atom.length;
    pattern.lastIndex = from;
  }
  return masked + text.slice(from);
}
const inlineSource = [
  codeSpan,
  String.raw`\*\*([^*\n]+)\*\*`,
  "__([^_\\n]+)__",
  markdownLink,
  angleUrl,
  // A star the URL keeps is masked; one left here closes emphasis.
  `(${bareUrl("*")})`,
  String.raw`\*([^*\n]+)\*`,
  "_([^_\\n]+)_",
].join("|");
export function parseSessionInline(text: string, marks: Marks = {}): InlinePart[] {
  const pattern = new RegExp(inlineSource, "g");
  const masked = maskAtoms(text);
  const parts: InlinePart[] = [];
  let from = 0;
  let found: RegExpExecArray | null;
  while ((found = pattern.exec(masked))) {
    const start = found.index;
    const end = start + found[0].length;
    // Masking keeps every position, so each group is read back from `text`.
    const match = found.map((group) => {
      if (group === undefined) return group;
      const at = start + found![0].indexOf(group);
      return text.slice(at, at + group.length);
    });
    if (
      (match[3] || match[10]) &&
      (wordChar(text[start - 1]) || wordChar(text[end]))
    ) {
      // Retry one character later so a following standalone emphasis still matches.
      pattern.lastIndex = start + 1;
      continue;
    }
    if (start > from) parts.push(inlinePart(text.slice(from, start), marks));
    // Emphasis and link labels are parsed again; an outer link's destination wins.
    if (match[1]) parts.push(inlinePart(match[1], { ...marks, code: true }));
    else if (match[2] || match[3])
      parts.push(...parseSessionInline(match[2] || match[3], { ...marks, bold: true }));
    else if (match[4])
      parts.push(...parseSessionInline(match[4], { ...marks, url: marks.url ?? (match[5] || match[6]) }));
    else if (match[7] || match[8]) {
      const url = match[7] || match[8];
      parts.push(inlinePart(url, { ...marks, url: marks.url ?? url }));
    } else parts.push(...parseSessionInline(match[9] || match[10], { ...marks, italic: true }));
    from = end;
  }
  if (from < text.length) parts.push(inlinePart(text.slice(from), marks));
  return parts;
}
