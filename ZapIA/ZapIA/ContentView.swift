import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var bridge: BridgeClient
    @State private var selection: SidebarItem? = .onboarding

    var body: some View {
        NavigationSplitView {
            List(selection: $selection) {
                Section {
                    Label("Início", systemImage: "house").tag(SidebarItem.onboarding)
                    Label("Conversas", systemImage: "bubble.left.and.bubble.right").tag(SidebarItem.chats)
                    Label("Atendimento", systemImage: "list.bullet.rectangle").tag(SidebarItem.automation)
                    Label("Comandos", systemImage: "command").tag(SidebarItem.commands)
                }
                Section {
                    Label("Ajustes", systemImage: "gearshape").tag(SidebarItem.settings)
                }
            }
            .navigationTitle("ZapIA")
            .listStyle(.sidebar)
            .navigationSplitViewColumnWidth(min: 170, ideal: 190, max: 230)
        } detail: {
            switch selection ?? .onboarding {
            case .onboarding:
                OnboardingView(onChooseChats: { selection = .chats }, onCommands: { selection = .commands })
            case .chats:
                ChatListView()
            case .automation:
                AutomationView()
            case .commands:
                CommandsView()
            case .settings:
                SettingsView()
            }
        }
        .tint(Color.accentColor)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Label(bridge.sessionStatus.state.label, systemImage: "circle.fill")
                    .font(.caption)
                    .foregroundStyle(bridge.sessionStatus.state.color)
                    .labelStyle(.titleAndIcon)
                    .accessibilityLabel("WhatsApp: \(bridge.sessionStatus.state.label)")
            }
        }
    }
}

private enum SidebarItem: Hashable {
    case onboarding, chats, automation, commands, settings
}

#Preview {
    ContentView().environmentObject(AppStore()).environmentObject(BridgeClient())
}
