/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'] },
      colors: {
        brand: { navy: '#0F172A', emerald: '#10B981', emeraldDark: '#059669' },
        surface: '#F8FAFC',
      },
      boxShadow: { soft: '0 4px 12px rgba(15,23,42,0.06)' }
    },
  },
  plugins: [],
}
