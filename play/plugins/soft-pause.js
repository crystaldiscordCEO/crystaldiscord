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
    const ms = api.storage.get("ms", 280);

    api.audioGraph.ready(ctx => {
      gain = ctx.createGain();
      api.audioGraph.addFilter(gain, gain, 100);
    });

    api.onDispose(api.player.setPauseHook(() => {
      if (!gain || api.audio.paused) { api.audio.pause(); return; }
      const t = gain.context.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(gain.gain.value, t);
      gain.gain.linearRampToValueAtTime(0.0001, t + ms / 1000);
      setTimeout(() => api.audio.pause(), ms);
    }));

    api.on("play", () => {
      if (!gain) return;
      const t = gain.context.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(1, t + ms / 1000);
    });
  }
});
