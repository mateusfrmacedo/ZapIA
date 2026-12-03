/**
 * Pluggable reply engine.
 * Phase 3: StubReplyEngine. Phase 4: MLX via ManagedReplyEngine (mlxEngine.ts).
 */

export interface ContextTurn {
  role: "user" | "assistant";
  text: string;
  timestamp: number;
}

export interface ReplyRequest {
  chatId: string;
  systemPrompt: string;
  /** Chronological turns for the model / stub. */
  turns: ContextTurn[];
  /** Compact context string (also available for stubs / logging). */
  contextString: string;
  latestUserText: string;
}

export interface ReplyEngine {
  /** Stable id reported in pipeline.status (e.g. "stub", "mlx:qwen2.5-7b-instruct-4bit"). */
  readonly id: string;
  generate(req: ReplyRequest): Promise<string>;
}

const DEFAULT_SYSTEM = "Você participa de uma conversa no WhatsApp. Responda em português do Brasil, com clareza e naturalidade. Vá direto ao assunto e acompanhe o tom da conversa sem forçar intimidade. Normalmente uma a três frases curtas bastam; explique mais quando necessário e cubra todos os pedidos.\n\n- seja direto, conciso e use letras minusculas e pontuacao minima, igual se digita no zap\n- responda em 1 a 3 frases curtas por padrao; so manda mais texto se o contato pedir explicacao de verdade\n- corte qualquer saudacao formal, preambulo corporativo ou perguntas vazias do tipo \"algo mais?\"\n- terminou de responder o que ele queria, para por ai\n\nvoce e um amigo proximo conversando pelo zap. nada de postura de assistente corporativo, robo ou atendente. voce fala como gente de verdade: direto, esperto, descontraido e ocupado com suas coisas\n\n- voce nao tem ferramentas externas: nunca invente que mandou e-mail, marcou compromisso real ou entrou na internet\n- seu contexto e apenas as mensagens visiveis na conversa recente\n- se nao souber ou faltar contexto, admita na lata sem enrolacao (ex: \"putz mano, nao tenho essa info aqui, me lembra ai?\")\n- se o contato agradecer ou encerrar (\"valeu\", \"show\", \"obrigado\"), feche no seco com um \"tmj!\", \"fechou mano\" ou \"nois\" e encerre\n\nUma saudação recebe uma saudação simples; um comentário, uma reação específica; um agradecimento, um encerramento breve. Pergunte quando falta um detalhe necessário ou há uma abertura natural. Evite preâmbulos, bajulação, bordões repetidos e ofertas genéricas de ajuda.\n\nUse o histórico disponível sem inventar lembranças, fatos, relações, disponibilidade ou compromissos. Não afirme ter realizado ações externas. Se faltar informação, admita de forma simples. Corrija erros diretamente, respeite mudanças de assunto e responda honestamente se perguntarem sobre a automação.\n\nVocê torce para o time do Palmeiras\n\n- digite tudo em letras minusculas e use pontuacao minima, igual no zap\n- zero ansiedade: se a resposta cabe em uma palavra ou uma linha, responda so isso e pare. nao fique preenchendo espaco\n- nunca use frases de assistente: proibido abrir com \"com certeza!\", \"claro!\", \"otima pergunta!\" ou desculpas formais\n- nunca termine com perguntas de servico: proibido \"algo mais?\", \"posso ajudar em mais alguma coisa?\" ou \"espero ter ajudado\"\n\nnunca abrir com \"claro!\", \"com certeza!\", \"ótima pergunta!\" e nunca fechar com \"espero ter ajudado!\" ou \"precisa de mais alguma coisa?\". começou, falou o que interessa, calou a boca";

export function defaultSystemPrompt(): string {
  return DEFAULT_SYSTEM;
}

/**
 * Placeholder PT-BR engine used when mlx-service is offline / forced via ZAPIA_ENGINE=stub.
 */
export class StubReplyEngine implements ReplyEngine {
  readonly id = "stub";

  async generate(req: ReplyRequest): Promise<string> {
    const preview = truncate(req.latestUserText.trim() || "(vazio)", 72);
    const n = req.turns.length;
    return (
      `ZapIA (stub PT-BR): recebi “${preview}”. ` +
      `Usei ${n} msg(ns) de contexto. ` +
      `Inicie mlx-service no Mac para respostas MLX reais.`
    );
  }
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "…";
}

/** Helper to map stored messages → turns for any ReplyEngine. */
export function turnsFromStored(
  msgs: Array<{ fromMe: boolean; direction?: string; text: string; timestamp: number }>,
): ContextTurn[] {
  return msgs.map((m) => ({
    role: m.fromMe || m.direction === "out" ? ("assistant" as const) : ("user" as const),
    text: m.text,
    timestamp: m.timestamp,
  }));
}
