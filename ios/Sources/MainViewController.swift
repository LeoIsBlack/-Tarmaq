import SwiftUI
import UIKit
import WebKit
import QuartzCore

/// Программа Tarmaq с компьютера на весь экран
final class MainViewController: UIViewController, UIScrollViewDelegate {
    private var webView: WKWebView!
    private var stopProMotion: (() -> Void)?
    private var motionLink: CADisplayLink?
    private var motionDeadline: CFTimeInterval = 0
    private var keyboardHeight: CGFloat = 0
    private let status = StatusModel()
    private let haptics = Haptics()
    private var statusHost: UIHostingController<StatusView>!
    private var retryTimer: Timer?
    private var probing = false
    private var server: String?
    private var started = false
    private var paperSize = CGSize.zero

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .tarmaqFill
        buildWebView()
        buildStatus()
        UIApplication.shared.isIdleTimerDisabled = AppSettings.screenOn
        NotificationCenter.default.addObserver(
            self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(stopMotionFrames), name: UIApplication.willResignActiveNotification, object: nil
        )
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if #available(iOS 18.0, *), stopProMotion == nil,
           let screen = webView.window?.windowScene?.screen, screen.maximumFramesPerSecond > 60 {
            // Подсказываем частоту UIKit только для обновлений видимого WebView.
            // На неподвижной странице не запускаем постоянную отрисовку.
            let rate = Float(min(120, screen.maximumFramesPerSecond))
            let link = UIUpdateLink(view: webView)
            link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: rate, preferred: rate)
            link.requiresContinuousUpdates = false
            link.isEnabled = true
            stopProMotion = { link.isEnabled = false }
        }
        guard !started else { return }
        started = true
        if let saved = AppSettings.server { open(saved) } else { showConnect() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        stopProMotion?()
        stopProMotion = nil
        stopMotionFrames()
    }

    // До iOS 18 нет UIUpdateLink. Запрашиваем повышенную частоту только
    // на время жеста и короткой анимации после отпускания.
    private func requestMotionFrames() {
        if #available(iOS 18.0, *) { return }
        guard let screen = webView.window?.windowScene?.screen,
              screen.maximumFramesPerSecond > 60,
              UIApplication.shared.applicationState == .active,
              !ProcessInfo.processInfo.isLowPowerModeEnabled,
              !UIAccessibility.isReduceMotionEnabled else { return }
        motionDeadline = CACurrentMediaTime() + 0.75
        guard motionLink == nil else { return }
        let rate = Float(min(120, screen.maximumFramesPerSecond))
        let link = CADisplayLink(target: self, selector: #selector(checkMotionDeadline(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: rate, preferred: rate)
        link.add(to: .main, forMode: .common)
        motionLink = link
    }

    @objc private func checkMotionDeadline(_ link: CADisplayLink) {
        if link.targetTimestamp >= motionDeadline { stopMotionFrames() }
    }

    @objc private func stopMotionFrames() {
        motionLink?.invalidate()
        motionLink = nil
    }

    // MARK: Экран

    private func buildWebView() {
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "Version/16.4 Mobile/15E148 Safari/604.1 TarmaqApp/\(AppSettings.version)"
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.defaultWebpagePreferences.preferredContentMode = .mobile
        config.userContentController.add(self, name: Bridge.handlerName)

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = .tarmaqFill
        webView.allowsLinkPreview = false
        // Свайп «Назад» целиком ведёт React (ScreenStack): отключаем системный жест истории WKWebView,
        // чтобы не срабатывали два жеста и две анимации одновременно
        webView.allowsBackForwardNavigationGestures = false
        // Вырез и полоску «домой» учитывает сама страница (safe-area)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.delegate = self
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif
        fill(webView)
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: name, object: nil)
        }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard scrollView === webView.scrollView, scrollView.contentOffset != .zero else { return }
        scrollView.setContentOffset(.zero, animated: false)
    }

    @objc private func keyboardChanged(_ note: Notification) {
        guard let window = webView.window else { return }
        if let screen = note.object as? UIScreen, screen !== window.screen { return }
        let info = note.userInfo
        var height: CGFloat = 0
        if note.name != UIResponder.keyboardWillHideNotification,
           let frame = info?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect {
            // Конечная рамка клавиатуры вместе с системной панелью в координатах WebView.
            let local = webView.convert(frame, from: window.screen.coordinateSpace)
            if local.maxY >= webView.bounds.maxY {
                height = webView.bounds.intersection(local).height
            }
        }
        guard height != keyboardHeight else { return }
        keyboardHeight = height
        let seconds = info?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0
        sendKeyboard(duration: seconds * 1000)
    }

    private func sendKeyboard(duration: Double) {
        // При initial-scale=1 единица UIKit соответствует одному CSS-пикселю.
        webView.evaluateJavaScript("""
            window.dispatchEvent(new CustomEvent('tarmaq:keyboard', {
                detail: {height: \(keyboardHeight), duration: \(duration)}
            })); void 0;
            """, completionHandler: nil)
    }

    private func buildStatus() {
        statusHost = UIHostingController(rootView: StatusView(
            model: status,
            onRetry: { [weak self] in self?.reload() },
            onFind: { [weak self] in self?.showConnect() },
            onSettings: { [weak self] in self?.showSettings() }
        ))
        addChild(statusHost)
        fill(statusHost.view)
        statusHost.didMove(toParent: self)
    }

    private func fill(_ child: UIView) {
        child.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(child)
        NSLayoutConstraint.activate([
            child.topAnchor.constraint(equalTo: view.topAnchor),
            child.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            child.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            child.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
    }

    // MARK: Связь с программой

    private func open(_ address: String) {
        server = address
        let content = webView.configuration.userContentController
        content.removeAllUserScripts()
        let requestFrames: Bool
        if #available(iOS 18.0, *) {
            requestFrames = false
        } else {
            requestFrames = (webView.window?.windowScene?.screen.maximumFramesPerSecond ?? 60) > 60
        }
        content.addUserScript(Bridge.script(server: address, requestMotionFrames: requestFrames))
        reload()
    }

    private func reload() {
        guard let server, let url = URL(string: server + "/") else { return showConnect() }
        stopRetry()
        status.phase = .connecting
        statusHost.view.isHidden = false
        webView.load(URLRequest(url: url, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 10))
    }

    private func showFailure(_ error: Error) {
        let code = (error as NSError).code
        // Отменённая загрузка и ссылка, которую открыли снаружи, не обрыв связи
        if code == NSURLErrorCancelled || (error as NSError).domain == "WebKitErrorDomain" { return }
        status.phase = .failed(address: ServerAddress.display(server), reason: reason(error))
        statusHost.view.isHidden = false
        stopRetry()
        retryTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.retryQuietly() }
        }
    }

    /// Системный текст ошибки приходит на языке iPhone, частые случаи называем сами
    private func reason(_ error: Error) -> String {
        switch (error as NSError).code {
        case NSURLErrorCannotConnectToHost: return "программа не отвечает"
        case NSURLErrorTimedOut: return "компьютер не ответил вовремя"
        case NSURLErrorNotConnectedToInternet: return "нет сети или закрыт доступ к локальной сети"
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed: return "компьютер с таким адресом не найден"
        case NSURLErrorNetworkConnectionLost: return "связь прервалась"
        default: return error.localizedDescription
        }
    }

    private func stopRetry() {
        retryTimer?.invalidate()
        retryTimer = nil
    }

    /// Программа снова отвечает — открываем, экран ошибки до этого не мигает
    private func retryQuietly() {
        guard retryTimer != nil, !probing, presentedViewController == nil, let server else { return }
        probing = true
        Task {
            let answered = await ServerProbe.probe(server) != nil
            probing = false
            if answered, retryTimer != nil, self.server == server { reload() }
        }
    }

    @objc private func becameActive() {
        retryQuietly()
    }

    // MARK: Окна приложения

    private func picked(_ address: String) {
        AppSettings.server = address
        dismiss(animated: true)
        open(address)
    }

    private func showConnect() {
        guard presentedViewController == nil else { return }
        let canClose = server != nil
        let root = NavigationStack {
            ConnectView(onPicked: { [weak self] in self?.picked($0) })
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        if canClose { Button("Закрыть") { [weak self] in self?.dismiss(animated: true) } }
                    }
                }
        }
        let host = UIHostingController(rootView: root)
        // Первый запуск: без адреса показывать нечего, закрыть окно нельзя
        host.modalPresentationStyle = canClose ? .pageSheet : .fullScreen
        present(host, animated: canClose)
    }

    private func showSettings() {
        guard presentedViewController == nil else { return }
        present(UIHostingController(rootView: SettingsView(
            onPicked: { [weak self] in self?.picked($0) },
            onClose: { [weak self] in self?.dismiss(animated: true) }
        )), animated: true)
    }

    private func showMessage(_ text: String) {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Закрыть", style: .cancel))
        present(alert, animated: true)
    }

    private func openOutside(_ url: URL) {
        let allowed = ["http", "https", "tel", "mailto", "sms", "whatsapp"]
        guard let scheme = url.scheme?.lowercased(), allowed.contains(scheme) else { return }
        UIApplication.shared.open(url) { [weak self] opened in
            if !opened { self?.showMessage("Нет приложения, чтобы открыть эту ссылку") }
        }
    }

    // MARK: Ответы странице

    private func run(_ body: String, _ arguments: [String: Any] = [:]) {
        webView.callAsyncJavaScript(body, arguments: arguments, in: nil, in: .page, completionHandler: nil)
    }

    private func emit(_ type: String, _ payload: [String: Any]) {
        run("if (window.__tarmaqNative) window.__tarmaqNative.emit(type, payload);", ["type": type, "payload": payload])
    }
}

