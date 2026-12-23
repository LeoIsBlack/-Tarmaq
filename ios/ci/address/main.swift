// Проверка разбора адресов: swiftc Sources/ServerAddress.swift ci/address/main.swift
import Foundation

let cases: [(String, String?)] = [
    ("192.168.1.10", "http://192.168.1.10:3000"),
    ("192.168.1.10:3000", "http://192.168.1.10:3000"),
    (" 192,168,1,10 : 3000 ", "http://192.168.1.10:3000"),
    ("192.168.001.010", "http://192.168.1.10:3000"),
    ("http://192.168.1.10:3000/?tab=1", "http://192.168.1.10:3000"),
    ("http://192.168.1.10:80", "http://192.168.1.10"),
    ("sklad", "http://sklad:3000"),
    ("sklad.local", "http://sklad.local:3000"),
    ("https://shop.example.kz/pass/1", "https://shop.example.kz"),
    ("shop.example.kz", "http://shop.example.kz"),
    ("TARMAQ:TM-0001:ABC", nil),
    ("4870001234567", nil),
    ("999.1.1.1", nil),
    ("1.2.3", nil),
    ("192.168.1.10:99999", nil),
    ("ftp://192.168.1.10", nil),
    ("", nil)
]
var failed = 0
for (input, expected) in cases where ServerAddress.normalize(input) != expected {
    failed += 1
    print("Ошибка: «\(input)» → \(ServerAddress.normalize(input) ?? "nil"), нужно \(expected ?? "nil")")
}
// После перезапуска адрес должен остаться тем же
for (input, expected) in cases where expected != nil && ServerAddress.saved(ServerAddress.normalize(input)) != expected {
    failed += 1
    print("Ошибка после сохранения: «\(input)»")
}
print("Адреса: \(cases.count - failed) из \(cases.count)")
exit(failed == 0 ? 0 : 1)
