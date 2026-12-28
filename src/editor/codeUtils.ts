import { escapeHtml } from "../markdown/html";

export const CODE_LANGUAGES = [
  "text",
  "bash",
  "json",
  "yaml",
  "sql",
  "typescript",
  "javascript",
  "csharp",
  "java",
  "kotlin",
  "swift",
  "go",
  "rust",
  "python",
  "php",
  "ruby",
  "c",
  "cpp",
  "html",
  "css",
  "scss",
  "xml",
  "graphql",
  "dockerfile",
  "terraform",
  "hcl",
  "toml",
  "ini",
  "env",
  "http",
  "nginx",
  "powershell",
  "redis",
  "protobuf",
  "diff",
  "markdown",
  "mermaid",
] as const;

function normalizeLang(lang: string): string {
  const l = lang.trim().toLowerCase();
  if (l === "yml") return "yaml";
  if (l === "ts" || l === "tsx") return "typescript";
  if (l === "js" || l === "jsx") return "javascript";
  if (l === "cs" || l === "c#" || l === "dotnet") return "csharp";
  if (l === "rs") return "rust";
  if (l === "py") return "python";
  if (l === "rb") return "ruby";
  if (l === "kt" || l === "kts") return "kotlin";
  if (l === "c++" || l === "cc" || l === "cxx" || l === "hpp") return "cpp";
  if (l === "sh" || l === "shell" || l === "zsh") return "bash";
  if (l === "ps1" || l === "pwsh") return "powershell";
  if (l === "docker") return "dockerfile";
  if (l === "tf" || l === "tfvars") return "terraform";
  if (l === "gql") return "graphql";
  if (l === "proto") return "protobuf";
  if (l === "dotenv" || l === "properties") return "env";
  if (l === "md") return "markdown";
  return l || "text";
}

function tryFormatJson(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) return null;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    try {
      const relaxed = trimmed.replace(/,\s*([}\]])/g, "$1");
      return JSON.stringify(JSON.parse(relaxed), null, 2);
    } catch {
      return null;
    }
  }
}

function formatYaml(code: string): string {
  const lines = code.replace(/\t/g, "  ").split(/\r?\n/);
  const out: string[] = [];
  let blankRun = 0;

  for (const raw of lines) {
    const rightTrimmed = raw.replace(/\s+$/, "");
    if (!rightTrimmed.trim()) {
      blankRun++;
      if (blankRun <= 1 && out.length > 0) out.push("");
      continue;
    }
    blankRun = 0;
    const indentMatch = /^(\s*)(.*)$/.exec(rightTrimmed);
    const spaces = indentMatch ? indentMatch[1].length : 0;
    const body = indentMatch ? indentMatch[2] : rightTrimmed;
    const normSpaces = Math.round(spaces / 2) * 2;
    const normalizedBody = body.replace(/^([A-Za-z0-9_.-]+):(?!\/|\s|$)/, "$1: ");
    out.push(" ".repeat(normSpaces) + normalizedBody);
  }

  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

const SQL_KEYWORDS = [
  "SELECT", "FROM", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "OUTER JOIN",
  "FULL JOIN", "CROSS JOIN", "JOIN", "WHERE", "GROUP BY", "HAVING", "ORDER BY",
  "LIMIT", "OFFSET", "INSERT INTO", "VALUES", "UPDATE", "SET", "DELETE FROM",
  "UNION ALL", "UNION", "ON", "AND", "OR", "AS", "IN", "IS NULL", "IS NOT NULL",
  "ASC", "DESC", "DISTINCT",
];
const SQL_KEYWORD_PATTERNS = SQL_KEYWORDS.map((kw) => ({
  kw,
  re: new RegExp(`\\b${kw.replace(/ /g, "\\s+")}\\b`, "gi"),
}));
const SQL_BREAK_PATTERNS = [
  "FROM", "LEFT JOIN", "RIGHT JOIN", "INNER JOIN", "OUTER JOIN", "FULL JOIN",
  "CROSS JOIN", "JOIN", "WHERE", "GROUP BY", "HAVING", "ORDER BY", "LIMIT",
  "OFFSET", "VALUES", "SET", "UNION ALL", "UNION",
].map((clause) => new RegExp(`\\s+(${clause})\\b`, "g"));

function formatSqlSegment(segment: string): string {
  if (!segment.trim()) return "";
  const stringLiterals: string[] = [];
  let sql = segment.replace(/'(?:''|[^'])*'/g, (m) => {
    const idx = stringLiterals.length;
    stringLiterals.push(m);
    return `\u0000SQLSTR${idx}\u0000`;
  });
  sql = sql.trim().replace(/\s+/g, " ");
  for (const { kw, re } of SQL_KEYWORD_PATTERNS) {
    sql = sql.replace(re, kw);
  }
  for (const re of SQL_BREAK_PATTERNS) {
    sql = sql.replace(re, `\n$1`);
  }
  sql = sql.replace(/\s+(AND|OR)\b/g, "\n  $1");
  return sql.replace(/\u0000SQLSTR(\d+)\u0000/g, (_m, idx) => stringLiterals[Number(idx)] ?? "");
}

