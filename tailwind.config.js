/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        nexus: {
          navy: "#001220",
          deep: "#021d33",
          ocean: "#0077b6",
          sky: "#00b4d8",
          mist: "#e0f2fe",
        },
      },
    },
  },
  plugins: [],
};
