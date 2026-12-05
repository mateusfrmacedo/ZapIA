import SwiftUI

/// Entrada simples: QR, estado e uma ação principal, como no FigurinhaZap.
struct OnboardingView: View {
    @EnvironmentObject private var bridge: BridgeClient
    @EnvironmentObject private var store: AppStore

    var onChooseChats: () -> Void = {}

    private var resetPairingButton: some View {
        Button(bridge.isResettingPairing ? "Gerando QR…" : "Desconectar e gerar QR") {
            Task { await bridge.resetPairingAndGenerateQR() }
        }
        .buttonStyle(.bordered).controlSize(.large)
        .disabled(!store.tosRiskAccepted || bridge.isResettingPairing || (bridge.isBootstrapping && !bridge.isConnected))
        .help("Desconecta a conta no app, apaga o pareamento local e solicita outro QR. Seus ajustes são preservados.")
    }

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
                        ProgressView(bridge.isConnected ? "Conectando ao WhatsApp…" : "Iniciando ZapIA…").frame(height: 200)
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
                    .menuStyle(.borderlessButton).fixedSize().disabled(!bridge.isConnected || bridge.isResettingPairing)
                    resetPairingButton
                } else {
                    Text("WhatsApp → Aparelhos conectados → Conectar")
                        .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    HStack {
                        Button("Tentar novamente") {
                            Task {
                                if bridge.isConnected { await bridge.reconnectSession() }
                                else { await bridge.restartBridge() }
                            }
                        }
                        .buttonStyle(.borderedProminent).controlSize(.large)
                        .disabled(!store.tosRiskAccepted || bridge.isBootstrapping || bridge.isResettingPairing)
                        resetPairingButton
                    }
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
                    Text("Digite comandos no WhatsApp").font(.caption).foregroundStyle(.secondary)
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
