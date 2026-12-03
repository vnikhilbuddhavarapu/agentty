import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { defineConfig } from "vite";
import { aliases } from "./vite.aliases.ts";

export default defineConfig({
  resolve: { alias: aliases },
  plugins: [
    react(),
    tailwindcss(),
    // wrangler.jsonc is a template; `npm run configure` writes your values to
    // wrangler.deploy.jsonc, which dev and build use when it exists.
    cloudflare({
      configPath: existsSync("wrangler.deploy.jsonc")
        ? "wrangler.deploy.jsonc"
        : "wrangler.jsonc",
    }),
  ],
  server: {
    // Test coverage and build output change on every `npm run check`; watching
    // them made the dev page reload endlessly.
    watch: { ignored: ["**/coverage/**", "**/dist/**", "**/.wrangler/**"] },
  },
});
