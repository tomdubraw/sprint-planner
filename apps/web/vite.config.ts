import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // Un autre port changerait l'origine : la connexion serait refusée (APP_URL).
    strictPort: true,
    // Suit API_URL du .env racine, comme l'API : changer de port ne se règle qu'à un endroit.
    proxy: {
      "/api": {
        target:
          loadEnv(mode, fileURLToPath(new URL("../..", import.meta.url)), "").API_URL ??
          "http://localhost:3000",
        ws: true,
      },
    },
  },
  test: {
    name: "web",
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    testTimeout: 20_000,
  },
}));
