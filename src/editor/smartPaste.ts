import {
  detectFenceOpen,
  findFrontmatterEnd,
  isFenceClose,
} from "../markdown/structure";

export interface SmartPasteInput {
  docText: string;
  from: number;
  to: number;
  plainText: string;
  html: string;
  enabled: boolean;
}

export interface SmartPasteResult {
  text: string;
  kind: "url-wrap" | "html-markdown";
}

interface HtmlNodeLike {
  nodeType: number; // 1 = element, 3 = text
  tagName?: string;
  textContent?: string;
  attrs?: Record<string, string>;
  childNodes: HtmlNodeLike[];
}

const SINGLE_HTTP_URL_RE = /^https?:\/\/[^\s<>"'`]+$/i;
const SINGLE_MAILTO_URL_RE = /^mailto:[^\s<>"'`@]+@[^\s<>"'`@]+$/i;
const EXISTING_MD_LINK_RE = /^\[([^\]]+)\]\(([^)\s]+)\)$/;

const SKIP_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "head",
  "meta",
  "link",
  "title",
  "svg",
  "iframe",
  "object",
  "embed",
]);

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const BLOCK_CONTAINER_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "main",
  "aside",
  "header",
  "footer",
  "nav",
  "figure",
  "figcaption",
  "address",
  "details",
  "summary",
  "dl",
  "dt",
  "dd",
]);

/**
 * Returns the normalized URL if `raw` is a single pasteable URL, or null otherwise.
 */
export function isSinglePasteableUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\s]/.test(trimmed)) return null;
  if (SINGLE_HTTP_URL_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return trimmed;
      }
    } catch {
      return null;
    }
  }
  if (SINGLE_MAILTO_URL_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

/**
 * Encodes characters that would break Markdown `[label](url)` link parsing.
 */
export function encodeMarkdownUrl(url: string): string {
  return url
    .trim()
    .replace(/ /g, "%20")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
}

/**
 * Checks whether a document range falls inside YAML frontmatter, a fenced code block,
 * or an inline code span so Smart Paste stays completely out of the way of raw code.
 */
export function isPositionInsideCodeOrFrontmatter(
  docText: string,
  from: number,
  to: number = from
): boolean {
  const lines = docText.split(/\r?\n/);
  const fmEnd = findFrontmatterEnd(lines);

  let offset = 0;
  let activeFence: { char: "`" | "~"; len: number } | null = null;
  const checkPoints = from === to ? [from] : [from, to];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineStart = offset;
    const lineEnd = offset + line.length;
    // Account for \n or \r\n separator
    const sepLen =
      docText[lineEnd] === "\r" && docText[lineEnd + 1] === "\n" ? 2 : 1;
    offset = lineEnd + sepLen;

    const inFm = fmEnd !== null && i <= fmEnd;
    let inFence = false;

    if (!inFm) {
      if (activeFence) {
        inFence = true;
        if (isFenceClose(line, activeFence.char, activeFence.len)) {
          activeFence = null;
        }
      } else {
        const opened = detectFenceOpen(line);
        if (opened) {
          activeFence = opened;
          inFence = true;
        }
      }
    }

    for (const pt of checkPoints) {
      if (pt >= lineStart && pt <= lineEnd) {
        if (inFm || inFence) return true;
        const col = pt - lineStart;
        if (isColInsideInlineCode(line, col)) return true;
      }
    }
  }

  return false;
}

function isColInsideInlineCode(line: string, col: number): boolean {
  let i = 0;
  let openTickLen = 0;
  const limit = Math.min(col, line.length);
  while (i < limit) {
    if (line[i] === "\\") {
      i += 2;
      continue;
    }
    if (line[i] === "`") {
      let run = 0;
      while (i + run < line.length && line[i + run] === "`") run++;
      if (i + run > limit) {
        // Caret is directly inside a backtick delimiter sequence
        return openTickLen > 0;
      }
      if (openTickLen === 0) {
        openTickLen = run;
      } else if (run === openTickLen) {
        openTickLen = 0;
      }
      i += run;
      continue;
    }
    i++;
  }
  return openTickLen > 0;
}

