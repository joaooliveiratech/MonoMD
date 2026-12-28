import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import { QuickCaptureWindow } from "./components/QuickCaptureWindow";
import "./styles.css";

const App = lazy(() => import("./App"));

const isQuickCapture =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("mode") === "quick-capture";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isQuickCapture ? (
      <QuickCaptureWindow />
    ) : (
      <Suspense fallback={null}>
        <App />
      </Suspense>
    )}
  </React.StrictMode>
);
