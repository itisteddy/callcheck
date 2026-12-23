import type { CallCheckMode } from "@callcheck/fix-kit";
import type { AgentConfig } from "../config.js";
import { createHttpLlmAdapter } from "./http.js";
import { MockLlmAdapter, type CallScenario } from "./mock.js";
import type { LlmAdapter } from "./types.js";

export function createLlmAdapter(
  config: AgentConfig,
  mode: CallCheckMode,
  scenario: CallScenario = "appointment-reschedule",
): LlmAdapter {
  if (config.mockLlm || config.llmProvider === "mock") {
    return new MockLlmAdapter(scenario);
  }
  return createHttpLlmAdapter(config, mode, scenario);
}

export type { LlmAdapter } from "./types.js";
