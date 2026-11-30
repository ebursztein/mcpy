import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** In development the pages come from Vite and everything else from the local Worker (npm run dev). */
const WORKER = "http://localhost:8787";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src/untitled", import.meta.url)) } },
  server: { port: 5173, proxy: { "/api": WORKER, "/v1": WORKER, "/mcp": WORKER, "/.well-known": WORKER } },
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 1200 },
});
