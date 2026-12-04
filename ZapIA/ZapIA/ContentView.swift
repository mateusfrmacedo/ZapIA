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
                OnboardingView(onChooseChats: { selection = .chats })
            case .chats:
                ChatListView()
            case .automation:
                AutomationView()
            case .settings:
                SettingsView()
            }
        }
        .tint(Color.accentColor)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Label(bridge.sessionStatus.state.label, systemImage: "circle.fill")
                    .font(.caption)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                    .layoutPriority(1)
                    .foregroundStyle(bridge.sessionStatus.state.color)
                    .labelStyle(.titleAndIcon)
                    .accessibilityLabel("WhatsApp: \(bridge.sessionStatus.state.label)")
            }
        }
    }
}

private enum SidebarItem: Hashable {
    case onboarding, chats, automation, settings
}

#Preview {
    ContentView().environmentObject(AppStore()).environmentObject(BridgeClient())
}