/**
 * Wraps a non-empty single-line text selection in a Markdown link `[selection](url)`
 * when the clipboard contains a single URL. If the selection is already a Markdown link,
 * replaces its URL while preserving the label.
 */
export function formatSmartUrlSelection(
  selectedText: string,
  pastedPlain: string
): string | null {
  const url = isSinglePasteableUrl(pastedPlain);
  if (!url) return null;

  const match = selectedText.match(/^([ \t]*)([\s\S]*?)([ \t]*)$/);
  if (!match) return null;
  const [, leading, core, trailing] = match;
  if (!core || /[\r\n]/.test(core)) return null;

  // Replacing one URL with another URL should paste the new URL directly
  if (isSinglePasteableUrl(core)) return null;

  const encodedUrl = encodeMarkdownUrl(url);

  // If selection is already `[label](oldUrl)`, update just the target URL
  const existing = core.match(EXISTING_MD_LINK_RE);
  if (existing) {
    return `${leading}[${existing[1]}](${encodedUrl})${trailing}`;
  }

  // Don't double-wrap wikilinks or images
  if (/^!?\[\[.*\]\]$/.test(core) || /^!\[.*\]\(.*\)$/.test(core)) {
    return null;
  }

  const safeLabel = core.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
  return `${leading}[${safeLabel}](${encodedUrl})${trailing}`;
}

function extractHtmlFragment(html: string): string {
  const startMarker = "<!--StartFragment-->";
  const endMarker = "<!--EndFragment-->";
  const startIdx = html.indexOf(startMarker);
  const endIdx = html.indexOf(endMarker);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    return html.slice(startIdx + startMarker.length, endIdx);
  }
  return html;
}

