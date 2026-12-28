package kz.tarmaq.app

import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.view.View
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Экран от края до края (на Android 15 он обязателен): содержимое не залезает
 * под строку состояния, кнопки навигации и клавиатуру — их высоту отдаём отступами.
 */
object SystemBars {
    @Suppress("DEPRECATION")
    fun setup(activity: Activity, root: View, light: Boolean, onKeyboard: ((Int) -> Unit)? = null) {
        val window = activity.window
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        // До Android 8 значки навигации всегда белые: светлую полосу под ними не делаем
        window.navigationBarColor = if (light && Build.VERSION.SDK_INT >= 27) Color.TRANSPARENT else Color.BLACK
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light && Build.VERSION.SDK_INT >= 27
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            // В WebView отступы системных панелей уже исключены из области страницы.
            val bottom = if (onKeyboard == null) maxOf(bars.bottom, ime.bottom) else bars.bottom
            v.setPadding(bars.left, bars.top, bars.right, bottom)
            onKeyboard?.invoke((ime.bottom - bars.bottom).coerceAtLeast(0))
            insets
        }
        ViewCompat.requestApplyInsets(root)
    }
}
