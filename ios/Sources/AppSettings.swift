import UIKit

/// Настройки, которые хранит само приложение
enum AppSettings {
    private static let serverKey = "server"
    private static let screenOnKey = "screenOn"

    /// Адрес программы, например «http://192.168.1.10:3000». nil — ещё не подключались
    static var server: String? {
        get { ServerAddress.saved(UserDefaults.standard.string(forKey: serverKey)) }
        set { UserDefaults.standard.set(newValue, forKey: serverKey) }
    }

    static var screenOn: Bool {
        get { UserDefaults.standard.bool(forKey: screenOnKey) }
        set { UserDefaults.standard.set(newValue, forKey: screenOnKey) }
    }

    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0"
    }

    static var build: Int {
        Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 1
    }
}

extension UIColor {
    /// Фон программы, как в client/src/index.css
    static let tarmaqFill = UIColor(named: "LaunchBackground") ?? .systemGroupedBackground
}
