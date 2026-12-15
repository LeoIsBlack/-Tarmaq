# Сжатие кода выключено (isMinifyEnabled = false). Если включите — мост страницы должен остаться:
-keepclassmembers class kz.tarmaq.app.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
