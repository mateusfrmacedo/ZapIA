import SwiftUI

struct ChatListView: View {
    @EnvironmentObject private var bridge: BridgeClient
    @EnvironmentObject private var store: AppStore
    @State private var filterGroups = true
    @State private var query = ""

    private var searchTerm: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var visibleChats: [ChatSummary] {
        let term = searchTerm
        return bridge.chats.filter { chat in
            if filterGroups && chat.isGroup { return false }
            return term.isEmpty || chat.name.localizedStandardContains(term) || chat.id.localizedStandardContains(term)
        }
    }

    var body: some View {
        let chats = visibleChats
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Conversas")
                    .font(.largeTitle.weight(.semibold))
                Spacer()
                Toggle("Ocultar grupos", isOn: $filterGroups)
                    .toggleStyle(.checkbox)
                Button {
                    Task { await bridge.refreshChats() }
                } label: {
                    Label("Atualizar", systemImage: "arrow.clockwise")
                }
                .disabled(!bridge.isConnected)
            }
            .padding([.horizontal, .top], 28)
            .padding(.bottom, 12)

            HStack {
                Text(store.replyToAllIncoming ? "Todos os chats" : "\(store.selectedChatIDs.count) selecionadas").foregroundStyle(.secondary)
                Spacer()
                Toggle("Respostas e comandos", isOn: Binding(
                    get: { store.autoReplyEnabled },
                    set: { value in Task { await bridge.setGlobalAutoReplyEnabled(value) } }
                )).toggleStyle(.switch).disabled(!bridge.isConnected)
            }
            .padding(.horizontal, 28).padding(.bottom, 16)

            VStack(alignment: .leading, spacing: 12) {
                Toggle("Responder a todos", isOn: Binding(
                    get: { store.replyToAllIncoming },
                    set: { value in Task { await bridge.setAllIncomingEnabled(value) } }
                )).toggleStyle(.switch)
                Text("Inclui novas conversas. Os grupos seguem a opção abaixo.")
                    .font(.caption).foregroundStyle(.secondary)
                Picker("Grupos", selection: Binding(
                    get: { store.groupReplyMode },
                    set: { value in Task { await bridge.setGroupReplyMode(value) } }
                )) {
                    Text("Não responder").tag("off")
                    Text("Só quando mencionado").tag("mentions")
                    Text("Responder sempre").tag("all")
                }.pickerStyle(.menu)
                Divider()
                Toggle("Manter conversa ativa", isOn: Binding(
                    get: { store.keepConversationAlive },
                    set: { value in Task { await bridge.setKeepConversationAlive(value) } }
                )).toggleStyle(.switch)
                if store.keepConversationAlive {
                    Stepper("Puxar assunto após \(store.followUpIntervalMinutes) min sem resposta", value: Binding(
                        get: { store.followUpIntervalMinutes },
                        set: { value in Task { await bridge.setFollowUpInterval(value) } }
                    ), in: 1...1440)
                    Text("Usa o histórico e varia os assuntos até você desligar. Vale nas conversas ativas e em grupos no modo Responder sempre. Requer IA pronta e app aberto.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .disabled(!bridge.isConnected)
            .padding(16)
            .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 28).padding(.bottom, 16)

            TextField("Buscar por nome ou número", text: $query)
                .textFieldStyle(.roundedBorder)
                .padding(.horizontal, 28)
                .padding(.bottom, 16)

            if !bridge.isConnected {
                ContentUnavailableView(
                    "ZapIA desconectado",
                    systemImage: "antenna.radiowaves.left.and.right",
                    description: Text("Conecte o WhatsApp em Início.")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if bridge.sessionStatus.state != .connected && bridge.chats.isEmpty {
                ContentUnavailableView(
                    "WhatsApp desconectado",
                    systemImage: "qrcode",
                    description: Text("Escaneie o QR em Início.")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if bridge.chats.isEmpty {
                ContentUnavailableView(
                    "Nenhuma conversa ainda",
                    systemImage: "bubble.left",
                    description: Text("Clique em Atualizar ou envie uma mensagem pelo WhatsApp.")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if chats.isEmpty {
                ContentUnavailableView {
                    Label("Nenhuma conversa encontrada", systemImage: "magnifyingglass")
                } description: {
                    Text("Ajuste a busca ou exiba os grupos.")
                } actions: {
                    if !searchTerm.isEmpty {
                        Button("Limpar busca") { query = "" }
                    }
                    if filterGroups {
                        Button("Exibir grupos") { filterGroups = false }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List {
                    ForEach(chats) { chat in
                        HStack(alignment: .center, spacing: 12) {
                            Image(systemName: chat.isGroup ? "person.2.fill" : "person.fill")
                                .font(.body).foregroundStyle(Color.accentColor)
                                .frame(width: 40, height: 40)
                                .background(Color.accentColor.opacity(0.08), in: Circle())
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(chat.name)
                                        .font(.headline)
                                        .lineLimit(1)
                                        .help("\(chat.name) · \(chat.id)")
                                    if chat.isGroup {
                                        Text(store.groupReplyMode == "off" ? "Grupo · desativado" : store.groupReplyMode == "mentions" ? "Grupo · só menções" : "Grupo")
                                            .font(.caption2)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(Color.secondary.opacity(0.15))
                                            .clipShape(RoundedRectangle(cornerRadius: 4))
                                    }
                                }
                                if let preview = chat.lastMessagePreview {
                                    Text(preview)
                                        .font(.subheadline)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                            }
                            Spacer()
                            Toggle(
                                "Respostas automáticas para \(chat.name)",
                                isOn: Binding(
                                    get: { (!chat.isGroup || store.groupReplyMode != "off") && (store.replyToAllIncoming || store.isAutoReplyEnabled(for: chat.id)) },
                                    set: { newValue in
                                        Task { await bridge.setAutoReply(chatID: chat.id, enabled: newValue) }
                                    }
                                )
                            )
                            .labelsHidden()
                            .disabled(store.replyToAllIncoming || (chat.isGroup && store.groupReplyMode == "off") || !bridge.isConnected)
                            .toggleStyle(.switch)
                            .help("Respostas automáticas nesta conversa")
                        }
                        .padding(.vertical, 8)
                    }
                }
                .listStyle(.inset)
            }
        }
        .navigationTitle("Conversas")
    }
}
