import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { I18nProvider } from "./i18n";
import { GuestProfileProvider } from "./profile";
import { registerServiceWorker } from "./pwa";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider>
      <GuestProfileProvider>
        <App />
      </GuestProfileProvider>
    </I18nProvider>
  </React.StrictMode>,
);

registerServiceWorker();
