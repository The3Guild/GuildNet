/** @type {import('tailwindcss').Config} */

// All values reference CSS custom properties defined in globals.css.
// Never hard-code hex values here — use the token names.

module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],

  theme: {
    extend: {

      // ── Colour tokens ────────────────────────────────────────────────────
      colors: {

        // Surface scale
        canvas:  "var(--bg-canvas)",
        surface: "var(--bg-surface)",
        elevated:"var(--bg-elevated)",
        hover:   "var(--bg-hover)",
        active:  "var(--bg-active)",
        code:    "var(--bg-code)",

        // Typography hierarchy
        ink: {
          primary:   "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted:     "var(--text-muted)",
        },

        // Accent — indigo-blue (logo gradient midpoint)
        accent: {
          DEFAULT: "var(--accent)",
          hover:   "var(--accent-hover)",
          pressed: "var(--accent-pressed)",
          ink:     "var(--accent-ink)",
          text:    "var(--accent-text)",
          subtle:  "var(--accent-subtle)",
          border:  "var(--accent-border)",
        },

        // Logo colour stops — available as bg-logo-cyan, text-logo-blue, etc.
        "logo-cyan":    "var(--logo-cyan)",
        "logo-blue":    "var(--logo-blue)",
        "logo-purple":  "var(--logo-purple)",
        "logo-magenta": "var(--logo-magenta)",

        // Border tokens
        line: {
          DEFAULT: "var(--border-hairline)",
          strong:  "var(--border-strong)",
          focus:   "var(--border-focus)",
        },

        // Semantic status
        status: {
          ok:   "var(--status-ok)",
          warn: "var(--status-warn)",
          err:  "var(--status-err)",
        },
      },

      // ── Typography ───────────────────────────────────────────────────────
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "-apple-system", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },

      // ── Border radius scale ──────────────────────────────────────────────
      borderRadius: {
        badge:   "var(--radius-badge)",
        control: "var(--radius-control)",
        panel:   "var(--radius-panel)",
        modal:   "var(--radius-modal)",
      },

      // ── Motion ───────────────────────────────────────────────────────────
      transitionTimingFunction: {
        "gn-out":    "cubic-bezier(0.23, 1, 0.32, 1)",
        "gn-spring": "cubic-bezier(0.16, 1, 0.3, 1)",
        "gn-in":     "cubic-bezier(0.4, 0, 1, 1)",
      },

      transitionDuration: {
        fast: "var(--duration-fast)",   // 80ms
        base: "var(--duration-base)",   // 120ms
        slow: "var(--duration-slow)",   // 280ms
      },

      // ── Gradients ────────────────────────────────────────────────────────
      backgroundImage: {
        // Full logo gradient — use with bg-gradient-logo
        "gradient-logo":         "var(--gradient-logo)",
        "gradient-logo-hover":   "var(--gradient-logo-hover)",
        "gradient-logo-pressed": "var(--gradient-logo-pressed)",
      },

      // ── Shadows ──────────────────────────────────────────────────────────
      boxShadow: {
        "gn-sm":      "var(--shadow-sm)",
        "gn-md":      "var(--shadow-md)",
        "gn-overlay": "var(--shadow-overlay)",
        "gn-glow":    "var(--shadow-glow)",
      },
    },
  },

  plugins: [],
};
