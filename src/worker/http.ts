import type { ErrorBody } from "../shared/api";

const NO_STORE = { "cache-control": "no-store" };

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function jsonError(
  status: number,
  code: string,
  message: string,
): Response {
  const body: ErrorBody = { error: { code, message } };
  return json(body, status);
}
