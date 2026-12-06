/**
 * @name NitroBypass
 * @author daner
 * @description Фейковые эмодзи и стикеры (ссылками), отображение чужих фейков как настоящих, стрим в Nitro-качестве, клиентские темы, иконки приложения, звуки саундборда.
 * @version 1.0.0
 */

const TAG = "[NitroBypass]";
const W = BdApi.Webpack;

const DEFAULTS = {
    emojiBypass: true,
    emojiSize: 48,
    stickerBypass: true,
    stickerSize: 160,
    transformEmojis: true,
    transformStickers: true,
    transformCompound: false,
    streamBypass: true,
    themes: true,
    appIcons: true,
    soundboard: true,
    hyperlinks: true,
    linkText: "{{NAME}}",
    skipEmbedCheck: false
};
// эти настройки читаются на лету, перезапуск плагина не нужен
const LIVE_KEYS = new Set(["emojiSize", "stickerSize", "transformCompound", "hyperlinks", "linkText", "skipEmbedCheck"]);
const SIZES = [16, 32, 48, 56, 64, 96, 128, 160, 256, 512];

// намерения из enum EmojiIntention, в которых эмодзи уходит текстом в чат
const INTENT_CHAT = 3, INTENT_STICKER_RELATED = 4;

const PERM = {
    EMBED_LINKS: 1n << 14n,
    ATTACH_FILES: 1n << 15n,
    USE_EXTERNAL_EMOJIS: 1n << 18n,
    USE_EXTERNAL_STICKERS: 1n << 37n
};

const STICKER_PNG = 1, STICKER_APNG = 2, STICKER_GIF = 4;
const THEME_IDS = { dark: 1, light: 2, darker: 3, midnight: 4 };
const SOUNDBOARD_EVENTS = new Set(["SOUNDBOARD_SOUNDS_RECEIVED", "GUILD_SOUNDBOARD_SOUND_CREATE", "GUILD_SOUNDBOARD_SOUND_UPDATE", "GUILD_SOUNDBOARD_SOUNDS_UPDATE"]);
const MSG_LIST_EVENTS = new Set(["LOAD_MESSAGES_SUCCESS", "LOAD_PINNED_MESSAGES_SUCCESS", "LOAD_RECENT_MENTIONS_SUCCESS", "LOAD_MESSAGES_AROUND_SUCCESS"]);

const LINK_RE = /\[[^\]\n]*\]\((https?:\/\/[^\s)]+)\)|<?(https?:\/\/[^\s<>]+)>?/g;
const ONLY_EMOJI_RE = /^(?:\s|<a?:\w+:\d+>)*$/;
const ROLE_CHECK_REAL = Symbol("real");

function srcHas(...parts) {
    return fn => {
        let s;
        try { s = Function.prototype.toString.call(fn); } catch { return false; }
        return parts.every(p => s.includes(p));
    };
}

// [объект экспорта, ключ] первой экспортируемой функции, прошедшей test
function findFn(test) {
    let key;
    const mod = W.getModule(m => {
        if (!m || typeof m !== "object") return false;
        for (const k in m) {
            let v;
            try { v = m[k]; } catch { continue; }
            if (typeof v === "function" && test(v)) { key = k; return true; }
        }
        return false;
    });
    return mod ? [mod, key] : [];
}

function byKeys(...keys) {
    return W.getByKeys(...keys) ?? W.getByKeys(...keys, { searchExports: true });
}

// класс поля protobuf-ts сообщения по имени
function protoField(cls, name) {
    const f = cls?.fields?.find(x => x.localName === name);
    const getter = f && Object.values(f).find(v => typeof v === "function");
    return getter?.();
}

function classifyUrl(raw) {
    let u;
    try { u = new URL(raw); } catch { return null; }
    if (!u.hostname.endsWith("discordapp.com") && !u.hostname.endsWith("discordapp.net")) return null;
    const name = u.searchParams.get("name");
    let m = u.pathname.match(/^\/emojis\/(\d+)\.(png|webp|gif)$/);
    if (m) return { kind: "e", id: m[1], animated: m[2] === "gif" || u.searchParams.get("animated") === "true", name };
    m = u.pathname.match(/^\/stickers\/(\d+)\.(png|gif)$/);
    if (m) return { kind: "s", id: m[1], gif: m[2] === "gif", name };
    return null;
}

function cleanName(n) {
    n = String(n ?? "").replace(/\W/g, "");
    return n.length >= 2 ? n : "emoji";
}