function formatSql(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return code;
  if (/(^|\n)\s*--/.test(trimmed)) {
    return trimmed
      .split(/\r?\n/)
      .map((line) => {
        const commentIdx = line.indexOf("--");
        const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
        const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : "";
        const formatted = formatSqlSegment(codePart);
        return commentPart
          ? formatted
            ? `${formatted} ${commentPart.trim()}`
            : commentPart.trim()
          : formatted;
      })
      .join("\n");
  }
  return formatSqlSegment(trimmed);
}

const BRACE_LANGUAGES = new Set([
  "javascript", "typescript", "csharp", "java", "kotlin", "swift",
  "rust", "go", "c", "cpp", "php", "css", "scss", "graphql",
  "terraform", "hcl", "nginx", "protobuf",
]);

function formatBraceLanguage(code: string): string {
  const lines = code.replace(/\t/g, "  ").split(/\r?\n/);
  const out: string[] = [];
  let depth = 0;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }

    const leadingClose = /^[}\]]/.test(trimmed);
    const currentDepth = Math.max(0, depth - (leadingClose ? 1 : 0));
    out.push("  ".repeat(currentDepth) + trimmed);

    let inStr: string | null = null;
    let escaped = false;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inStr) {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          escaped = true;
          continue;
        }
        if (ch === inStr) inStr = null;
        continue;
      }
      if (ch === "/" && trimmed[i + 1] === "/") break;
      if (ch === '"' || ch === "'" || ch === "`") {
        inStr = ch;
      } else if (ch === "{" || ch === "[") {
        depth++;
      } else if (ch === "}" || ch === "]") {
        depth = Math.max(0, depth - 1);
      }
    }
  }

  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

function formatXmlHtml(code: string): string {
  const compact = code
    .replace(/>\s+</g, ">\n<")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: string[] = [];
  let depth = 0;

  for (const line of compact) {
    const isClosing = /^<\//.test(line);
    const isSelfClosing = /\/>$/.test(line) || /^<!|^<\?/.test(line);
    const hasInlineClose = /^<([a-zA-Z0-9:-]+)[^>]*>.*<\/\1>$/.test(line);

    if (isClosing) depth = Math.max(0, depth - 1);
    out.push("  ".repeat(depth) + line);
    if (!isClosing && !isSelfClosing && !hasInlineClose && /^<[a-zA-Z]/.test(line)) {
      depth++;
    }
  }
  return out.join("\n");
}

