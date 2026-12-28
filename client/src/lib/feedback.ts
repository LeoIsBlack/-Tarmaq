/*
  Звук и вибрация при скане: на складе смотрят на товар, а не на экран.
  Короткий высокий сигнал — принято, низкий и вибрация — остановись и посмотри.
*/
let audioCtx: AudioContext | null = null;

function tone(freq: number, ms: number, type: OscillatorType = 'sine', volume = 0.08, fade = false) {
  try {
    audioCtx = audioCtx || new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = volume;
    if (fade) {
      const now = audioCtx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(volume, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + ms / 1000);
    }
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + ms / 1000);
  } catch {
    // звук недоступен
  }
}

export function searchFeedback(action: 'focus' | 'select' | 'clear') {
  tone({ focus: 660, select: 880, clear: 440 }[action], 110, 'sine', 0.035, true);
}

export function feedbackOk() {
  tone(1320, 90);
}

export function feedbackError() {
  tone(220, 350, 'square', 0.06);
  try {
    navigator.vibrate?.([120, 60, 120]);
  } catch {
    // вибрация недоступна
  }
}
