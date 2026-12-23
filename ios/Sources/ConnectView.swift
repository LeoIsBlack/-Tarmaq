import SwiftUI
import UIKit

@MainActor
final class ConnectModel: ObservableObject {
    @Published var found: [ServerInfo] = []
    @Published var searching = false
    @Published var network: String?
    @Published var address = ""
    @Published var checking: String?
    @Published var message: String?
    /// Адрес правильный, но программа по нему не ответила: его можно сохранить как есть
    @Published var unreachable: String?

    private var search: Task<Void, Never>?
    private var probe: Task<Void, Never>?

    func startSearch() {
        search?.cancel()
        found = []
        searching = true
        network = LanDiscovery.networkPrefix().map { $0 + "x" }
        let known = [AppSettings.server].compactMap { $0 }
        search = Task { [weak self] in
            await LanDiscovery.scan(first: known) { [weak self] info in
                guard let self, !Task.isCancelled, !self.found.contains(info) else { return }
                self.found.append(info)
            }
            if !Task.isCancelled { self?.searching = false }
        }
    }

    func stop() {
        search?.cancel()
        probe?.cancel()
        checking = nil
        search = nil
        searching = false
    }

    func check(_ input: String, fromQr: Bool, onPicked: @escaping (String) -> Void) {
        message = nil
        unreachable = nil
        guard let url = ServerAddress.normalize(input) else {
            message = fromQr
                ? "Это не QR-код адреса программы. Отсканируйте QR из раздела «Телефоны и ТСД» на компьютере."
                : "Это не похоже на адрес. Введите его как на экране компьютера, например 192.168.1.10:3000"
            return
        }
        checking = url
        probe?.cancel()
        probe = Task {
            let info = await ServerProbe.probe(url)
            guard !Task.isCancelled else { return }
            checking = nil
            if info != nil {
                onPicked(url)
            } else {
                message = "Не удалось открыть \(ServerAddress.display(url)). Проверьте адрес и что программа Tarmaq запущена на компьютере."
                unreachable = url
            }
        }
    }
}

struct ConnectView: View {
    let onPicked: (String) -> Void

    @StateObject private var model = ConnectModel()
    @State private var scanning = false
    @State private var scanned: ScanResult?
    @State private var cameraDenied = false
    @FocusState private var addressFocused: Bool

    var body: some View {
        Form {
            Section {
                ForEach(model.found) { info in
                    Button { onPicked(info.url) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(info.company.isEmpty ? "Tarmaq" : info.company).foregroundColor(.primary)
                            Text(caption(info)).font(.subheadline).foregroundColor(.secondary)
                        }
                    }
                }
                if model.searching {
                    HStack(spacing: 12) {
                        ProgressView()
                        Text(model.network.map { "Ищем Tarmaq в сети \($0)…" } ?? "Ищем Tarmaq…")
                            .foregroundColor(.secondary)
                    }
                } else {
                    if model.found.isEmpty { Text(emptyText).foregroundColor(.secondary) }
                    Button("Искать снова") { model.startSearch() }
                    if model.found.isEmpty { Button("Открыть доступы Tarmaq") { openSystemSettings() } }
                }
            } header: {
                Text("Найдено в сети")
            } footer: {
                Text("iPhone должен быть в той же сети Wi‑Fi, что и компьютер с программой Tarmaq.")
            }

            Section {
                Button { scanning = true } label: { Label("Сканировать QR с компьютера", systemImage: "qrcode.viewfinder") }
            } footer: {
                Text("QR-код на компьютере: «Отчёты и настройки», раздел «Телефоны и ТСД».")
            }

            Section {
                TextField("Например, 192.168.1.10:3000", text: $model.address)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.go)
                    .focused($addressFocused)
                    .onSubmit { connectTyped() }
                Button("Подключить") { connectTyped() }
                    .disabled(model.address.isEmpty || model.checking != nil)
            } header: {
                Text("Адрес вручную")
            }

            if let checking = model.checking {
                Section {
                    HStack(spacing: 12) {
                        ProgressView()
                        Text("Проверяем \(ServerAddress.display(checking))…").foregroundColor(.secondary)
                    }
                }
            }
            if let message = model.message {
                Section {
                    Text(message)
                    if let url = model.unreachable {
                        Button("Сохранить этот адрес всё равно") { onPicked(url) }
                    }
                }
            }
        }
        .navigationTitle("Подключение")
        .onAppear { model.startSearch() }
        .onDisappear { model.stop() }
        // Первый поиск идёт, пока iPhone спрашивает доступ к сети, и ничего не находит: после ответа ищем снова
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            if model.found.isEmpty && !scanning { model.startSearch() }
        }
        .fullScreenCover(isPresented: $scanning, onDismiss: handleScan) {
            ScannerView(title: "QR-код с экрана компьютера") { result in
                scanned = result
                scanning = false
            }
            .ignoresSafeArea()
        }
        .alert("Нет доступа к камере", isPresented: $cameraDenied) {
            Button("Открыть настройки") { openSystemSettings() }
            Button("Закрыть", role: .cancel) {}
        } message: {
            Text("Разрешите камеру для Tarmaq в настройках iPhone.")
        }
    }

    private var emptyText: String {
        guard let network = model.network else {
            return "iPhone не подключён к Wi‑Fi. Подключитесь к сети склада и нажмите «Искать снова»."
        }
        return "В сети \(network) программа не найдена. Проверьте, что Tarmaq запущен на компьютере, а в доступах Tarmaq на iPhone включена «Локальная сеть»."
    }

    private func caption(_ info: ServerInfo) -> String {
        let address = ServerAddress.display(info.url)
        return info.url == AppSettings.server ? "\(address), подключено сейчас" : address
    }

    private func handleScan() {
        switch scanned {
        case .code(let code): model.check(code, fromQr: true, onPicked: onPicked)
        case .denied: cameraDenied = true
        default: break
        }
        scanned = nil
    }

    private func connectTyped() {
        guard !model.address.isEmpty else { return }
        addressFocused = false
        model.check(model.address, fromQr: false, onPicked: onPicked)
    }
}

/// Страница Tarmaq в настройках iPhone: камера, локальная сеть
@MainActor
func openSystemSettings() {
    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
}
