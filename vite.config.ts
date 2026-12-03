import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    proxy: {
      "/api/usitc": {
        target: "https://hts.usitc.gov/reststop",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/usitc/, ""),
      },
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
