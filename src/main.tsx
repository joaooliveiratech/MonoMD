import React from "react";
import ReactDOM from "react-dom/client";
import "katex/dist/katex.min.css";
import App from "./App";
import { QuickCaptureWindow } from "./components/QuickCaptureWindow";
import "./styles.css";

const isQuickCapture =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("mode") === "quick-capture";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isQuickCapture ? <QuickCaptureWindow /> : <App />}
  </React.StrictMode>
);
