import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#f6f7f3',
        surface: '#fcfcf9',
        ink: '#14201c',
        muted: '#65736d',
        line: '#e1e6e1',
        accent: '#d6a64b',
        brand: {
          DEFAULT: '#0d6859',
          soft: '#e7f2ee',
          dark: '#084b41',
        },
      },
      fontFamily: {
        sans: ['Avenir Next', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['Iowan Old Style', 'Baskerville', 'Georgia', 'serif'],
      },
      boxShadow: {
        panel: '0 1px 2px rgba(20,32,28,.03), 0 12px 35px rgba(20,32,28,.055)',
        lift: '0 2px 5px rgba(20,32,28,.04), 0 20px 45px rgba(20,32,28,.09)',
        button: '0 8px 18px rgba(13,104,89,.18)',
      },
    },
  },
  plugins: [],
};

export default config;
