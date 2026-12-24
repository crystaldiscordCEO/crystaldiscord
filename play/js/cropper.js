"use strict";

Crystal.cropper = (() => {
  const { ui, motion } = Crystal;
  const { esc, toast } = ui;
  const PAD = 26;
  const NEAREST = 6;
  const HEAVIEST = 60 * 1024 * 1024;

  const open = async (file, { title, width, height, round = false, type = "image/jpeg", moving = true, limit }) => {
    if (file.size > HEAVIEST) { toast("Файл слишком большой, возьми до 60 МБ"); return null; }
    let source;
    try { source = await motion.open(file); } catch (e) {
      console.warn("picture", e.message);
      toast("Не получилось открыть. Подойдут JPG, PNG, WebP, GIF и короткие видео");
      return null;
    }

    return new Promise(resolve => {
      const wide = Math.min(560, innerWidth - 120);
      const holeW = round ? 300 : wide - PAD * 2;
      const holeH = Math.round(holeW * height / width);
      const W = round ? Math.min(420, wide) : wide;
      const H = holeH + PAD * 2;
      const cover = Math.max(holeW / source.width, holeH / source.height);
      let zoom = 1;
      let x = source.width / 2;
      let y = source.height / 2;
      let shown = null;
      let timer = 0;
      let step = 0;
      let busy = false;
      let closed = false;

      const modal = document.createElement("div");
      modal.className = "modal";
      modal.innerHTML = `<div class="modal-card glass crop" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <h2>${esc(title)}</h2>
        <canvas style="width:${W}px;height:${H}px" tabindex="0" aria-label="Двигай картинку мышкой или стрелками"></canvas>
        <label class="crop-zoom"><span>Масштаб</span><input type="range" min="0" max="1" step="0.001" value="0" style="--p:0%"></label>
        <p class="hint">${source.moving && !moving ? "Анимация входит в Crystalfy Plus. Без него сохранится первый кадр." : source.stuck && moving ? "Здесь сохранится только первый кадр. Поставь живую картинку с Windows или Android, и она оживет везде." : Crystal.phone.any() ? "Двигай картинку пальцем." : "Двигай картинку мышкой, колесико меняет масштаб."}</p>
        <div class="crop-buttons"><button class="btn ghost" data-x>Отмена</button>${source.moving && !moving ? '<button class="btn ghost" data-plus>Включить Plus</button>' : ""}<button class="btn" data-save>Сохранить</button></div></div>`;
      const canvas = modal.querySelector("canvas");
      const range = modal.querySelector("input");
      const save = modal.querySelector("[data-save]");
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const g = canvas.getContext("2d");

      const scale = () => cover * zoom;
      const settle = () => {
        const halfW = holeW / 2 / scale();
        const halfH = holeH / 2 / scale();
        x = Math.min(source.width - halfW, Math.max(halfW, x));
        y = Math.min(source.height - halfH, Math.max(halfH, y));
      };
      const paint = () => {
        if (!shown) return;
        const k = scale();
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.imageSmoothingQuality = "high";
        g.clearRect(0, 0, W, H);
        g.drawImage(shown, W / 2 - x * k, H / 2 - y * k, source.width * k, source.height * k);
        const hole = new Path2D();
        if (round) hole.arc(W / 2, H / 2, holeW / 2, 0, Math.PI * 2);
        else hole.roundRect((W - holeW) / 2, PAD, holeW, holeH, 14);
        const shade = new Path2D();
        shade.rect(0, 0, W, H);
        shade.addPath(hole);
        g.fillStyle = "#000000a6";
        g.fill(shade, "evenodd");
        g.strokeStyle = "#fffffff0";
        g.lineWidth = 1.5;
        g.stroke(hole);
      };
      const show = async () => {
        const i = step;
        step = (step + 1) % source.times.length;
        const image = await source.frame(i);
        if (closed || busy) { image.close(); return; }
        shown?.close();
        shown = image;
        paint();
        if (source.moving) timer = setTimeout(show, source.times[i]);
      };
      const zoomTo = (next, px = W / 2, py = H / 2) => {
        const was = scale();
        const sx = x + (px - W / 2) / was;
        const sy = y + (py - H / 2) / was;
        zoom = Math.min(NEAREST, Math.max(1, next));
        x = sx - (px - W / 2) / scale();
        y = sy - (py - H / 2) / scale();
        settle();
        range.value = Math.log(zoom) / Math.log(NEAREST);
        range.style.setProperty("--p", range.value * 100 + "%");
        paint();
      };
      const move = (dx, dy) => { x -= dx / scale(); y -= dy / scale(); settle(); paint(); };

      const close = result => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        shown?.close();
        source.close();
        modal.remove();
        document.removeEventListener("keydown", onKey, true);
        resolve(result);
      };
      const onKey = e => {
        const side = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] }[e.key];
        if (e.key === "Escape") { if (!busy) close(null); }
        else if (side && document.activeElement !== range) move(...side);
        else return;
        e.stopPropagation();
        e.preventDefault();
      };

      const finish = async () => {
        if (busy) return;
        busy = true;
        clearTimeout(timer);
        modal.classList.add("busy");
        save.textContent = "Сохраняю";
        const sw = holeW / scale();
        const sh = holeH / scale();
        const place = (ctx, image, w, h) => ctx.drawImage(image, x - sw / 2, y - sh / 2, sw, sh, 0, 0, w, h);
        try {
          const still = await motion.still(source, place, { width, height, type });
          const live = source.moving && moving && !source.stuck ? await motion.shrink(source, place, { width, height, limit, progress: part => { save.textContent = `Сжимаю ${Math.round(part * 100)}%`; } }) : null;
          close({ still, moving: live });
        } catch (e) {
          console.error(e);
          toast(e.message === "big" ? "Анимация слишком длинная, возьми покороче" : "Не получилось обработать файл");
          close(null);
        }
      };

      let grip = null;
      canvas.addEventListener("pointerdown", e => { grip = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener("pointermove", e => {
        if (!grip || busy) return;
        move(e.clientX - grip[0], e.clientY - grip[1]);
        grip = [e.clientX, e.clientY];
      });
      ["pointerup", "pointercancel"].forEach(name => canvas.addEventListener(name, () => { grip = null; }));
      canvas.addEventListener("wheel", e => {
        e.preventDefault();
        const box = canvas.getBoundingClientRect();
        if (!busy) zoomTo(zoom * Math.exp(-e.deltaY * .0016), e.clientX - box.left, e.clientY - box.top);
      }, { passive: false });
      range.addEventListener("input", () => { if (!busy) zoomTo(NEAREST ** +range.value); });
      modal.addEventListener("click", e => {
        if (busy) return;
        if (e.target.closest("[data-save]")) finish();
        else if (e.target.closest("[data-plus]")) { close(null); Crystal.plus.need("profile"); }
        else if (e.target.closest("[data-x]")) close(null);
      });
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(modal);
      save.focus();
      show();
    });
  };

  return { open };
})();