export function formatCodeBlock(code: string, lang: string): string {
  const norm = normalizeLang(lang);
  if (norm === "json") {
    return tryFormatJson(code) ?? formatBraceLanguage(code);
  }
  if (norm === "yaml") {
    return formatYaml(code);
  }
  if (norm === "sql") {
    return formatSql(code);
  }
  if (norm === "html" || norm === "xml") {
    return formatXmlHtml(code);
  }
  if (BRACE_LANGUAGES.has(norm)) {
    return formatBraceLanguage(code);
  }
  const asJson = tryFormatJson(code);
  if (asJson) return asJson;

  return code
    .replace(/\t/g, "  ")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .trimEnd();
}

const KEYWORD_SETS: Record<string, Set<string>> = {
  javascript: new Set([
    "const", "let", "var", "function", "return", "if", "else", "for", "while",
    "switch", "case", "break", "continue", "import", "export", "from", "default",
    "async", "await", "try", "catch", "finally", "throw", "new", "class",
    "extends", "true", "false", "null", "undefined", "typeof",
  ]),
  typescript: new Set([
    "const", "let", "var", "function", "return", "if", "else", "for", "while",
    "switch", "case", "break", "continue", "import", "export", "from", "default",
    "async", "await", "try", "catch", "finally", "throw", "new", "class",
    "extends", "implements", "interface", "type", "enum", "readonly", "public",
    "private", "protected", "true", "false", "null", "undefined", "as", "keyof",
  ]),
  csharp: new Set([
    "using", "namespace", "public", "private", "protected", "internal", "static",
    "readonly", "class", "struct", "record", "interface", "enum", "void", "var",
    "async", "await", "return", "if", "else", "for", "foreach", "while", "switch",
    "case", "break", "new", "try", "catch", "finally", "throw", "true", "false", "null",
    "string", "int", "bool", "decimal", "double", "long", "Task",
  ]),
  java: new Set([
    "package", "import", "public", "private", "protected", "static", "final",
    "class", "interface", "enum", "record", "extends", "implements", "void",
    "return", "if", "else", "for", "while", "switch", "case", "break", "new",
    "try", "catch", "finally", "throw", "throws", "true", "false", "null", "var",
  ]),
  kotlin: new Set([
    "package", "import", "fun", "val", "var", "class", "data", "object", "interface",
    "enum", "sealed", "suspend", "return", "if", "else", "when", "for", "while",
    "try", "catch", "finally", "throw", "true", "false", "null", "override", "private",
  ]),
  swift: new Set([
    "import", "func", "let", "var", "struct", "class", "enum", "protocol", "extension",
    "actor", "async", "await", "throws", "try", "catch", "return", "if", "else", "guard",
    "switch", "case", "for", "in", "while", "public", "private", "internal", "static",
    "true", "false", "nil", "self", "Self",
  ]),
  rust: new Set([
    "fn", "let", "mut", "pub", "struct", "enum", "impl", "trait", "use", "mod",
    "match", "if", "else", "for", "while", "loop", "return", "async", "await",
    "where", "type", "const", "static", "true", "false", "Some", "None", "Ok", "Err",
  ]),
  go: new Set([
    "package", "import", "func", "var", "const", "type", "struct", "interface",
    "return", "if", "else", "for", "range", "switch", "case", "defer", "go",
    "select", "chan", "map", "true", "false", "nil", "error", "string", "int", "bool",
  ]),
  python: new Set([
    "def", "class", "import", "from", "as", "return", "if", "elif", "else",
    "for", "while", "in", "not", "and", "or", "try", "except", "finally", "with",
    "async", "await", "lambda", "pass", "break", "continue", "True", "False", "None",
  ]),
  php: new Set([
    "function", "class", "interface", "trait", "namespace", "use", "public", "private",
    "protected", "static", "return", "if", "else", "elseif", "foreach", "for", "while",
    "switch", "case", "new", "try", "catch", "throw", "echo", "true", "false", "null",
  ]),
  ruby: new Set([
    "def", "end", "class", "module", "include", "require", "return", "if", "elsif",
    "else", "unless", "case", "when", "do", "while", "until", "begin", "rescue",
    "ensure", "true", "false", "nil", "self",
  ]),
  c: new Set([
    "include", "define", "struct", "enum", "typedef", "union", "const", "static",
    "extern", "void", "int", "char", "float", "double", "long", "unsigned", "return",
    "if", "else", "for", "while", "switch", "case", "break", "sizeof", "NULL",
  ]),
  cpp: new Set([
    "include", "define", "namespace", "using", "class", "struct", "enum", "template",
    "typename", "public", "private", "protected", "const", "constexpr", "static",
    "virtual", "override", "auto", "void", "int", "bool", "return", "if", "else",
    "for", "while", "switch", "case", "new", "delete", "true", "false", "nullptr",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "ON",
    "GROUP", "BY", "HAVING", "ORDER", "ASC", "DESC", "LIMIT", "OFFSET", "INSERT",
    "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE", "ALTER", "TABLE", "INDEX",
    "AND", "OR", "NOT", "IN", "IS", "NULL", "AS", "DISTINCT", "COUNT", "SUM", "AVG",
    "UNION", "ALL", "CASE", "WHEN", "THEN", "ELSE", "END", "TRUE", "FALSE",
  ]),
  bash: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
    "case", "esac", "function", "export", "local", "return", "exit", "echo", "cd",
    "curl", "docker", "kubectl", "git", "npm", "cargo", "redis-cli",
  ]),
  powershell: new Set([
    "function", "param", "if", "else", "elseif", "foreach", "for", "while", "switch",
    "return", "try", "catch", "finally", "throw", "true", "false", "null",
  ]),
  dockerfile: new Set([
    "FROM", "RUN", "CMD", "LABEL", "EXPOSE", "ENV", "ADD", "COPY", "ENTRYPOINT",
    "VOLUME", "USER", "WORKDIR", "ARG", "ONBUILD", "HEALTHCHECK", "SHELL", "AS",
  ]),
  terraform: new Set([
    "resource", "data", "variable", "output", "locals", "module", "provider",
    "terraform", "required_providers", "backend", "true", "false", "null", "for", "in",
  ]),
  hcl: new Set([
    "resource", "data", "variable", "output", "locals", "module", "provider",
    "true", "false", "null", "for", "in",
  ]),
  graphql: new Set([
    "query", "mutation", "subscription", "fragment", "on", "type", "input", "enum",
    "interface", "union", "scalar", "schema", "directive", "extend", "implements",
  ]),
  protobuf: new Set([
    "syntax", "package", "import", "option", "message", "enum", "service", "rpc",
    "returns", "repeated", "optional", "oneof", "map", "string", "int32", "int64", "bool",
  ]),
  redis: new Set([
    "GET", "SET", "DEL", "HSET", "HGET", "HGETALL", "HDEL", "LPUSH", "RPUSH",
    "LPOP", "RPOP", "LRANGE", "SADD", "SMEMBERS", "ZADD", "ZRANGE", "EXPIRE",
    "TTL", "KEYS", "SCAN", "FLUSHDB", "PING", "AUTH", "SELECT", "PUBLISH", "SUBSCRIBE",
  ]),
  nginx: new Set([
    "http", "server", "location", "upstream", "listen", "server_name", "proxy_pass",
    "proxy_set_header", "root", "index", "try_files", "return", "rewrite", "include",
    "ssl_certificate", "ssl_certificate_key", "worker_processes", "events",
  ]),
};

