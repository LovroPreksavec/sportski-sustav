let ctx: AudioContext | null = null;

/** Kratak dvotonski zvuk obavijesti (bez audio datoteke). Preglednik ga pušta tek nakon prvog klika na stranici. */
export function chime() {
  try {
    ctx ??= new AudioContext();
    void ctx.resume().catch(() => undefined);
    const t0 = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx!.createOscillator(), gain = ctx!.createGain();
      const t = t0 + i * 0.13;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.15, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t); osc.stop(t + 0.32);
    });
  } catch { /* zvuk nije presudan */ }
}
