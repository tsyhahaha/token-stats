import test from "node:test";
import assert from "node:assert/strict";
import { deriveUsage } from "../src/usage.js";

test("deriveUsage prefers upstream usage for openai json", () => {
  const result = deriveUsage({
    protocol: "openai_compat",
    endpoint: "/v1/chat/completions",
    requestBody: {
      model: "gpt-4.1-mini",
      messages: [{ role: "user", content: "hello" }],
    },
    responseStatus: 200,
    rawResponse: JSON.stringify({
      id: "chatcmpl_1",
      model: "gpt-4.1-mini",
      usage: {
        prompt_tokens: 12,
        completion_tokens: 5,
        total_tokens: 17,
      },
      choices: [
        {
          message: {
            role: "assistant",
            content: "hi",
          },
        },
      ],
    }),
    isStream: false,
  });

  assert.equal(result.usageSource, "upstream");
  assert.equal(result.usage.prompt_tokens, 12);
  assert.equal(result.usage.total_tokens, 17);
});

test("deriveUsage falls back to estimate for stream without usage", () => {
  const result = deriveUsage({
    protocol: "openai_compat",
    endpoint: "/v1/chat/completions",
    requestBody: {
      model: "gpt-4.1-mini",
      stream: true,
      messages: [{ role: "user", content: "Explain quicksort in one paragraph." }],
    },
    responseStatus: 200,
    rawResponse: [
      'data: {"id":"chatcmpl_1","choices":[{"delta":{"content":"Quicksort is a divide-and-conquer algorithm."}}]}',
      "",
      "data: [DONE]",
      "",
    ].join("\n"),
    isStream: true,
  });

  assert.equal(result.usageSource, "estimated");
  assert.ok(result.usage.total_tokens > 0);
});

test("deriveUsage merges anthropic stream usage", () => {
  const result = deriveUsage({
    protocol: "anthropic_compat",
    endpoint: "/v1/messages",
    requestBody: {
      model: "claude-sonnet-4-0",
      stream: true,
      messages: [{ role: "user", content: "hello" }],
    },
    responseStatus: 200,
    rawResponse: [
      'event: message_start',
      'data: {"type":"message_start","message":{"id":"msg_1","model":"claude-sonnet-4-0","usage":{"input_tokens":21}}}',
      "",
      'event: content_block_delta',
      'data: {"type":"content_block_delta","delta":{"text":"Hi there"}}',
      "",
      'event: message_delta',
      'data: {"type":"message_delta","usage":{"output_tokens":9}}',
      "",
    ].join("\n"),
    isStream: true,
  });

  assert.equal(result.usageSource, "upstream");
  assert.equal(result.usage.prompt_tokens, 21);
  assert.equal(result.usage.completion_tokens, 9);
  assert.equal(result.usage.total_tokens, 30);
});
