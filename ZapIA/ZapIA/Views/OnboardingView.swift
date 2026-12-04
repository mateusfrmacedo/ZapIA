import SwiftUI

/// Entrada simples: QR, estado e uma ação principal, como no FigurinhaZap.
struct OnboardingView: View {
    @EnvironmentObject private var bridge: BridgeClient
    @EnvironmentObject private var store: AppStore

    var onChooseChats: () -> Void = {}
    var onCommands: () -> Void = {}

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                Text("ZapIA").font(.largeTitle.bold())
                Group {
                    if bridge.sessionStatus.state == .connected {
                        Image(systemName: "checkmark.message.fill")
                            .font(.system(size: 64)).foregroundStyle(Color.accentColor).frame(height: 120)
                    } else if let qr = bridge.qrPayload, !qr.isEmpty {
                        QRCodeImage(payload: qr, dimension: 240)
                    } else if bridge.isBootstrapping || bridge.sessionStatus.state == .connecting {
                        ProgressView("Conectando…").frame(height: 200)
                    } else {
                        Image(systemName: "qrcode")
                            .font(.system(size: 120)).foregroundStyle(.secondary).frame(height: 200)
                    }
                }
                .frame(maxWidth: .infinity).padding(20)
                .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 20))
                HStack(spacing: 8) {
                    Label(bridge.sessionStatus.state.label, systemImage: "circle.fill")
                        .foregroundStyle(bridge.sessionStatus.state.color)
                    if bridge.sessionStatus.state == .connected, let me = bridge.sessionStatus.me {
                        Text("· \(me.name)").foregroundStyle(.secondary)
                    }
                }.font(.headline)
                if bridge.sessionStatus.state == .connected {
                    Toggle("Ativar respostas e comandos", isOn: Binding(
                        get: { store.autoReplyEnabled },
                        set: { value in Task { await bridge.setGlobalAutoReplyEnabled(value) } }
                    )).disabled(!bridge.isConnected)
                    Button("Escolher conversas", action: onChooseChats)
                        .buttonStyle(.borderedProminent).controlSize(.large)
                    Menu {
                        Button("Reconectar") { Task { await bridge.reconnectSession() } }
                        Button("Desconectar conta", role: .destructive) { Task { await bridge.logoutSession() } }
                    } label: { Label("Conta", systemImage: "ellipsis") }
                    .menuStyle(.borderlessButton).fixedSize().disabled(!bridge.isConnected)
                } else {
                    Text("WhatsApp → Aparelhos conectados → Conectar")
                        .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    Button(bridge.qrPayload == nil ? "Conectar WhatsApp" : "Atualizar QR") {
                        Task {
                            if bridge.isConnected { await bridge.reconnectSession() }
                            else { await bridge.restartBridge() }
                        }
                    }
                    .buttonStyle(.borderedProminent).controlSize(.large)
                    .disabled(!store.tosRiskAccepted || bridge.isBootstrapping)
                }
                if let error = bridge.sessionStatus.lastError ?? bridge.lastError, !error.isEmpty {
                    Text(error).font(.caption).foregroundStyle(.red).textSelection(.enabled)
                }
                if !store.tosRiskAccepted {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("O ZapIA usa uma conexão não oficial (Baileys). O uso pode violar os termos do WhatsApp e resultar em banimento da conta.")
                            .font(.caption).foregroundStyle(.secondary)
                        Toggle("Li e aceito o risco de uso não oficial", isOn: $store.tosRiskAccepted)
                    }
                }
                if bridge.sessionStatus.state == .connected {
                Divider()
                HStack(spacing: 12) {
                    Image(systemName: "photo.on.rectangle.angled").foregroundStyle(Color.accentColor)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Foto ou vídeo + figurinha").font(.headline)
                        Text("Até 7 s · 20 MB").font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Comandos", action: onCommands).buttonStyle(.link)
                }
                }
            }
            .frame(maxWidth: 440).padding(24).frame(maxWidth: .infinity)
        }
        .onAppear {
            Task {
                if !bridge.isConnected, !bridge.isBootstrapping { await bridge.bootstrapOnLaunch() }
            }
        }
    }
}

struct CommandsView: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Comandos").font(.largeTitle.bold())
                Text("Envie no WhatsApp, em uma conversa ativa.")
                    .foregroundStyle(.secondary)
                CommandList()
                Text("Figurinhas: até 7 s / 20 MB. Downloads: até 20 min / 250 MB, de links públicos dos sites aceitos.")
                    .font(.callout).foregroundStyle(.secondary)
            }.padding(28).frame(maxWidth: 640, alignment: .leading)
        }.navigationTitle("Comandos")
    }
}

private struct CommandList: View {
    private let commands = [
        ("figurinha", "Foto ou vídeo na legenda, ou em resposta à mídia. Vídeos mantêm o som."),
        ("figurinha !sem-audio", "Crie uma figurinha sem som."),
        ("figurinha !audio-separado", "Receba também o som do vídeo."),
        ("baixar LINK · download LINK", "Receba como arquivo, sem recompressão. Até 20 min / 250 MB; o bot avisa progresso, estimativa e envio."),
        ("comandos · ajuda", "Veja todas as funções e exemplos do que escrever."),
        ("Conversar com IA", "Escreva normalmente. Requer modo IA ou Menu + IA e modelo Pronto."),
        ("menu · voltar", "Volte às opções do atendimento programado."),
        ("!encerrar", "Só o dono da conta: envie no seu WhatsApp para retomar o bot após atendimento humano."),
        ("/imagem descrição", "Crie uma imagem. Requer ComfyUI."),
        ("/editar descrição", "Edite uma foto respondida. Requer ComfyUI.")
    ]
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            ForEach(commands, id: \.0) { command in
                VStack(alignment: .leading, spacing: 4) {
                    Text(command.0).font(.body.monospaced().weight(.semibold))
                    Text(command.1).font(.callout).foregroundStyle(.secondary)
                }.textSelection(.enabled).padding(.vertical, 8)
                if command.0 != commands.last?.0 { Divider() }
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}
