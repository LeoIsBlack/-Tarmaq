import Foundation

/// Адрес программы Tarmaq на компьютере. Правила те же, что в Android (ServerAddress.kt).
enum ServerAddress {
    /// Порт, на котором запускается сервер Tarmaq (server/index.js)
    static let defaultPort = 3000

    /// Что ввели руками или отсканировали с QR → «http://192.168.1.10:3000».
    /// nil для всего, что не похоже на адрес: QR накладной «TARMAQ:…», штрихкоды, мусор.
    static func normalize(_ input: String?) -> String? {
        guard var s = input?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty, s.count <= 200 else { return nil }
        s = s.replacingOccurrences(of: "\u{00A0}", with: "")
            .replacingOccurrences(of: " ", with: "")
            .replacingOccurrences(of: ",", with: ".")
        if s.range(of: "^[a-zA-Z][a-zA-Z0-9+.-]*://", options: .regularExpression) == nil { s = "http://" + s }
        guard let parts = URLComponents(string: s),
              let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let rawHost = cleanHost(parts.host)
        else { return nil }

        let ip = canonicalIpv4(rawHost)
        guard ip != nil || isHostname(rawHost) else { return nil }
        let host = ip ?? rawHost

        let port: Int
        if let explicit = parts.port {
            guard (1...65535).contains(explicit) else { return nil }
            port = explicit
        } else if scheme == "https" {
            port = 443
        } else {
            port = isLocal(host) ? defaultPort : 80
        }
        return build(scheme, host, port)
    }

    /// «http://192.168.1.10:3000/pass/x» → «http://192.168.1.10:3000». nil — не http(s)
    static func origin(of url: URL?) -> String? {
        guard let url, let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = cleanHost(url.host)
        else { return nil }
        return build(scheme, canonicalIpv4(host) ?? host, url.port ?? (scheme == "https" ? 443 : 80))
    }

    /// Сохранённый адрес уже разобран: ещё раз подставлять порт 3000 нельзя, порт 80 в нём не пишется
    static func saved(_ value: String?) -> String? {
        value.flatMap { origin(of: URL(string: $0)) }
    }

    /// Для подписи: «192.168.1.10:3000» без http://
    static func display(_ url: String?) -> String {
        (url ?? "").replacingOccurrences(of: "http://", with: "")
    }

    static func build(_ scheme: String, _ host: String, _ port: Int) -> String {
        port == (scheme == "https" ? 443 : 80) ? "\(scheme)://\(host)" : "\(scheme)://\(host):\(port)"
    }

    private static func cleanHost(_ host: String?) -> String? {
        guard var h = host?.lowercased() else { return nil }
        while h.hasSuffix(".") { h.removeLast() }
        return h.isEmpty ? nil : h
    }

    /// «192.168.001.010» → «192.168.1.10»: иначе браузер прочтёт 010 как восьмеричное
    private static func canonicalIpv4(_ host: String) -> String? {
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return nil }
        var numbers: [String] = []
        for part in parts {
            guard (1...3).contains(part.count), part.allSatisfy({ ("0"..."9").contains($0) }),
                  let n = Int(part), n <= 255
            else { return nil }
            numbers.append(String(n))
        }
        return numbers.joined(separator: ".")
    }

    private static func isHostname(_ host: String) -> Bool {
        if host.count > 253 || host.allSatisfy({ $0.isNumber || $0 == "." }) { return false }
        return host.split(separator: ".", omittingEmptySubsequences: false).allSatisfy { label in
            !label.isEmpty && label.count <= 63
                && label.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" }
                && !label.hasPrefix("-") && !label.hasSuffix("-")
        }
    }

    /// Компьютер в локальной сети: там Tarmaq слушает свой порт 3000
    private static func isLocal(_ host: String) -> Bool {
        canonicalIpv4(host) != nil || host == "localhost" || host.hasSuffix(".local") || !host.contains(".")
    }
}
