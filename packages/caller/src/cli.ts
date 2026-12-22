import { buildReport } from "@callcheck/analyzer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createOutboundCall } from "./outbound.js";
import { runDryRunSuite } from "./dry-run.js";
import { buildCallerTwiml } from "./twiml.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

async function main(): Promise<void> {
  const dryRun = argFlag("--dry-run") || process.env.CALLCHECK_DRY_RUN === "1";
  const outPath =
    process.env.CALLCHECK_BENCHMARK_PATH ?? path.join(REPO_ROOT, "benchmarks/latest.json");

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

  const repeats = Number(process.env.CALLCHECK_BENCHMARK_REPEATS ?? 1);
  console.log(`Running simulated benchmark (repeats=${repeats})…`);
  const calls = await runDryRunSuite({ repeats });
  const report = buildReport(calls, { mode: "simulated", suite: "reschedule-core" });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`Wrote ${outPath} (${report.calls.length} calls, ${report.rows.length} rows)`);
}

await main();
