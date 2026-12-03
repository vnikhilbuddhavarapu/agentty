import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse, printParseErrorCode, type ParseError } from "jsonc-parser";

export type JsonObject = Record<string, unknown>;

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function objectAt(parent: JsonObject, key: string): JsonObject {
  const value = parent[key];
  if (value === undefined) {
    return {};
  }
  if (!isJsonObject(value)) {
    throw new Error(`Expected "${key}" to be an object`);
  }
  return value;
}

const wranglerPath = fileURLToPath(
  new URL("../../../wrangler.jsonc", import.meta.url),
);

export function readWranglerConfig(): JsonObject {
  const errors: ParseError[] = [];
  const parsed: unknown = parse(readFileSync(wranglerPath, "utf8"), errors, {
    allowTrailingComma: true,
  });
  if (errors.length > 0) {
    const codes = errors.map((e) => printParseErrorCode(e.error)).join(", ");
    throw new Error(`wrangler.jsonc is not valid JSONC: ${codes}`);
  }
  if (!isJsonObject(parsed)) {
    throw new Error("wrangler.jsonc must contain a JSON object");
  }
  return parsed;
}
