import { describe, expect, it } from "vitest";
import {
  buildCleanPreviewClipboardData,
  PREVIEW_UI_SELECTOR,
  serializeNodeToPlainText,
  type PlainTextNodeLike,
} from "./previewCopy";
import { CODE_LANGUAGES } from "./codeUtils";

function textNode(value: string): PlainTextNodeLike {
  return {
    nodeType: 3,
    nodeName: "#text",
    nodeValue: value,
    textContent: value,
    childNodes: [],
  };
}

function elNode(
  tag: string,
  children: PlainTextNodeLike[],
  overrideText?: string
): PlainTextNodeLike {
  const computedText =
    overrideText ?? children.map((c) => c.textContent ?? "").join("");
  return {
    nodeType: 1,
    nodeName: tag.toUpperCase(),
    textContent: computedText,
    childNodes: children,
  };
}

class MockNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null = null;
  parentNode: MockElement | null = null;
  childNodes: MockNode[] = [];
  ownerDocument = {
    createTextNode: (t: string) => new MockText(t),
  };

  constructor(nodeType: number, nodeName: string) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
  }

  get textContent(): string {
    if (this.nodeType === 3) return this.nodeValue ?? "";
    return this.childNodes.map((c) => c.textContent).join("");
  }

  set textContent(val: string) {
    if (this.nodeType === 3) {
      this.nodeValue = val;
      return;
    }
    this.childNodes = [];
    if (val) {
      const t = new MockText(val);
      t.parentNode = this as unknown as MockElement;
      this.childNodes.push(t);
    }
  }

  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.childNodes.indexOf(this);
    if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
    this.parentNode = null;
  }

  replaceWith(next: MockNode) {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    const idx = parent.childNodes.indexOf(this);
    if (idx >= 0) {
      next.remove();
      next.parentNode = parent;
      parent.childNodes.splice(idx, 1, next);
    }
    this.parentNode = null;
  }
}

class MockText extends MockNode {
  constructor(text: string) {
    super(3, "#text");
    this.nodeValue = text;
  }
}

class MockElement extends MockNode {
  attrs: Record<string, string> = {};

  constructor(tag: string, attrs: Record<string, string> = {}, children: MockNode[] = []) {
    super(1, tag.toUpperCase());
    this.attrs = { ...attrs };
    for (const child of children) {
      this.appendChild(child);
    }
  }

  get className(): string {
    return this.attrs.class || "";
  }

  set className(val: string) {
    this.attrs.class = val;
  }

