import { DEFAULT_TURN_HOLD_MS, parseMode, type CallCheckMode } from "@callcheck/fix-kit";
import { parseScenario, type CallScenario } from "./llm/mock.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(PACKAGE_DIR, "../../..");

export type LlmProviderName = "mock" | "openai" | "anthropic" | "openrouter";

export interface AgentConfig {
  host: string;
  port: number;
  mode: CallCheckMode;
  scenario: CallScenario;
  mockLlm: boolean;
  llmProvider: LlmProviderName;
  llmModel: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  openrouterApiKey?: string;
  publicBaseUrl?: string;
  publicWsUrl?: string;
  twilioAuthToken?: string;
  validateTwilioSignature: boolean;
  allowInsecureWs: boolean;
  turnHoldMs: number;
  outboundAllowlist: string[];
  outboundRateLimit: number;
  outboundRateWindowMs: number;
  logDir: string;
  scorecardDir: string;
  benchmarkPath: string;
}

function envFlag(name: string, fallback = false): boolean {
  const value = process.env[name];
  if (value === undefined) return fallback;
  return value === "1" || value.toLowerCase() === "true";
}

export function loadConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  const mockLlm = overrides.mockLlm ?? envFlag("MOCK_LLM", false);
  const providerEnv = (process.env.LLM_PROVIDER ?? (mockLlm ? "mock" : "openai")).toLowerCase();
  const llmProvider = (overrides.llmProvider ??
    (mockLlm ? "mock" : providerEnv)) as LlmProviderName;

  const defaultModels: Record<LlmProviderName, string> = {
    mock: "mock-reschedule",
    openai: "gpt-4o-mini",
    anthropic: "claude-3-5-haiku-latest",
    openrouter: "openai/gpt-4o-mini",
  };

  return {
    host: overrides.host ?? process.env.HOST ?? "0.0.0.0",
    port: overrides.port ?? Number(process.env.PORT ?? 8080),
    mode: overrides.mode ?? parseMode(process.env.CALLCHECK_MODE, "adaptive"),
    scenario: overrides.scenario ?? parseScenario(process.env.CALLCHECK_SCENARIO),
    mockLlm: mockLlm || llmProvider === "mock",
    llmProvider: mockLlm ? "mock" : llmProvider,
    llmModel: overrides.llmModel ?? process.env.LLM_MODEL ?? defaultModels[mockLlm ? "mock" : llmProvider],
    openaiApiKey: overrides.openaiApiKey ?? process.env.OPENAI_API_KEY,
    anthropicApiKey: overrides.anthropicApiKey ?? process.env.ANTHROPIC_API_KEY,
    openrouterApiKey: overrides.openrouterApiKey ?? process.env.OPENROUTER_API_KEY,
    publicBaseUrl: overrides.publicBaseUrl ?? process.env.PUBLIC_BASE_URL,
    publicWsUrl: overrides.publicWsUrl ?? process.env.PUBLIC_WS_URL,
    twilioAuthToken: overrides.twilioAuthToken ?? process.env.TWILIO_AUTH_TOKEN,
    validateTwilioSignature:
      overrides.validateTwilioSignature ?? envFlag("VALIDATE_TWILIO_SIGNATURE", false),
    allowInsecureWs: overrides.allowInsecureWs ?? envFlag("ALLOW_INSECURE_WS", true),
    turnHoldMs: overrides.turnHoldMs ?? Number(process.env.TURN_HOLD_MS ?? DEFAULT_TURN_HOLD_MS),
    outboundAllowlist:
      overrides.outboundAllowlist ??
      (process.env.OUTBOUND_ALLOWLIST ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    outboundRateLimit: overrides.outboundRateLimit ?? Number(process.env.OUTBOUND_RATE_LIMIT ?? 8),
    outboundRateWindowMs:
      overrides.outboundRateWindowMs ?? Number(process.env.OUTBOUND_RATE_WINDOW_MS ?? 60_000),
    logDir: overrides.logDir ?? process.env.CALLCHECK_LOG_DIR ?? path.resolve(REPO_ROOT, "logs"),
    scorecardDir:
      overrides.scorecardDir ??
      process.env.CALLCHECK_SCORECARD_DIR ??
      path.resolve(REPO_ROOT, "apps/scorecard"),
    benchmarkPath:
      overrides.benchmarkPath ??
      process.env.CALLCHECK_BENCHMARK_PATH ??
      path.resolve(REPO_ROOT, "benchmarks/latest.json"),
  };
}
