import type { Config } from 'tailwindcss';
import colors from 'tailwindcss/colors';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // MatchUp brand: red
        brand: {
          50: colors.red[50],
          100: colors.red[100],
          200: colors.red[200],
          300: colors.red[300],
          400: colors.red[400],
          500: colors.red[500],
          600: colors.red[600], // primary
          700: colors.red[700],
          800: colors.red[800],
          900: colors.red[900],
        },
      },
    },
  },
  plugins: [],
};

export default config;
