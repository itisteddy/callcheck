import { describe, expect, it } from "vitest";
import { OutboundGuard } from "./outbound-guard.js";

describe("outbound callback guard", () => {
  it("rejects destinations outside the allowlist", () => {
    const guard = new OutboundGuard({
      allowlist: ["+15555550199"],
      rateLimit: 5,
      windowMs: 60_000,
    });
    expect(guard.check("+15555550100").ok).toBe(false);
    expect(guard.check("+15555550199").ok).toBe(true);
  });

  it("enforces a sliding rate limit", () => {
    let now = 1_000;
    const guard = new OutboundGuard({
      allowlist: [],
      rateLimit: 2,
      windowMs: 1_000,
      now: () => now,
    });
    expect(guard.check("+15555550100").ok).toBe(true);
    expect(guard.check("+15555550100").ok).toBe(true);
    expect(guard.check("+15555550100")).toMatchObject({ ok: false, status: 429 });
    now = 2_100;
    expect(guard.check("+15555550100").ok).toBe(true);
  });
});
