import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./mobile.css";
import "./polish.css";
import "./tags.css";
import "./publications.css";
import "./processes.css";
import "./legal.css";
import "./modal-theme.css";
import "./welcome.css";
import "./theme.css";
import "./initial-agent.css";
import "./publication-cards-v2.css";
import "./api-hub.css";
import "./api-hub-dark.css";
import "./api-hub-premium.css";
import "./settings-premium.css";
import "./task-status-colors.css";
import "./message-task-done.css";
import "./tasks-v2.css";
import { ThemeProvider } from "./theme";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js"));
}
