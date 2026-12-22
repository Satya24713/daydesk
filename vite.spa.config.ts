import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  root: path.resolve(__dirname, "spa"),
  publicDir: path.resolve(__dirname, "public"),
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./"),
    },
  },
  base: "./",
  build: {
    outDir: path.resolve(__dirname, "android/app/src/main/assets/www"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (id.includes("/recharts/") || id.includes("\\recharts\\")) {
            return "vendor-recharts";
          }
          if (id.includes("/lucide-react/") || id.includes("\\lucide-react\\")) {
            return "vendor-icons";
          }
          if (
            id.includes("/react/") ||
            id.includes("\\react\\") ||
            id.includes("/react-dom/") ||
            id.includes("\\react-dom\\") ||
            id.includes("/scheduler/") ||
            id.includes("\\scheduler\\")
          ) {
            return "vendor-react";
          }
          if (id.includes("/zod/") || id.includes("\\zod\\")) {
            return "vendor-zod";
          }
        },
      },
    },
  },
});
