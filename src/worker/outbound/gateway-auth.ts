/** How the Worker authenticates to AI Gateway (spec section 2). */
export interface GatewayAuth {
  apply(headers: Headers): void;
}

/** Mode A: gateway custom domains behind Access with a Service Auth policy. */
export function serviceTokenAuth(
  clientId: string,
  clientSecret: string,
): GatewayAuth {
  return {
    apply(headers) {
      headers.set("cf-access-client-id", clientId);
      headers.set("cf-access-client-secret", clientSecret);
    },
  };
}

/** Headers a sandbox must never be able to set on a gateway request. */
export function stripClientCredentials(headers: Headers): void {
  // Copy the names first: deleting while iterating a live Headers skips entries.
  for (const name of Array.from(headers.keys())) {
    if (
      name === "x-api-key" ||
      name === "x-goog-api-key" ||
      name === "authorization" ||
      name === "cookie" ||
      name.startsWith("cf-aig-") ||
      name.startsWith("cf-access-")
    ) {
      headers.delete(name);
    }
  }
}
