Crystal.plugin({
  id: "soft-pause",
  name: "Мягкая пауза",
  icon: "🪶",
  description: "Звук не обрывается, а плавно затухает при паузе и так же плавно появляется при старте. Мелочь, но ощущается дорого",
  inspired: "Apple Music",
  tags: ["Звук"],
  defaultEnabled: true,
  start(api) {
    let gain = null;
    let fading = 0;
    const ms = api.storage.get("ms", 280);

    api.audioGraph.ready(ctx => {
      gain = ctx.createGain();
      api.audioGraph.addFilter(gain, gain, 100);
    });

    api.onDispose(api.player.setPauseHook(() => {
      if (!gain || api.audio.paused) { api.audio.pause(); return; }
      if (fading) { rise(); return; }
      const t = gain.context.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(gain.gain.value, t);
      gain.gain.linearRampToValueAtTime(0.0001, t + ms / 1000);
      fading = setTimeout(() => { fading = 0; api.audio.pause(); }, ms);
    }));
    const rise = () => {
      stay();
      const t = gain.context.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(gain.gain.value, t);
      gain.gain.linearRampToValueAtTime(1, t + ms / 1000);
    };
    const stay = () => { clearTimeout(fading); fading = 0; };
    api.on("nowplaying", stay);
    api.on("beforeplay", () => { if (fading) rise(); });
    api.onDispose(stay);

    api.on("play", () => {
      if (!gain) return;
      const t = gain.context.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(1, t + ms / 1000);
    });
  }
});