function highlightYamlLine(line: string): string {
  const commentMatch = /^(\s*)(#.*)$/.exec(line);
  if (commentMatch) {
    return `${escapeHtml(commentMatch[1])}<span class="tok-comment">${escapeHtml(commentMatch[2])}</span>`;
  }

  const kvMatch = /^(\s*)(-\s+)?([A-Za-z0-9_.-]+)(:)(\s*)(.*)$/.exec(line);
  if (kvMatch) {
    const [, indent, dash, key, colon, space, val] = kvMatch;
    const dashHtml = dash ? `<span class="tok-operator">${escapeHtml(dash)}</span>` : "";
    const keyHtml = `<span class="tok-prop">${escapeHtml(key)}</span>`;
    const colonHtml = `<span class="tok-operator">${colon}</span>`;
    const valHtml = val ? highlightValueToken(val) : "";
    return `${escapeHtml(indent)}${dashHtml}${keyHtml}${colonHtml}${escapeHtml(space)}${valHtml}`;
  }

  const listMatch = /^(\s*)(-\s+)(.*)$/.exec(line);
  if (listMatch) {
    const [, indent, dash, val] = listMatch;
    return `${escapeHtml(indent)}<span class="tok-operator">${escapeHtml(dash)}</span>${highlightValueToken(val)}`;
  }

  return highlightGenericLine(line, "yaml");
}

function highlightEnvIniTomlLine(line: string): string {
  const trimmed = line.trim();
  if (trimmed.startsWith("#") || trimmed.startsWith(";")) {
    return `<span class="tok-comment">${escapeHtml(line)}</span>`;
  }
  if (/^\[.*\]$/.test(trimmed)) {
    return `<span class="tok-keyword">${escapeHtml(line)}</span>`;
  }
  const eq = /^(\s*)([A-Za-z0-9_.-]+)(\s*=\s*)(.*)$/.exec(line);
  if (eq) {
    return `${escapeHtml(eq[1])}<span class="tok-prop">${escapeHtml(eq[2])}</span><span class="tok-operator">${escapeHtml(eq[3])}</span>${highlightValueToken(eq[4])}`;
  }
  return escapeHtml(line);
}

function highlightHttpLine(line: string): string {
  const req = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)(\s+)(\S+)(.*)$/.exec(line);
  if (req) {
    return `<span class="tok-keyword">${req[1]}</span>${escapeHtml(req[2])}<span class="tok-string">${escapeHtml(req[3])}</span><span class="tok-comment">${escapeHtml(req[4])}</span>`;
  }
  const hdr = /^([A-Za-z0-9-]+)(:)(\s*)(.*)$/.exec(line);
  if (hdr) {
    return `<span class="tok-prop">${escapeHtml(hdr[1])}</span><span class="tok-operator">${hdr[2]}</span>${escapeHtml(hdr[3])}<span class="tok-string">${escapeHtml(hdr[4])}</span>`;
  }
  return highlightGenericLine(line, "json");
}

