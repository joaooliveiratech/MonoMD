export const PREVIEW_UI_SELECTOR = [
  '[data-preview-ui="true"]',
  ".cm-md-code-header",
  ".cm-md-mermaid-header",
  ".cm-md-code-lang-select",
  ".cm-md-code-actions",
  ".cm-md-heading-fold",
  ".cm-md-fold-placeholder",
  ".cm-md-fm-header",
  "select",
  "button",
].join(", ");

const DOUBLE_BREAK_TAGS = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "PRE",
  "BLOCKQUOTE",
  "UL",
  "OL",
  "TABLE",
  "HR",
]);

const SINGLE_BREAK_TAGS = new Set(["DIV", "SECTION", "ARTICLE", "TR", "LI"]);

export interface PlainTextNodeLike {
  nodeType: number;
  nodeName: string;
  nodeValue?: string | null;
  textContent?: string | null;
  childNodes: ArrayLike<PlainTextNodeLike>;
}

/**
 * Serializes a sanitized preview DOM subtree to clean plain text while
 * preserving exact whitespace inside <pre> blocks and clean line breaks
 * between paragraphs, headings, lists, and tables.
 */
export function serializeNodeToPlainText(root: PlainTextNodeLike): string {
  let result = "";
  let pendingBreaks = 0;

  const requestBreak = (count: number) => {
    if (result.length > 0) {
      pendingBreaks = Math.max(pendingBreaks, count);
    }
  };

  const emit = (text: string) => {
    if (!text) return;
    if (result.length > 0 && pendingBreaks > 0) {
      result += "\n".repeat(pendingBreaks);
    }
    pendingBreaks = 0;
    result += text;
  };

  const walk = (node: PlainTextNodeLike, listContext?: { ordered: boolean; index: number }) => {
    // Text node
    if (node.nodeType === 3) {
      emit(node.nodeValue ?? "");
      return;
    }

    // Element or DocumentFragment
    if (node.nodeType !== 1 && node.nodeType !== 11) {
      return;
    }

    const tag = node.nodeName.toUpperCase();

    if (tag === "BR") {
      if (result.length > 0 && pendingBreaks > 0) {
        result += "\n".repeat(pendingBreaks);
        pendingBreaks = 0;
      }
      result += "\n";
      return;
    }

    if (tag === "HR") {
      requestBreak(2);
      emit("---");
      requestBreak(2);
      return;
    }

    if (tag === "PRE") {
      requestBreak(2);
      emit(node.textContent ?? "");
      requestBreak(2);
      return;
    }

    if (tag === "TR") {
      requestBreak(1);
      const cells: string[] = [];
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType === 1) {
          const cTag = child.nodeName.toUpperCase();
          if (cTag === "TH" || cTag === "TD") {
            cells.push(serializeNodeToPlainText(child).replace(/\n+/g, " ").trim());
          }
        }
      }
      if (cells.length > 0) {
        emit(cells.join("\t"));
        requestBreak(1);
      }
      return;
    }

    if (tag === "UL" || tag === "OL") {
      requestBreak(2);
      let itemIdx = 0;
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType === 1 && child.nodeName.toUpperCase() === "LI") {
          itemIdx++;
          walk(child, { ordered: tag === "OL", index: itemIdx });
        } else {
          walk(child);
        }
      }
      requestBreak(2);
      return;
    }

    if (tag === "LI") {
      requestBreak(1);
      if (listContext) {
        emit(listContext.ordered ? `${listContext.index}. ` : "- ");
      }
      for (let i = 0; i < node.childNodes.length; i++) {
        walk(node.childNodes[i]);
      }
      requestBreak(1);
      return;
    }

    const isDouble = DOUBLE_BREAK_TAGS.has(tag);
    const isSingle = SINGLE_BREAK_TAGS.has(tag);

    if (isDouble) requestBreak(2);
    else if (isSingle) requestBreak(1);

    for (let i = 0; i < node.childNodes.length; i++) {
      walk(node.childNodes[i]);
    }

    if (isDouble) requestBreak(2);
    else if (isSingle) requestBreak(1);
  };

  walk(root);
  return result;
}

/**
 * Strips interactive preview UI chrome (code language <select>, Format/Copy
 * buttons, heading fold toggles, Mermaid toolbar, etc.) from a cloned
 * selection container and returns clean HTML + plain text for the clipboard.
 */
export function buildCleanPreviewClipboardData(container: HTMLElement): {
  html: string;
  text: string;
} {
  // 1. Remove all interactive UI controls / chrome
  container.querySelectorAll(PREVIEW_UI_SELECTOR).forEach((el) => el.remove());

  // 2. Unwrap .preview-codeblock into semantic <pre><code class="language-...">
  Array.from(container.querySelectorAll(".preview-codeblock")).forEach((block) => {
    const pre = block.querySelector("pre");
    if (!pre) {
      block.remove();
      return;
    }
    const codeEl = pre.querySelector("code");
    if (codeEl) {
      const lang = (block.getAttribute("data-code-lang") || "").trim().toLowerCase();
      codeEl.textContent = codeEl.textContent ?? "";
      if (lang && lang !== "text" && !codeEl.className.includes("language-")) {
        codeEl.className = `language-${lang}`;
      }
    }
    block.replaceWith(pre);
  });

  // 3. Unwrap syntax-highlight spans (e.g. when selection is wholly inside <code>)
  Array.from(container.querySelectorAll('span[class*="tok-"]')).forEach((span) => {
    const doc = span.ownerDocument || document;
    span.replaceWith(doc.createTextNode(span.textContent ?? ""));
  });

  // 4. Remove empty Mermaid cards if only their header fell inside the selection
  Array.from(container.querySelectorAll(".cm-md-mermaid-card")).forEach((card) => {
    if (!card.textContent?.trim() && !card.querySelector("svg, img")) {
      card.remove();
    }
  });

  return {
    html: container.innerHTML,
    text: serializeNodeToPlainText(container),
  };
}
