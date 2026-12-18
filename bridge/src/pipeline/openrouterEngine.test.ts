import assert from "node:assert/strict";
import { test } from "node:test";
import { OpenRouterReplyEngine } from "./openrouterEngine.js";
import type { ReplyRequest } from "./replyEngine.js";

const request: ReplyRequest = {
  chatId: "private-chat-id",
  systemPrompt: "Responda em português.",
  turns: [
    { role: "assistant", text: "Mensagem anterior.", timestamp: 1 },
    { role: "user", text: "Olá!", timestamp: 2 },
  ],
  contextString: "private-not-sent",
  latestUserText: "Olá!",
};

test("calls OpenRouter HTTPS, passes bounded messages and avoids duplicate latest turn", async () => {
  const engine = new OpenRouterReplyEngine({
    apiKey: "fake-key",
    model: "example/model",
    fetchImpl: async (input, options) => {
      assert.equal(input, "https://openrouter.ai/api/v1/chat/completions");
      assert.equal(options?.method, "POST");
      assert.equal(options?.redirect, "error");
      assert.ok(options?.signal);
      assert.equal(new Headers(options?.headers).get("authorization"), "Bearer fake-key");
      const body = JSON.parse(String(options?.body));
      assert.equal(body.model, "example/model");
      assert.equal(body.provider.data_collection, "deny");
      assert.equal(body.max_tokens, 300);
      assert.deepEqual(body.messages, [
        { role: "system", content: "Responda em português." },
        { role: "assistant", content: "Mensagem anterior." },
        { role: "user", content: "Olá!" },
      ]);
      assert.doesNotMatch(String(options?.body), /private-chat-id|private-not-sent|fake-key/);
      return Response.json({ choices: [{ message: { content: " oi! " } }] });
    },
  });
  assert.equal(await engine.generate(request), "oi!");
});

test("never exposes upstream messages or credentials in UI errors", async () => {
  const engine = new OpenRouterReplyEngine({
    apiKey: "fake-key", model: "example/model",
    fetchImpl: async () => Response.json({ error: "private-message fake-key" }, { status: 429 }),
  });
  await assert.rejects(engine.generate(request), /^Error: OpenRouter retornou HTTP 429\.$/);

  const offline = new OpenRouterReplyEngine({
    apiKey: "fake-key", model: "example/model",
    fetchImpl: async () => { throw new Error("private-message fake-key"); },
  });
  await assert.rejects(offline.generate(request), /^Error: Não foi possível conectar ao OpenRouter\.$/);
});

test("limits messages by count and character budget", async () => {
  const engine = new OpenRouterReplyEngine({
    apiKey: "fake-key", model: "example/model",
    fetchImpl: async (_input, options) => {
      const body = JSON.parse(String(options?.body));
      assert.ok(body.messages.length <= 14);
      assert.equal(body.messages[0].content.length, 8_000);
      const rest = body.messages.slice(1);
      assert.ok(rest.reduce((n: number, m: { content: string }) => n + m.content.length, 0) <= 12_000);
      assert.equal(rest.at(-1).content, "Olá!");
      return Response.json({ choices: [{ message: { content: "" } }] });
    },
  });
  await assert.rejects(engine.generate({
    ...request,
    systemPrompt: "s".repeat(12_000),
    turns: Array.from({ length: 30 }, (_, i) => ({ role: "user", text: "x".repeat(5_000), timestamp: i })),
  }), /sem texto/);
});


test("DeepSeek Flash gets a small reasoning budget and only final text is returned", async () => {
  const engine = new OpenRouterReplyEngine({
    apiKey: "fake-key", model: "deepseek/deepseek-v4.1-flash-1214",
    fetchImpl: async (_input, options) => {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.model, "deepseek/deepseek-v4.1-flash-1214");
      assert.deepEqual(body.reasoning, { effort: "low", exclude: true });
      assert.equal(body.max_tokens, 1000);
      return Response.json({ choices: [{ message: { content: "resposta", reasoning: "não enviar" } }] });
    },
  });
  assert.equal(await engine.generate(request), "resposta");
});
