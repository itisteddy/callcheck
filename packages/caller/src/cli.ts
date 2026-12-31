#!/usr/bin/env node
import { buildReport } from "@callcheck/analyzer";
import { CALLCHECK_MODES, evaluateDetector, parseMode, type CallCheckMode } from "@callcheck/fix-kit";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDestinationAllowlist } from "./allowlist.js";
import { estimateLiveCost, parseMaxCostUsd } from "./cost.js";
import { runDryRunSuite } from "./dry-run.js";
import { expandMatrix, runLiveMatrix } from "./live-run.js";
import {
  PERSONA_IDS,
  SCENARIOS,
  type PersonaId,
  type Scenario,
} from "./personas.js";
import { SPEECH_ENGINE, espeakAvailable } from "./speech.js";
import { startCallerServer } from "./server.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

function parseList(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function parseModes(raw: string | undefined): CallCheckMode[] | undefined {
  const list = parseList(raw);
  if (!list) return undefined;
  return list.map((value) => parseMode(value, "adaptive"));
}

function parsePersonas(raw: string | undefined): PersonaId[] | undefined {
  const list = parseList(raw);
  if (!list) return undefined;
  const invalid = list.filter((value) => !(PERSONA_IDS as readonly string[]).includes(value));
  if (invalid.length) {
    throw new Error(`Unknown persona(s): ${invalid.join(", ")}. Expected one of ${PERSONA_IDS.join(", ")}`);
  }
  return list as PersonaId[];
}

function parseScenarios(raw: string | undefined): Scenario[] | undefined {
  const list = parseList(raw);
  if (!list) return undefined;
  return list.map((id) => {
    const match = SCENARIOS.find((row) => row.id === id);
    if (!match) {
      throw new Error(`Unknown scenario: ${id}. Expected appointment-reschedule or pharmacy-refill`);
    }
    return match;
  });
}

function printHelp(): void {
  console.log(`CallCheck benchmark

Usage:
  pnpm benchmark --dry-run [--mode m] [--persona p] [--scenario s]
  pnpm benchmark --smoke [--max-cost-usd 25]
  pnpm benchmark [--mode m] [--persona p] [--scenario s] [--max-cost-usd 25]

Options:
  --dry-run              Offline simulated matrix (no Twilio, mode=simulated)
  --smoke                Single live cell (default adaptive/fluent/appointment-reschedule)
  --mode <list>          Comma-separated modes: ${CALLCHECK_MODES.join(", ")}
  --persona <list>       Comma-separated personas: ${PERSONA_IDS.join(", ")}
  --scenario <list>      appointment-reschedule, pharmacy-refill
  --max-cost-usd <n>     Hard spend cap (default 25 live)
  --max-call-seconds <n> Per-call duration bound (default 120)
  --max-retries <n>      Retries after failed/busy/no-answer (default 1)
  --help                 Show this help

Speech engine: ${SPEECH_ENGINE.name} (${SPEECH_ENGINE.license}) — ${SPEECH_ENGINE.homepage}
`);
}

async function main(): Promise<void> {
  if (argFlag("--help") || argFlag("-h")) {
    printHelp();
    return;
  }

  const dryRun = argFlag("--dry-run") || process.env.CALLCHECK_DRY_RUN === "1";
  const smoke = argFlag("--smoke");
  const outPath =
    process.env.CALLCHECK_BENCHMARK_PATH ?? path.join(REPO_ROOT, "benchmarks/latest.json");
  const repeats = Number(process.env.CALLCHECK_BENCHMARK_REPEATS ?? 1);
  const modes = parseModes(argValue("--mode") ?? process.env.CALLCHECK_BENCH_MODES);
  const personas = parsePersonas(argValue("--persona") ?? process.env.CALLCHECK_BENCH_PERSONAS);
  const scenarios = parseScenarios(argValue("--scenario") ?? process.env.CALLCHECK_BENCH_SCENARIOS);
  const maxCostUsd = parseMaxCostUsd(process.argv) ?? (dryRun ? undefined : 25);
  const maxCallSeconds = Number(argValue("--max-call-seconds") ?? process.env.MAX_CALL_SECONDS ?? 120);
  const maxRetries = Number(argValue("--max-retries") ?? process.env.MAX_RETRIES ?? 1);

  const cells = expandMatrix({ modes, personas, scenarios, smoke: smoke && !dryRun });
  const plannedCalls = dryRun
    ? (modes?.length ?? CALLCHECK_MODES.length) *
      (personas?.length ?? PERSONA_IDS.length) *
      (scenarios?.length ?? SCENARIOS.length) *
      repeats
    : cells.length;
  const estimate = estimateLiveCost(plannedCalls);

  console.log(
    `Cost estimate: $${estimate.usd.toFixed(2)} for ${estimate.calls} call(s) (~${estimate.minutes} min).`,
  );
  console.log(
    `Speech: ${SPEECH_ENGINE.name} available=${espeakAvailable()} license=${SPEECH_ENGINE.license}`,
  );

  if (!dryRun) {
    const cap = maxCostUsd ?? 25;
    if (estimate.usd > cap) {
      console.warn(
        `Estimate $${estimate.usd.toFixed(2)} exceeds --max-cost-usd ${cap}. Will run a partial matrix and mark remaining cells budget_exhausted.`,
      );
    }
  } else if (maxCostUsd !== undefined) {
    console.log(`Dry-run spend is $0. Live cap would be $${maxCostUsd.toFixed(2)}.`);
  }

  if (dryRun) {
    console.log(`Running simulated benchmark (repeats=${repeats}, calls=${plannedCalls})…`);
    const calls = await runDryRunSuite({
      repeats,
      modes,
      personas,
      scenarios,
    });
    const detector = evaluateDetector();
    const report = buildReport(calls, {
      mode: "simulated",
      suite: "reschedule-pharmacy",
      detector,
      cost: { estimatedUsd: 0, maxCostUsd: maxCostUsd ?? 25, calls: calls.length },
    });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    // Keep scorecard static copy in sync when present.
    const scorecardData = path.join(REPO_ROOT, "apps/scorecard/data/latest.json");
    fs.mkdirSync(path.dirname(scorecardData), { recursive: true });
    fs.writeFileSync(scorecardData, `${JSON.stringify({ ...report, source: "simulated" }, null, 2)}\n`);
    console.log(`Wrote ${outPath} (${report.calls.length} calls, ${report.rows.length} rows) [simulated]`);
    console.log(
      `Detector held-out precision=${detector.precision} recall=${detector.recall} f1=${detector.f1}`,
    );
    return;
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_CALLER_NUMBER;
  const to = process.env.TWILIO_LINE_NUMBER;
  const callerTwimlBaseUrl = process.env.CALLER_TWIML_URL;
  const callerAuthToken = process.env.CALLER_AUTH_TOKEN;
  const agentLogDir = process.env.CALLCHECK_LOG_DIR ?? path.join(REPO_ROOT, "logs");
  const startCaller = argFlag("--start-caller") || process.env.CALLER_START_SERVER === "1";

  if (!accountSid || !authToken || !from || !to || !callerTwimlBaseUrl) {
    throw new Error(
      "Live PSTN benchmarks need TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_CALLER_NUMBER, TWILIO_LINE_NUMBER, and CALLER_TWIML_URL. Use --dry-run until credit is available. See docs/LIVE_BENCHMARK.md.",
    );
  }

  // Hard gate: refuse unless destination is allowlisted.
  loadDestinationAllowlist();

  let callerServer: Awaited<ReturnType<typeof startCallerServer>> | undefined;
  if (startCaller) {
    callerServer = await startCallerServer({
      host: process.env.CALLER_HOST ?? "0.0.0.0",
      port: Number(process.env.CALLER_PORT ?? 8090),
      authToken: callerAuthToken,
      streamUrl: process.env.CALLER_STREAM_URL,
      maxCallMs: maxCallSeconds * 1000,
      allowUnauthenticated: !callerAuthToken,
    });
    console.log(`Caller Media Stream server on :${callerServer.port}`);
  }

  console.log(
    `Running live PSTN ${smoke ? "smoke" : "matrix"} (${cells.length} cell(s), max $${(maxCostUsd ?? 25).toFixed(2)})…`,
  );

  try {
    const result = await runLiveMatrix({
      cells,
      accountSid,
      authToken,
      from,
      to,
      callerTwimlBaseUrl,
      callerAuthToken,
      agentLogDir,
      callerServer,
      maxCostUsd: maxCostUsd ?? 25,
      maxCallSeconds,
      maxRetries,
      settleMs: Number(process.env.LIVE_SETTLE_MS ?? 1500),
      onCell: ({ cell, attempt, callSid, status }) => {
        console.log(
          `[live] ${cell.mode}/${cell.persona}/${cell.scenario.id} attempt=${attempt} ${status}${callSid ? ` ${callSid}` : ""}`,
        );
      },
    });

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(result.report, null, 2)}\n`, "utf8");
    const scorecardData = path.join(REPO_ROOT, "apps/scorecard/data/latest.json");
    fs.mkdirSync(path.dirname(scorecardData), { recursive: true });
    fs.writeFileSync(
      scorecardData,
      `${JSON.stringify({ ...result.report, source: "live_pstn" }, null, 2)}\n`,
    );
    console.log(
      `Wrote ${outPath} (scored=${result.scored.length}, failures=${result.failures.length}, spent=$${result.spentUsd.toFixed(4)}) [live_pstn]`,
    );
    if (result.failures.length) {
      for (const failure of result.failures) {
        console.log(
          `  failure ${failure.stack}/${failure.persona}/${failure.scenario}: ${failure.status}${failure.error ? ` — ${failure.error}` : ""}`,
        );
      }
    }
  } finally {
    await callerServer?.close();
  }
}

await main();
