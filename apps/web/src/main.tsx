import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";

import "@/i18n";
import "@/styles/index.css";
import { startOffline } from "@/offline/offline";
import { registerServiceWorker } from "@/register-service-worker";
import { createAppRouter } from "@/router";
import { ThemeProvider } from "@/theme/theme-provider";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("index.html has no #root element");
}

registerServiceWorker();

const queryClient = new QueryClient();
// Before the first page: without a connection it is drawn from what this device keeps (H2).
startOffline(queryClient);
const router = createAppRouter();

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