// MARK: - Вызовы со страницы

extension MainViewController: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        let port = origin.port == 0 ? (origin.`protocol` == "https" ? 443 : 80) : origin.port
        guard message.frameInfo.isMainFrame,
              ServerAddress.build(origin.`protocol`, origin.host, port) == server,
              let body = message.body as? [String: Any],
              let call = body["call"] as? String
        else { return }
        let text: (String) -> String = { body[$0] as? String ?? "" }
        switch call {
        case "motion": requestMotionFrames()
        case "scan": scan(id: text("id"), title: text("title"))
        case "print": printPage(name: text("name"), page: text("page"), margin: body["margin"] as? Double ?? 0)
        case "save": save(name: text("name"), base64: text("data"))
        case "copy": UIPasteboard.general.string = text("text")
        case "settings": showSettings()
        case "haptic": haptics.play(text("kind"))
        default: break
        }
    }

    private func scan(id: String, title: String) {
        guard presentedViewController == nil else { return emit("camera", ["id": id]) }
        let scanner = ScanViewController(title: title, allowManual: true) { [weak self] result in
            var answer: [String: Any] = ["id": id]
            switch result {
            case .code(let code): answer["code"] = code
            case .manual: answer["manual"] = true
            case .denied: answer["error"] = "camera_denied"
            case .cancelled: break
            }
            // Страница может сразу открыть следующее окно, поэтому отвечаем, когда сканер закрылся
            self?.dismiss(animated: true) { self?.emit("camera", answer) }
        }
        scanner.modalPresentationStyle = .fullScreen
        present(scanner, animated: true)
    }

    private func save(name: String, base64: String) {
        guard presentedViewController == nil else { return }
        let safeName = name.components(separatedBy: CharacterSet(charactersIn: "/\\:")).joined(separator: "-")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = folder.appendingPathComponent(safeName.isEmpty ? "Tarmaq.xlsx" : safeName)
        do {
            guard let data = Data(base64Encoded: base64) else { throw CocoaError(.fileReadCorruptFile) }
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: file)
        } catch {
            return showMessage("Не удалось сохранить файл: \(error.localizedDescription)")
        }
        // Системное окно: «Сохранить в Файлы», WhatsApp, почта
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        sheet.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: folder) }
        present(sheet, animated: true)
    }
}

