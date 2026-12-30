import UIKit
import WebKit

/// Мост для страницы. Имя window.TarmaqAndroid и его функции те же, что в приложении для Android:
/// программа (client/src/lib/native.ts) работает с обоими приложениями одинаково.
enum Bridge {
    static let handlerName = "tarmaq"

    @MainActor
    static func script(server: String, requestMotionFrames: Bool) -> WKUserScript {
        let info: [String: Any] = [
            "platform": "ios",
            "versionCode": AppSettings.build,
            "versionName": AppSettings.version,
            "webView": "WebKit",
            "device": UIDevice.current.model,
            "android": "",
            "tsd": false
        ]
        let json = (try? JSONSerialization.data(withJSONObject: info)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        let source = """
        (function () {
          if (location.origin !== \(literal(server))) return;
          var info = \(literal(json));
          function send(message) { window.webkit.messageHandlers.\(handlerName).postMessage(message); }
          if (\(requestMotionFrames)) {
            var lastMotion = -Infinity;
            function motion() {
              var now = performance.now();
              if (now - lastMotion < 200) return;
              lastMotion = now;
              send({ call: 'motion' });
            }
            ['pointerdown', 'pointermove', 'pointerup', 'scroll'].forEach(function (event) {
              document.addEventListener(event, motion, { capture: true, passive: true });
            });
          }
          // Поля листа из последнего правила @page: сам iPhone его не читает
          function pageMargin() {
            var margin = 0;
            document.querySelectorAll('style').forEach(function (style) {
              var found = /@page\\s*\\{[^}]*margin:\\s*([\\d.]+)(?:mm)?\\s*[;}]/.exec(style.textContent);
              if (found) margin = parseFloat(found[1]);
            });
            return margin;
          }
          window.TarmaqAndroid = {
            getInfo: function () { return info; },
            scanCamera: function (id, title) { send({ call: 'scan', id: String(id), title: String(title || '') }); },
            print: function (name, page) { send({ call: 'print', name: String(name || ''), page: String(page || ''), margin: pageMargin() }); },
            saveFile: function (name, data, mime) { send({ call: 'save', name: String(name || ''), data: String(data || '') }); },
            copyText: function (text) { send({ call: 'copy', text: String(text) }); },
            openSettings: function () { send({ call: 'settings' }); },
            haptic: function (kind) { send({ call: 'haptic', kind: String(kind) }); }
          };
          // iPhone шлёт afterprint, едва подготовив листы, а окно печати ещё открыто и может запросить их снова.
          // Страница по этому событию убирает накладную, поэтому пропускаем только своё, после закрытия окна.
          window.addEventListener('afterprint', function (event) {
            if (event.isTrusted) event.stopImmediatePropagation();
          }, true);
          // Без этого iPhone приближает страницу при касании поля с мелким текстом
          document.addEventListener('DOMContentLoaded', function () {
            var meta = document.querySelector('meta[name="viewport"]');
            if (meta && meta.content.indexOf('maximum-scale') < 0) meta.content += ', maximum-scale=1';
          });
        })();
        """
        return WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    /// Строка Swift как строка JavaScript
    private static func literal(_ text: String) -> String {
        (try? JSONEncoder().encode(text)).flatMap { String(data: $0, encoding: .utf8) } ?? "\"\""
    }
}

/// Лист с полями из шаблона. По умолчанию iPhone ставит свои и растягивает накладную на всю ширину
final class SheetRenderer: UIPrintPageRenderer {
    private let margin: CGFloat

    init(formatter: UIPrintFormatter, marginMm: Double) {
        margin = PrintPage.points(min(max(marginMm, 0), 50))
        super.init()
        addPrintFormatter(formatter, startingAtPageAt: 0)
    }

    override var printableRect: CGRect { paperRect.insetBy(dx: margin, dy: margin) }
}

/// Размер бумаги от страницы: «A4», «A5», «58x40» (этикетка, мм) или «80x0» (лента чека)
enum PrintPage {
    static func size(_ spec: String) -> CGSize {
        let a4 = CGSize(width: points(210), height: points(297))
        let s = spec.trimmingCharacters(in: .whitespaces).uppercased()
        if s == "A5" { return CGSize(width: points(148), height: points(210)) }
        let parts = s.split(separator: "X").compactMap { Double($0) }
        guard parts.count == 2, (15...300).contains(parts[0]) else { return a4 }
        // Лента без длины: страница длиной с A4, лишнее принтер не печатает
        return CGSize(width: points(parts[0]), height: points(parts[1] < 10 ? 297 : parts[1]))
    }

    static func points(_ mm: Double) -> CGFloat { CGFloat(mm * 72 / 25.4) }
}