function highlightDiffLine(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---")) {
    return `<span class="tok-prop">${escapeHtml(line)}</span>`;
  }
  if (line.startsWith("@@")) {
    return `<span class="tok-keyword">${escapeHtml(line)}</span>`;
  }
  if (line.startsWith("+")) {
    return `<span class="tok-string">${escapeHtml(line)}</span>`;
  }
  if (line.startsWith("-")) {
    return `<span class="tok-diff-del">${escapeHtml(line)}</span>`;
  }
  return escapeHtml(line);
}

function highlightValueToken(val: string): string {
  const trimmed = val.trim();
  if (/^(true|false|null|~)$/i.test(trimmed)) {
    return `<span class="tok-number">${escapeHtml(val)}</span>`;
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return `<span class="tok-number">${escapeHtml(val)}</span>`;
  }
  return `<span class="tok-string">${escapeHtml(val)}</span>`;
}

const HASH_COMMENT_LANGS = new Set([
  "python", "bash", "yaml", "ruby", "dockerfile", "terraform",
  "hcl", "nginx", "powershell", "graphql", "text",
]);
const NO_SLASH_COMMENT_LANGS = new Set([
  "sql", "python", "bash", "ruby", "dockerfile", "nginx",
]);
const TOKEN_RE_CACHE = new Map<string, RegExp>();

