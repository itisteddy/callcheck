#!/usr/bin/env node
import { buildReport } from "@callcheck/analyzer";
import { evaluateDetector } from "@callcheck/fix-kit";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertBudget, estimateLiveCost, parseMaxCostUsd } from "./cost.js";
import { createOutboundCall } from "./outbound.js";
import { runDryRunSuite } from "./dry-run.js";
import { PERSONA_IDS, SCENARIOS } from "./personas.js";
import { CALLCHECK_MODES } from "@callcheck/fix-kit";
import { buildCallerTwiml } from "./twiml.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

async function main(): Promise<void> {
  const dryRun = argFlag("--dry-run") || process.env.CALLCHECK_DRY_RUN === "1";
  const outPath =
    process.env.CALLCHECK_BENCHMARK_PATH ?? path.join(REPO_ROOT, "benchmarks/latest.json");
  const repeats = Number(process.env.CALLCHECK_BENCHMARK_REPEATS ?? 1);
  const plannedCalls = CALLCHECK_MODES.length * PERSONA_IDS.length * SCENARIOS.length * repeats;
  const maxCostUsd = parseMaxCostUsd(process.argv);
  const estimate = estimateLiveCost(plannedCalls);

  console.log(
    `Live cost estimate: $${estimate.usd.toFixed(2)} for ${estimate.calls} calls (~${estimate.minutes} min).`,
  );
  if (!dryRun) {
    assertBudget(estimate, maxCostUsd ?? 25);
  } else if (maxCostUsd !== undefined) {
    console.log(`Dry-run spend is $0. Live cap would be $${maxCostUsd.toFixed(2)}.`);
  }

  if (!dryRun) {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_CALLER_NUMBER;
    const to = process.env.TWILIO_LINE_NUMBER;
    const twimlUrl = process.env.CALLER_TWIML_URL;
    if (!accountSid || !authToken || !from || !to || !twimlUrl) {
      throw new Error(
        "Live PSTN benchmarks need TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_CALLER_NUMBER, TWILIO_LINE_NUMBER, and CALLER_TWIML_URL. Use --dry-run until credit is available.",
      );
    }
    const placed = await createOutboundCall({ accountSid, authToken, from, to, twimlUrl });
    console.log(`Placed live call ${placed.callSid}. Score traces after the suite finishes.`);
    console.log(buildCallerTwiml(process.env.CALLER_STREAM_URL ?? "wss://example.invalid/stream"));
    return;
  }

  console.log(`Running simulated benchmark (repeats=${repeats}, calls=${plannedCalls})…`);
  const calls = await runDryRunSuite({ repeats });
  const detector = evaluateDetector();
  const report = buildReport(calls, {
    mode: "simulated",
    suite: "reschedule-pharmacy",
    detector,
    cost: { estimatedUsd: 0, maxCostUsd: maxCostUsd ?? 25, calls: calls.length },
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`Wrote ${outPath} (${report.calls.length} calls, ${report.rows.length} rows)`);
  console.log(
    `Detector held-out precision=${detector.precision} recall=${detector.recall} f1=${detector.f1}`,
  );
}

await main();
