import {
  buildPharmacySystemPrompt,
  buildRescheduleSystemPrompt,
  getPreset,
  type CallCheckMode,
} from "@callcheck/fix-kit";
import type { CallScenario } from "./mock.js";
import type { AgentConfig } from "../config.js";
import { executeTool, TOOL_DEFINITIONS } from "./tools.js";
import type { ChatMessage, LlmAdapter, LlmTurnInput, LlmTurnOutput } from "./types.js";

interface ToolCall {
  name: string;
  args: Record<string, string>;
}

function asRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry !== undefined && entry !== null) out[key] = String(entry);
  }
  return out;
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`LLM request failed (${response.status}): ${text.slice(0, 300)}`);
  }
  return response.json();
}

function runTools(calls: ToolCall[]): LlmTurnOutput["toolCalls"] {
  return calls.map((call) => ({
    name: call.name,
    args: call.args,
    result: executeTool(call.name, call.args),
  }));
}

function fallbackSay(text: string | undefined): string {
  const trimmed = text?.trim();
  return trimmed && trimmed.length > 0
    ? trimmed
    : "Sorry, I didn't catch that. Could you say it again?";
}

class OpenAiCompatibleAdapter implements LlmAdapter {
  constructor(
    readonly name: string,
    private readonly url: string,
    private readonly apiKey: string,
    private readonly model: string,
    private readonly systemPrompt: string,
  ) {}

  async complete(input: LlmTurnInput): Promise<LlmTurnOutput> {
    const messages: ChatMessage[] = [
      { role: "system", content: this.systemPrompt },
      ...input.messages,
      { role: "user", content: input.utterance },
    ];

    const first = (await postJson(
      this.url,
      { authorization: `Bearer ${this.apiKey}` },
      {
        model: this.model,
        messages,
        tools: TOOL_DEFINITIONS.map((tool) => ({
          type: "function",
          function: tool,
        })),
      },
    )) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
        };
      }>;
    };

    const message = first.choices?.[0]?.message;
    const rawCalls = message?.tool_calls ?? [];
    const toolCalls = runTools(
      rawCalls.map((call) => ({
        name: call.function?.name ?? "",
        args: asRecord(safeJson(call.function?.arguments)),
      })),
    );

    if (toolCalls.length === 0) {
      const say = fallbackSay(message?.content ?? undefined);
      return { say, hangup: /goodbye|you're all set/i.test(say), toolCalls };
    }

    const followUp = (await postJson(
      this.url,
      { authorization: `Bearer ${this.apiKey}` },
      {
        model: this.model,
        messages: [
          ...messages,
          {
            role: "assistant",
            content: message?.content ?? "",
            tool_calls: rawCalls,
          },
          {
            role: "user",
            content: `Tool results: ${JSON.stringify(toolCalls)}. Reply with the next spoken sentence only.`,
          },
        ],
      },
    )) as { choices?: Array<{ message?: { content?: string | null } }> };

    const say = fallbackSay(followUp.choices?.[0]?.message?.content ?? undefined);
    return { say, hangup: /goodbye|you're all set/i.test(say), toolCalls };
  }
}

class AnthropicAdapter implements LlmAdapter {
  readonly name = "anthropic";

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly systemPrompt: string,
  ) {}

  async complete(input: LlmTurnInput): Promise<LlmTurnOutput> {
    const first = (await postJson(
      "https://api.anthropic.com/v1/messages",
      {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      {
        model: this.model,
        max_tokens: 400,
        system: this.systemPrompt,
        tools: TOOL_DEFINITIONS.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters,
        })),
        messages: [...input.messages, { role: "user", content: input.utterance }].filter(
          (message) => message.role !== "system",
        ),
      },
    )) as {
      content?: Array<{
        type: string;
        text?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
    };

    const blocks = first.content ?? [];
    const toolCalls = runTools(
      blocks
        .filter((block) => block.type === "tool_use")
        .map((block) => ({ name: block.name ?? "", args: asRecord(block.input) })),
    );
    const text = blocks
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join(" ")
      .trim();

    if (toolCalls.length === 0) {
      const say = fallbackSay(text);
      return { say, hangup: /goodbye|you're all set/i.test(say), toolCalls };
    }

    const followUp = (await postJson(
      "https://api.anthropic.com/v1/messages",
      {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      {
        model: this.model,
        max_tokens: 300,
        system: this.systemPrompt,
        messages: [
          ...input.messages.filter((message) => message.role !== "system"),
          { role: "user", content: input.utterance },
          {
            role: "assistant",
            content: `Tool results: ${JSON.stringify(toolCalls)}. Reply with the next spoken sentence only.`,
          },
        ],
      },
    )) as { content?: Array<{ type: string; text?: string }> };

    const say = fallbackSay(
      followUp.content
        ?.filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join(" "),
    );
    return { say, hangup: /goodbye|you're all set/i.test(say), toolCalls };
  }
}

function safeJson(value: string | undefined): unknown {
  if (!value) return {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function createHttpLlmAdapter(
  config: AgentConfig,
  mode: CallCheckMode,
  scenario: CallScenario = "appointment-reschedule",
): LlmAdapter {
  const systemPrompt =
    scenario === "pharmacy-refill"
      ? buildPharmacySystemPrompt({ modeLabel: getPreset(mode).label })
      : buildRescheduleSystemPrompt({ modeLabel: getPreset(mode).label });

  if (config.llmProvider === "anthropic") {
    if (!config.anthropicApiKey) {
      throw new Error("ANTHROPIC_API_KEY is required when LLM_PROVIDER=anthropic");
    }
    return new AnthropicAdapter(config.anthropicApiKey, config.llmModel, systemPrompt);
  }

  if (config.llmProvider === "openrouter") {
    if (!config.openrouterApiKey) {
      throw new Error("OPENROUTER_API_KEY is required when LLM_PROVIDER=openrouter");
    }
    return new OpenAiCompatibleAdapter(
      "openrouter",
      "https://openrouter.ai/api/v1/chat/completions",
      config.openrouterApiKey,
      config.llmModel,
      systemPrompt,
    );
  }

  if (!config.openaiApiKey) {
    throw new Error("OPENAI_API_KEY is required when LLM_PROVIDER=openai");
  }
  return new OpenAiCompatibleAdapter(
    "openai",
    "https://api.openai.com/v1/chat/completions",
    config.openaiApiKey,
    config.llmModel,
    systemPrompt,
  );
}
