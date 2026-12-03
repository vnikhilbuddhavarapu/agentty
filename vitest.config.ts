import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["./test/worker", "./test/node", "./web"],
    coverage: {
      provider: "istanbul",
      include: ["src/**/*.ts", "web/src/**/*.{ts,tsx}"],
      exclude: [
        "**/*.test.{ts,tsx}",
        "web/src/test-setup.ts",
        "web/src/main.tsx",
      ],
      reporter: ["text", "text-summary", "html"],
    },
  },
});
