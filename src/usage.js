import { pickFirst, safeJsonParse } from "./utils.js";

function normalizeUsage(rawUsage) {
  if (!rawUsage || typeof rawUsage !== "object") {
    return null;
  }

  const promptTokens = Number(
    pickFirst([
      rawUsage.prompt_tokens,
      rawUsage.input_tokens,
      rawUsage.inputTokens,
      rawUsage.promptTokens,
      rawUsage.usage?.input_tokens,
    ]) || 0,
  );
  const completionTokens = Number(
    pickFirst([
      rawUsage.completion_tokens,
      rawUsage.output_tokens,
      rawUsage.outputTokens,
      rawUsage.completionTokens,
      rawUsage.usage?.output_tokens,
    ]) || 0,
  );
  const totalTokens = Number(
    pickFirst([
      rawUsage.total_tokens,
      rawUsage.totalTokens,
      promptTokens + completionTokens,
    ]) || 0,
  );

  const cacheReadTokens = Number(
    pickFirst([
      rawUsage.cache_read_input_tokens,
      rawUsage.input_tokens_details?.cached_tokens,
      rawUsage.prompt_tokens_details?.cached_tokens,
      rawUsage.cached_tokens,
      0,
    ]),
  );
  const cacheCreationTokens = Number(
    pickFirst([
      rawUsage.cache_creation_input_tokens,
      rawUsage.prompt_tokens_details?.cached_creation_tokens,
      rawUsage.cache_creation_tokens,
      0,
    ]),
  );
  const reasoningTokens = Number(
    pickFirst([
      rawUsage.output_tokens_details?.reasoning_tokens,
      rawUsage.completion_tokens_details?.reasoning_tokens,
      rawUsage.reasoning_tokens,
      0,
    ]),
  );

  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: totalTokens || promptTokens + completionTokens,
    cache_creation_tokens: cacheCreationTokens,
    cache_read_tokens: cacheReadTokens,
    reasoning_tokens: reasoningTokens,
  };
}

function mergeUsage(baseUsage, nextUsage) {
  if (!baseUsage) {
    return nextUsage;
  }
  if (!nextUsage) {
    return baseUsage;
  }

  const promptTokens = nextUsage.prompt_tokens || baseUsage.prompt_tokens || 0;
  const completionTokens =
    nextUsage.completion_tokens || baseUsage.completion_tokens || 0;
  const explicitTotal =
    nextUsage.total_tokens || baseUsage.total_tokens || 0;

  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: Math.max(explicitTotal, promptTokens + completionTokens),
    cache_creation_tokens:
      nextUsage.cache_creation_tokens || baseUsage.cache_creation_tokens || 0,
    cache_read_tokens:
      nextUsage.cache_read_tokens || baseUsage.cache_read_tokens || 0,
    reasoning_tokens:
      nextUsage.reasoning_tokens || baseUsage.reasoning_tokens || 0,
  };
}

function looksLikeBase64Blob(value) {
  return (
    typeof value === "string" &&
    value.length > 160 &&
    /^[A-Za-z0-9+/=_-]+$/.test(value)
  );
}

function collectDeepText(value, parts = [], budget = { chars: 0 }) {
  if (value == null || budget.chars > 20000) {
    return parts;
  }

  if (typeof value === "string") {
    if (!looksLikeBase64Blob(value) && !value.startsWith("data:")) {
      parts.push(value);
      budget.chars += value.length;
    }
    return parts;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectDeepText(item, parts, budget);
    }
    return parts;
  }

  if (typeof value === "object") {
    const includeKeys = new Set([
      "content",
      "text",
      "input",
      "name",
      "description",
      "arguments",
      "query",
      "title",
      "value",
      "system",
      "prompt",
      "instruction",
      "thinking",
      "partial_json",
    ]);
    const skipKeys = new Set([
      "image_url",
      "source",
      "media_type",
      "mime_type",
      "id",
      "url",
      "audio",
    ]);

    for (const [key, nextValue] of Object.entries(value)) {
      if (skipKeys.has(key)) {
        continue;
      }
      if (includeKeys.has(key) || typeof nextValue !== "string") {
        collectDeepText(nextValue, parts, budget);
      }
    }
  }

  return parts;
}

function estimateTextTokens(text, model = "") {
  if (!text) {
    return 0;
  }

  const wordMatches = text.match(/[A-Za-z_]+(?:['-][A-Za-z_]+)*/g) || [];
  const numberMatches = text.match(/\d+(?:[.,:/-]\d+)*/g) || [];
  const cjkMatches =
    text.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,
    ) || [];
  const whitespaceMatches = text.match(/\s/g) || [];

  const accountedChars =
    wordMatches.join("").length +
    numberMatches.join("").length +
    cjkMatches.length +
    whitespaceMatches.length;
  const otherChars = Math.max(0, text.length - accountedChars);

  let score =
    wordMatches.length * 1.25 +
    numberMatches.length * 1.4 +
    cjkMatches.length * 0.95 +
    otherChars * 0.45 +
    whitespaceMatches.length * 0.08;

  const lowerModel = String(model).toLowerCase();
  if (lowerModel.includes("claude")) {
    score *= 1.08;
  } else if (lowerModel.includes("gemini")) {
    score *= 0.92;
  }

  return Math.max(1, Math.ceil(score));
}

function collectOpenAIResponseText(payload) {
  const parts = [];

  if (Array.isArray(payload?.choices)) {
    for (const choice of payload.choices) {
      if (typeof choice?.message?.content === "string") {
        parts.push(choice.message.content);
      } else {
        collectDeepText(choice?.message?.content, parts);
      }
      collectDeepText(choice?.message?.tool_calls, parts);
    }
  }

  if (Array.isArray(payload?.output)) {
    collectDeepText(payload.output, parts);
  }

  if (typeof payload?.output_text === "string") {
    parts.push(payload.output_text);
  }

  return parts.join("\n");
}

function collectAnthropicResponseText(payload) {
  const parts = [];
  collectDeepText(payload?.content, parts);
  return parts.join("\n");
}

function parseSseBlocks(rawSse) {
  return rawSse
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split(/\r?\n/);
      const event = lines
        .filter((line) => line.startsWith("event:"))
        .map((line) => line.slice(6).trim())
        .join("");
      const data = lines
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      return { event, data };
    });
}