function looksLikeRawMarkdown(plain: string): boolean {
  const trimmed = plain.trim();
  if (!trimmed) return false;
  if (/\[\[[^\]\n]+\]\]/.test(trimmed)) return true;
  if (/^```[a-z0-9_+-]*\s*$/m.test(trimmed)) return true;
  if (/^#{1,6}\s+\S/m.test(trimmed)) return true;
  if (/^\s*[-*+]\s+\[[ xX]\]\s+/m.test(trimmed)) return true;
  if (/^>\s*\[![A-Z]+\]/m.test(trimmed)) return true;
  if (/\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)/.test(trimmed)) return true;
  return false;
}

/**
 * Decides whether clipboard HTML comes from a rich document (browser, Docs, Notion, Slack)
 * rather than syntax-highlighted code from an IDE/terminal or raw Markdown.
 */
export function shouldConvertHtmlClipboard(
  html: string,
  plainText: string
): boolean {
  if (!html || !html.trim()) return false;
  if (looksLikeRawMarkdown(plainText)) return false;

  const fragment = extractHtmlFragment(html);

  // CodeMirror / MonoMD editor clipboard HTML — preserve plain text
  if (/class=["'][^"']*\bcm-(?:line|content|editor)\b/i.test(fragment)) {
    return false;
  }

  // Strip Google Docs fake normal-weight <b> wrappers before checking for semantic tags
  const withoutNormalBold = fragment.replace(
    /<b\b[^>]*style=["'][^"']*font-weight\s*:\s*(?:normal|400)\b[^>]*>/gi,
    "<span>"
  );

  const hasRichSemanticTag =
    /<(?:h[1-6]|strong|b|em|i|del|s|strike|mark|ul|ol|li|table|blockquote|pre|code|hr)\b/i.test(
      withoutNormalBold
    ) ||
    /<a\b[^>]*\bhref\s*=\s*["'](?:https?:|mailto:|#)/i.test(withoutNormalBold) ||
    /<img\b[^>]*\bsrc\s*=\s*["']https?:/i.test(withoutNormalBold);

  const hasRichInlineStyle =
    /style=["'][^"']*(?:font-weight\s*:\s*(?:bold|[6-9]00)|font-style\s*:\s*italic|text-decoration[^;"']*line-through)/i.test(
      withoutNormalBold
    );

  if (!hasRichSemanticTag && !hasRichInlineStyle) {
    return false;
  }

  // Reject syntax-highlighted code pasted from IDEs (VS Code / IntelliJ / Xcode):
  // single styled <pre> or styled <div> containing only monospace/color <span>s with no other document tags.
  const hasDocumentStructure =
    /<(?:h[1-6]|a\b[^>]*href=|ul|ol|table|blockquote|img\b|strong|em|del|mark|hr)\b/i.test(
      withoutNormalBold
    );
  if (!hasDocumentStructure) {
    // VS Code emits a top-level <div style="...font-family: ...; white-space: pre...">
    if (/white-space\s*:\s*pre/i.test(fragment) && !/<pre\b/i.test(fragment)) {
      return false;
    }
    // Single <pre> with no surrounding prose: only convert if it has explicit code lang or plainText is single-block code
    const stripped = withoutNormalBold
      .replace(/<meta[^>]*>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .trim();
    if (
      /^<div[^>]*style=["'][^"']*(?:background-color|font-family)[^"']*["'][^>]*>[\s\S]*<\/div>$/i.test(
        stripped
      ) &&
      !/<(?:b|strong|em|i|p|li|code|pre)\b/i.test(withoutNormalBold)
    ) {
      return false;
    }
  }

  return true;
}

function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g,
    (full, entity: string) => {
      if (entity[0] === "#") {
        const code =
          entity[1] === "x" || entity[1] === "X"
            ? parseInt(entity.slice(2), 16)
            : parseInt(entity.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return full;
          }
        }
        return full;
      }
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return "\u00a0";
        case "ndash":
          return "–";
        case "mdash":
          return "—";
        case "lsquo":
          return "‘";
        case "rsquo":
          return "’";
        case "ldquo":
          return "“";
        case "rdquo":
          return "”";
        case "hellip":
          return "…";
        default:
          return full;
      }
    }
  );
}

/**
 * Lightweight fallback HTML parser for non-DOM environments (e.g. Node Vitest).
 * In the browser/Tauri WebView, native `DOMParser` is always used instead.
 */
function parseHtmlFallback(html: string): HtmlNodeLike {
  const root: HtmlNodeLike = { nodeType: 1, tagName: "body", attrs: {}, childNodes: [] };
  const stack: HtmlNodeLike[] = [root];
  const tokenRe =
    /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)((?:\s+[^<>]*?)?)\s*(\/?)>|([^<]+)/g;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    const [, closeTag, openTag, rawAttrs, selfClosing, text] = m;
    const parent = stack[stack.length - 1];

    if (text !== undefined) {
      const parentTag = parent.tagName || "";
      if (!SKIP_TAGS.has(parentTag)) {
        parent.childNodes.push({
          nodeType: 3,
          textContent: decodeHtmlEntities(text),
          childNodes: [],
        });
      }
      continue;
    }

    if (closeTag) {
      const lower = closeTag.toLowerCase();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName === lower) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (openTag) {
      const lower = openTag.toLowerCase();
      const attrs: Record<string, string> = {};
      if (rawAttrs) {
        const attrRe =
          /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
        let am: RegExpExecArray | null;
        while ((am = attrRe.exec(rawAttrs)) !== null) {
          const name = am[1].toLowerCase();
          const val = am[2] ?? am[3] ?? am[4] ?? "";
          attrs[name] = decodeHtmlEntities(val);
        }
      }

      const node: HtmlNodeLike = {
        nodeType: 1,
        tagName: lower,
        attrs,
        childNodes: [],
      };
      parent.childNodes.push(node);
      if (!selfClosing && !VOID_TAGS.has(lower)) {
        stack.push(node);
      }
    }
  }

  return root;
}

function domElementToNodeLike(node: Node): HtmlNodeLike | null {
  if (node.nodeType === 3) {
    return {
      nodeType: 3,
      textContent: node.nodeValue || "",
      childNodes: [],
    };
  }
  if (node.nodeType !== 1) return null;
  const el = node as Element;
  const attrs: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    attrs[a.name.toLowerCase()] = a.value;
  }
  const childNodes: HtmlNodeLike[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = domElementToNodeLike(el.childNodes[i]);
    if (child) childNodes.push(child);
  }
  return {
    nodeType: 1,
    tagName: el.tagName.toLowerCase(),
    attrs,
    childNodes,
  };
}

function parseHtmlTree(html: string): HtmlNodeLike {
  const fragment = extractHtmlFragment(html);
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(fragment, "text/html");
      const converted = domElementToNodeLike(doc.body);
      if (converted) return converted;
    } catch {
      // fall through to lightweight parser
    }
  }
  return parseHtmlFallback(fragment);
}

interface ConvertCtx {
  inPre: boolean;
  inTableCell: boolean;
  listDepth: number;
}

function getRawText(node: HtmlNodeLike): string {
  if (node.nodeType === 3) return node.textContent || "";
  if (node.tagName === "br") return "\n";
  if (node.tagName && SKIP_TAGS.has(node.tagName)) return "";
  return node.childNodes.map(getRawText).join("");
}

function wrapInlineMarker(content: string, marker: string): string {
  if (!content.trim()) return content;
  const m = content.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!m) return content;
  const [, lead, core, trail] = m;
  if (!core) return content;
  // Avoid double-wrapping identical marker
  if (core.startsWith(marker) && core.endsWith(marker) && core.length > marker.length * 2) {
    return content;
  }
  return `${lead}${marker}${core}${marker}${trail}`;
}

function formatInlineCode(raw: string): string {
  const cleaned = raw.replace(/\r?\n/g, " ");
  if (!cleaned) return "";
  let maxRun = 0;
  for (const m of cleaned.matchAll(/`+/g)) {
    if (m[0].length > maxRun) maxRun = m[0].length;
  }
  const fence = "`".repeat(maxRun + 1);
  const needsPad =
    cleaned.startsWith("`") ||
    cleaned.endsWith("`") ||
    (cleaned.startsWith(" ") && cleaned.endsWith(" ") && cleaned.trim().length > 0);
  return needsPad ? `${fence} ${cleaned} ${fence}` : `${fence}${cleaned}${fence}`;
}

