import type { Config } from "tailwindcss";
import colors from "tailwindcss/colors";

const brandIndigo = {
  50: "#edf7f6",
  100: "#d9eeec",
  200: "#b4ddda",
  300: "#83c4c0",
  400: "#4ba29f",
  500: "#167d7e",
  600: "#005b63",
  700: "#00464e",
  800: "#07373d",
  900: "#092d32",
  950: "#061f23",
  DEFAULT: "#005b63",
};

export default {
  content: ["./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Inter", "Arial", "sans-serif"] },
      colors: {
        navy: "#111b2d",
        brand: {
          red: "#c62036",
          teal: "#00535b",
          deep: "#003a40",
          pale: "#edf7f6",
          ink: "#153238",
        },
        indigo: { ...colors.indigo, ...brandIndigo },
      },
    },
  },
  plugins: [],
} satisfies Config;
