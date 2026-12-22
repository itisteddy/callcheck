/** Conservative live-call cost model used to protect the Twilio credit. */
export const COST_MODEL = {
  inboundUsdPerMin: 0.0085,
  outboundUsdPerMin: 0.014,
  conversationRelayUsdPerMin: 0.07,
  mediaStreamsUsdPerMin: 0.004,
  assumedMinutesPerCall: 2,
};

export interface CostEstimate {
  calls: number;
  minutes: number;
  usd: number;
  breakdown: Record<string, number>;
}

export function estimateLiveCost(callCount: number, minutesPerCall = COST_MODEL.assumedMinutesPerCall): CostEstimate {
  const minutes = callCount * minutesPerCall;
  const breakdown = {
    inbound: Number((minutes * COST_MODEL.inboundUsdPerMin).toFixed(4)),
    outbound: Number((minutes * COST_MODEL.outboundUsdPerMin).toFixed(4)),
    conversationRelay: Number((minutes * COST_MODEL.conversationRelayUsdPerMin).toFixed(4)),
    mediaStreams: Number((minutes * COST_MODEL.mediaStreamsUsdPerMin).toFixed(4)),
  };
  const usd = Number(
    (breakdown.inbound + breakdown.outbound + breakdown.conversationRelay + breakdown.mediaStreams).toFixed(4),
  );
  return { calls: callCount, minutes, usd, breakdown };
}

export function assertBudget(estimate: CostEstimate, maxCostUsd: number | undefined): void {
  if (maxCostUsd === undefined) return;
  if (estimate.usd > maxCostUsd) {
    throw new Error(
      `Estimated live cost $${estimate.usd.toFixed(2)} exceeds --max-cost-usd ${maxCostUsd}. Reduce the matrix or raise the cap.`,
    );
  }
}

export function parseMaxCostUsd(argv: string[], envValue = process.env.MAX_COST_USD): number | undefined {
  const index = argv.indexOf("--max-cost-usd");
  if (index >= 0) {
    const value = Number(argv[index + 1]);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error("--max-cost-usd must be a non-negative number");
    }
    return value;
  }
  if (envValue !== undefined && envValue !== "") {
    const value = Number(envValue);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error("MAX_COST_USD must be a non-negative number");
    }
    return value;
  }
  return undefined;
}
