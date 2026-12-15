package kz.tarmaq.app

import android.app.Application
import kotlin.concurrent.thread

class TarmaqApp : Application() {
    override fun onCreate() {
        super.onCreate()
        // Старые файлы программы (после обновлений на компьютере) удаляем в фоне
        thread(name = "shell-prune", isDaemon = true) { ShellCache(this).prune() }
    }
}
