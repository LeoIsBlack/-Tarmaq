import UIKit

/// Отклик под пальцем для кнопок страницы: client/src/lib/haptics.ts
@MainActor
final class Haptics {
    private let tap = UIImpactFeedbackGenerator(style: .light)
    private let remove = UIImpactFeedbackGenerator(style: .medium)
    private let tick = UISelectionFeedbackGenerator()
    private let notice = UINotificationFeedbackGenerator()

    func play(_ kind: String) {
        switch kind {
        case "tick":
            tick.selectionChanged()
            // Счёт бежит: следующий щелчок придёт через доли секунды
            tick.prepare()
        case "limit": notice.notificationOccurred(.warning)
        case "remove": remove.impactOccurred()
        default:
            tap.impactOccurred()
            tap.prepare()
        }
    }
}
