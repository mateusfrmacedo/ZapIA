import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var store: AppStore
    @EnvironmentObject private var bridge: BridgeClient
    @State private var isApplyingModel = false
    @State private var showDiagnostics = false

    var body: some View {
        Form {
            Section("Inteligência artificial") {
                Picker("Modelo", selection: $store.preferredModelId) {
                    ForEach(bridge.modelStatus.availableModels) { model in
                        Text(model.label).tag(model.id)
                    }
                }.disabled(!bridge.isConnected)
                LabeledContent("Estado", value: bridge.modelStatus.state.label)
                HStack {
                    Button(isApplyingModel ? "Aplicando…" : store.preferredModelId == "apple-intelligence" ? "Usar modelo" : "Preparar Qwen") {
                        isApplyingModel = true
                        let modelId = store.preferredModelId
                        Task {
                            await bridge.configureModel(modelId: modelId)
                            isApplyingModel = false
                        }
                    }.buttonStyle(.borderedProminent)
                        .disabled(!bridge.isConnected || isApplyingModel || bridge.modelStatus.state == .loading)
                    Button("Recarregar") { Task { await bridge.reloadModel() } }
                        .disabled(!bridge.isConnected || isApplyingModel || bridge.modelStatus.state == .loading)
                }
                if bridge.modelStatus.state == .loading {
                    ProgressView("Preparando Qwen…")
                    Text(bridge.modelStatus.memoryNote).font(.caption).foregroundStyle(.secondary)
                } else if bridge.modelStatus.backend != "apple", bridge.modelStatus.state != .ready {
                    Text("Na primeira vez, o app baixa os pesos do modelo. Mantenha o Mac conectado e aguarde Pronto.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if let error = bridge.modelStatus.lastError {
                    Text(error).font(.caption).foregroundStyle(.red)
                }
            }
            Section("Personalidade") {
                Text("Edite o jeito de conversar e acrescente nome, gostos ou outras informações.")
                    .font(.caption).foregroundStyle(.secondary)
                TextEditor(text: $store.systemPromptPT)
                    .font(.body).frame(minHeight: 110)
                    .accessibilityLabel("Instruções para a IA")
                HStack {
                    if bridge.isApplyingPrompt {
                        ProgressView().controlSize(.small)
                    } else if bridge.isPromptApplied(store.systemPromptPT) {
                        Label("Salvo", systemImage: "checkmark").foregroundStyle(.secondary)
                    } else {
                        Text("Salvo no Mac").foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Restaurar padrão") { store.systemPromptPT = AppStore.defaultSystemPromptPT }
                }
                if let error = bridge.promptApplyError {
                    Text(error).font(.caption).foregroundStyle(.red)
                }
            }
            Section {
                DisclosureGroup("Avançado") {
                    Stepper("Contexto: \(store.contextMessageCount) mensagens", value: $store.contextMessageCount, in: 4...40)
                    Stepper("Espera antes de responder: \(store.debounceMs) ms", value: $store.debounceMs, in: 500...10_000, step: 500)
                    Stepper("Intervalo entre respostas: \(store.cooldownMs) ms", value: $store.cooldownMs, in: 0...120_000, step: 1000)
                    Button("Aplicar intervalos") { Task { await bridge.syncPipelineConfigToBridge() } }
                        .disabled(!bridge.isConnected)
                    Text(bridge.modelStatus.memoryNote).font(.caption).foregroundStyle(.secondary)
                    HStack {
                        Button("Atualizar modelo") { Task { await bridge.refreshModelStatus() } }
                            .disabled(!bridge.isConnected)
                        Button("Diagnóstico e atividade") { showDiagnostics = true }
                    }
                    Text("Conexão não oficial do WhatsApp. Há risco de banimento. A IA roda localmente no Mac.")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .padding(12)
        .frame(minWidth: 420, minHeight: 320)
        .navigationTitle("Ajustes")
        .sheet(isPresented: $showDiagnostics) {
            VStack(spacing: 0) {
                HStack {
                    Text("Diagnóstico").font(.headline)
                    Spacer()
                    Button("Fechar") { showDiagnostics = false }.keyboardShortcut(.cancelAction)
                }.padding()
                Divider()
                StatusView()
            }.frame(minWidth: 720, minHeight: 600)
        }
    }
}
