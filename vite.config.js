import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { deckSyncDevRelayPlugin } from "./scripts/devRelayPlugin.js";

export default defineConfig({
  plugins: [react(), tailwindcss(), deckSyncDevRelayPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom"],
          "firebase-vendor": ["firebase/app", "firebase/database"],
          "pdf-vendor": ["pdfjs-dist"],
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
  },
});