function detectCodeLanguage(preNode: HtmlNodeLike): string {
  const candidates: string[] = [];
  const collect = (n: HtmlNodeLike) => {
    const cls = n.attrs?.class || "";
    const dataLang = n.attrs?.["data-lang"] || n.attrs?.["data-language"] || "";
    if (dataLang) candidates.push(dataLang);
    if (cls) {
      const langMatch = cls.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+#-]+)/i);
      if (langMatch) candidates.push(langMatch[1]);
    }
  };
  collect(preNode);
  for (const child of preNode.childNodes) {
    if (child.nodeType === 1 && child.tagName === "code") {
      collect(child);
    }
  }
  const picked = (candidates[0] || "").trim().toLowerCase();
  if (!picked || picked === "plaintext" || picked === "text" || picked === "none") {
    return "";
  }
  return picked;
}

function isSafeLinkHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("#")) return true;
  return /^(?:https?:\/\/|mailto:)/i.test(trimmed);
}

function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim();
  return /^https?:\/\//i.test(trimmed);
}

function parseStyleFlags(style: string): {
  bold: boolean;
  normalWeight: boolean;
  italic: boolean;
  normalStyle: boolean;
  strike: boolean;
} {
  const lower = style.toLowerCase();
  const weightMatch = lower.match(/font-weight\s*:\s*([^;]+)/);
  const weightVal = weightMatch ? weightMatch[1].trim() : "";
  const bold =
    weightVal === "bold" ||
    weightVal === "bolder" ||
    (Number.isFinite(Number(weightVal)) && Number(weightVal) >= 600);
  const normalWeight =
    weightVal === "normal" ||
    (Number.isFinite(Number(weightVal)) && Number(weightVal) > 0 && Number(weightVal) <= 400);

  const styleMatch = lower.match(/font-style\s*:\s*([^;]+)/);
  const styleVal = styleMatch ? styleMatch[1].trim() : "";
  const italic = styleVal === "italic" || styleVal === "oblique";
  const normalStyle = styleVal === "normal";

  const strike = /text-decoration(?:-line)?\s*:[^;]*line-through/.test(lower);
  return { bold, normalWeight, italic, normalStyle, strike };
}