  getAttribute(name: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  appendChild(child: MockNode) {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  matchesSingle(sel: string): boolean {
    const s = sel.trim();
    if (!s) return false;
    if (s.startsWith(".")) {
      return this.className.split(/\s+/).includes(s.slice(1));
    }
    if (s === '[data-preview-ui="true"]') {
      return this.attrs["data-preview-ui"] === "true";
    }
    if (s === 'span[class*="tok-"]') {
      return this.nodeName === "SPAN" && this.className.includes("tok-");
    }
    return this.nodeName === s.toUpperCase();
  }

  matches(selectorList: string): boolean {
    return selectorList.split(",").some((s) => this.matchesSingle(s));
  }

  querySelectorAll(selectorList: string): MockElement[] {
    const out: MockElement[] = [];
    const visit = (node: MockNode) => {
      for (const child of node.childNodes) {
        if (child instanceof MockElement) {
          if (child.matches(selectorList)) out.push(child);
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }

  querySelector(selectorList: string): MockElement | null {
    return this.querySelectorAll(selectorList)[0] ?? null;
  }

  get innerHTML(): string {
    const render = (node: MockNode): string => {
      if (node.nodeType === 3) return node.nodeValue ?? "";
      if (!(node instanceof MockElement)) return "";
      const tag = node.nodeName.toLowerCase();
      const attrStr = Object.entries(node.attrs)
        .map(([k, v]) => ` ${k}="${v}"`)
        .join("");
      if (tag === "br" || tag === "hr") return `<${tag}${attrStr}>`;
      return `<${tag}${attrStr}>${node.childNodes.map(render).join("")}</${tag}>`;
    };
    return this.childNodes.map(render).join("");
  }
}

describe("previewCopy", () => {
  it("serializes paragraphs, inline code, lists, tables, and pre blocks cleanly to plain text", () => {
    const root = elNode("div", [
      elNode("div", [
        elNode("p", [
          textNode("cursor: vazio na primeira página. Nas seguintes, o "),
          elNode("code", [textNode("next_cursor")]),
          textNode(" da resposta anterior."),
          elNode("br", []),
          textNode("Response:"),
        ]),
      ]),
      elNode("div", [
        elNode("pre", [
          elNode("code", [textNode('{\n  "items": [],\n\n  "next_cursor": "abc"\n}')]),
        ]),
      ]),
      elNode("ul", [
        elNode("li", [textNode("Primeiro")]),
        elNode("li", [textNode("Segundo")]),
      ]),
      elNode("table", [
        elNode("thead", [
          elNode("tr", [elNode("th", [textNode("Campo")]), elNode("th", [textNode("Tipo")])]),
        ]),
        elNode("tbody", [
          elNode("tr", [elNode("td", [textNode("cursor")]), elNode("td", [textNode("string")])]),
        ]),
      ]),
    ]);

    expect(serializeNodeToPlainText(root)).toBe(
      [
        "cursor: vazio na primeira página. Nas seguintes, o next_cursor da resposta anterior.",
        "Response:",
        "",
        '{',
        '  "items": [],',
        "",
        '  "next_cursor": "abc"',
        "}",
        "",
        "- Primeiro",
        "- Segundo",
        "",
        "Campo\tTipo",
        "cursor\tstring",
      ].join("\n")
    );
  });

  it("strips code language <select> options, Format/Copy buttons, and fold controls on copy", () => {
    const selectOptions = CODE_LANGUAGES.map(
      (lang) => new MockElement("option", { value: lang }, [new MockText(lang)])
    );
    const root = new MockElement("div", {}, [
      new MockElement("h2", { class: "preview-heading preview-h2" }, [
        new MockElement("button", { class: "cm-md-heading-fold", "data-preview-ui": "true" }, [
          new MockText("v"),
        ]),
        new MockElement("span", {}, [new MockText("Paginação")]),
      ]),
      new MockElement("div", {}, [
        new MockElement("p", { class: "preview-p" }, [
          new MockText("cursor: vazio na primeira página."),
          new MockElement("br"),
          new MockText("Response:"),
        ]),
      ]),
      new MockElement("div", {}, [
        new MockElement("div", { class: "preview-codeblock", "data-code-lang": "json" }, [
          new MockElement("div", { class: "cm-md-code-header", "data-preview-ui": "true" }, [
            new MockElement("select", { class: "cm-md-code-lang-select" }, selectOptions),
            new MockElement("div", { class: "cm-md-code-actions" }, [
              new MockElement("button", { class: "cm-md-code-copy" }, [new MockText("Formatar")]),
              new MockElement("button", { class: "cm-md-code-copy" }, [new MockText("Copiar")]),
            ]),
          ]),
          new MockElement("pre", {}, [
            new MockElement("code", { class: "language-json" }, [
              new MockElement("span", { class: "tok-operator" }, [new MockText("{")]),
              new MockText('\n  '),
              new MockElement("span", { class: "tok-prop" }, [new MockText('"next_cursor"')]),
              new MockElement("span", { class: "tok-operator" }, [new MockText(": ")]),
              new MockElement("span", { class: "tok-string" }, [new MockText('"abc"')]),
              new MockText("\n"),
              new MockElement("span", { class: "tok-operator" }, [new MockText("}")]),
            ]),
          ]),
        ]),
      ]),
    ]);

    expect(PREVIEW_UI_SELECTOR).toContain("select");
    const { html, text } = buildCleanPreviewClipboardData(root as unknown as HTMLElement);

    expect(html).not.toContain("textbashjson");
    expect(html).not.toContain("<select");
    expect(html).not.toContain("<option");
    expect(html).not.toContain("Formatar");
    expect(html).not.toContain("Copiar");
    expect(html).not.toContain("tok-");
    expect(html).toContain('<pre><code class="language-json">{\n  "next_cursor": "abc"\n}</code></pre>');

    expect(text).toBe(
      [
        "Paginação",
        "",
        "cursor: vazio na primeira página.",
        "Response:",
        "",
        "{",
        '  "next_cursor": "abc"',
        "}",
      ].join("\n")
    );
  });

  it("preserves exact indentation when copying a partial selection inside code", () => {
    const root = new MockElement("div", {}, [
      new MockText("  "),
      new MockElement("span", { class: "tok-prop" }, [new MockText('"next_cursor"')]),
      new MockElement("span", { class: "tok-operator" }, [new MockText(": ")]),
      new MockElement("span", { class: "tok-string" }, [new MockText('"abc"')]),
    ]);

    const { html, text } = buildCleanPreviewClipboardData(root as unknown as HTMLElement);
    expect(html).toBe('  "next_cursor": "abc"');
    expect(text).toBe('  "next_cursor": "abc"');
  });

  it("preserves Dataview query note link buttons and serializes task checkboxes", () => {
    const root = new MockElement("div", {}, [
      new MockElement("table", { class: "cm-md-table" }, [
        new MockElement("tbody", {}, [
          new MockElement("tr", {}, [
            new MockElement("td", {}, [
              new MockElement("button", { class: "cm-md-query-note-link" }, [
                new MockText("Architecture"),
              ]),
            ]),
            new MockElement("td", {}, [new MockText("active")]),
          ]),
        ]),
      ]),
    ]);

    const { text } = buildCleanPreviewClipboardData(root as unknown as HTMLElement);
    expect(text).toContain("Architecture\tactive");
    expect(PREVIEW_UI_SELECTOR.split(",").map((s) => s.trim())).not.toContain("button");

    const taskRoot = elNode("ul", [
      elNode("li", [
        {
          nodeType: 1,
          nodeName: "INPUT",
          textContent: "",
          childNodes: [],
          type: "checkbox",
          checked: true,
        } as PlainTextNodeLike,
        textNode("Done task"),
      ]),
      elNode("li", [
        {
          nodeType: 1,
          nodeName: "INPUT",
          textContent: "",
          childNodes: [],
          type: "checkbox",
          checked: false,
        } as PlainTextNodeLike,
        textNode("Open task"),
      ]),
    ]);
    expect(serializeNodeToPlainText(taskRoot)).toBe("- [x] Done task\n- [ ] Open task");
  });
});
