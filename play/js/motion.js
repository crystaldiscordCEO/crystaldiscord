"use strict";

Crystal.motion = (() => {
  const MARKS = [["image/gif", 0, "GIF8"], ["image/webp", 8, "WEBP"], ["image/png", 1, "PNG"], ["image/jpeg", 0, "\xff\xd8\xff"], ["image/avif", 4, "ftypavi"], ["video/mp4", 4, "ftyp"], ["video/webm", 0, "\x1a\x45\xdf\xa3"]];
  const LADDER = [[.84, 40, 1], [.72, 50, 1], [.6, 62, 1], [.5, 80, .8], [.4, 100, .64], [.3, 125, .5]];
  const LONGEST = 12000;
  const FILM_STEP = 50;

  const textAt = (bytes, at, size) => String.fromCharCode(...bytes.subarray(at, at + size));
  const typeOf = bytes => MARKS.find(([, at, mark]) => textAt(bytes, at, mark.length) === mark)?.[0] || "";
  const number = (value, size) => Array.from({ length: size }, (_, i) => value >>> 8 * i & 255);

  const chunk = (name, ...parts) => {
    const size = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(8 + size + size % 2);
    out.set([...name].map(c => c.charCodeAt(0)));
    out.set(number(size, 4), 4);
    let at = 8;
    parts.forEach(part => { out.set(part, at); at += part.length; });
    return out;
  };

  const pictureOf = bytes => {
    const found = [];
    for (let at = 12; at + 8 <= bytes.length;) {
      const size = bytes[at + 4] | bytes[at + 5] << 8 | bytes[at + 6] << 16 | bytes[at + 7] << 24;
      const end = at + 8 + size + size % 2;
      if (["ALPH", "VP8 ", "VP8L"].includes(textAt(bytes, at, 4))) found.push(bytes.subarray(at, end));
      at = end;
    }
    return found;
  };

  const mux = (frames, width, height) => {
    const pictures = frames.map(f => pictureOf(f.bytes));
    const clear = pictures.flat().some(p => textAt(p, 0, 4) !== "VP8 ");
    return chunk("RIFF", [87, 69, 66, 80],
      chunk("VP8X", [clear ? 18 : 2, 0, 0, 0], number(width - 1, 3), number(height - 1, 3)),
      chunk("ANIM", [0, 0, 0, 0, 0, 0]),
      ...frames.map((f, i) => chunk("ANMF", number(f.x / 2, 3), number(f.y / 2, 3), number(f.w - 1, 3), number(f.h - 1, 3), number(f.long, 3), [2], ...pictures[i])));
  };

  const exact = (pixels, width, height) => {
    const out = [];
    let held = 0;
    let room = 8;
    const put = (value, size) => {
      for (let i = 0; i < size; i++) {
        held |= (value >>> i & 1) << 8 - room;
        if (--room) continue;
        out.push(held);
        held = 0;
        room = 8;
      }
    };
    const table = alphabet => {
      put(0, 1);
      put(8, 4);
      for (let i = 0; i < 12; i++) put(i === 2 || i === 11 ? 1 : 0, 3);
      put(0, 1);
      for (let i = 0; i < alphabet; i++) put(i < 256 ? 1 : 0, 1);
    };
    const byte = value => { for (let i = 7; i >= 0; i--) put(value >>> i, 1); };
    put(47, 8);
    put(width - 1, 14);
    put(height - 1, 14);
    put(1, 1);
    put(0, 6);
    [280, 256, 256, 256].forEach(table);
    put(1, 4);
    for (let i = 0; i < pixels.length; i += 4) [1, 0, 2, 3].forEach(part => byte(pixels[i + part]));
    put(0, 7);
    return chunk("RIFF", [87, 69, 66, 80], chunk("VP8L", out));
  };

  const lively = (bytes, type) => {
    const sign = { "image/gif": [33, 249, 4], "image/webp": [65, 78, 77, 70] }[type];
    let met = 0;
    for (let at = 0; sign && met < 2 && at + sign.length <= bytes.length; at++) if (sign.every((b, i) => bytes[at + i] === b)) met++;
    return met > 1;
  };

  let able = null;
  const saves = () => {
    if (able) return able;
    const dot = new OffscreenCanvas(1, 1);
    dot.getContext("2d");
    able = dot.convertToBlob({ type: "image/webp" }).then(made => made.type === "image/webp", () => false);
    return able;
  };

  const pace = (times, step, most) => {
    const plan = [];
    let all = 0;
    for (let i = 0; i < times.length && all < most; i++) {
      const last = plan[plan.length - 1];
      if (last && last.long < step) last.long += times[i];
      else plan.push({ i, long: times[i] });
      all += times[i];
    }
    return plan;
  };

  const animated = async (data, type) => {
    if (type === "image/jpeg" || !self.ImageDecoder || !await ImageDecoder.isTypeSupported(type)) return null;
    const decoder = new ImageDecoder({ data, type });
    await decoder.tracks.ready;
    await decoder.completed;
    const count = decoder.tracks.selectedTrack.frameCount;
    if (count < 2) { decoder.close(); return null; }
    const times = [];
    let width = 0;
    let height = 0;
    for (let i = 0, all = 0; i < count && all < LONGEST; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      const long = Math.round((image.duration || 0) / 1000);
      times.push(long > 10 ? long : 100);
      all += times[i];
      width = image.displayWidth;
      height = image.displayHeight;
      image.close();
    }
    return { width, height, times, moving: times.length > 1, frame: async i => (await decoder.decode({ frameIndex: i })).image, close: () => decoder.close() };
  };

  const film = async file => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const close = () => { video.removeAttribute("src"); video.load(); URL.revokeObjectURL(url); };
    video.muted = true;
    video.preload = "auto";
    await new Promise((done, fail) => {
      video.onloadeddata = done;
      video.onerror = () => fail(new Error("picture"));
      video.src = url;
    }).catch(e => { close(); throw e; });
    const long = Math.min(isFinite(video.duration) ? video.duration * 1000 : 0, LONGEST);
    const times = Array(Math.max(1, Math.floor(long / FILM_STEP))).fill(FILM_STEP);
    const frame = async i => {
      await new Promise(done => { video.onseeked = done; video.currentTime = (i + .5) * FILM_STEP / 1000; });
      return createImageBitmap(video);
    };
    return { width: video.videoWidth, height: video.videoHeight, times, moving: times.length > 1, frame, close };
  };

  const open = async file => {
    const type = typeOf(new Uint8Array(await file.slice(0, 32).arrayBuffer()));
    if (!type) throw new Error("picture");
    if (type.startsWith("video/")) return { ...await film(file), stuck: !await saves() };
    const data = await file.arrayBuffer();
    const moving = await animated(data, type).catch(e => { console.warn("frames", e.message); return null; });
    if (moving) return { ...moving, stuck: !await saves() };
    const bitmap = await createImageBitmap(file);
    return { width: bitmap.width, height: bitmap.height, times: [0], moving: false, stuck: lively(new Uint8Array(data), type), frame: () => createImageBitmap(bitmap), close: () => bitmap.close() };
  };

  const changed = (was, now, width, height) => {
    if (!was) return { x: 0, y: 0, w: width, h: height };
    let left = width;
    let right = -1;
    let top = -1;
    let bottom = -1;
    for (let y = 0, at = 0; y < height; y++) {
      for (let x = 0; x < width; x++, at++) {
        if (was[at] === now[at]) continue;
        if (top < 0) top = y;
        bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    if (top < 0) return null;
    left &= ~1;
    top &= ~1;
    return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
  };

  const pack = async (sheet, { x, y, w, h }, quality) => {
    const part = new OffscreenCanvas(w, h);
    part.getContext("2d").drawImage(sheet, x, y, w, h, 0, 0, w, h);
    return new Uint8Array(await (await part.convertToBlob({ type: "image/webp", quality })).arrayBuffer());
  };

  const encode = async (source, place, width, height, quality, step, progress) => {
    const sheet = new OffscreenCanvas(width, height);
    const g = sheet.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingQuality = "high";
    const plan = pace(source.times, step, LONGEST);
    const frames = [];
    let was = null;
    for (const [n, { i, long }] of plan.entries()) {
      const image = await source.frame(i);
      g.clearRect(0, 0, width, height);
      place(g, image, width, height);
      image.close();
      const now = new Uint32Array(g.getImageData(0, 0, width, height).data.buffer);
      const box = changed(was, now, width, height);
      was = now;
      if (box) frames.push({ ...box, long, bytes: pack(sheet, box, quality) });
      else frames[frames.length - 1].long += long;
      if (n % 6 === 5) await frames[frames.length - 1].bytes;
      progress(n / plan.length);
    }
    for (const f of frames) f.bytes = await f.bytes;
    return new Blob([mux(frames, width, height)], { type: "image/webp" });
  };

  const shrink = async (source, place, { width, height, limit, progress = () => {} }) => {
    let made = null;
    for (const [quality, step, part] of LADDER) {
      const even = n => Math.max(2, Math.round(n * part / 2) * 2);
      made = await encode(source, place, even(width), even(height), quality, step, progress);
      if (made.size <= limit) return made;
    }
    throw new Error("big");
  };

  const still = async (source, place, { width, height, type = "image/jpeg", quality = .88 }) => {
    const sheet = new OffscreenCanvas(width, height);
    const g = sheet.getContext("2d");
    g.imageSmoothingQuality = "high";
    if (type === "image/jpeg") { g.fillStyle = "#141414"; g.fillRect(0, 0, width, height); }
    const image = await source.frame(0);
    place(g, image, width, height);
    image.close();
    const made = await sheet.convertToBlob({ type, quality });
    return made.type === type ? made : new Blob([exact(g.getImageData(0, 0, width, height).data, width, height)], { type });
  };

  return { typeOf, mux, exact, lively, pace, open, shrink, still };
})();
