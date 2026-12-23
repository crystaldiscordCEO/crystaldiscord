Crystal.plugin({
  id: "speed",
  name: "Скорость, Nightcore и Slowed",
  icon: "⏩",
  description: "Меняет скорость воспроизведения. Режимы Nightcore (быстрее и выше) и Slowed + Reverb (медленнее, ниже и с эхом) в один клик",
  inspired: "Playback Speed и Slowed+Reverb для Spicetify",
  tags: ["Звук", "Веселье"],
  defaultEnabled: true,
  start(api) {
    const audio = api.audio;
    let mode = api.storage.get("mode", { rate: 1, pitch: true, reverb: false, label: "1x" });
    const FADE = 1000;
    let path = null;
    let echo = null;
    let leaving = 0;

    const impulse = (ctx, seconds = 2.8, decay = 3) => {
      const len = ctx.sampleRate * seconds;
      const buf = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
      return buf;
    };

    const setEcho = on => {
      if (!path) return;
      clearTimeout(leaving);
      const { ctx, input, dry, output } = path;
      if (on && !echo) {
        const room = ctx.createConvolver();
        const wet = ctx.createGain();
        room.buffer = impulse(ctx);
        wet.gain.value = 0;
        input.connect(room).connect(wet).connect(output);
        echo = { room, wet };
      }
      echo?.wet.gain.setTargetAtTime(on ? 0.45 : 0, ctx.currentTime, 0.1);
      dry.gain.setTargetAtTime(on ? 0.8 : 1, ctx.currentTime, 0.1);
      if (on || !echo) return;
      leaving = api.timeout(() => {
        input.disconnect(echo.room);
        echo.room.disconnect();
        echo.wet.disconnect();
        echo = null;
      }, FADE);
    };

    const applyFx = () => {
      audio.playbackRate = mode.rate;
      audio.preservesPitch = mode.pitch;
      setEcho(mode.reverb);
      btn.classList.toggle("on", mode.rate !== 1 || mode.reverb);
      btn.querySelector("b").textContent = mode.label;
      api.storage.set("mode", mode);
    };

    const btn = api.ui.addPlayerButton({
      title: "Скорость",
      icon: '<b style="font-size:11px;font-weight:800;font-family:var(--mono);min-width:22px">1x</b>',
      onClick: b => {
        const set = (rate, pitch, reverb, label, msg) => () => {
          mode = { rate, pitch, reverb, label };
          applyFx();
          const name = label !== "1x" && api.player.outside();
          if (name) api.ui.toast(`Скорость меняется только у песен из Audius, а эта играет в плеере ${name}`);
          else if (msg) api.ui.toast(msg);
        };
        const is = l => mode.label === l;
        api.ui.popover(b, [
          { label: "0.75x", active: is("0.75x"), run: set(0.75, true, false, "0.75x") },
          { label: "Обычная", hint: "1x", active: is("1x"), run: set(1, true, false, "1x") },
          { label: "1.25x", active: is("1.25x"), run: set(1.25, true, false, "1.25x") },
          { label: "1.5x", active: is("1.5x"), run: set(1.5, true, false, "1.5x") },
          { label: "Nightcore", hint: "быстрее и выше", active: is("NC"), run: set(1.22, false, false, "NC", "Nightcore включен ⚡") },
          { label: "Slowed + Reverb", hint: "медленно и с эхом", active: is("S+R"), run: set(0.82, false, true, "S+R", "Slowed + Reverb 🌌") }
        ], "Скорость");
      }
    });

    api.audioGraph.ready(ctx => {
      const input = ctx.createGain();
      const output = ctx.createGain();
      const dry = ctx.createGain();
      input.connect(dry).connect(output);
      path = { ctx, input, dry, output };
      api.audioGraph.addFilter(input, output, 20);
      applyFx();
    });

    api.on("trackchange", () => api.timeout(applyFx, 0));
    applyFx();

    api.onDispose(() => {
      audio.playbackRate = 1;
      audio.preservesPitch = true;
    });
  }
});
