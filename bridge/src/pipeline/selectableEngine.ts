import { AppleReplyEngine, APPLE_MODEL, APPLE_MODEL_ID } from "./appleEngine.js";
import { ManagedReplyEngine, type EngineMode } from "./mlxEngine.js";
import { preparePersonaRequest, profileNameReply, isProfileFactQuestion, forbidsEmoji, removeEmoji } from "./persona.js";
import { stripServiceOffers } from "./conversationStyle.js";
import { defaultModelId, findModel } from "./models.js";
import type { ModelStatus } from "../protocol/types.js";
import type { ReplyEngine, ReplyRequest } from "./replyEngine.js";

/** The selected catalog entry determines the backend; MLX remains independently configured. */
export class SelectableReplyEngine implements ReplyEngine {
  private apple: AppleReplyEngine;
  private mlx: ManagedReplyEngine;
  private modelId: string;
  private preparation: { modelId: string; message: string; error: boolean } | null = null;

  constructor(opts?: { mode?: EngineMode; baseUrl?: string; modelId?: string; appleHelperPath?: string }) {
    this.modelId = opts?.modelId ?? defaultModelId();
    this.apple = new AppleReplyEngine(opts?.appleHelperPath);
    this.mlx = new ManagedReplyEngine({ ...opts, modelId: this.modelId === APPLE_MODEL_ID ? defaultModelId() : this.modelId });
  }

  get id(): string { return this.modelId === APPLE_MODEL_ID ? this.apple.id : this.mlx.id; }

  getStatus(): ModelStatus {
    const selected = this.modelId === APPLE_MODEL_ID ? this.apple.getStatus() : this.mlx.getStatus();
    const mlxModels = this.mlx.getStatus().availableModels.filter((m) => m.id !== APPLE_MODEL_ID);
    const pending = this.preparation?.modelId === this.modelId ? this.preparation : null;
    return { ...selected, modelId: this.modelId,
      modelLabel: this.modelId === APPLE_MODEL_ID ? APPLE_MODEL.label : findModel(this.modelId)?.label ?? selected.modelLabel,
      ...(pending ? {
      backend: "mlx" as const, engineId: `mlx:${this.modelId}`,
      state: pending.error ? "error" as const : "loading" as const,
      memoryNote: pending.message, lastError: pending.error ? pending.message : null,
    } : {}), availableModels: [...mlxModels, APPLE_MODEL] };
  }

  setPreparation(modelId: string, message: string | null, error = false): void {
    this.preparation = message ? { modelId, message, error } : null;
  }

  async refresh(): Promise<ModelStatus> {
    if (this.modelId === APPLE_MODEL_ID) await this.apple.refresh();
    else await this.mlx.refresh();
    return this.getStatus();
  }

  async setModelId(modelId: string): Promise<ModelStatus> {
    this.modelId = modelId;
    if (modelId === APPLE_MODEL_ID) await this.apple.refresh();
    else await this.mlx.setModelId(modelId);
    return this.getStatus();
  }

  async reload(): Promise<ModelStatus> {
    if (this.modelId === APPLE_MODEL_ID) await this.apple.refresh();
    else await this.mlx.reload();
    return this.getStatus();
  }

  async generate(request: ReplyRequest): Promise<string> {
    if (this.preparation?.modelId === this.modelId) throw new Error(this.preparation.message);
    const engine = this.modelId === APPLE_MODEL_ID ? this.apple : this.mlx;
    let prepared = preparePersonaRequest(request, this.modelId === APPLE_MODEL_ID ? "apple" : "mlx");
    const direct = profileNameReply({ ...request, latestUserText: prepared.latestUserText });
    if (direct) return direct;
    // For direct questions about configured identity/preferences, previous model
    // claims are not a source of truth. Keep the entire current inbound block.
    if (isProfileFactQuestion(prepared.latestUserText)) prepared = {
      ...prepared, turns: prepared.turns.slice(-1), contextString: "",
    };
    const clean = (text: string) => {
      const conversational = stripServiceOffers(text);
      return forbidsEmoji(request.systemPrompt) ? removeEmoji(conversational) : conversational;
    };
    let reply = clean(await engine.generate(prepared));
    if (reply) return reply;
    // Retry automatically when the entire completion was only a generic service offer.
    // The user should not need to send another message to obtain a real response.
    reply = clean(await engine.generate({
      ...prepared,
      systemPrompt: prepared.systemPrompt + "\nA resposta anterior foi apenas uma oferta genérica de ajuda. Responda diretamente à última mensagem. Para um cumprimento, devolva somente um cumprimento curto.",
    }));
    if (!reply) throw new Error("O modelo retornou apenas frases genéricas de atendimento. Nenhuma foi enviada.");
    return reply;
  }
}
