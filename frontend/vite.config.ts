import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (id.includes("/framer-motion/") || id.includes("/motion-"))
              return "motion";
            if (/\/(react|react-dom|scheduler)\//.test(id)) return "react";
          }
        },
      },
    },
  },
  server: { proxy: { "/api": { target: "http://127.0.0.1:8775", ws: true } } },
});
