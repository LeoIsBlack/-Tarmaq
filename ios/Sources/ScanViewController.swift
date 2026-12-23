import AVFoundation
import SwiftUI
import UIKit

enum ScanResult {
    case code(String)
    case manual
    case cancelled
    case denied
}

/// Сканер штрихкодов камерой. Закрывает его тот, кто открыл, когда получит ответ
final class ScanViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private static let formats: [AVMetadataObject.ObjectType] = [
        .ean13, .ean8, .upce, .code128, .code39, .code93, .interleaved2of5, .itf14, .qr, .dataMatrix
    ]

    private let titleText: String
    private let allowManual: Bool
    private let completion: (ScanResult) -> Void

    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "kz.tarmaq.camera")
    private var preview: AVCaptureVideoPreviewLayer?
    private var device: AVCaptureDevice?
    private var finished = false
    private var configured = false

    private let hint = UILabel()
    private let torchButton = UIButton(type: .system)

    init(title: String, allowManual: Bool, completion: @escaping (ScanResult) -> Void) {
        titleText = title.isEmpty ? "Сканировать штрихкод" : title
        self.allowManual = allowManual
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) не используется") }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        buildInterface()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            startCamera()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                DispatchQueue.main.async { [weak self] in
                    if granted { self?.startCamera() } else { self?.finish(.denied) }
                }
            }
        default:
            finish(.denied)
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let session = self.session
        queue.async { if session.isRunning { session.stopRunning() } }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.bounds
        updateRotation()
    }

    // MARK: Камера

    private func startCamera() {
        if !configured {
            configured = true
            guard configure() else {
                hint.text = allowManual ? "Камера недоступна. Введите код вручную" : "Камера недоступна"
                return
            }
        }
        let session = self.session
        queue.async { if !session.isRunning { session.startRunning() } }
    }

    private func configure() -> Bool {
        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
              let input = try? AVCaptureDeviceInput(device: camera)
        else { return false }
        let output = AVCaptureMetadataOutput()
        session.beginConfiguration()
        session.sessionPreset = .high
        guard session.canAddInput(input), session.canAddOutput(output) else {
            session.commitConfiguration()
            return false
        }
        session.addInput(input)
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        // Тип, которого камера не знает, роняет приложение
        output.metadataObjectTypes = Self.formats.filter { output.availableMetadataObjectTypes.contains($0) }
        session.commitConfiguration()

        if (try? camera.lockForConfiguration()) != nil {
            if camera.isFocusModeSupported(.continuousAutoFocus) { camera.focusMode = .continuousAutoFocus }
            if camera.isAutoFocusRangeRestrictionSupported { camera.autoFocusRangeRestriction = .near }
            // Новые iPhone не наводятся на резкость вплотную: с приближением код крупный и издалека
            let zoom: CGFloat = camera.minimumFocusDistance > 120 ? 2 : 1.4
            camera.videoZoomFactor = min(zoom, camera.activeFormat.videoMaxZoomFactor)
            camera.unlockForConfiguration()
        }
        device = camera
        torchButton.isHidden = !camera.hasTorch

        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.bounds
        view.layer.insertSublayer(layer, at: 0)
        preview = layer
        updateRotation()
        return true
    }

    private func updateRotation() {
        guard let connection = preview?.connection, connection.isVideoOrientationSupported else { return }
        switch view.window?.windowScene?.interfaceOrientation {
        case .landscapeLeft: connection.videoOrientation = .landscapeLeft
        case .landscapeRight: connection.videoOrientation = .landscapeRight
        case .portraitUpsideDown: connection.videoOrientation = .portraitUpsideDown
        default: connection.videoOrientation = .portrait
        }
    }

    func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        // На упаковке бывает несколько кодов: берём тот, что ближе к середине кадра
        let nearest = metadataObjects
            .compactMap { $0 as? AVMetadataMachineReadableCodeObject }
            .filter { !($0.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .min { distance($0.bounds) < distance($1.bounds) }
        guard let code = nearest?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
        if !finished { UINotificationFeedbackGenerator().notificationOccurred(.success) }
        finish(.code(code))
    }

    private func distance(_ rect: CGRect) -> CGFloat {
        hypot(rect.midX - 0.5, rect.midY - 0.5)
    }

    private func finish(_ result: ScanResult) {
        guard !finished else { return }
        finished = true
        completion(result)
    }

    // MARK: Экран

    private func buildInterface() {
        let title = UILabel()
        title.text = titleText
        title.font = .preferredFont(forTextStyle: .headline)
        title.textColor = .white
        title.textAlignment = .center
        title.numberOfLines = 2

        hint.text = "Наведите камеру на штрихкод или QR-код"
        hint.font = .preferredFont(forTextStyle: .subheadline)
        hint.textColor = .white
        hint.textAlignment = .center
        hint.numberOfLines = 0

        let top = UIStackView(arrangedSubviews: [title, hint])
        top.axis = .vertical
        top.spacing = 4

        let close = button("Закрыть", icon: "xmark") { [weak self] in self?.finish(.cancelled) }
        style(torchButton, "Фонарик", icon: "flashlight.off.fill")
        torchButton.addAction(UIAction { [weak self] _ in self?.toggleTorch() }, for: .touchUpInside)
        let manual = button("Ввести вручную", icon: "keyboard") { [weak self] in self?.finish(.manual) }
        manual.isHidden = !allowManual
        torchButton.isHidden = true

        let bottom = UIStackView(arrangedSubviews: [close, torchButton, manual])
        bottom.axis = .horizontal
        bottom.distribution = .fillEqually
        bottom.alignment = .top

        let topPanel = panel(top)
        let bottomPanel = panel(bottom)
        NSLayoutConstraint.activate([
            topPanel.topAnchor.constraint(equalTo: view.topAnchor),
            top.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            top.bottomAnchor.constraint(equalTo: topPanel.bottomAnchor, constant: -16),
            bottomPanel.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            bottom.topAnchor.constraint(equalTo: bottomPanel.topAnchor, constant: 12),
            bottom.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -8)
        ])
    }

    private func panel(_ content: UIView) -> UIView {
        let panel = UIView()
        panel.backgroundColor = UIColor.black.withAlphaComponent(0.7)
        panel.translatesAutoresizingMaskIntoConstraints = false
        content.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(panel)
        panel.addSubview(content)
        NSLayoutConstraint.activate([
            panel.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            panel.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            content.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 12),
            content.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -12)
        ])
        return panel
    }

    private func button(_ text: String, icon: String, action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        style(button, text, icon: icon)
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        return button
    }

    private func style(_ button: UIButton, _ text: String, icon: String) {
        var config = UIButton.Configuration.plain()
        var label = AttributedString(text)
        label.uiKit.font = UIFont.systemFont(ofSize: 13, weight: .medium)
        config.attributedTitle = label
        config.image = UIImage(systemName: icon)
        config.imagePlacement = .top
        config.imagePadding = 6
        config.baseForegroundColor = .white
        config.titleAlignment = .center
        button.configuration = config
    }

    private func toggleTorch() {
        guard let device, device.hasTorch, (try? device.lockForConfiguration()) != nil else { return }
        let turnOn = device.torchMode != .on
        device.torchMode = turnOn ? .on : .off
        device.unlockForConfiguration()
        style(torchButton, "Фонарик", icon: turnOn ? "flashlight.on.fill" : "flashlight.off.fill")
    }
}

/// Тот же сканер внутри экранов SwiftUI
struct ScannerView: UIViewControllerRepresentable {
    let title: String
    let onResult: (ScanResult) -> Void

    func makeUIViewController(context: Context) -> ScanViewController {
        ScanViewController(title: title, allowManual: false, completion: onResult)
    }

    func updateUIViewController(_ controller: ScanViewController, context: Context) {}
}
