import SwiftUI

@MainActor
final class StatusModel: ObservableObject {
    enum Phase: Equatable {
        case connecting
        case failed(address: String, reason: String)
    }

    @Published var phase: Phase = .connecting
    @Published var startedAt: Date = Date()
    @Published var webProgress: Double = 0

    func beginConnecting() {
        startedAt = Date()
        webProgress = 0
        phase = .connecting
    }
}

/// Экран поверх программы, пока она открывается (макет магазина с бликом и полоской 0 → 95 %) или когда нет связи
struct StatusView: View {
    @ObservedObject var model: StatusModel
    let onRetry: () -> Void
    let onFind: () -> Void
    let onSettings: () -> Void

    var body: some View {
        ZStack {
            Color(uiColor: .tarmaqFill).ignoresSafeArea()
            switch model.phase {
            case .connecting:
                ConnectingSkeletonView(startedAt: model.startedAt, webProgress: model.webProgress)
            case .failed(let address, let reason):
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

/// Макет магазина на iPhone при долгом подключении: блик слева направо и полоска «быстро к 95 %, затем медленно»
private struct ConnectingSkeletonView: View {
    let startedAt: Date
    let webProgress: Double
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let accent = Color(red: 47.0 / 255.0, green: 107.0 / 255.0, blue: 234.0 / 255.0)
    private static let navy = Color(red: 15.0 / 255.0, green: 30.0 / 255.0, blue: 54.0 / 255.0)
    private static let muted = Color(red: 102.0 / 255.0, green: 102.0 / 255.0, blue: 107.0 / 255.0)
    private static let skel = Color(red: 226.0 / 255.0, green: 229.0 / 255.0, blue: 234.0 / 255.0)
    private static let skelGround = Color(red: 220.0 / 255.0, green: 224.0 / 255.0, blue: 230.0 / 255.0)

    private func smartProgress(at now: Date) -> Double {
        let dt = max(0, now.timeIntervalSince(startedAt))
        let curve: Double
        if dt < 1.6 {
            let u = dt / 1.6
            curve = 12.0 + 83.0 * (1.0 - pow(1.0 - u, 3.0))
        } else {
            curve = 95.0 + 4.2 * (1.0 - exp(-(dt - 1.6) / 9.0))
        }
        return min(99.2, max(curve, min(99.0, webProgress * 96.0)))
    }

    private func shimmerPhase(at now: Date) -> CGFloat {
        guard !reduceMotion else { return -1 }
        let dt = max(0, now.timeIntervalSince(startedAt))
        return CGFloat(dt.truncatingRemainder(dividingBy: 1.35) / 1.35)
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { context in
            let pct = smartProgress(at: context.date)
            let phase = shimmerPhase(at: context.date)

            VStack(spacing: 0) {
                GeometryReader { geo in
                    Capsule()
                        .fill(Self.accent)
                        .frame(width: max(8, geo.size.width * CGFloat(pct / 100.0)), height: 3)
                }
                .frame(height: 3)

                ScrollView(.vertical, showsIndicators: false) {
                    VStack(spacing: 10) {
                        // Шапка
                        HStack(spacing: 8) {
                            Image("Symbol")
                                .resizable()
                                .scaledToFit()
                                .frame(width: 28, height: 28)
                            Text("Tarmaq")
                                .font(.system(size: 20, weight: .bold))
                                .foregroundColor(Self.navy)
                            Spacer()
                            SkelBlock(phase: phase, ground: true)
                                .frame(width: 36, height: 36)
                                .clipShape(Circle())
                        }
                        .padding(.horizontal, 4)
                        .frame(height: 48)

                        // Полоска прогресса 0 → 95 %
                        VStack(spacing: 8) {
                            HStack {
                                Text("Подключаемся к магазину…")
                                    .font(.system(size: 14, weight: .medium))
                                    .foregroundColor(Self.muted)
                                Spacer()
                                Text("\(Int(pct.rounded()))%")
                                    .font(.system(size: 13, weight: .semibold).monospacedDigit())
                                    .foregroundColor(Self.accent)
                            }
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(Self.skel)
                                    Capsule()
                                        .fill(Self.accent)
                                        .frame(width: max(8, geo.size.width * CGFloat(pct / 100.0)))
                                        .overlay(ShimmerSweep(phase: phase, opacity: 0.42).clipShape(Capsule()))
                                }
                            }
                            .frame(height: 6)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .background(Color.white)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))

                        // Поле поиска
                        HStack(spacing: 12) {
                            SkelBlock(phase: phase)
                                .frame(width: 20, height: 20)
                                .clipShape(Circle())
                            SkelBlock(phase: phase)
                                .frame(width: 176, height: 15)
                                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                            Spacer()
                        }
                        .padding(.horizontal, 14)
                        .frame(height: 48)
                        .background(Color.white)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))

                        // Витрина разделов 4 × 2
                        let columns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 4)
                        LazyVGrid(columns: columns, spacing: 14) {
                            ForEach(0..<8, id: \.self) { i in
                                VStack(spacing: 7) {
                                    SkelBlock(phase: phase)
                                        .frame(width: 58, height: 58)
                                        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                                    SkelBlock(phase: phase)
                                        .frame(width: i.isMultiple(of: 2) ? 52 : 44, height: 11)
                                        .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                }
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 14)
                        .background(Color.white)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))

                        // Популярные сервисы
                        VStack(spacing: 12) {
                            SkelBlock(phase: phase)
                                .frame(width: 150, height: 16)
                                .clipShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
                            LazyVGrid(columns: columns, spacing: 12) {
                                ForEach(0..<4, id: \.self) { _ in
                                    VStack(spacing: 7) {
                                        SkelBlock(phase: phase)
                                            .frame(width: 56, height: 56)
                                            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                                        SkelBlock(phase: phase)
                                            .frame(width: 46, height: 11)
                                            .clipShape(RoundedRectangle(cornerRadius: 4, style: .continuous))
                                    }
                                }
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 14)
                        .background(Color.white)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                    }
                    .frame(maxWidth: 560)
                    .padding(.horizontal, 12)
                    .padding(.top, 4)
                    .padding(.bottom, 88)
                    .frame(maxWidth: .infinity)
                }
            }
            .overlay(alignment: .bottom) {
                HStack(spacing: 0) {
                    ForEach(0..<5, id: \.self) { idx in
                        if idx == 2 {
                            SkelBlock(phase: phase)
                                .frame(width: 48, height: 48)
                                .clipShape(Circle())
                                .frame(maxWidth: .infinity)
                        } else {
                            VStack(spacing: 5) {
                                SkelBlock(phase: phase)
                                    .frame(width: 22, height: 22)
                                    .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                                SkelBlock(phase: phase)
                                    .frame(width: 34, height: 8)
                                    .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                }
                .frame(height: 64)
                .frame(maxWidth: 500)
                .background(Color.white.opacity(0.96))
                .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                .shadow(color: Self.navy.opacity(0.12), radius: 14, x: 0, y: 6)
                .padding(.horizontal, 12)
                .padding(.bottom, 8)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Подключаемся к магазину, \(Int(pct.rounded())) процентов")
        }
    }
}

private struct SkelBlock: View {
    let phase: CGFloat
    var ground: Bool = false

    private static let skel = Color(red: 226.0 / 255.0, green: 229.0 / 255.0, blue: 234.0 / 255.0)
    private static let skelGround = Color(red: 220.0 / 255.0, green: 224.0 / 255.0, blue: 230.0 / 255.0)

    var body: some View {
        (ground ? Self.skelGround : Self.skel)
            .overlay(ShimmerSweep(phase: phase, opacity: 0.72))
    }
}

private struct ShimmerSweep: View {
    let phase: CGFloat
    let opacity: Double

    var body: some View {
        GeometryReader { geo in
            if phase >= 0 {
                let w = max(120, geo.size.width * 1.4)
                LinearGradient(
                    colors: [.white.opacity(0), .white.opacity(opacity), .white.opacity(0)],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: w)
                .offset(x: -w + phase * (geo.size.width + w * 1.6))
            }
        }
        .clipped()
        .allowsHitTesting(false)
    }
}
