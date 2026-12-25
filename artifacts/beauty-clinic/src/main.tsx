import { applyTheme } from "@/lib/theme";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import "react-multi-date-picker/styles/layouts/mobile.css";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import { installFeaturePreviewFetch } from "@/lib/feature-preview";

installFeaturePreviewFetch();

setAuthTokenGetter(() => localStorage.getItem("clinic_auth_token"));

applyTheme();
createRoot(document.getElementById("root")!).render(<App />);
