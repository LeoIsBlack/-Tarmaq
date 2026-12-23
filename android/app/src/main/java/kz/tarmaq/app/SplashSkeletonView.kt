package kz.tarmaq.app

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.AttributeSet
import android.view.View
import android.view.animation.LinearInterpolator
import androidx.core.content.ContextCompat
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * Экран загрузки приложения для Android-телефонов и ТСД:
 *  • верхняя и встроенная полоска прогресса (быстро до 95 % за ~1,6 с, затем плавно к 99 % и 100 % при открытии);
 *  • макет магазина Tarmaq (шапка, поиск, сетка разделов и нижняя капсула: 4 вкладки на ТСД, 5 на телефоне);
 *  • лёгкий блик слева направо на одном матричном шейдере без лишних перерисовок и аллокаций.
 */
class SplashSkeletonView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
) : View(context, attrs) {

    private val density = resources.displayMetrics.density
    private val scaledDensity = resources.displayMetrics.scaledDensity
    private fun dp(v: Float) = v * density
    private fun sp(v: Float) = v * scaledDensity

    private val colorFill = ContextCompat.getColor(context, R.color.fill)
    private val colorSurface = ContextCompat.getColor(context, R.color.white)
    private val colorSkel = ContextCompat.getColor(context, R.color.fill_2)
    private val colorSkelGround = ContextCompat.getColor(context, R.color.line)
    private val colorAccent = ContextCompat.getColor(context, R.color.accent)
    private val colorMuted = ContextCompat.getColor(context, R.color.muted)

    private val logo: Drawable? = ContextCompat.getDrawable(context, R.drawable.tarmaq_logo)?.mutate()
    private val isTsd = Device.isTsd

    private val surfacePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colorSurface }
    private val tabbarPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(245, 255, 255, 255)
    }
    private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = max(1f, dp(1f))
        color = Color.argb(16, 15, 30, 54)
    }
    private val skelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colorSkel }
    private val skelGroundPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colorSkelGround }
    private val shimmerPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val barShimmerPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val accentPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colorAccent }

    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = colorMuted
        textSize = sp(14f)
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }
    private val pctPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = colorAccent
        textSize = sp(13f)
        textAlign = Paint.Align.RIGHT
        typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
        fontFeatureSettings = "tnum"
    }

    private val rect = RectF()
    private val shaderMatrix = Matrix()
    private var shimmerShader: LinearGradient? = null
    private var barShader: LinearGradient? = null
    private var shaderWidth = 0

    private var startedAt = 0L
    private var webProgress = 0
    private var finishing = false
    private var shimmerPhase = 0f

    private val statusText = context.getString(R.string.splash_connecting)

    private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 1350L
        repeatCount = ValueAnimator.INFINITE
        interpolator = LinearInterpolator()
        addUpdateListener {
            shimmerPhase = it.animatedValue as Float
            invalidate()
        }
    }

    fun start() {
        animate().cancel()
        finishing = false
        alpha = 1f
        visibility = VISIBLE
        startedAt = SystemClock.elapsedRealtime()
        webProgress = 0
        if (animationsEnabled() && !animator.isStarted) {
            animator.start()
        }
        invalidate()
    }

    fun onWebProgress(progress: Int) {
        val clamped = progress.coerceIn(0, 99)
        if (clamped > webProgress) {
            webProgress = clamped
            invalidate()
        }
    }

    fun finish(onHidden: (() -> Unit)? = null) {
        if (visibility != VISIBLE || finishing) return
        finishing = true
        invalidate()
        animate()
            .alpha(0f)
            .setDuration(280L)
            .setInterpolator(Motion.ease(context))
            .withEndAction {
                animator.cancel()
                visibility = GONE
                finishing = false
                alpha = 1f
                onHidden?.invoke()
            }
            .start()
    }

    override fun onDetachedFromWindow() {
        animator.cancel()
        super.onDetachedFromWindow()
    }

    private fun animationsEnabled(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ValueAnimator.areAnimatorsEnabled()) return false
        return runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
        }.getOrDefault(true)
    }

    /** Быстро до 95 % за 1,6 с, затем плавное приближение к 99 % */
    private fun currentProgress(): Float {
        if (finishing) return 100f
        val elapsed = (SystemClock.elapsedRealtime() - startedAt).coerceAtLeast(0L)
        val curve = if (elapsed < 1600L) {
            val u = elapsed / 1600.0
            12.0 + 83.0 * (1.0 - (1.0 - u).pow(3.0))
        } else {
            95.0 + 4.2 * (1.0 - exp(-(elapsed - 1600.0) / 9000.0))
        }
        // На случай отключённых анимаций продолжаем обновлять полоску до 99 %
        if (!animator.isRunning && visibility == VISIBLE) {
            postInvalidateDelayed(90L)
        }
        return min(99.2f, max(curve.toFloat(), webProgress.toFloat() * 0.96f))
    }

    private fun ensureShaders(w: Int) {
        if (w <= 0 || w == shaderWidth) return
        shaderWidth = w
        val band = max(dp(160f), w * 0.65f)
        shimmerShader = LinearGradient(
            -band, 0f, 0f, 0f,
            intArrayOf(
                Color.argb(0, 255, 255, 255),
                Color.argb(165, 255, 255, 255),
                Color.argb(0, 255, 255, 255),
            ),
            floatArrayOf(0f, 0.5f, 1f),
            Shader.TileMode.CLAMP,
        )
        barShader = LinearGradient(
            -band * 0.6f, 0f, 0f, 0f,
            intArrayOf(
                Color.argb(0, 255, 255, 255),
                Color.argb(105, 255, 255, 255),
                Color.argb(0, 255, 255, 255),
            ),
            floatArrayOf(0f, 0.5f, 1f),
            Shader.TileMode.CLAMP,
        )
        shimmerPaint.shader = shimmerShader
        barShimmerPaint.shader = barShader
    }

    private fun drawSkel(canvas: Canvas, l: Float, t: Float, r: Float, b: Float, radius: Float, onGround: Boolean = false) {
        rect.set(l, t, r, b)
        canvas.drawRoundRect(rect, radius, radius, if (onGround) skelGroundPaint else skelPaint)
        if (animator.isRunning && shimmerShader != null) {
            canvas.drawRoundRect(rect, radius, radius, shimmerPaint)
        }
    }

    private fun drawCard(canvas: Canvas, l: Float, t: Float, r: Float, b: Float, radius: Float = dp(14f)) {
        rect.set(l, t, r, b)
        canvas.drawRoundRect(rect, radius, radius, surfacePaint)
        canvas.drawRoundRect(rect, radius, radius, ringPaint)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width
        val h = height
        if (w <= 0 || h <= 0) return

        canvas.drawColor(colorFill)
        ensureShaders(w)

        val band = max(dp(160f), w * 0.65f)
        shaderMatrix.reset()
        shaderMatrix.setTranslate(shimmerPhase * (w + band * 1.4f), 0f)
        shimmerShader?.setLocalMatrix(shaderMatrix)
        barShader?.setLocalMatrix(shaderMatrix)

        val progress = currentProgress()
        val pctInt = progress.roundToInt().coerceIn(1, 100)

        // 1. Верхняя тонкая полоска прогресса от края до края
        val topBarH = dp(3f)
        val topFillW = w * (progress / 100f)
        rect.set(0f, 0f, topFillW, topBarH)
        canvas.drawRoundRect(rect, dp(2f), dp(2f), accentPaint)

        val maxContentW = min(w.toFloat(), dp(600f))
        val sidePad = dp(12f) + (w - maxContentW) / 2f
        val left = sidePad
        val right = w - sidePad
        val contentW = right - left

        // 2. Шапка: логотип Tarmaq слева, круглая кнопка профиля справа
        var y = dp(8f)
        val headH = dp(48f)
        logo?.let { d ->
            val targetH = dp(28f).roundToInt()
            val ratio = if (d.intrinsicHeight > 0) d.intrinsicWidth.toFloat() / d.intrinsicHeight else 3.8f
            val targetW = (targetH * ratio).roundToInt()
            val top = (y + (headH - targetH) / 2f).roundToInt()
            d.setBounds((left + dp(4f)).roundToInt(), top, (left + dp(4f)).roundToInt() + targetW, top + targetH)
            d.draw(canvas)
        }
        val avatarSize = dp(38f)
        val avTop = y + (headH - avatarSize) / 2f
        drawSkel(canvas, right - avatarSize, avTop, right, avTop + avatarSize, avatarSize / 2f, onGround = true)
        y += headH + dp(6f)

        // 3. Панель с полоской прогресса «0 → 95 % быстро, затем медленно»
        val barCardH = dp(62f)
        drawCard(canvas, left, y, right, y + barCardH)
        val padX = dp(14f)
        val textBaseline = y + dp(26f)
        canvas.drawText(statusText, left + padX, textBaseline, labelPaint)
        canvas.drawText("$pctInt%", right - padX, textBaseline, pctPaint)

        val trackTop = y + dp(40f)
        val trackH = dp(6f)
        val trackL = left + padX
        val trackR = right - padX
        rect.set(trackL, trackTop, trackR, trackTop + trackH)
        canvas.drawRoundRect(rect, trackH / 2f, trackH / 2f, skelPaint)
        val fillR = trackL + (trackR - trackL) * (progress / 100f)
        rect.set(trackL, trackTop, max(trackL + trackH, fillR), trackTop + trackH)
        canvas.drawRoundRect(rect, trackH / 2f, trackH / 2f, accentPaint)
        if (animator.isRunning && barShader != null) {
            canvas.drawRoundRect(rect, trackH / 2f, trackH / 2f, barShimmerPaint)
        }
        y += barCardH + dp(10f)

        // 4. Строка поиска
        val searchH = dp(48f)
        drawCard(canvas, left, y, right, y + searchH)
        val iconR = dp(10f)
        val cy = y + searchH / 2f
        drawSkel(canvas, left + padX, cy - iconR, left + padX + iconR * 2f, cy + iconR, iconR)
        drawSkel(
            canvas,
            left + padX + iconR * 2f + dp(12f),
            cy - dp(7.5f),
            left + contentW * 0.62f,
            cy + dp(7.5f),
            dp(5f),
        )
        y += searchH + dp(10f)

        // 5. Витрина разделов магазина (сетка 4 × 2)
        val tabReserve = dp(84f)
        val tileSize = min(dp(58f), (contentW - dp(40f)) / 4.4f)
        val gridCardH = dp(28f) + (tileSize + dp(24f)) * 2f
        if (y + gridCardH < h - dp(16f)) {
            drawCard(canvas, left, y, right, y + gridCardH)
            val colW = contentW / 4f
            val capWidths = floatArrayOf(52f, 46f, 42f, 56f, 48f, 54f, 46f, 50f)
            for (row in 0..1) {
                val rowTop = y + dp(14f) + row * (tileSize + dp(24f))
                for (col in 0..3) {
                    val idx = row * 4 + col
                    val cx = left + col * colW + colW / 2f
                    drawSkel(
                        canvas,
                        cx - tileSize / 2f,
                        rowTop,
                        cx + tileSize / 2f,
                        rowTop + tileSize,
                        dp(18f),
                    )
                    val cw = min(colW - dp(10f), dp(capWidths[idx]))
                    drawSkel(
                        canvas,
                        cx - cw / 2f,
                        rowTop + tileSize + dp(7f),
                        cx + cw / 2f,
                        rowTop + tileSize + dp(18f),
                        dp(4f),
                    )
                }
            }
            y += gridCardH + dp(10f)
        }

        // 6. На высоких экранах телефонов — вторая карточка «Популярные сервисы» (на компактных ТСД не рисуем)
        val popCardH = dp(44f) + tileSize + dp(22f)
        if (y + popCardH < h - tabReserve) {
            drawCard(canvas, left, y, right, y + popCardH)
            val titleW = dp(148f)
            val midX = (left + right) / 2f
            drawSkel(canvas, midX - titleW / 2f, y + dp(14f), midX + titleW / 2f, y + dp(29f), dp(5f))
            val colW = contentW / 4f
            val rowTop = y + dp(40f)
            for (col in 0..3) {
                val cx = left + col * colW + colW / 2f
                drawSkel(canvas, cx - tileSize / 2f, rowTop, cx + tileSize / 2f, rowTop + tileSize, dp(18f))
                val cw = dp(46f)
                drawSkel(
                    canvas,
                    cx - cw / 2f,
                    rowTop + tileSize + dp(7f),
                    cx + cw / 2f,
                    rowTop + tileSize + dp(17f),
                    dp(4f),
                )
            }
        }

        // 7. Плавающая нижняя капсула меню: 4 вкладки на ТСД, 5 вкладок с кружком скана на телефоне
        val tabH = dp(64f)
        val tabBottom = h - dp(8f)
        val tabTop = tabBottom - tabH
        if (tabTop > dp(180f)) {
            val tabMaxW = min(contentW, dp(520f))
            val tabL = (w - tabMaxW) / 2f
            val tabR = tabL + tabMaxW
            rect.set(tabL, tabTop, tabR, tabBottom)
            canvas.drawRoundRect(rect, dp(24f), dp(24f), tabbarPaint)
            canvas.drawRoundRect(rect, dp(24f), dp(24f), ringPaint)

            val cols = if (isTsd) 4 else 5
            val slotW = tabMaxW / cols
            val midY = (tabTop + tabBottom) / 2f
            for (i in 0 until cols) {
                val cx = tabL + i * slotW + slotW / 2f
                if (!isTsd && i == 2) {
                    val scanR = dp(24f)
                    drawSkel(canvas, cx - scanR, midY - scanR, cx + scanR, midY + scanR, scanR)
                } else {
                    val ic = dp(11f)
                    drawSkel(canvas, cx - ic, midY - dp(16f), cx + ic, midY + dp(6f), dp(6f))
                    val lblW = dp(18f)
                    drawSkel(canvas, cx - lblW, midY + dp(11f), cx + lblW, midY + dp(19f), dp(3f))
                }
            }
        }
    }
}