// MARK: - Печать

extension MainViewController: UIPrintInteractionControllerDelegate {
    private func printPage(name: String, page: String, margin: Double) {
        paperSize = PrintPage.size(page)
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = name.isEmpty ? "Tarmaq" : String(name.prefix(80))
        info.outputType = .general
        info.orientation = paperSize.width > paperSize.height ? .landscape : .portrait
        let printer = UIPrintInteractionController.shared
        printer.printInfo = info
        printer.delegate = self
        printer.printPageRenderer = SheetRenderer(formatter: webView.viewPrintFormatter(), marginMm: margin)

        // Страница убирает печатный вид по событию afterprint
        let done: UIPrintInteractionController.CompletionHandler = { [weak self] _, _, error in
            self?.run("window.dispatchEvent(new Event('afterprint'));")
            if let error { self?.showMessage("Не удалось напечатать: \(error.localizedDescription)") }
        }
        let shown: Bool
        if traitCollection.userInterfaceIdiom == .pad {
            let middle = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            shown = printer.present(from: middle, in: view, animated: true, completionHandler: done)
        } else {
            shown = printer.present(animated: true, completionHandler: done)
        }
        if !shown {
            run("window.dispatchEvent(new Event('afterprint'));")
            showMessage("Не удалось открыть печать")
        }
    }

    func printInteractionController(
        _ controller: UIPrintInteractionController,
        choosePaper paperList: [UIPrintPaper]
    ) -> UIPrintPaper {
        UIPrintPaper.bestPaper(forPageSize: paperSize, withPapersFrom: paperList)
    }
}

// MARK: - Страница

extension MainViewController: WKNavigationDelegate, WKUIDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = action.request.url, action.targetFrame?.isMainFrame ?? false else { return decisionHandler(.allow) }
        if ServerAddress.origin(of: url) == server || url.scheme == "about" { return decisionHandler(.allow) }
        decisionHandler(.cancel)
        openOutside(url)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        #if DEBUG
        webView.evaluateJavaScript("document.documentElement.dataset.keyboardDebug='true'", completionHandler: nil)
        #endif
        sendKeyboard(duration: 0)
        stopRetry()
        statusHost.view.isHidden = true
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showFailure(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showFailure(error)
    }

    /// iPhone выгрузил страницу из памяти: без перезагрузки остался бы белый экран
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        reload()
    }

    /// Ссылки в новом окне (WhatsApp) открывает iPhone
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable () -> Void
    ) {
        guard presentedViewController == nil else { return completionHandler() }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Закрыть", style: .cancel) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping @MainActor @Sendable (Bool) -> Void
    ) {
        guard presentedViewController == nil else { return completionHandler(false) }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Отмена", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "Подтвердить", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }
}