function extractOpenAIStream(rawSse) {
  let usage = null;
  let responseModel = null;
  let responseId = null;
  const parts = [];

  for (const block of parseSseBlocks(rawSse)) {
    if (!block.data || block.data === "[DONE]") {
      continue;
    }
    const payload = safeJsonParse(block.data, null);
    if (!payload) {
      continue;
    }

    responseId ||= payload.id || payload.response?.id || null;
    responseModel ||= payload.model || payload.response?.model || null;
    usage = normalizeUsage(payload.usage || payload.response?.usage) || usage;

    if (typeof payload.delta === "string") {
      parts.push(payload.delta);
    }

    for (const choice of payload.choices || []) {
      if (typeof choice?.delta?.content === "string") {
        parts.push(choice.delta.content);
      } else {
        collectDeepText(choice?.delta?.content, parts);
      }
    }
  }

  return {
    usage,
    responseModel,
    responseId,
    completionText: parts.join("\n"),
  };
}

function extractAnthropicStream(rawSse) {
  let usage = null;
  let responseModel = null;
  let responseId = null;
  const parts = [];

  for (const block of parseSseBlocks(rawSse)) {
    if (!block.data || block.data === "[DONE]") {
      continue;
    }
    const payload = safeJsonParse(block.data, null);
    if (!payload) {
      continue;
    }

    if (block.event === "message_start" && payload.message) {
      responseId ||= payload.message.id || null;
      responseModel ||= payload.message.model || null;
      usage = mergeUsage(usage, normalizeUsage(payload.message.usage));
    }

    if (block.event === "message_delta" && payload.usage) {
      usage = mergeUsage(usage, normalizeUsage(payload.usage));
    }

    if (block.event === "content_block_delta" && payload.delta) {
      if (typeof payload.delta.text === "string") {
        parts.push(payload.delta.text);
      }
      if (typeof payload.delta.thinking === "string") {
        parts.push(payload.delta.thinking);
      }
      if (typeof payload.delta.partial_json === "string") {
        parts.push(payload.delta.partial_json);
      }
    }
  }

  return {
    usage,
    responseModel,
    responseId,
    completionText: parts.join("\n"),
  };
}

function estimateUsage({ requestBody, completionText, requestedModel }) {
  const requestText = collectDeepText(requestBody).join("\n");
  const promptTokens = estimateTextTokens(requestText, requestedModel);
  const completionTokens = estimateTextTokens(completionText, requestedModel);

  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    cache_creation_tokens: 0,
    cache_read_tokens: 0,
    reasoning_tokens: 0,
  };
}

export function deriveUsage({
  protocol,
  endpoint,
  requestBody,
  responseStatus,
  rawResponse,
  isStream,
}) {
  if (responseStatus >= 400) {
    const payload = safeJsonParse(rawResponse, null);
    return {
      usage: null,
      usageSource: "none",
      responseModel: payload?.model || payload?.message?.model || null,
      responseId: payload?.id || payload?.message?.id || null,
      errorMessage:
        payload?.error?.message || payload?.message || "upstream_error",
    };
  }

  let extracted;
  if (protocol === "anthropic_compat") {
    if (isStream) {
      extracted = extractAnthropicStream(rawResponse);
    } else {
      const payload = safeJsonParse(rawResponse, {});
      extracted = {
        usage: normalizeUsage(payload.usage),
        responseModel: payload.model || null,
        responseId: payload.id || null,
        completionText: collectAnthropicResponseText(payload),
      };
    }
  } else {
    if (isStream) {
      extracted = extractOpenAIStream(rawResponse);
    } else {
      const payload = safeJsonParse(rawResponse, {});
      extracted = {
        usage: normalizeUsage(payload.usage || payload.response?.usage),
        responseModel: payload.model || payload.response?.model || null,
        responseId: payload.id || payload.response?.id || null,
        completionText: collectOpenAIResponseText(payload),
      };
    }
  }

  if (extracted.usage) {
    return {
      usage: extracted.usage,
      usageSource: "upstream",
      responseModel: extracted.responseModel,
      responseId: extracted.responseId,
      errorMessage: null,
    };
  }

  if (endpoint.endsWith("/models")) {
    return {
      usage: null,
      usageSource: "none",
      responseModel: extracted.responseModel,
      responseId: extracted.responseId,
      errorMessage: null,
    };
  }

  const requestedModel = requestBody?.model || extracted.responseModel || null;
  return {
    usage: estimateUsage({
      requestBody,
      completionText: extracted.completionText || "",
      requestedModel,
    }),
    usageSource: "estimated",
    responseModel: extracted.responseModel,
    responseId: extracted.responseId,
    errorMessage: null,
  };
}
