import SwiftUI

@MainActor
final class StatusModel: ObservableObject {
    enum Phase: Equatable {
        case connecting
        case failed(address: String, reason: String)
    }

    @Published var phase: Phase = .connecting
}

/// Экран поверх программы, пока она открывается или когда нет связи
struct StatusView: View {
    @ObservedObject var model: StatusModel
    let onRetry: () -> Void
    let onFind: () -> Void
    let onSettings: () -> Void

    var body: some View {
        ZStack {
            switch model.phase {
            case .connecting:
                Color("LaunchBackground")
                    .overlay {
                        Image("Symbol")
                            .resizable()
                            .scaledToFit()
                            .frame(width: 96, height: 96)
                            .accessibilityLabel("Загрузка Tarmaq")
                    }
                    .ignoresSafeArea()
            case .failed(let address, let reason):
                Color(uiColor: .tarmaqFill).ignoresSafeArea()
                ScrollView {
                    VStack(spacing: 16) {
                        Image("Symbol")
                            .resizable()
                            .scaledToFit()
                            .frame(width: 72, height: 72)
                            .accessibilityHidden(true)
                        failed(address, reason)
                    }
                    .frame(maxWidth: 420)
                    .padding(24)
                    .padding(.top, 80)
                    .frame(maxWidth: .infinity)
                }
            }
        }
    }

    @ViewBuilder
    private func failed(_ address: String, _ reason: String) -> some View {
        Text("Нет связи с Tarmaq").font(.title2.bold())
        Text("Не удаётся открыть \(address). Проверьте, что компьютер с программой Tarmaq включён, а iPhone подключён к той же сети Wi‑Fi.")
            .multilineTextAlignment(.center)
        Text("Причина: \(reason)").font(.footnote).foregroundColor(.secondary).multilineTextAlignment(.center)
        VStack(spacing: 10) {
            Button(action: onRetry) { Text("Повторить").frame(maxWidth: .infinity) }
                .buttonStyle(.borderedProminent)
            Button(action: onFind) { Text("Найти программу в сети").frame(maxWidth: .infinity) }
                .buttonStyle(.bordered)
            Button("Настройки приложения", action: onSettings).padding(.top, 6)
        }
        .controlSize(.large)
        .padding(.top, 8)
        Text("Пробуем подключиться каждые 5 секунд").font(.footnote).foregroundColor(.secondary)
    }
}
