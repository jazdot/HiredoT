import { defineConfig } from "vite";
import path from "node:path";

export default defineConfig({
  publicDir: false,
  resolve: {
    alias: {
      "@hiredot/shared-dto": path.resolve(__dirname, "../../packages/shared-dto/index.ts"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: path.resolve(__dirname, "src/content.ts"),
      formats: ["iife"],
      name: "HiredoTContent",
      fileName: () => "content.js",
    },
  },
});
