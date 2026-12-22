import type { CallCheckMode } from "@callcheck/fix-kit";
import type { AgentConfig } from "../config.js";
import { createHttpLlmAdapter } from "./http.js";
import { MockLlmAdapter } from "./mock.js";
import type { LlmAdapter } from "./types.js";

export function createLlmAdapter(config: AgentConfig, mode: CallCheckMode): LlmAdapter {
  if (config.mockLlm || config.llmProvider === "mock") {
    return new MockLlmAdapter();
  }
  return createHttpLlmAdapter(config, mode);
}

export type { LlmAdapter } from "./types.js";
