/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: "var(--bg-canvas)",
        surface: "var(--bg-surface)",
        elevated: "var(--bg-elevated)",
        hover: "var(--bg-hover)",
        code: "var(--bg-code)",
        ink: {
          primary: "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted: "var(--text-muted)",
        },
        accent: {
          DEFAULT: "var(--accent)",
          hover: "var(--accent-hover)",
          pressed: "var(--accent-pressed)",
          ink: "var(--accent-ink)",
          text: "var(--accent-text)",
          subtle: "var(--accent-subtle)",
          border: "var(--accent-border)",
        },
        line: {
          DEFAULT: "var(--border-hairline)",
          strong: "var(--border-strong)",
        },
        status: {
          ok: "var(--status-ok)",
          warn: "var(--status-warn)",
          err: "var(--status-err)",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "-apple-system", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      borderRadius: {
        badge: "4px",
        control: "6px",
        panel: "10px",
        modal: "12px",
      },
      transitionTimingFunction: {
        "gn-out": "cubic-bezier(0.23, 1, 0.32, 1)",
        "gn-in": "cubic-bezier(0.4, 0, 1, 1)",
      },
    },
  },
  plugins: [],
};