function convertTable(tableNode: HtmlNodeLike, ctx: ConvertCtx): string {
  const rows: { cells: string[]; alignments: ("left" | "center" | "right")[]; isHeader: boolean }[] = [];

  const collectRows = (node: HtmlNodeLike, inHead: boolean) => {
    for (const child of node.childNodes) {
      if (child.nodeType !== 1) continue;
      if (child.tagName === "thead") {
        collectRows(child, true);
      } else if (child.tagName === "tbody" || child.tagName === "tfoot") {
        collectRows(child, false);
      } else if (child.tagName === "tr") {
        const cells: string[] = [];
        const alignments: ("left" | "center" | "right")[] = [];
        let allTh = true;
        for (const cell of child.childNodes) {
          if (cell.nodeType !== 1 || (cell.tagName !== "th" && cell.tagName !== "td")) {
            continue;
          }
          if (cell.tagName !== "th") allTh = false;
          const cellText = convertChildren(cell, {
            ...ctx,
            inTableCell: true,
          })
            .replace(/\s*\n+\s*/g, " ")
            .replace(/\|/g, "\\|")
            .trim();
          cells.push(cellText);
          const alignAttr = (cell.attrs?.align || "").toLowerCase();
          const styleAttr = (cell.attrs?.style || "").toLowerCase();
          const textAlignMatch = styleAttr.match(/text-align\s*:\s*(left|center|right)/);
          const align = textAlignMatch?.[1] || alignAttr;
          alignments.push(
            align === "center" ? "center" : align === "right" ? "right" : "left"
          );
        }
        if (cells.length > 0) {
          rows.push({ cells, alignments, isHeader: inHead || allTh });
        }
      }
    }
  };

  collectRows(tableNode, false);
  if (rows.length === 0) return "";

  const colCount = Math.max(...rows.map((r) => r.cells.length));
  // Single-cell layout tables degrade cleanly to normal content
  if (rows.length === 1 && colCount === 1) {
    return `\n\n${rows[0].cells[0]}\n\n`;
  }

  const headerRow = rows[0];
  const bodyRows = rows.slice(1);
  const padRow = (cells: string[]) => {
    const out = cells.slice(0, colCount);
    while (out.length < colCount) out.push("");
    return `| ${out.join(" | ")} |`;
  };
  const sepTokens: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const align = headerRow.alignments[c] || bodyRows[0]?.alignments[c] || "left";
    sepTokens.push(
      align === "center" ? ":---:" : align === "right" ? "---:" : "---"
    );
  }

  const lines = [
    padRow(headerRow.cells),
    `| ${sepTokens.join(" | ")} |`,
    ...bodyRows.map((r) => padRow(r.cells)),
  ];
  return `\n\n${lines.join("\n")}\n\n`;
}

