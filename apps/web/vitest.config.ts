import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [tsconfigPaths()],
        test: {
          name: "node",
          environment: "node",
          setupFiles: ["./src/test/setup.node.ts"],
          // e2e/support は Playwright の journey ではなく、その足回り（接続先の
          // 検査など）の純関数。Playwright は *.spec.ts だけを拾うよう
          // playwright.config.ts の testMatch で明示してあるので、ここで
          // *.test.ts を拾っても二重実行にはならない。
          include: ["src/**/*.test.ts", "e2e/**/*.test.ts"],
        },
      },
      {
        plugins: [tsconfigPaths(), react()],
        test: {
          name: "jsdom",
          environment: "jsdom",
          setupFiles: ["./src/test/setup.ts"],
          include: ["src/**/*.test.tsx"],
          css: false,
        },
      },
    ],
  },
});
