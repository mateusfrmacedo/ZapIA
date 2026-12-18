import type { ReplyEngine, ReplyRequest } from "./replyEngine.js";

const CHAT_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_TURNS = 12;
const MAX_TURN_CHARS = 2_000;
const MAX_CONTEXT_CHARS = 12_000;
const MAX_SYSTEM_CHARS = 8_000;

type Options = {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
};

type OpenRouterMessage = {
  role: "user" | "assistant" | "system";
  content: string;
};

function messagesFor(req: ReplyRequest): OpenRouterMessage[] {
  const latest = req.latestUserText.trim().slice(0, MAX_TURN_CHARS);
  const recent: OpenRouterMessage[] = [];
  let remaining = MAX_CONTEXT_CHARS - latest.length;
  const tail = req.turns.at(-1);
  const end = tail?.role === "user" && tail.text.trim() === req.latestUserText.trim()
    ? req.turns.length - 1 : req.turns.length;
  for (let i = end - 1; i >= 0 && end - i <= MAX_TURNS && remaining > 0; i--) {
    const turn = req.turns[i];
    const content = turn.text.trim().slice(0, Math.min(remaining, MAX_TURN_CHARS));
    if (!content) continue;
    remaining -= content.length;
    recent.push({ role: turn.role, content });
  }
  return [
    { role: "system", content: req.systemPrompt.slice(0, MAX_SYSTEM_CHARS) },
    ...recent.reverse(),
    { role: "user", content: latest },
  ];
}

export class OpenRouterReplyEngine implements ReplyEngine {
  readonly id = "openrouter";
  readonly #apiKey: string;
  readonly #model: string;
  readonly #fetch: typeof fetch;

  constructor(options: Options) {
    this.#apiKey = options.apiKey.trim();
    this.#model = options.model.trim();
    if (!this.#apiKey || !this.#model || /\s/.test(this.#apiKey))
      throw new Error("Configure OPENROUTER_API_KEY e OPENROUTER_MODEL.");
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
  }

  async generate(req: ReplyRequest): Promise<string> {
    if (!req.latestUserText.trim()) throw new Error("Mensagem vazia para o OpenRouter.");
    const signal = AbortSignal.timeout(20_000);
    let response: Response;
    try {
      response = await this.#fetch(CHAT_URL, {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          model: this.#model,
          messages: messagesFor(req),
          stream: false,
          // DeepSeek Flash can spend the entire output budget thinking;
          // use low effort for short chat replies and reserve room for visible text.
          ...(this.#model.startsWith("deepseek/deepseek-v4")
            ? { max_tokens: 1000, reasoning: { effort: "low", exclude: true } }
            : { max_tokens: 300 }),
          provider: { data_collection: "deny" },
        }),
      });
    } catch {
      throw new Error(signal.aborted ? "O OpenRouter excedeu o tempo limite." : "Não foi possível conectar ao OpenRouter.");
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new Error(`OpenRouter retornou HTTP ${response.status}.`);
    }

    let result: { choices?: Array<{ message?: { content?: unknown } }> } | null;
    try {
      result = await response.json() as typeof result;
    } catch {
      throw new Error(signal.aborted ? "O OpenRouter excedeu o tempo limite." : "O OpenRouter retornou uma resposta inválida.");
    }
    const content = result?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new Error("O OpenRouter retornou uma resposta sem texto.");
    }
    return content.trim();
  }
}
