import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

/**
 * Strip legacy .woff and .ttf fallback URLs from katex.min.css so only .woff2
 * fonts are emitted (macOS WKWebView & all modern engines natively support woff2).
 * Cuts ~40 redundant font files (~800 KB) from dist/assets.
 */
function stripLegacyKatexFonts(): Plugin {
  return {
    name: "strip-legacy-katex-fonts",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("katex.min.css") && !id.endsWith("katex.css")) return null;
      const stripped = code
        .replace(/,?\s*url\([^)]+\.woff\)\s*format\(["']woff["']\)/g, "")
        .replace(/,?\s*url\([^)]+\.ttf\)\s*format\(["']truetype["']\)/g, "");
      return { code: stripped, map: null };
    },
  };
}

const CORE_LEZER_PACKAGES = [
  "node_modules/@lezer/common/",
  "node_modules/@lezer/lr/",
  "node_modules/@lezer/highlight/",
  "node_modules/@lezer/markdown/",
];

export default defineConfig({
  plugins: [stripLegacyKatexFonts(), react()],
  clearScreen: false,
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            (id.includes("node_modules/@codemirror/") &&
              !id.includes("node_modules/@codemirror/legacy-modes/") &&
              (!id.includes("node_modules/@codemirror/lang-") ||
                id.includes("node_modules/@codemirror/lang-markdown"))) ||
            CORE_LEZER_PACKAGES.some((pkg) => id.includes(pkg))
          ) {
            return "codemirror";
          }
          if (id.includes("node_modules/katex/")) {
            return "katex";
          }
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/")) {
            return "react-vendor";
          }
          if (id.includes("node_modules/lucide-react")) {
            return "lucide";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
