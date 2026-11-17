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
                Text("Chats")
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

            Text("Escolha as conversas que podem receber respostas automáticas. O controle geral fica em Status.")
                .foregroundStyle(.secondary)
                .padding(.horizontal, 28)
                .padding(.bottom, 8)

            TextField("Buscar por nome ou número", text: $query)
                .textFieldStyle(.roundedBorder)
                .padding(.horizontal, 28)
                .padding(.bottom, 16)

            if !bridge.isConnected {
                ContentUnavailableView(
                    "ZapIA desconectado",
                    systemImage: "antenna.radiowaves.left.and.right",
                    description: Text("Abra Status para conectar o ZapIA.")
                )
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if bridge.sessionStatus.state != .connected && bridge.chats.isEmpty {
                ContentUnavailableView(
                    "WhatsApp desconectado",
                    systemImage: "qrcode",
                    description: Text("Abra Parear e escaneie o código QR com o WhatsApp.")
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
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(chat.name)
                                        .font(.headline)
                                        .lineLimit(1)
                                        .help(chat.name)
                                    if chat.isGroup {
                                        Text("grupo")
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
                                Text(chat.id)
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(.tertiary)
                                    .textSelection(.enabled)
                            }
                            Spacer()
                            Toggle(
                                "Respostas automáticas para \(chat.name)",
                                isOn: Binding(
                                    get: { store.isAutoReplyEnabled(for: chat.id) },
                                    set: { newValue in
                                        Task { await bridge.setAutoReply(chatID: chat.id, enabled: newValue) }
                                    }
                                )
                            )
                            .labelsHidden()
                            .toggleStyle(.switch)
                            .help("Respostas automáticas nesta conversa")
                        }
                        .padding(.vertical, 4)
                    }
                }
                .listStyle(.inset)
            }
        }
    }
}
