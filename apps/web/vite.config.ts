import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import path from "node:path";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      useCredentials: true,
      includeAssets: [
        "favicon.ico",
        "favicon-16.png",
        "favicon-32.png",
        "brand/mobile/ios/AppIcon-180.png",
        "brand/svg/hiredot-mark-color.svg",
        "brand/svg/hiredot-mark-dark.svg"
      ],
      manifest: {
        name: "HiredoT — Hired On Time",
        short_name: "HiredoT",
        description: "Editorial-precision job discovery, AI career intelligence, and application CRM.",
        theme_color: "#18181B",
        background_color: "#F4F1EA",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "/brand/mobile/android/ic_launcher_round_512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            src: "/brand/mobile/android/ic_launcher_foreground.png",
            sizes: "432x432",
            type: "image/png",
            purpose: "maskable"
          },
          {
            src: "/brand/png/hiredot-mark-512.png",
            sizes: "512x512",
            type: "image/png"
          },
          {
            src: "/brand/mobile/ios/AppIcon-180.png",
            sizes: "180x180",
            type: "image/png"
          }
        ],
        share_target: {
          action: "/share-capture",
          method: "GET",
          params: {
            title: "title",
            text: "text",
            url: "url"
          }
        }
      },
      workbox: {
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ["**/*.{js,css,html,ico,png,svg}"],
        runtimeCaching: [
          {
            urlPattern: /^\/api\/v1\/jobs/,
            handler: "NetworkFirst",
            options: {
              cacheName: "hiredot-jobs-cache",
              expiration: { maxEntries: 50, maxAgeSeconds: 3600 }
            }
          }
        ]
      }
    })
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@hiredot/shared-dto": path.resolve(__dirname, "../../packages/shared-dto/index.ts")
    }
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8000",
      "/health": "http://127.0.0.1:8000",
      "/mcp": "http://127.0.0.1:8000"
    }
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    globals: true
  }
});
