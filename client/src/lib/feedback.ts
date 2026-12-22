/*
  Звук и вибрация при скане: на складе смотрят на товар, а не на экран.
  Короткий высокий сигнал — принято, низкий и вибрация — остановись и посмотри.
*/
let audioCtx: AudioContext | null = null;

function tone(freq: number, ms: number, type: OscillatorType = 'sine', volume = 0.08) {
  try {
    audioCtx = audioCtx || new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.value = volume;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + ms / 1000);
  } catch {
    // звук недоступен
  }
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