function getTokenRegexForLang(normLang: string): RegExp {
  let cached = TOKEN_RE_CACHE.get(normLang);
  if (cached) {
    cached.lastIndex = 0;
    return cached;
  }
  const commentParts: string[] = [];
  if (!NO_SLASH_COMMENT_LANGS.has(normLang)) commentParts.push("\\/\\/.*$");
  if (HASH_COMMENT_LANGS.has(normLang)) commentParts.push("#.*$");
  if (normLang === "sql") commentParts.push("--.*$");
  const commentGroup = commentParts.length > 0 ? `(${commentParts.join("|")})` : "($^)";
  cached = new RegExp(
    `${commentGroup}|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d+(?:\\.\\d+)?\\b)|(\\b[A-Za-z_][A-Za-z0-9_-]*\\b)|([{}[\\]():;,=<>!+\\-*/|&]+)`,
    "g"
  );
  TOKEN_RE_CACHE.set(normLang, cached);
  return cached;
}

function highlightGenericLine(line: string, normLang: string): string {
  const kwSet = KEYWORD_SETS[normLang];
  const upperMatch = normLang === "sql" || normLang === "dockerfile" || normLang === "redis";
  const tokenRe = getTokenRegexForLang(normLang);

  let out = "";
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(line)) !== null) {
    if (m.index > lastIdx) {
      out += escapeHtml(line.slice(lastIdx, m.index));
    }
    const [full, comment, str, num, word, op] = m;
    if (comment) {
      out += `<span class="tok-comment">${escapeHtml(comment)}</span>`;
    } else if (str) {
      const after = line.slice(m.index + full.length);
      if (/^\s*:/.test(after) && (normLang === "json" || normLang === "text")) {
        out += `<span class="tok-prop">${escapeHtml(str)}</span>`;
      } else {
        out += `<span class="tok-string">${escapeHtml(str)}</span>`;
      }
    } else if (num) {
      out += `<span class="tok-number">${escapeHtml(num)}</span>`;
    } else if (word) {
      const check = upperMatch ? word.toUpperCase() : word;
      if (kwSet?.has(check) || (normLang === "json" && /^(true|false|null)$/.test(word))) {
        out += `<span class="tok-keyword">${escapeHtml(word)}</span>`;
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && !upperMatch) {
        out += `<span class="tok-type">${escapeHtml(word)}</span>`;
      } else {
        out += escapeHtml(word);
      }
    } else if (op) {
      out += `<span class="tok-operator">${escapeHtml(op)}</span>`;
    } else {
      out += escapeHtml(full);
    }
    lastIdx = m.index + full.length;
  }

  if (lastIdx < line.length) {
    out += escapeHtml(line.slice(lastIdx));
  }
  return out;
}

export function highlightCodeToHtml(code: string, lang: string): string {
  const norm = normalizeLang(lang);
  const lines = code.split(/\r?\n/);

  if (norm === "yaml") {
    return lines.map(highlightYamlLine).join("\n");
  }
  if (norm === "env" || norm === "ini" || norm === "toml") {
    return lines.map(highlightEnvIniTomlLine).join("\n");
  }
  if (norm === "http") {
    return lines.map(highlightHttpLine).join("\n");
  }
  if (norm === "diff") {
    return lines.map(highlightDiffLine).join("\n");
  }
  if (norm === "html" || norm === "xml") {
    return lines
      .map((line) =>
        escapeHtml(line).replace(
          /(&lt;\/?)([A-Za-z0-9:-]+)([\s\S]*?)(\/?&gt;)/g,
          (_m, open, tag, attrs, close) =>
            `<span class="tok-operator">${open}</span><span class="tok-type">${tag}</span>` +
            attrs.replace(
              /([A-Za-z0-9:-]+)(=)(&quot;[^&]*&quot;)/g,
              `<span class="tok-prop">$1</span><span class="tok-operator">$2</span><span class="tok-string">$3</span>`
            ) +
            `<span class="tok-operator">${close}</span>`
        )
      )
      .join("\n");
  }

  return lines.map((line) => highlightGenericLine(line, norm)).join("\n");
}
