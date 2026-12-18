import React from "react";
import ReactDOM from "react-dom/client";
import "./drummer-shared/styles/variables.css";
import "./workbench/styles/ui.css";
import "./workbench/styles/workbench.css";
import { App } from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