function convertList(listNode: HtmlNodeLike, ordered: boolean, ctx: ConvertCtx): string {
  const startNum = ordered ? Math.max(1, parseInt(listNode.attrs?.start || "1", 10) || 1) : 1;
  const indent = "  ".repeat(ctx.listDepth);
  const outLines: string[] = [];
  let itemIdx = 0;

  for (const child of listNode.childNodes) {
    if (child.nodeType !== 1) continue;
    if (child.tagName === "ul" || child.tagName === "ol") {
      // Nested list directly inside list
      const nested = convertList(child, child.tagName === "ol", {
        ...ctx,
        listDepth: ctx.listDepth + 1,
      }).replace(/^\n+|\n+$/g, "");
      if (nested) outLines.push(nested);
      continue;
    }
    if (child.tagName !== "li") continue;

    // Detect leading checkbox `<input type="checkbox">` (GitHub/Notion/MonoMD tasks)
    let checkboxPrefix = "";
    const filteredChildren: HtmlNodeLike[] = [];
    for (const c of child.childNodes) {
      if (
        !checkboxPrefix &&
        c.nodeType === 1 &&
        c.tagName === "input" &&
        (c.attrs?.type || "").toLowerCase() === "checkbox"
      ) {
        const checked =
          c.attrs !== undefined &&
          ("checked" in c.attrs) &&
          c.attrs.checked !== "false";
        checkboxPrefix = checked ? "[x] " : "[ ] ";
        continue;
      }
      // Also check checkbox inside leading <label> or <p>
      if (
        !checkboxPrefix &&
        c.nodeType === 1 &&
        (c.tagName === "label" || c.tagName === "p") &&
        c.childNodes.length > 0 &&
        c.childNodes[0].nodeType === 1 &&
        c.childNodes[0].tagName === "input" &&
        (c.childNodes[0].attrs?.type || "").toLowerCase() === "checkbox"
      ) {
        const inp = c.childNodes[0];
        const checked =
          inp.attrs !== undefined &&
          ("checked" in inp.attrs) &&
          inp.attrs.checked !== "false";
        checkboxPrefix = checked ? "[x] " : "[ ] ";
        filteredChildren.push({ ...c, childNodes: c.childNodes.slice(1) });
        continue;
      }
      filteredChildren.push(c);
    }

    const inlineParts: string[] = [];
    const nestedLists: string[] = [];

    for (const sub of filteredChildren) {
      if (sub.nodeType === 1 && (sub.tagName === "ul" || sub.tagName === "ol")) {
        const nested = convertList(sub, sub.tagName === "ol", {
          ...ctx,
          listDepth: ctx.listDepth + 1,
        }).replace(/^\n+|\n+$/g, "");
        if (nested) nestedLists.push(nested);
      } else {
        inlineParts.push(convertNode(sub, { ...ctx, listDepth: ctx.listDepth + 1 }));
      }
    }

    const body = inlineParts
      .join("")
      .replace(/^\n+|\n+$/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    if (!body && nestedLists.length === 0 && !checkboxPrefix) continue;

    const bullet = ordered ? `${startNum + itemIdx}. ` : "- ";
    itemIdx++;
    const continuationIndent = `${indent}${" ".repeat(bullet.length)}`;
    const formattedBody = body
      .split("\n")
      .map((line, idx) => (idx === 0 ? line : line ? `${continuationIndent}${line}` : ""))
      .join("\n");

    outLines.push(`${indent}${bullet}${checkboxPrefix}${formattedBody}`.trimEnd());
    for (const nested of nestedLists) {
      outLines.push(nested);
    }
  }

  if (outLines.length === 0) return "";
  return ctx.listDepth === 0 ? `\n\n${outLines.join("\n")}\n\n` : `\n${outLines.join("\n")}`;
}

function convertChildren(node: HtmlNodeLike, ctx: ConvertCtx): string {
  return node.childNodes.map((child) => convertNode(child, ctx)).join("");
}

function convertNode(node: HtmlNodeLike, ctx: ConvertCtx): string {
  if (node.nodeType === 3) {
    const raw = node.textContent || "";
    if (ctx.inPre) return raw;
    // Collapse HTML source formatting whitespace while preserving meaningful single spaces
    return raw.replace(/\u00a0/g, " ").replace(/[ \t\r\n]+/g, " ");
  }

  const tag = node.tagName || "";
  if (!tag || SKIP_TAGS.has(tag)) return "";

  if (tag === "br") {
    return ctx.inTableCell ? " " : "\n";
  }

  if (tag === "hr") {
    return ctx.inTableCell ? " --- " : "\n\n---\n\n";
  }

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = convertChildren(node, ctx)
      .replace(/\s+/g, " ")
      .replace(/\s*\[[¶#§]\]\(#[^)]*\)$/, "")
      .replace(/\s*[¶#§]$/, "")
      .trim();
    if (!text) return "";
    if (ctx.inTableCell) return `**${text}**`;
    return `\n\n${"#".repeat(level)} ${text}\n\n`;
  }

  if (tag === "pre") {
    const lang = detectCodeLanguage(node);
    const rawCode = getRawText(node)
      .replace(/\r\n/g, "\n")
      .replace(/^\n+|\n+$/g, "");
    if (!rawCode) return "";
    if (ctx.inTableCell) return formatInlineCode(rawCode);
    let maxTicks = 2;
    for (const m of rawCode.matchAll(/`+/g)) {
      if (m[0].length > maxTicks) maxTicks = m[0].length;
    }
    const fence = "`".repeat(maxTicks + 1);
    return `\n\n${fence}${lang}\n${rawCode}\n${fence}\n\n`;
  }

  if (tag === "code" || tag === "kbd" || tag === "samp") {
    const raw = getRawText(node);
    if (!raw) return "";
    if (ctx.inPre) return raw;
    return formatInlineCode(raw);
  }

  if (tag === "blockquote") {
    const inner = convertChildren(node, ctx)
      .replace(/^\n+|\n+$/g, "")
      .replace(/\n{3,}/g, "\n\n");
    if (!inner.trim()) return "";
    if (ctx.inTableCell) return inner.trim();
    const quoted = inner
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n");
    return `\n\n${quoted}\n\n`;
  }

  if (tag === "ul" || tag === "ol") {
    if (ctx.inTableCell) {
      return node.childNodes
        .filter((c) => c.nodeType === 1 && c.tagName === "li")
        .map((c) => convertChildren(c, ctx).trim())
        .filter(Boolean)
        .join("; ");
    }
    return convertList(node, tag === "ol", ctx);
  }

  if (tag === "table") {
    return convertTable(node, ctx);
  }

  if (tag === "img") {
    const src = (node.attrs?.src || "").trim();
    if (!isSafeImageSrc(src)) return "";
    // Ignore 1x1 tracking pixels
    if (node.attrs?.width === "1" || node.attrs?.height === "1") return "";
    const alt = (node.attrs?.alt || "").replace(/\[/g, "\\[").replace(/\]/g, "\\]").trim();
    return `![${alt}](${encodeMarkdownUrl(src)})`;
  }

  if (tag === "a") {
    const href = (node.attrs?.href || "").trim();
    const inner = convertChildren(node, ctx);
    if (!isSafeLinkHref(href)) return inner;
    const trimmedInner = inner.trim();
    if (!trimmedInner) return "";
    if (trimmedInner === href) return href;
    const leadSpace = /^\s/.test(inner) ? " " : "";
    const trailSpace = /\s$/.test(inner) ? " " : "";
    const safeLabel = trimmedInner.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
    // Keep image links unwrapped inside label brackets
    const finalLabel = /^!\[.*\]\(.*\)$/.test(trimmedInner) ? trimmedInner : safeLabel;
    return `${leadSpace}[${finalLabel}](${encodeMarkdownUrl(href)})${trailSpace}`;
  }

  if (tag === "strong" || tag === "b") {
    const flags = parseStyleFlags(node.attrs?.style || "");
    const inner = convertChildren(node, ctx);
    if (flags.normalWeight) return inner;
    let out = wrapInlineMarker(inner, "**");
    if (flags.italic) out = wrapInlineMarker(out, "*");
    if (flags.strike) out = wrapInlineMarker(out, "~~");
    return out;
  }

  if (tag === "em" || tag === "i") {
    const flags = parseStyleFlags(node.attrs?.style || "");
    const inner = convertChildren(node, ctx);
    if (flags.normalStyle) return inner;
    let out = wrapInlineMarker(inner, "*");
    if (flags.bold) out = wrapInlineMarker(out, "**");
    if (flags.strike) out = wrapInlineMarker(out, "~~");
    return out;
  }

  if (tag === "del" || tag === "s" || tag === "strike") {
    return wrapInlineMarker(convertChildren(node, ctx), "~~");
  }

  if (tag === "mark") {
    return wrapInlineMarker(convertChildren(node, ctx), "==");
  }

  if (tag === "span") {
    const flags = parseStyleFlags(node.attrs?.style || "");
    let out = convertChildren(node, ctx);
    if (flags.strike) out = wrapInlineMarker(out, "~~");
    if (flags.italic) out = wrapInlineMarker(out, "*");
    if (flags.bold) out = wrapInlineMarker(out, "**");
    return out;
  }

  if (BLOCK_CONTAINER_TAGS.has(tag)) {
    const inner = convertChildren(node, ctx);
    if (!inner.trim()) return "";
    if (ctx.inTableCell) return `${inner.trim()} `;
    const trimmed = inner.replace(/^[ \t]+|[ \t]+$/g, "");
    if (tag === "div" && ctx.listDepth > 0) {
      return `${trimmed}\n`;
    }
    return `\n\n${trimmed}\n\n`;
  }

  return convertChildren(node, ctx);
}

/**
 * Converts rich clipboard HTML (browsers, Google Docs, Notion, Slack, etc.)
 * into clean, readable Markdown offline with zero external dependencies.
 */
export function htmlToMarkdown(html: string): string {
  const tree = parseHtmlTree(html);
  const raw = convertNode(tree, {
    inPre: false,
    inTableCell: false,
    listDepth: 0,
  });

  // Clean up whitespace outside fenced code blocks
  const lines = raw.split("\n");
  const cleaned: string[] = [];
  let activeFence: { char: "`" | "~"; len: number } | null = null;
  let blankStreak = 0;

  for (const line of lines) {
    if (activeFence) {
      cleaned.push(line);
      if (isFenceClose(line, activeFence.char, activeFence.len)) {
        activeFence = null;
      }
      blankStreak = 0;
      continue;
    }

    const opened = detectFenceOpen(line);
    if (opened) {
      activeFence = opened;
      cleaned.push(line.trimEnd());
      blankStreak = 0;
      continue;
    }

    const normalized = line.replace(/[ \t]+$/g, "");
    if (normalized === "") {
      if (cleaned.length > 0 && blankStreak === 0) {
        cleaned.push("");
        blankStreak++;
      }
    } else {
      const isIndentedList = /^[ \t]+(?:[-*+]|\d+\.)\s/.test(normalized);
      cleaned.push(isIndentedList ? normalized : normalized.replace(/^[ \t]+/, ""));
      blankStreak = 0;
    }
  }

  while (cleaned.length > 0 && cleaned[cleaned.length - 1] === "") {
    cleaned.pop();
  }

  return cleaned.join("\n").trim();
}

/**
 * Resolves a clipboard paste event into a Smart Paste transformation if applicable,
 * or returns null to let default plain-text paste execute untouched.
 */
export function resolveSmartPaste(input: SmartPasteInput): SmartPasteResult | null {
  if (!input.enabled) return null;
  if (isPositionInsideCodeOrFrontmatter(input.docText, input.from, input.to)) {
    return null;
  }

  // 1. Pasting a URL over selected text → `[selected](url)`
  if (input.from !== input.to && input.plainText) {
    const selected = input.docText.slice(input.from, input.to);
    const wrapped = formatSmartUrlSelection(selected, input.plainText);
    if (wrapped !== null) {
      return { text: wrapped, kind: "url-wrap" };
    }
  }

  // 2. Pasting rich HTML → clean Markdown
  if (input.html && shouldConvertHtmlClipboard(input.html, input.plainText)) {
    const md = htmlToMarkdown(input.html);
    if (md && md !== input.plainText.trim()) {
      return { text: md, kind: "html-markdown" };
    }
  }

  return null;
}
