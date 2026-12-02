import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

// Dev: the services run on their own ports; the app reaches them through
// same-origin /api/* paths (in production the gateway serves the same paths).
const svc = (port: number, name: string) => ({
  target: `http://localhost:${port}`,
  changeOrigin: true,
  rewrite: (p: string) => p.replace(new RegExp(`^/api/${name}(?=/|$)`), ""),
});

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      "^/api/relay(/|$)": svc(8787, "relay"),
      "^/api/oracle(/|$)": svc(8788, "oracle"),
      "^/api/relayer(/|$)": svc(8789, "relayer"),
      "^/api/bidder(/|$)": svc(8790, "bidder"),
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, "index.html"), spike: resolve(import.meta.dirname, "spike.html") },
    },
  },
});