// разделяет вставку пробелами от соседних непробельных символов
function spaced(str, offset, len, text) {
    const before = offset > 0 && !/\s/.test(str[offset - 1]) ? " " : "";
    const after = offset + len < str.length && !/\s/.test(str[offset + len]) ? " " : "";
    return before + text + after;
}

/* APNG -> кадры. Каждый кадр пересобирается в отдельный PNG и декодируется браузером. */

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngChunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
}

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

async function decodeApng(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    for (let i = 0; i < 8; i++) if (u8[i] !== PNG_SIG[i]) throw new Error("not a png");

    let ihdr = null, cur = null, seenData = false;
    const extra = [], frames = [];

    for (let pos = 8; pos + 8 <= u8.length;) {
        const len = dv.getUint32(pos);
        const type = String.fromCharCode(u8[pos + 4], u8[pos + 5], u8[pos + 6], u8[pos + 7]);
        const data = u8.subarray(pos + 8, pos + 8 + len);

        if (type === "IHDR") ihdr = data;
        else if (type === "fcTL") {
            if (cur) frames.push(cur);
            const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
            cur = {
                w: d.getUint32(4), h: d.getUint32(8), x: d.getUint32(12), y: d.getUint32(16),
                delay: d.getUint16(22) ? d.getUint16(20) * 1000 / d.getUint16(22) : d.getUint16(20) * 10,
                dispose: data[24], blend: data[25], parts: []
            };
        } else if (type === "IDAT") {
            seenData = true;
            cur?.parts.push(data);
        } else if (type === "fdAT") {
            seenData = true;
            cur?.parts.push(data.subarray(4));
        } else if (type !== "acTL" && type !== "IEND" && !seenData) {
            extra.push(u8.subarray(pos, pos + 12 + len));
        }
        pos += 12 + len;
    }
    if (cur) frames.push(cur);
    if (!ihdr || !frames.length) throw new Error("no frames");

    const W0 = new DataView(ihdr.buffer, ihdr.byteOffset).getUint32(0);
    const H0 = new DataView(ihdr.buffer, ihdr.byteOffset).getUint32(4);

    await Promise.all(frames.map(async f => {
        const hdr = ihdr.slice();
        const hv = new DataView(hdr.buffer);
        hv.setUint32(0, f.w);
        hv.setUint32(4, f.h);
        const blob = new Blob([PNG_SIG, pngChunk("IHDR", hdr), ...extra, ...f.parts.map(p => pngChunk("IDAT", p)), pngChunk("IEND", new Uint8Array(0))], { type: "image/png" });
        f.bmp = await createImageBitmap(blob);
        f.parts = null;
    }));

    return { width: W0, height: H0, frames };
}

/* GIF89a энкодер: median cut по 15-битной гистограмме + LZW. Индекс 255 = прозрачность. */

function quantize(rgba) {
    const hist = new Uint32Array(32768);
    const n = rgba.length >> 2;
    const keys = new Int32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
        if (rgba[p + 3] < 128) { keys[i] = -1; continue; }
        const k = ((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3);
        keys[i] = k;
        hist[k]++;
    }

    const colors = [];
    for (let k = 0; k < 32768; k++) if (hist[k]) colors.push(k);

    const ch = (k, c) => (k >> (10 - c * 5)) & 31;
    const makeBox = cols => {
        let best = 0, range = -1;
        for (let c = 0; c < 3; c++) {
            let lo = 31, hi = 0;
            for (const k of cols) { const v = ch(k, c); if (v < lo) lo = v; if (v > hi) hi = v; }
            if (hi - lo > range) { range = hi - lo; best = c; }
        }
        return { cols, range, axis: best };
    };

    const boxes = colors.length ? [makeBox(colors)] : [];
    while (boxes.length < 255) {
        let bi = -1;
        for (let i = 0; i < boxes.length; i++) if (boxes[i].cols.length > 1 && (bi < 0 || boxes[i].range > boxes[bi].range)) bi = i;
        if (bi < 0 || boxes[bi].range === 0) break;

        const { cols, axis } = boxes[bi];
        cols.sort((a, b) => ch(a, axis) - ch(b, axis));
        let total = 0;
        for (const k of cols) total += hist[k];
        let acc = 0, cut = 1;
        for (let i = 0; i < cols.length - 1; i++) {
            acc += hist[cols[i]];
            if (acc >= total / 2) { cut = i + 1; break; }
        }
        boxes.splice(bi, 1, makeBox(cols.slice(0, cut)), makeBox(cols.slice(cut)));
    }

    const palette = new Uint8Array(768);
    const lut = new Uint8Array(32768);
    boxes.forEach((b, i) => {
        let r = 0, g = 0, bl = 0, w = 0;
        for (const k of b.cols) {
            const c = hist[k];
            r += ch(k, 0) * c; g += ch(k, 1) * c; bl += ch(k, 2) * c; w += c;
            lut[k] = i;
        }
        palette[i * 3] = (r / w) * 8 + 4;
        palette[i * 3 + 1] = (g / w) * 8 + 4;
        palette[i * 3 + 2] = (bl / w) * 8 + 4;
    });

    const index = new Uint8Array(n);
    for (let i = 0; i < n; i++) index[i] = keys[i] < 0 ? 255 : lut[keys[i]];
    return { palette, index };
}

