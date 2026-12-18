import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  timeout: 60000,
  workers: 1,
  expect: { timeout: 10000 },
  use: {
    baseURL: "http://127.0.0.1:8088",
    headless: true,
    screenshot: "only-on-failure",
  },
  reporter: [["list"]],
});
