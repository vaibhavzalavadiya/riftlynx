import { openRouterAttribution } from "./brand";

/**
 * OpenRouter API client for DeepSeek V4 Flash 0731.
 * Single model, varying reasoning effort by call type.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ReasoningEffort = "low" | "medium" | "high" | "max";

export interface LLMRequestOptions {
  /** System prompt */
  system?: string;
  /** User message */
  prompt: string;
  /** Reasoning effort level — maps to the prompt's default/high/xhigh */
  reasoningEffort?: ReasoningEffort;
  /** Max tokens for the response */
  maxTokens?: number;
  /** Temperature (0-2) */
  temperature?: number;
  /** JSON schema for structured output */
  jsonSchema?: Record<string, unknown>;
}

export interface LLMResponse {
  content: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  model: string;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODEL = "deepseek/deepseek-v4-flash-0731";

/**
 * Map the prompt's effort levels to OpenRouter's reasoning effort values:
 * - "default" → "medium" (standard enrichment)
 * - "high" → "high" (connector/dots layer)
 * - "xhigh" → "max" (deep analysis for top signals)
 */
const EFFORT_MAP: Record<string, ReasoningEffort> = {
  default: "medium",
  high: "high",
  xhigh: "max",
};

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

function getApiKey(): string {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    throw new Error(
      "Missing OPENROUTER_API_KEY environment variable. " +
      "Get a key at https://openrouter.ai/keys and add it to .env.local"
    );
  }
  return key;
}

/**
 * Call DeepSeek V4 Flash via OpenRouter.
 */
/**
 * Call DeepSeek V4 Flash via OpenRouter with automatic retry on empty/malformed responses.
 */
export async function callLLM(options: LLMRequestOptions, retries = 2): Promise<LLMResponse> {
  const {
    system,
    prompt,
    reasoningEffort = "medium",
    maxTokens = 2048,
    temperature = 0.1,
    jsonSchema,
  } = options;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const messages: { role: string; content: string }[] = [];

      if (system) {
        messages.push({ role: "system", content: system });
      }
      messages.push({ role: "user", content: prompt });

      const body: Record<string, unknown> = {
        model: MODEL,
        messages,
        max_tokens: maxTokens,
        temperature,
        reasoning: {
          effort: reasoningEffort,
        },
      };

      // Structured JSON output
      if (jsonSchema) {
        body.response_format = {
          type: "json_schema",
          json_schema: jsonSchema,
        };
      }

      const res = await fetch(OPENROUTER_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getApiKey()}`,
          ...openRouterAttribution(),
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`OpenRouter API error (${res.status}): ${errorText}`);
      }

      const data = await res.json();
      const choice = data.choices?.[0];

      let content: string | null = choice?.message?.content ?? null;

      // DeepSeek sometimes returns null/empty content but puts output in reasoning
      if ((!content || content.trim().length === 0) && choice?.message?.reasoning) {
        const reasoning: string = choice.message.reasoning;
        const jsonMatch = reasoning.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          content = jsonMatch[0];
        }
      }

      if (!content || content.trim().length === 0) {
        throw new Error(
          `OpenRouter returned empty content. finish_reason: ${choice?.finish_reason || "unknown"}`
        );
      }

      return {
        content: content.trim(),
        usage: data.usage ?? { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        model: data.model ?? MODEL,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < retries) {
        // Exponential backoff
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  }

  throw lastError || new Error("Failed to call LLM after retries");
}

/**
 * Call LLM and parse the response as JSON.
 * Handles markdown code fences and JSON embedded in text.
 */
export async function callLLMJSON<T = Record<string, unknown>>(
  options: LLMRequestOptions
): Promise<{ parsed: T; usage: LLMResponse["usage"] }> {
  const response = await callLLM(options);

  let content = response.content.trim();

  // Strip markdown code fences if present
  if (content.startsWith("```")) {
    content = content.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "").trim();
  }

  // If still not plain JSON, search for the outer JSON object
  if (!content.startsWith("{") && content.includes("{")) {
    const startIdx = content.indexOf("{");
    const endIdx = content.lastIndexOf("}");
    if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
      content = content.substring(startIdx, endIdx + 1);
    }
  }

  try {
    const parsed = JSON.parse(content) as T;
    return { parsed, usage: response.usage };
  } catch (err) {
    throw new Error(
      `Failed to parse LLM JSON response: ${err instanceof Error ? err.message : String(err)}\n` +
      `Raw content: ${response.content.slice(0, 500)}`
    );
  }
}
