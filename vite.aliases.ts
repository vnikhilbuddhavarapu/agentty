import { resolve } from "node:path";

/** Path aliases shared by Vite and Vitest; keep in sync with web/tsconfig.json paths. */
export const aliases = {
  "@/": `${resolve(import.meta.dirname, "web/src")}/`,
  "@shared/": `${resolve(import.meta.dirname, "src/shared")}/`,
};
