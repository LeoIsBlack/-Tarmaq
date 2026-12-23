import SwiftUI
import UIKit

struct SettingsView: View {
    let onPicked: (String) -> Void
    let onClose: () -> Void

    @State private var screenOn = AppSettings.screenOn

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    NavigationLink {
                        ConnectView(onPicked: onPicked)
                    } label: {
                        LabeledContent("Адрес", value: AppSettings.server.map { ServerAddress.display($0) } ?? "Не выбран")
                    }
                } header: {
                    Text("Программа на компьютере")
                } footer: {
                    Text("Закрепите IP-адрес компьютера в настройках роутера. Если адрес сменится, придётся войти заново, а неотправленные накладные останутся на старом адресе.")
                }

                Section {
                    Toggle("Не гасить экран", isOn: $screenOn)
                        .onChange(of: screenOn) { value in
                            AppSettings.screenOn = value
                            UIApplication.shared.isIdleTimerDisabled = value
                        }
                    Button("Доступ к камере и сети") { openSystemSettings() }
                }

                Section("О приложении") {
                    LabeledContent("Версия", value: AppSettings.version)
                    LabeledContent("iOS", value: UIDevice.current.systemVersion)
                }
            }
            .navigationTitle("Настройки приложения")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Готово", action: onClose) }
            }
        }
    }
}