class ByteWriter {
    constructor(size = 1 << 16) { this.buf = new Uint8Array(size); this.len = 0; }
    grow(n) {
        if (this.len + n <= this.buf.length) return;
        const nb = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
        nb.set(this.buf.subarray(0, this.len));
        this.buf = nb;
    }
    byte(b) { this.grow(1); this.buf[this.len++] = b; }
    u16(v) { this.byte(v & 255); this.byte(v >> 8 & 255); }
    bytes(arr) { this.grow(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
    str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
    result() { return this.buf.slice(0, this.len); }
}

function lzwEncode(index, out) {
    const CLEAR = 256, EOI = 257;
    let size = 9, next = 258, acc = 0, bits = 0;
    const dict = new Map();
    const block = new Uint8Array(255);
    let bl = 0;

    const flushByte = b => {
        block[bl++] = b;
        if (bl === 255) { out.byte(255); out.bytes(block); bl = 0; }
    };
    const put = code => {
        acc |= code << bits;
        bits += size;
        while (bits >= 8) { flushByte(acc & 255); acc >>>= 8; bits -= 8; }
    };

    out.byte(8);
    put(CLEAR);
    let prefix = index[0];
    for (let i = 1; i < index.length; i++) {
        const k = index[i];
        const key = prefix << 8 | k;
        const hit = dict.get(key);
        if (hit !== undefined) { prefix = hit; continue; }
        put(prefix);
        if (next < 4096) {
            dict.set(key, next++);
            if (next > (1 << size) && size < 12) size++;
        } else {
            put(CLEAR);
            dict.clear();
            size = 9;
            next = 258;
        }
        prefix = k;
    }
    put(prefix);
    put(EOI);
    if (bits > 0) flushByte(acc & 255);
    if (bl) { out.byte(bl); out.bytes(block.subarray(0, bl)); }
    out.byte(0);
}

function encodeGif(width, height, frames) {
    const out = new ByteWriter(width * height * frames.length + 1024);
    out.str("GIF89a");
    out.u16(width); out.u16(height);
    out.byte(0); out.byte(0); out.byte(0);
    out.bytes([0x21, 0xFF, 0x0B]); out.str("NETSCAPE2.0"); out.bytes([3, 1, 0, 0, 0]);

    for (const { rgba, delay } of frames) {
        const { palette, index } = quantize(rgba);
        // disposal 2: кадры полные, фон очищается между ними, прозрачность не накапливается
        out.bytes([0x21, 0xF9, 4, (2 << 2) | 1]);
        out.u16(Math.max(2, Math.round(delay / 10)));
        out.byte(255); out.byte(0);
        out.byte(0x2C); out.u16(0); out.u16(0); out.u16(width); out.u16(height);
        out.byte(0x87);
        out.bytes(palette);
        lzwEncode(index, out);
    }
    out.byte(0x3B);
    return out.result();
}

async function apngToGif(url, size) {
    const buf = await fetch(url).then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
    });
    const { width, height, frames } = await decodeApng(buf);

    const work = new OffscreenCanvas(width, height);
    const wctx = work.getContext("2d", { willReadFrequently: true });
    const outC = new OffscreenCanvas(size, size);
    const octx = outC.getContext("2d", { willReadFrequently: true });

    const scale = size / Math.max(width, height);
    const dw = width * scale, dh = height * scale, dx = (size - dw) / 2, dy = (size - dh) / 2;
    const gifFrames = [];

