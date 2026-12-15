package kz.tarmaq.app

import android.animation.LayoutTransition
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.animation.AnimationUtils
import android.view.animation.Interpolator

/**
 * Движение как в iOS: одна кривая на всё приложение (res/interpolator/ios_ease.xml).
 * Анимации Android сами учитывают «Отключить анимацию» в настройках телефона.
 */
object Motion {
    fun ease(context: Context): Interpolator = AnimationUtils.loadInterpolator(context, R.interpolator.ios_ease)

    /** Плавно показать скрытый экран (ошибку связи, устаревший браузер) */
    fun fadeIn(view: View, duration: Long = 260) {
        if (view.visibility == View.VISIBLE && view.alpha == 1f) return
        view.animate().cancel()
        view.alpha = 0f
        view.visibility = View.VISIBLE
        view.animate().alpha(1f).setDuration(duration).setInterpolator(ease(view.context)).start()
    }

    /** Найденные компьютеры появляются в списке плавно и сразу, без стандартной задержки Android */
    fun smoothList(group: ViewGroup) {
        val ease = ease(group.context)
        group.layoutTransition = LayoutTransition().apply {
            setDuration(240)
            setStartDelay(LayoutTransition.APPEARING, 0)
            setStartDelay(LayoutTransition.CHANGE_DISAPPEARING, 0)
            setInterpolator(LayoutTransition.APPEARING, ease)
            setInterpolator(LayoutTransition.CHANGE_APPEARING, ease)
            setInterpolator(LayoutTransition.CHANGE_DISAPPEARING, ease)
        }
    }
}
