import Foundation

/// Программа Tarmaq, найденная по адресу
struct ServerInfo: Identifiable, Equatable {
    let url: String
    let company: String
    var id: String { url }
}

enum ServerProbe {
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: config)
    }()

    /// Отвечает ли по адресу программа Tarmaq
    static func probe(_ base: String, timeout: TimeInterval = 4) async -> ServerInfo? {
        guard let hello = await get(base + "/api/public/hello", timeout) else { return nil }
        if let json = hello.json, hello.status == 200 {
            guard json["app"] as? String == "tarmaq" else { return nil }
            return ServerInfo(url: base, company: json["company"] as? String ?? "")
        }
        // Компьютер со старой версией программы: узнаём её по ответу входа сотрудников
        guard let me = await get(base + "/api/auth/me", timeout), me.status == 200, me.json?["enabled"] != nil else { return nil }
        let staff = await get(base + "/api/auth/staff", timeout)
        return ServerInfo(url: base, company: staff?.json?["company_name"] as? String ?? "")
    }

    private static func get(_ address: String, _ timeout: TimeInterval) async -> (status: Int, json: [String: Any]?)? {
        guard let url = URL(string: address) else { return nil }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        guard let (data, response) = try? await session.data(for: request),
              let http = response as? HTTPURLResponse
        else { return nil }
        return (http.statusCode, (try? JSONSerialization.jsonObject(with: data)) as? [String: Any])
    }
}

/// Поиск программы в сети Wi‑Fi: опрашиваем соседние адреса на порту 3000
enum LanDiscovery {
    /// Адрес этого устройства в Wi‑Fi (en0) или в сети режима модема (bridge100)
    static func ownAddress() -> String? {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0 else { return nil }
        defer { freeifaddrs(list) }
        var found: [String: String] = [:]
        var cursor = list
        while let item = cursor {
            let entry = item.pointee
            cursor = entry.ifa_next
            guard let address = entry.ifa_addr, address.pointee.sa_family == UInt8(AF_INET) else { continue }
            var buffer = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &buffer, socklen_t(buffer.count), nil, 0, NI_NUMERICHOST) == 0
            else { continue }
            found[String(cString: entry.ifa_name)] = String(cString: buffer)
        }
        return [found["en0"], found["bridge100"]].compactMap { $0 }.first { !$0.hasPrefix("169.254.") }
    }

    /// Начало адресов этой сети: «192.168.1.»
    static func networkPrefix() -> String? {
        guard let own = ownAddress(), let dot = own.lastIndex(of: ".") else { return nil }
        return String(own[...dot])
    }

    /// Обходит сеть и сообщает о каждой найденной программе. Останавливается вместе с задачей
    static func scan(first: [String], onFound: @escaping @MainActor (ServerInfo) -> Void) async {
        var urls = first
        #if targetEnvironment(simulator)
        urls.append("http://localhost:\(ServerAddress.defaultPort)")
        #endif
        if let prefix = networkPrefix() {
            let own = ownAddress()
            for i in 1...254 where "\(prefix)\(i)" != own {
                let url = "http://\(prefix)\(i):\(ServerAddress.defaultPort)"
                if !urls.contains(url) { urls.append(url) }
            }
        }
        await withTaskGroup(of: ServerInfo?.self) { group in
            var next = 0
            while next < min(48, urls.count) {
                let url = urls[next]
                group.addTask { await ServerProbe.probe(url, timeout: 1.5) }
                next += 1
            }
            while let result = await group.next() {
                if Task.isCancelled {
                    group.cancelAll()
                    return
                }
                if let info = result { await onFound(info) }
                if next < urls.count {
                    let url = urls[next]
                    group.addTask { await ServerProbe.probe(url, timeout: 1.5) }
                    next += 1
                }
            }
        }
    }
}
