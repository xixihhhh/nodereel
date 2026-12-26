import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles/studio.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

// Register offline-first PWA Service Worker (works on GitHub Pages HTTPS & localhost)
if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  const isSecure =
    window.location.protocol === "https:" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";
  if (isSecure) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {
        // Ignore registration failure in restricted environments
      });
    });
  }
}
