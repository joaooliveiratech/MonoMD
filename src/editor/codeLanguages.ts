import {
  LanguageDescription,
  LanguageSupport,
  StreamLanguage,
  type StreamParser,
} from "@codemirror/language";

function legacy(parser: StreamParser<unknown>): LanguageSupport {
  return new LanguageSupport(StreamLanguage.define(parser));
}

/**
 * Curated lazy CodeMirror language descriptors for common Markdown code fences.
 * Replaces `@codemirror/language-data` (145 modes incl. COBOL/Brainfuck/Forth),
 * cutting ~85 unused dist chunks while preserving offline syntax highlighting.
 */
export const CURATED_CODE_LANGUAGES: LanguageDescription[] = [
  LanguageDescription.of({
    name: "JavaScript",
    alias: ["js", "mjs", "cjs", "node"],
    load: () => import("@codemirror/lang-javascript").then((m) => m.javascript()),
  }),
  LanguageDescription.of({
    name: "JSX",
    alias: ["jsx"],
    load: () => import("@codemirror/lang-javascript").then((m) => m.javascript({ jsx: true })),
  }),
  LanguageDescription.of({
    name: "TypeScript",
    alias: ["ts", "mts", "cts"],
    load: () =>
      import("@codemirror/lang-javascript").then((m) => m.javascript({ typescript: true })),
  }),
  LanguageDescription.of({
    name: "TSX",
    alias: ["tsx"],
    load: () =>
      import("@codemirror/lang-javascript").then((m) =>
        m.javascript({ jsx: true, typescript: true })
      ),
  }),
  LanguageDescription.of({
    name: "JSON",
    alias: ["json", "jsonc"],
    load: () => import("@codemirror/lang-json").then((m) => m.json()),
  }),
  LanguageDescription.of({
    name: "HTML",
    alias: ["html", "htm"],
    load: () => import("@codemirror/lang-html").then((m) => m.html()),
  }),
  LanguageDescription.of({
    name: "CSS",
    alias: ["css"],
    load: () => import("@codemirror/lang-css").then((m) => m.css()),
  }),
  LanguageDescription.of({
    name: "SCSS",
    alias: ["scss", "sass"],
    load: () => import("@codemirror/lang-sass").then((m) => m.sass()),
  }),
  LanguageDescription.of({
    name: "Python",
    alias: ["py", "python", "py3"],
    load: () => import("@codemirror/lang-python").then((m) => m.python()),
  }),
  LanguageDescription.of({
    name: "Rust",
    alias: ["rs", "rust"],
    load: () => import("@codemirror/lang-rust").then((m) => m.rust()),
  }),
  LanguageDescription.of({
    name: "Go",
    alias: ["go", "golang"],
    load: () => import("@codemirror/lang-go").then((m) => m.go()),
  }),
  LanguageDescription.of({
    name: "Java",
    alias: ["java"],
    load: () => import("@codemirror/lang-java").then((m) => m.java()),
  }),
  LanguageDescription.of({
    name: "C++",
    alias: ["c", "h", "cpp", "c++", "cc", "cxx", "hpp"],
    load: () => import("@codemirror/lang-cpp").then((m) => m.cpp()),
  }),
  LanguageDescription.of({
    name: "SQL",
    alias: ["sql", "postgres", "postgresql", "mysql", "sqlite"],
    load: () => import("@codemirror/lang-sql").then((m) => m.sql()),
  }),
  LanguageDescription.of({
    name: "XML",
    alias: ["xml", "svg"],
    load: () => import("@codemirror/lang-xml").then((m) => m.xml()),
  }),
  LanguageDescription.of({
    name: "YAML",
    alias: ["yaml", "yml"],
    load: () => import("@codemirror/lang-yaml").then((m) => m.yaml()),
  }),
  LanguageDescription.of({
    name: "PHP",
    alias: ["php"],
    load: () => import("@codemirror/lang-php").then((m) => m.php()),
  }),
  LanguageDescription.of({
    name: "Shell",
    alias: ["sh", "bash", "zsh", "shell", "console"],
    load: () =>
      import("@codemirror/legacy-modes/mode/shell").then((m) => legacy(m.shell)),
  }),
  LanguageDescription.of({
    name: "Dockerfile",
    alias: ["dockerfile", "docker"],
    load: () =>
      import("@codemirror/legacy-modes/mode/dockerfile").then((m) => legacy(m.dockerFile)),
  }),
  LanguageDescription.of({
    name: "TOML",
    alias: ["toml"],
    load: () =>
      import("@codemirror/legacy-modes/mode/toml").then((m) => legacy(m.toml)),
  }),
  LanguageDescription.of({
    name: "Diff",
    alias: ["diff", "patch"],
    load: () =>
      import("@codemirror/legacy-modes/mode/diff").then((m) => legacy(m.diff)),
  }),
  LanguageDescription.of({
    name: "Ruby",
    alias: ["rb", "ruby"],
    load: () =>
      import("@codemirror/legacy-modes/mode/ruby").then((m) => legacy(m.ruby)),
  }),
  LanguageDescription.of({
    name: "Swift",
    alias: ["swift"],
    load: () =>
      import("@codemirror/legacy-modes/mode/swift").then((m) => legacy(m.swift)),
  }),
  LanguageDescription.of({
    name: "C#",
    alias: ["cs", "csharp", "c#", "kotlin", "kt"],
    load: () =>
      import("@codemirror/legacy-modes/mode/clike").then((m) => legacy(m.csharp)),
  }),
  LanguageDescription.of({
    name: "Properties",
    alias: ["ini", "env", "dotenv", "properties"],
    load: () =>
      import("@codemirror/legacy-modes/mode/properties").then((m) => legacy(m.properties)),
  }),
  LanguageDescription.of({
    name: "Nginx",
    alias: ["nginx"],
    load: () =>
      import("@codemirror/legacy-modes/mode/nginx").then((m) => legacy(m.nginx)),
  }),
  LanguageDescription.of({
    name: "PowerShell",
    alias: ["powershell", "ps1", "pwsh"],
    load: () =>
      import("@codemirror/legacy-modes/mode/powershell").then((m) => legacy(m.powerShell)),
  }),
  LanguageDescription.of({
    name: "HTTP",
    alias: ["http"],
    load: () =>
      import("@codemirror/legacy-modes/mode/http").then((m) => legacy(m.http)),
  }),
];