    for (const f of frames) {
        const saved = f.dispose === 2 ? wctx.getImageData(f.x, f.y, f.w, f.h) : null;
        if (f.blend === 0) wctx.clearRect(f.x, f.y, f.w, f.h);
        wctx.drawImage(f.bmp, f.x, f.y);

        octx.clearRect(0, 0, size, size);
        octx.drawImage(work, dx, dy, dw, dh);
        gifFrames.push({ rgba: octx.getImageData(0, 0, size, size).data, delay: f.delay });

        if (f.dispose === 1) wctx.clearRect(f.x, f.y, f.w, f.h);
        else if (saved) wctx.putImageData(saved, f.x, f.y);
        f.bmp.close();
    }

    return encodeGif(size, size, gifFrames);
}

module.exports = class NitroBypass {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.m = null;
        this.recentKeys = new Map();
        this.streamBackup = [];
    }

    load() {
        this.s = { ...DEFAULTS, ...this.api.Data.load("settings") };
    }

    // поиск модулей один раз на сессию
    modules() {
        if (this.m) return this.m;
        const st = n => W.getStore(n);
        const m = {
            UserStore: st("UserStore"),
            ChannelStore: st("ChannelStore"),
            PermissionStore: st("PermissionStore"),
            StickersStore: st("StickersStore"),
            EmojiStore: st("EmojiStore"),
            GuildMemberStore: st("GuildMemberStore"),
            UserSettingsProtoStore: st("UserSettingsProtoStore"),
            Dispatcher: byKeys("dispatch", "subscribe", "unsubscribe"),
            MessageActions: byKeys("sendMessage", "editMessage", "deleteMessage"),
            PremiumUtils: byKeys("canUseCustomStickersEverywhere"),
            EmojiUtils: byKeys("getEmojiUnavailableReason"),
            StickerSendability: byKeys("SENDABLE", "SENDABLE_WITH_PREMIUM"),
            CloudUpload: W.getModule(x => x?.prototype?.trackUploadFinished, { searchExports: true }),
            ComponentDispatch: W.getModule(x => x?.dispatchToLastSubscribed && x?.emitter, { searchExports: true }),
            PreloadedSettings: W.getModule(x => x?.ProtoClass?.typeName?.endsWith(".PreloadedUserSettings"), { searchExports: true }),
            roleLock: findFn(srcHas(".getUserIsAdmin(")),
            stickerMod: findFn(srcHas("SENDABLE_WITH_PREMIUM"))[0],
            gradient: findFn(srcHas("backgroundGradientPresetId", "updateAsync")),
            streamTables: W.getModule(
                x => Array.isArray(x) && x.some(o => o && typeof o === "object" && "guildPremiumTier" in o && ("fps" in o || "resolution" in o || typeof o.value === "number")),
                { searchExports: true, first: false }
            ) ?? []
        };
        for (const [k, v] of Object.entries(m)) {
            if (v == null || (Array.isArray(v) && k !== "streamTables" && !v.length)) console.warn(TAG, "не найден модуль:", k);
        }
        return this.m = m;
    }

    start() {
        this.load();
        const s = this.s, m = this.modules(), P = this.api.Patcher;

        if (m.PremiumUtils) {
            const flags = [];
            if (s.stickerBypass) flags.push("canUseCustomStickersEverywhere");
            if (s.streamBypass) flags.push("canStreamQuality", "canUseHighVideoUploadQuality");
            if (s.themes) flags.push("canUseClientThemes");
            if (s.appIcons) flags.push("canUsePremiumAppIcons");
            for (const k of flags) if (typeof m.PremiumUtils[k] === "function") P.instead(m.PremiumUtils, k, () => true);
        }

        if (s.emojiBypass) this.patchEmojiPicker();
        if (s.stickerBypass) this.patchStickerPicker();
        if (s.streamBypass) this.unlockStreamTables();
        if (s.themes) this.patchGradient();

        if (m.Dispatcher) {
            P.before(m.Dispatcher, "dispatch", (_, [p]) => {
                try { this.onDispatch(p); } catch (e) { console.error(TAG, "dispatch", e); }
            });
        }

        if (m.MessageActions && (s.emojiBypass || s.stickerBypass)) {
            P.instead(m.MessageActions, "sendMessage", (_, args, orig) =>
                this.beforeSend(args).then(ok => ok ? orig(...args) : undefined, e => {
                    console.error(TAG, "send", e);
                    return orig(...args);
                })
            );
        }
        if (m.MessageActions && s.emojiBypass) {
            P.instead(m.MessageActions, "editMessage", (_, args, orig) =>
                this.beforeEdit(args).then(ok => ok ? orig(...args) : undefined, e => {
                    console.error(TAG, "edit", e);
                    return orig(...args);
                })
            );
        }
    }

    stop() {
        this.api.Patcher.unpatchAll();
        for (const { o, v } of this.streamBackup) o.guildPremiumTier = v;
        this.streamBackup = [];
        this.recentKeys.clear();
    }

    restart() {
        this.stop();
        this.start();
    }

    patchEmojiPicker() {
        const { EmojiUtils, roleLock } = this.m, P = this.api.Patcher;
        const chat = a => a?.intention === INTENT_CHAT || a?.intention === INTENT_STICKER_RELATED;

        if (EmojiUtils) {
            P.instead(EmojiUtils, "getEmojiUnavailableReason", (_, a, o) => chat(a[0]) ? null : o(...a));
            if (typeof EmojiUtils.isEmojiDisabled === "function")
                P.instead(EmojiUtils, "isEmojiDisabled", (_, a, o) => chat(a[0]) ? false : o(...a));
            if (typeof EmojiUtils.isEmojiFiltered === "function")
                P.instead(EmojiUtils, "isEmojiFiltered", (_, a, o) => chat(a[0]) ? false : o(...a));
        }

        // эмодзи за подписку на роль: везде «доступны», а настоящая проверка только из canUseEmoji
        const [mod, key] = roleLock;
        if (mod) {
            P.instead(mod, key, (_, a, o) => a[2] === ROLE_CHECK_REAL ? o(a[0], a[1]) : false);
            this.isRoleLocked = (e, gid) => { try { return mod[key](e, gid, ROLE_CHECK_REAL); } catch { return false; } };
        }
    }

    patchStickerPicker() {
        const { stickerMod, StickerSendability } = this.m;
        if (!stickerMod) return;
        const SENDABLE = StickerSendability?.SENDABLE ?? 0;
        for (const k of Object.keys(stickerMod)) {
            let fn;
            try { fn = stickerMod[k]; } catch { continue; }
            if (typeof fn !== "function" || !srcHas("SENDABLE")(fn)) continue;
            this.api.Patcher.instead(stickerMod, k, (_, a, o) => {
                const r = o(...a);
                return typeof r === "boolean" ? true : r == null ? r : SENDABLE;
            });
        }
    }

    unlockStreamTables() {
        for (const arr of this.m.streamTables) {
            for (const o of arr) {
                if (o && typeof o === "object" && "guildPremiumTier" in o) {
                    this.streamBackup.push({ o, v: o.guildPremiumTier });
                    delete o.guildPremiumTier;
                }
            }
        }
    }

    patchGradient() {
        const [mod, key] = this.m.gradient;
        if (!mod) return;
        this.api.Patcher.instead(mod, key, (_, a, o) => {
            const preset = a[0]?.backgroundGradientPresetId;
            if (this.premiumType() === 2 || preset == null) return o(...a);
            try { this.applyGradientLocally(preset, a[0].theme); } catch (e) { console.error(TAG, "gradient", e); }
        });
    }

    applyGradientLocally(preset, theme) {
        const { PreloadedSettings: PS, Dispatcher } = this.m;
        const Appearance = protoField(PS?.ProtoClass, "appearance");
        const ClientTheme = protoField(Appearance, "clientThemeSettings");
        if (!Appearance || !ClientTheme) return;

        const cur = PS.getCurrentValue()?.appearance;
        const app = cur ? Appearance.clone(cur) : Appearance.create();
        const t = typeof theme === "number" ? theme : THEME_IDS[theme];
        if (t != null) app.theme = t;
        app.clientThemeSettings ??= ClientTheme.create();
        app.clientThemeSettings.backgroundGradientPresetId = { value: preset };

        const proto = PS.ProtoClass.create();
        proto.appearance = app;
        Dispatcher.dispatch({ type: "USER_SETTINGS_PROTO_UPDATE", local: true, partial: true, settings: { type: 1, proto } });
    }

    // не даём серверным настройкам перетереть локально выбранную тему
    keepLocalAppearance(proto, user) {
        if (!proto || typeof proto === "string") return;
        if ((user?.premium_type ?? this.premiumType()) === 2) return;
        const local = this.m.UserSettingsProtoStore?.settings?.appearance;
        const Appearance = protoField(this.m.PreloadedSettings?.ProtoClass, "appearance");
        if (!local || !Appearance) return;
        proto.appearance = Appearance.create({ ...proto.appearance, theme: local.theme, clientThemeSettings: local.clientThemeSettings });
    }

    onDispatch(p) {
        const type = p?.type;
        if (!type) return;
        const s = this.s;
        const fixing = s.transformEmojis || s.transformStickers;

        if (type === "MESSAGE_CREATE" || type === "MESSAGE_UPDATE") {
            if (fixing) this.fixMessage(p.message);
        } else if (MSG_LIST_EVENTS.has(type)) {
            if (fixing) p.messages?.forEach(x => this.fixMessage(x));
        } else if (type === "SEARCH_FINISH") {
            if (fixing) p.messages?.forEach(g => Array.isArray(g) ? g.forEach(x => this.fixMessage(x)) : this.fixMessage(g));
        } else if (SOUNDBOARD_EVENTS.has(type)) {
            if (s.soundboard) this.unlockSounds(p);
        } else if (s.themes) {
            if (type === "CONNECTION_OPEN") this.keepLocalAppearance(p.userSettingsProto, p.user);
            else if (type === "USER_SETTINGS_PROTO_UPDATE" && !p.local && (p.settings?.type ?? 1) === 1) this.keepLocalAppearance(p.settings?.proto);
        }
    }

    unlockSounds(p) {
        const mark = list => Array.isArray(list) && list.forEach(x => { if (x && "available" in x) x.available = true; });
        if (p.sound) p.sound.available = true;
        mark(p.soundboardSounds);
        mark(p.sounds);
        p.updates?.forEach?.(u => { mark(u?.sounds); mark(u?.soundboardSounds); });
    }

    // переписывает входящее сообщение: фейковые ссылки -> <:name:id> / sticker_items, лишние эмбеды и гифки убираются
    fixMessage(msg) {
        if (!msg || typeof msg !== "object") return;
        if (msg.referenced_message) this.fixMessage(msg.referenced_message);

        const s = this.s, { EmojiStore, StickersStore } = this.m;
        let keys = null;
        const content = msg.content;

        if (typeof content === "string" && (content.includes("/emojis/") || content.includes("/stickers/"))) {
            const found = new Set(), stickers = [];
            const out = content.replace(LINK_RE, (full, masked, bare) => {
                if (full[0] === "<") return full;
                const f = classifyUrl(masked ?? bare);
                if (!f) return full;
                if (f.kind === "e" && s.transformEmojis) {
                    found.add("e" + f.id);
                    const name = cleanName(EmojiStore?.getCustomEmojiById(f.id)?.name ?? f.name);
                    return `<${f.animated ? "a" : ""}:${name}:${f.id}>`;
                }
                if (f.kind === "s" && s.transformStickers) {
                    found.add("s" + f.id);
                    const known = StickersStore?.getStickerById(f.id);
                    stickers.push({ id: f.id, name: known?.name ?? f.name ?? "sticker", format_type: known?.format_type ?? (f.gif ? STICKER_GIF : STICKER_PNG) });
                    return "";
                }
                return full;
            });

            if (found.size && (s.transformCompound || ONLY_EMOJI_RE.test(out))) {
                msg.content = out.trim();
                if (stickers.length) this.addStickers(msg, stickers);
                keys = found;
                this.rememberKeys(msg.id, keys);
            }
        }

        // embed-only апдейты приходят без content: берём ключи, запомненные раньше
        keys ??= msg.id ? this.recentKeys.get(msg.id) : null;
        if (keys && Array.isArray(msg.embeds) && msg.embeds.length) {
            msg.embeds = msg.embeds.filter(e => {
                const f = classifyUrl(e?.url ?? e?.thumbnail?.url ?? e?.image?.url ?? "");
                return !f || !keys.has(f.kind + f.id);
            });
        }

        // анимированные стикеры, отправленные гифкой с именем <stickerId>.gif
        if (s.transformStickers && Array.isArray(msg.attachments) && msg.attachments.length) {
            const add = [];
            msg.attachments = msg.attachments.filter(a => {
                const mm = typeof a?.filename === "string" && a.filename.match(/^(\d+)\.gif$/);
                const st = mm && StickersStore?.getStickerById(mm[1]);
                if (!st) return true;
                add.push({ id: st.id, name: st.name, format_type: st.format_type ?? STICKER_APNG });
                return false;
            });
            if (add.length) this.addStickers(msg, add);
        }
    }

    addStickers(msg, list) {
        const have = msg.sticker_items ?? [];
        msg.sticker_items = [...have, ...list.filter(x => !have.some(h => h.id === x.id))];
    }

    rememberKeys(id, keys) {
        if (!id) return;
        this.recentKeys.set(id, keys);
        if (this.recentKeys.size > 300) this.recentKeys.delete(this.recentKeys.keys().next().value);
    }

    premiumType() {
        return this.m.UserStore?.getCurrentUser()?.premiumType ?? 0;
    }

    can(perm, channel) {
        if (!channel || channel.isPrivate?.()) return true;
        return this.m.PermissionStore?.can(perm, channel) ?? true;
    }

    canUseEmoji(e, channel) {
        if (!e.id) return true;
        if (e.available === false) return false;
        const gid = channel?.guild_id;
        if (this.isRoleLocked?.(e, gid)) return false;

        let twitchSub = false;
        if (e.managed && e.guildId && Array.isArray(e.roles)) {
            const me = this.m.UserStore.getCurrentUser();
            const roles = this.m.GuildMemberStore?.getMember(e.guildId, me.id)?.roles ?? [];
            twitchSub = e.roles.some(r => roles.includes(r));
        }

        if (this.premiumType() > 0 || twitchSub) return e.guildId === gid || this.can(PERM.USE_EXTERNAL_EMOJIS, channel);
        return !e.animated && e.guildId === gid;
    }

    canUseSticker(st, channel) {
        if (st.available === false) return false;
        if (st.guild_id === channel?.guild_id) return true;
        return this.premiumType() > 1 && this.can(PERM.USE_EXTERNAL_STICKERS, channel);
    }

    asLink(name, url) {
        return this.s.hyperlinks ? `[${this.s.linkText.replaceAll("{{NAME}}", name)}](${url})` : url;
    }

    emojiUrl(id, animated, name) {
        const size = this.s.emojiSize;
        return `https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "webp"}?size=${size}&name=${encodeURIComponent(name)}${animated ? "&animated=true" : ""}&lossless=true`;
    }

    stickerUrl(st) {
        return `https://media.discordapp.net/stickers/${st.id}.${st.format_type === STICKER_GIF ? "gif" : "png"}?size=${this.s.stickerSize}&name=${encodeURIComponent(st.name)}&lossless=true`;
    }

    async beforeSend([channelId, message, , options]) {
        if (!message) return true;
        const s = this.s, { ChannelStore, StickersStore, CloudUpload } = this.m;
        const channel = ChannelStore?.getChannel(channelId);
        const original = message.content ?? "";
        let linked = false;

        if (s.stickerBypass && options?.stickerIds?.length) {
            const st = StickersStore?.getStickerById(options.stickerIds[0]);
            if (st && !("pack_id" in st) && !this.canUseSticker(st, channel)) {
                if (st.format_type === STICKER_APNG) {
                    if (!this.can(PERM.ATTACH_FILES, channel)) return this.cancel(original, "Анимированный стикер шлётся файлом, а прав на файлы в канале нет.");
                    if (!CloudUpload) return this.cancel(original, "Не найден модуль загрузки файлов.");
                    if ((options.attachmentsToUpload?.length ?? 0) >= 10) return this.cancel(original, "Лимит 10 вложений.");
                    let bytes;
                    try {
                        bytes = await apngToGif(`https://media.discordapp.net/stickers/${st.id}.png?size=${s.stickerSize}`, s.stickerSize);
                    } catch (e) {
                        console.error(TAG, "apng->gif", e);
                        return this.cancel(original, "Не удалось сконвертировать стикер.");
                    }
                    const file = new File([bytes], `${st.id}.gif`, { type: "image/gif" });
                    options.attachmentsToUpload = [...options.attachmentsToUpload ?? [], new CloudUpload({ file, platform: 1 }, channelId)];
                } else {
                    linked = true;
                    const c = message.content ?? "";
                    message.content = c + (c && !/\s$/.test(c) ? " " : "") + this.asLink(st.name, this.stickerUrl(st));
                }
                options.stickerIds.length = 0;
            }
        }

        if (s.emojiBypass && Array.isArray(message.validNonShortcutEmojis)) {
            for (const e of message.validNonShortcutEmojis) {
                if (!e?.id || this.canUseEmoji(e, channel)) continue;
                const tag = `<${e.animated ? "a" : ""}:${e.originalName || e.name}:${e.id}>`;
                if (!message.content.includes(tag)) continue;
                linked = true;
                const link = this.asLink(e.name, this.emojiUrl(e.id, e.animated, e.name));
                message.content = message.content.replaceAll(tag, (m, off, str) => spaced(str, off, m.length, link));
            }
        }

        if (linked && !s.skipEmbedCheck && !this.can(PERM.EMBED_LINKS, channel) && !await this.confirmNoEmbeds())
            return this.cancel(original);
        return true;
    }

    async beforeEdit([channelId, , message]) {
        if (typeof message?.content !== "string") return true;
        const channel = this.m.ChannelStore?.getChannel(channelId);
        const { EmojiStore } = this.m;
        let linked = false;

        message.content = message.content.replace(/(?<!\\)<(a?):(\w+):(\d+)>/g, (tag, a, name, id, off, str) => {
            const known = EmojiStore?.getCustomEmojiById(id);
            if (known && this.canUseEmoji(known, channel)) return tag;
            linked = true;
            const n = known?.name ?? name;
            return spaced(str, off, tag.length, this.asLink(n, this.emojiUrl(id, known?.animated ?? a === "a", n)));
        });

        if (linked && !this.s.skipEmbedCheck && !this.can(PERM.EMBED_LINKS, channel)) return this.confirmNoEmbeds();
        return true;
    }

    confirmNoEmbeds() {
        return new Promise(resolve => {
            let done = false;
            const end = v => { if (!done) { done = true; resolve(v); } };
            this.api.UI.showConfirmationModal(
                "Погоди",
                "В этом канале нет права встраивать ссылки, поэтому фейковые эмодзи и стикеры будут видны другим как обычные ссылки. Всё равно отправить? (Проверку можно отключить в настройках плагина.)",
                { confirmText: "Отправить", cancelText: "Отмена", onConfirm: () => end(true), onCancel: () => end(false), onClose: () => end(false) }
            );
        });
    }

    // поле ввода уже очищено, поэтому текст возвращаем обратно
    cancel(text, reason) {
        if (reason) this.api.UI.showToast(reason, { type: "error" });
        if (text) {
            try { this.m.ComponentDispatch?.dispatchToLastSubscribed("INSERT_TEXT", { plainText: text, rawText: text }); } catch { }
        }
        return false;
    }

    getSettingsPanel() {
        const s = this.s;
        const sw = (id, name, note) => ({ type: "switch", id, name, note, value: s[id] });
        const sizes = id => ({ type: "dropdown", id, name: id === "emojiSize" ? "Размер эмодзи" : "Размер стикеров", value: s[id], options: SIZES.map(v => ({ label: `${v}px`, value: v })) });

        return this.api.UI.buildSettingsPanel({
            settings: [
                { type: "category", id: "send", name: "Отправка", collapsible: true, shown: true, settings: [
                    sw("emojiBypass", "Фейковые эмодзи", "Недоступные эмодзи отправляются ссылкой"),
                    sizes("emojiSize"),
                    sw("stickerBypass", "Фейковые стикеры", "Недоступные стикеры отправляются ссылкой, анимированные - гифкой"),
                    sizes("stickerSize"),
                    sw("hyperlinks", "Маскированные ссылки", "[имя](ссылка) вместо голой ссылки"),
                    { type: "text", id: "linkText", name: "Текст ссылки", note: "{{NAME}} заменяется на имя", value: s.linkText },
                    sw("skipEmbedCheck", "Не спрашивать про права на эмбеды", "")
                ] },
                { type: "category", id: "recv", name: "Отображение", collapsible: true, shown: true, settings: [
                    sw("transformEmojis", "Фейковые эмодзи как настоящие", ""),
                    sw("transformStickers", "Фейковые стикеры как настоящие", ""),
                    sw("transformCompound", "Также в сообщениях с текстом", "Иначе только если в сообщении нет ничего кроме эмодзи/стикеров")
                ] },
                { type: "category", id: "misc", name: "Прочее", collapsible: true, shown: true, settings: [
                    sw("streamBypass", "Стрим в Nitro-качестве", "Разрешение и FPS без бустов"),
                    sw("themes", "Клиентские темы", "Градиентные темы, видны только тебе"),
                    sw("appIcons", "Иконки приложения", ""),
                    sw("soundboard", "Все звуки саундборда", "Звуки из слотов, потерянных вместе с бустами")
                ] }
            ],
            onChange: (_cat, id, value) => {
                s[id] = value;
                this.api.Data.save("settings", s);
                if (!LIVE_KEYS.has(id)) this.restart();
            }
        });
    }
};
