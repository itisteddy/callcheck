import crypto from "node:crypto";

export function timingSafeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** Require CALLER_AUTH_TOKEN on public caller HTTP/WS endpoints. */
export function authorizeCallerRequest(
  provided: string | string[] | undefined,
  expected: string | undefined,
): boolean {
  if (!expected) return false;
  const value = Array.isArray(provided) ? provided[0] : provided;
  if (!value) return false;
  return timingSafeEqualString(value, expected);
}

export function extractCallerToken(req: {
  headers: Record<string, string | string[] | undefined>;
  url?: string;
}): string | undefined {
  const header = req.headers["x-callcheck-token"] ?? req.headers["x-caller-token"];
  if (typeof header === "string" && header) return header;
  if (Array.isArray(header) && header[0]) return header[0];
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    return url.searchParams.get("token") ?? undefined;
  } catch {
    return undefined;
  }
}
