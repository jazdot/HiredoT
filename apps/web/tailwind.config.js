/** @type {import("tailwindcss").Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "var(--bg-canvas)",
        surface: "var(--bg-surface)",
        subtle: "var(--bg-subtle)",
        borderSubtle: "var(--border-subtle)",
        borderStrong: "var(--border-strong)",
        inkPrimary: "var(--ink-primary)",
        inkSecondary: "var(--ink-secondary)",
        inkMuted: "var(--ink-muted)",
        gold: "var(--accent-gold)",
        goldSoft: "var(--accent-gold-soft)",
        statusLive: "var(--status-live)",
        statusWarn: "var(--status-warn)",
        statusDanger: "var(--status-danger)"
      },
      fontFamily: {
        display: ["Plus Jakarta Sans", "Inter", "system-ui", "sans-serif"],
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"]
      }
    }
  },
  plugins: []
};
