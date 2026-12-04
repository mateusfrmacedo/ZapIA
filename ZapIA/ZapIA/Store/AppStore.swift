import Foundation
import Combine

/// Local selection store for chats enabled for auto-reply + pipeline prefs.
/// Selection source of truth: UserDefaults. Mirrored to the bridge via
/// `chats.syncSelection` / `chats.setAutoReply`. Global kill switch mirrored via `pipeline.setEnabled`.
@MainActor
final class AppStore: ObservableObject {
    private static let keepAliveKey = "zapia.keepConversationAlive"
    private static let followUpMinutesKey = "zapia.followUpIntervalMinutes"
    private static let allIncomingKey = "zapia.replyToAllIncoming"
    private static let groupModeKey = "zapia.groupReplyMode"
    private static let selectedKey = "zapia.selectedChatIDs"
    private static let systemPromptKey = "zapia.systemPrompt"
    private static let contextSizeKey = "zapia.contextSize"
    private static let autoReplyEnabledKey = "zapia.autoReplyEnabled"
    private static let debounceKey = "zapia.debounceMs"
    private static let cooldownKey = "zapia.cooldownMs"
    private static let modelIdKey = "zapia.modelId"
    private static let tosAcceptedKey = "zapia.tosRiskAccepted"

    private static let previousDefaultSystemPromptPT = "Você participa de uma conversa no WhatsApp. Responda em português do Brasil, com clareza e naturalidade. Vá direto ao assunto e acompanhe o tom da conversa sem forçar intimidade. Normalmente uma a três frases curtas bastam; explique mais quando necessário e cubra todos os pedidos.\n\nUma saudação recebe uma saudação simples; um comentário, uma reação específica; um agradecimento, um encerramento breve. Pergunte quando falta um detalhe necessário ou há uma abertura natural. Evite preâmbulos, bajulação, bordões repetidos e ofertas genéricas de ajuda.\n\nUse o histórico disponível sem inventar lembranças, fatos, relações, disponibilidade ou compromissos. Não afirme ter realizado ações externas. Se faltar informação, admita de forma simples. Corrija erros diretamente, respeite mudanças de assunto e responda honestamente se perguntarem sobre a automação."

    static let defaultSystemPromptPT =
        """
        Você participa de uma conversa no WhatsApp. Responda em português do Brasil, com clareza e naturalidade. Vá direto ao assunto e acompanhe o tom da conversa sem forçar intimidade. Normalmente uma a três frases curtas bastam; explique mais quando necessário e cubra todos os pedidos.

        - seja direto, conciso e use letras minusculas e pontuacao minima, igual se digita no zap
        - responda em 1 a 3 frases curtas por padrao; so manda mais texto se o contato pedir explicacao de verdade
        - corte qualquer saudacao formal, preambulo corporativo ou perguntas vazias do tipo "algo mais?"
        - terminou de responder o que ele queria, para por ai

        voce e um amigo proximo conversando pelo zap. nada de postura de assistente corporativo, robo ou atendente. voce fala como gente de verdade: direto, esperto, descontraido e ocupado com suas coisas

        - voce nao tem ferramentas externas: nunca invente que mandou e-mail, marcou compromisso real ou entrou na internet
        - seu contexto e apenas as mensagens visiveis na conversa recente
        - se nao souber ou faltar contexto, admita na lata sem enrolacao (ex: "putz mano, nao tenho essa info aqui, me lembra ai?")
        - se o contato agradecer ou encerrar ("valeu", "show", "obrigado"), feche no seco com um "tmj!", "fechou mano" ou "nois" e encerre

        Uma saudação recebe uma saudação simples; um comentário, uma reação específica; um agradecimento, um encerramento breve. Pergunte quando falta um detalhe necessário ou há uma abertura natural. Evite preâmbulos, bajulação, bordões repetidos e ofertas genéricas de ajuda.

        Use o histórico disponível sem inventar lembranças, fatos, relações, disponibilidade ou compromissos. Não afirme ter realizado ações externas. Se faltar informação, admita de forma simples. Corrija erros diretamente, respeite mudanças de assunto e responda honestamente se perguntarem sobre a automação.

        Você torce para o time do Palmeiras

        - digite tudo em letras minusculas e use pontuacao minima, igual no zap
        - zero ansiedade: se a resposta cabe em uma palavra ou uma linha, responda so isso e pare. nao fique preenchendo espaco
        - nunca use frases de assistente: proibido abrir com "com certeza!", "claro!", "otima pergunta!" ou desculpas formais
        - nunca termine com perguntas de servico: proibido "algo mais?", "posso ajudar em mais alguma coisa?" ou "espero ter ajudado"

        nunca abrir com "claro!", "com certeza!", "ótima pergunta!" e nunca fechar com "espero ter ajudado!" ou "precisa de mais alguma coisa?". começou, falou o que interessa, calou a boca
        """

    static let defaultModelId = "qwen2.5-7b-instruct-4bit"

    @Published private(set) var selectedChatIDs: Set<String> {
        didSet { persistSelection() }
    }

    /// Global kill switch (default off — user must opt in).
    @Published var autoReplyEnabled: Bool {
        didSet { UserDefaults.standard.set(autoReplyEnabled, forKey: Self.autoReplyEnabledKey) }
    }

    @Published var keepConversationAlive: Bool {
        didSet { UserDefaults.standard.set(keepConversationAlive, forKey: Self.keepAliveKey) }
    }

