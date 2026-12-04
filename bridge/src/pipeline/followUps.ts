const TOPICS = ["música", "filmes e séries", "comida", "futebol", "jogos", "tecnologia", "viagens", "curiosidades do cotidiano"];

export const KEEP_CONVERSATION_PROMPT = "Modo manter conversa ativa ligado: acompanhe o assunto e, quando houver um gancho natural, dê continuidade com um comentário específico ou uma pergunta curta. Evite despedidas automáticas e perguntas de atendimento. Não invente fatos, interesses, lembranças ou ações externas.";

export function followUpPrompt(previousTopic?: string): { topic: string; text: string } {
  const candidates = TOPICS.filter(topic => topic !== previousTopic);
  const topic = candidates[Math.floor(Math.random() * candidates.length)]!;
  return { topic, text: `A pessoa não respondeu desde a última mensagem. Escreva somente a próxima mensagem para retomar esta conversa, usando o histórico real acima. Não há uma nova mensagem do contato: não finja que houve. Em uma ou duas frases curtas, retome um detalhe concreto do assunto ou introduza um gancho novo sobre ${topic} se combinar com o contexto. Varie os assuntos e não repita perguntas ou mensagens anteriores. Não cobre resposta, não diga que a pessoa sumiu e não invente notícias atuais, preferências, lembranças ou ações externas. Mantenha a personalidade configurada, sem saudação formal, despedida ou oferta genérica de ajuda.` };
}
