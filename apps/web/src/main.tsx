import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { retryRead } from "./api/client";
import i18n from "./i18n";
import "./index.css";
import { Toaster } from "@/components/ui/sonner";
import { createAppRouter } from "./router";
import { ThemeProvider } from "./theme/theme-provider";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: retryRead } } });
const router = createAppRouter(queryClient);

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");
createRoot(root).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
        <Toaster />
      </ThemeProvider>
    </I18nextProvider>
  </StrictMode>,
);