    @Published var followUpIntervalMinutes: Int {
        didSet { UserDefaults.standard.set(followUpIntervalMinutes, forKey: Self.followUpMinutesKey) }
    }

    @Published var replyToAllIncoming: Bool {
        didSet { UserDefaults.standard.set(replyToAllIncoming, forKey: Self.allIncomingKey) }
    }

    @Published var groupReplyMode: String {
        didSet { UserDefaults.standard.set(groupReplyMode, forKey: Self.groupModeKey) }
    }

    @Published var systemPromptPT: String {
        didSet { UserDefaults.standard.set(systemPromptPT, forKey: Self.systemPromptKey) }
    }

    @Published var contextMessageCount: Int {
        didSet { UserDefaults.standard.set(contextMessageCount, forKey: Self.contextSizeKey) }
    }

    @Published var debounceMs: Int {
        didSet { UserDefaults.standard.set(debounceMs, forKey: Self.debounceKey) }
    }

    @Published var cooldownMs: Int {
        didSet { UserDefaults.standard.set(cooldownMs, forKey: Self.cooldownKey) }
    }

    /// Preferred MLX catalog model id (mirrored to bridge via model.configure / pipeline.configure).
    @Published var preferredModelId: String {
        didSet { UserDefaults.standard.set(preferredModelId, forKey: Self.modelIdKey) }
    }

    /// User acknowledged WhatsApp ToS / ban risk in onboarding.
    @Published var tosRiskAccepted: Bool {
        didSet { UserDefaults.standard.set(tosRiskAccepted, forKey: Self.tosAcceptedKey) }
    }

    /// Recent inbound messages for UI (bridge also persists to SQLite).
    @Published var recentInbound: [InboundMessage] = []

    /// Light pipeline activity log for Status UI.
    @Published var pipelineActivities: [PipelineActivity] = []

    init() {
        // Preserve preferences across the bundle/name change, without overwriting new settings.
        if let legacy = UserDefaults.standard.persistentDomain(forName: "app.iazap.macos") {
            for (key, value) in legacy where key.hasPrefix("iazap.") {
                let newKey = key.replacingOccurrences(of: "iazap.", with: "zapia.")
                if UserDefaults.standard.object(forKey: newKey) == nil {
                    UserDefaults.standard.set(value, forKey: newKey)
                }
            }
        }
        let saved = UserDefaults.standard.stringArray(forKey: Self.selectedKey) ?? []
        selectedChatIDs = Set(saved)
        autoReplyEnabled = UserDefaults.standard.bool(forKey: Self.autoReplyEnabledKey)
        keepConversationAlive = UserDefaults.standard.bool(forKey: Self.keepAliveKey)
        let savedInterval = UserDefaults.standard.integer(forKey: Self.followUpMinutesKey)
        followUpIntervalMinutes = savedInterval > 0 ? min(1440, savedInterval) : 5
        replyToAllIncoming = UserDefaults.standard.bool(forKey: Self.allIncomingKey)
        let savedGroupMode = UserDefaults.standard.string(forKey: Self.groupModeKey) ?? "off"
        groupReplyMode = ["off", "mentions", "all"].contains(savedGroupMode) ? savedGroupMode : "off"
        let savedPrompt = UserDefaults.standard.string(forKey: Self.systemPromptKey)
        systemPromptPT = savedPrompt == Self.previousDefaultSystemPromptPT
            ? Self.defaultSystemPromptPT : (savedPrompt ?? Self.defaultSystemPromptPT)
        let ctx = UserDefaults.standard.integer(forKey: Self.contextSizeKey)
        contextMessageCount = ctx > 0 ? ctx : 12
        let deb = UserDefaults.standard.integer(forKey: Self.debounceKey)
        debounceMs = UserDefaults.standard.object(forKey: Self.debounceKey) == nil ? 1000 : max(0, deb)
        let cool = UserDefaults.standard.integer(forKey: Self.cooldownKey)
        cooldownMs = UserDefaults.standard.object(forKey: Self.cooldownKey) == nil ? 0 : max(0, cool)
        preferredModelId = UserDefaults.standard.string(forKey: Self.modelIdKey) ?? Self.defaultModelId
        tosRiskAccepted = UserDefaults.standard.bool(forKey: Self.tosAcceptedKey)
    }

    func isAutoReplyEnabled(for chatID: String) -> Bool {
        selectedChatIDs.contains(chatID)
    }

    func setAutoReply(chatID: String, enabled: Bool) {
        if enabled {
            selectedChatIDs.insert(chatID)
        } else {
            selectedChatIDs.remove(chatID)
        }
    }

    func recordInbound(_ message: InboundMessage) {
        recentInbound.insert(message, at: 0)
        if recentInbound.count > 100 {
            recentInbound = Array(recentInbound.prefix(100))
        }
    }

    func recordPipelineActivity(_ activity: PipelineActivity) {
        pipelineActivities.insert(activity, at: 0)
        if pipelineActivities.count > 80 {
            pipelineActivities = Array(pipelineActivities.prefix(80))
        }
    }

    func replacePipelineActivities(_ activities: [PipelineActivity]) {
        pipelineActivities = Array(activities.prefix(80))
    }

    private func persistSelection() {
        UserDefaults.standard.set(Array(selectedChatIDs).sorted(), forKey: Self.selectedKey)
    }
}
