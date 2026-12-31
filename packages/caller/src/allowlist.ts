/** Normalize to E.164-ish digits with leading +. */
export function normalizeE164(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const digits = trimmed.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return `+${digits.slice(1).replace(/\D/g, "")}`;
  return `+${digits.replace(/\D/g, "")}`;
}

export function parseAllowlist(raw: string | undefined | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((value) => normalizeE164(value))
    .filter(Boolean);
}

export function assertDestinationAllowed(destination: string, allowlist: string[]): void {
  const normalized = normalizeE164(destination);
  if (!normalized) {
    throw new Error("Destination number is required for live calls");
  }
  if (allowlist.length === 0) {
    throw new Error(
      "Live calls require an explicit allowlist. Set TWILIO_DESTINATION_ALLOWLIST (or OUTBOUND_ALLOWLIST) to the test Line number(s).",
    );
  }
  if (!allowlist.includes(normalized)) {
    throw new Error(
      `Destination ${normalized} is not on the allowlist (${allowlist.join(", ")}). Refusing to place the call.`,
    );
  }
}

export function loadDestinationAllowlist(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return parseAllowlist(env.TWILIO_DESTINATION_ALLOWLIST ?? env.OUTBOUND_ALLOWLIST);
}
