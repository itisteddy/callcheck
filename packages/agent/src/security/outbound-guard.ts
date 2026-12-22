export interface OutboundGuardOptions {
  allowlist: string[];
  rateLimit: number;
  windowMs: number;
  now?: () => number;
}

export class OutboundGuard {
  private readonly hits: number[] = [];
  private readonly now: () => number;

  constructor(private readonly options: OutboundGuardOptions) {
    this.now = options.now ?? Date.now;
  }

  check(destination: string): { ok: true } | { ok: false; status: number; error: string } {
    const normalized = destination.trim();
    if (this.options.allowlist.length > 0 && !this.options.allowlist.includes(normalized)) {
      return { ok: false, status: 403, error: "Destination is not on the outbound allowlist" };
    }

    const cutoff = this.now() - this.options.windowMs;
    while (this.hits.length > 0 && this.hits[0]! < cutoff) {
      this.hits.shift();
    }
    if (this.hits.length >= this.options.rateLimit) {
      return { ok: false, status: 429, error: "Outbound callback rate limit exceeded" };
    }
    this.hits.push(this.now());
    return { ok: true };
  }
}
