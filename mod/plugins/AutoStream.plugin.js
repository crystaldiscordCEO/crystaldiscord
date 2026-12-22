/**
 * @name AutoStream
 * @author CrystalDiscord
 * @description Сразу включает демонстрацию экрана, когда ты заходишь в голосовой канал. Окно или экран выбирается в настройках плагина, либо каждый раз при входе.
 * @version 1.0.0
 */

const W = BdApi.Webpack;
const STYLE_ID = "cd-autostream";
const STREAM_PERMISSION = 1n << 9n;
const STAGE_CHANNEL = 13;
const DEFAULTS = { ask: false, sound: true, dm: false, source: null };

const CSS = `
.cdas-back{position:fixed;inset:0;z-index:10050;display:flex;align-items:center;justify-content:center;background:rgba(6,3,14,.72)}
.cdas-box{width:min(780px,92vw);max-height:84vh;display:flex;flex-direction:column;gap:12px;padding:20px;border-radius:16px;background:#15101f;border:1px solid #34284f;box-shadow:0 24px 70px #000a}
.cdas-panel{display:flex;flex-direction:column;gap:12px}
.cdas-panel,.cdas-box{color:#eee8fa;font:14px/1.45 var(--font-primary,system-ui)}
.cdas-title{margin:0;font-size:18px;font-weight:700;color:#fff}
.cdas-note{margin:0;font-size:13px;color:#b3a9c9}
.cdas-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.cdas-cur{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;background:#9b7bf01f;border:1px solid #9b7bf055}
.cdas-cur b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdas-scroll{overflow:auto;min-height:120px;max-height:52vh;padding:4px;margin:0 -4px}
.cdas-sec{margin:4px 0 8px;font-size:12px;font-weight:700;color:#b3a9c9}
.cdas-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin-bottom:12px}
.cdas-card{display:flex;flex-direction:column;gap:7px;padding:8px;border-radius:10px;border:1px solid #34284f;background:#1d162c;color:inherit;font:inherit;text-align:left;cursor:pointer}
.cdas-card:hover{border-color:#9b7bf0}
.cdas-card:focus-visible,.cdas-btn:focus-visible{outline:2px solid #b49cff;outline-offset:2px}
.cdas-card.on{border-color:#9b7bf0;background:#9b7bf02b}
.cdas-card span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.cdas-prev{width:100%;aspect-ratio:16/9;object-fit:contain;border-radius:6px;background:#0a0710}
.cdas-btn{padding:8px 14px;border:0;border-radius:8px;background:#9b7bf0;color:#120b20;font:600 13px/1.3 var(--font-primary,system-ui);cursor:pointer}
.cdas-btn.alt{background:#2c2242;color:#eee8fa}
.cdas-opt{display:flex;align-items:flex-start;gap:10px;cursor:pointer}
.cdas-opt input{width:18px;height:18px;margin:1px 0 0;accent-color:#9b7bf0;flex:none}
.cdas-opt small{display:block;font-size:12.5px;color:#b3a9c9}
`;

const make = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
};

const kindOf = (id) => (String(id).startsWith("screen") ? "screen" : "window");
const appOf = (name) => String(name || "").split(/\s[\-\u2013\u2014|]\s/).pop().trim().toLowerCase();

module.exports = class AutoStream {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.active = false;
        this.doneFor = null;
        this.joinToken = 0;
        this.picker = null;
        this.load();
    }

    load() { this.s = { ...DEFAULTS, ...(this.api.Data.load("settings") || {}) }; }
    save() { this.api.Data.save("settings", this.s); }
    ru() { return String(document.documentElement.lang || navigator.language || "ru").toLowerCase().startsWith("ru"); }
    t(ru, en) { return this.ru() ? ru : en; }
    toast(text, type) { this.api.UI.showToast("AutoStream: " + text, { type: type || "info" }); }

    modules() {
        if (this.m && this.m.dispatcher && this.m.media) return this.m;
        const user = W.getStore("UserStore");
        this.m = {
            user,
            channel: W.getStore("ChannelStore"),
            selected: W.getStore("SelectedChannelStore"),
            permission: W.getStore("PermissionStore"),
            streaming: W.getStore("ApplicationStreamingStore"),
            media: W.getStore("MediaEngineStore"),
            dispatcher: user?._dispatcher || W.getByKeys("dispatch", "subscribe", "unsubscribe")
        };
        return this.m;
    }

    voiceChannel() {
        try { return this.modules().selected?.getVoiceChannelId?.() ?? null; } catch { return null; }
    }

    myStream() {
        try { return this.modules().streaming?.getCurrentUserActiveStream?.() ?? null; } catch { return null; }
    }

    async sources() {
        const size = { width: 320, height: 180 };
        const engine = this.modules().media?.getMediaEngine?.();
        const native = window.DiscordNative?.desktopCapture;
        const grab = async (kind) => {
            const method = kind === "screen" ? "getScreenPreviews" : "getWindowPreviews";
            try {
                const list = await engine[method](size.width, size.height, false);
                if (Array.isArray(list) && list.length) return list;
            } catch { }
            try { return (await native.getDesktopCaptureSources({ types: [kind], thumbnailSize: size })) || []; } catch { return []; }
        };
        const lists = await Promise.all([grab("screen"), grab("window")]);
        const seen = new Set();
        return lists.flat().filter((x) => x && x.id && !seen.has(x.id) && seen.add(x.id)).map((x) => ({
            id: String(x.id),
            name: String(x.name || x.id),
            kind: kindOf(x.id),
            preview: typeof x.url === "string" ? x.url : ""
        }));
    }

    match(list, want) {
        if (!want) return null;
        const pool = list.filter((x) => x.kind === want.kind);
        if (want.kind === "screen") return pool.find((x) => x.id === want.id) || null;
        const sameApp = pool.filter((x) => appOf(x.name) === appOf(want.name));
        const byId = sameApp.find((x) => x.id === want.id);
        if (byId) return byId;
        const byName = pool.filter((x) => x.name === want.name);
        if (byName.length === 1) return byName[0];
        return sameApp.length === 1 ? sameApp[0] : null;
    }

    async onJoin(channelId) {
        const token = ++this.joinToken;
        const stale = () => !this.active || token !== this.joinToken || this.voiceChannel() !== channelId;
        await new Promise((r) => setTimeout(r, 600));
        if (stale() || this.myStream()) return;
        const m = this.modules();
        const channel = m.channel?.getChannel?.(channelId);
        if (!channel || channel.type === STAGE_CHANNEL) return;
        if (!channel.guild_id && !this.s.dm) return;
        if (channel.guild_id && m.permission?.can) {
            let allowed = true;
            try { allowed = m.permission.can(STREAM_PERMISSION, channel); } catch { }
            if (!allowed) return this.toast(this.t("в этом канале нельзя включать демонстрацию", "you can't stream in this channel"), "warning");
        }
        const list = await this.sources();
        if (stale() || this.myStream()) return;
        const chosen = this.s.ask ? null : this.match(list, this.s.source);
        if (chosen) return this.share(channel, chosen);
        const reason = this.s.ask || !this.s.source ? "" : this.t("Окно «" + this.s.source.name + "» сейчас не найдено. ", "\"" + this.s.source.name + "\" was not found. ");
        this.openPicker(reason, list, (source) => {
            if (stale()) return;
            this.share(channel, source);
        });
    }

    share(channel, source) {
        const m = this.modules();
        m.dispatcher.dispatch({
            type: "STREAM_START",
            streamType: channel.guild_id ? "guild" : "call",
            guildId: channel.guild_id || null,
            channelId: channel.id,
            appContext: "APP",
            pid: null,
            sourceId: source.id,
            sourceName: source.name,
            sound: this.s.sound,
            previewDisabled: false
        });
        this.toast(this.t("показываю «", "sharing \"") + source.name + this.t("»", "\""), "success");
        clearTimeout(this.check);
        this.check = setTimeout(() => {
            if (this.active && this.voiceChannel() === channel.id && !this.myStream()) this.toast(this.t("демонстрация не запустилась", "the stream did not start"), "error");
        }, 8000);
    }

    card(source, selected, onPick) {
        const card = make("button", "cdas-card" + (selected ? " on" : ""));
        card.type = "button";
        card.title = source.name;
        card.setAttribute("aria-pressed", String(!!selected));
        const img = make("img", "cdas-prev");
        img.alt = "";
        if (source.preview) img.src = source.preview;
        card.append(img, make("span", "", source.name));
        card.onclick = () => onPick(source);
        return card;
    }

    fill(box, list, selectedId, onPick) {
        box.replaceChildren();
        const groups = [["screen", this.t("Экраны", "Screens")], ["window", this.t("Окна", "Windows")]];
        for (const [kind, title] of groups) {
            const items = list.filter((x) => x.kind === kind);
            if (!items.length) continue;
            const grid = make("div", "cdas-grid");
            grid.append(...items.map((x) => this.card(x, x.id === selectedId, onPick)));
            box.append(make("div", "cdas-sec", title), grid);
        }
        if (!list.length) box.append(make("p", "cdas-note", this.t("Discord не отдал список окон. Нажми «Обновить список».", "Discord returned no windows. Press \"Refresh list\".")));
    }

    closePicker() {
        if (!this.picker) return;
        document.removeEventListener("keydown", this.picker.onKey, true);
        this.picker.root.remove();
        this.picker = null;
    }

    openPicker(reason, list, onPick) {
        this.closePicker();
        const root = make("div", "cdas-back");
        const box = make("div", "cdas-box");
        box.setAttribute("role", "dialog");
        box.setAttribute("aria-modal", "true");
        box.setAttribute("aria-label", "AutoStream");
        const scroll = make("div", "cdas-scroll");
        const pick = (source) => { this.closePicker(); onPick(source); };
        const show = (items) => this.fill(scroll, items, null, pick);
        const refresh = make("button", "cdas-btn alt", this.t("Обновить список", "Refresh list"));
        refresh.onclick = async () => { const items = await this.sources(); if (root.isConnected) show(items); };
        const cancel = make("button", "cdas-btn alt", this.t("Не показывать", "Don't share"));
        cancel.onclick = () => this.closePicker();
        const foot = make("div", "cdas-head");
        foot.append(refresh, cancel);
        box.append(
            make("h2", "cdas-title", this.t("Что показать в канале?", "What do you want to share?")),
            make("p", "cdas-note", reason + this.t("Демонстрация начнётся сразу после выбора.", "Sharing starts as soon as you pick.")),
            scroll, foot
        );
        root.append(box);
        root.onmousedown = (e) => { if (e.target === root) this.closePicker(); };
        const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); this.closePicker(); } };
        document.addEventListener("keydown", onKey, true);
        this.picker = { root, onKey };
        show(list);
        document.body.append(root);
        (scroll.querySelector("button") || cancel).focus();
    }

    start() {
        this.load();
        const m = this.modules();
        if (!m.dispatcher || !m.media || !m.selected) { this.toast(this.t("не найдены модули Discord", "Discord modules not found"), "error"); return; }
        this.api.DOM.addStyle(STYLE_ID, CSS);
        this.active = true;
        this.doneFor = this.voiceChannel();
        this.onRtc = (e) => {
            if (e.state !== "RTC_CONNECTED" || e.streamKey || (e.context && e.context !== "default")) return;
            const channelId = this.voiceChannel();
            if (!channelId || channelId === this.doneFor) return;
            this.doneFor = channelId;
            this.onJoin(channelId).catch((err) => { console.error("[AutoStream]", err); this.toast(this.t("ошибка: ", "error: ") + (err && err.message), "error"); });
        };
        this.onSelect = (e) => {
            if (e.channelId === this.doneFor) return;
            this.joinToken++;
            this.doneFor = null;
            this.closePicker();
        };
        m.dispatcher.subscribe("RTC_CONNECTION_STATE", this.onRtc);
        m.dispatcher.subscribe("VOICE_CHANNEL_SELECT", this.onSelect);
    }

    stop() {
        this.active = false;
        this.joinToken++;
        clearTimeout(this.check);
        const d = this.m?.dispatcher;
        if (d && this.onRtc) d.unsubscribe("RTC_CONNECTION_STATE", this.onRtc);
        if (d && this.onSelect) d.unsubscribe("VOICE_CHANNEL_SELECT", this.onSelect);
        this.closePicker();
        this.api.DOM.removeStyle(STYLE_ID);
    }

    option(id, title, note, onChange) {
        const label = make("label", "cdas-opt");
        const input = make("input");
        input.type = "checkbox";
        input.checked = !!this.s[id];
        input.onchange = () => { this.s[id] = input.checked; this.save(); if (onChange) onChange(); };
        const text = make("span", "", title);
        text.append(make("small", "", note));
        label.append(input, text);
        return label;
    }

    getSettingsPanel() {
        const root = make("div", "cdas-panel");
        const current = make("div", "cdas-cur");
        const scroll = make("div", "cdas-scroll");
        let list = [];
        const pick = (source) => {
            this.s.source = { id: source.id, name: source.name, kind: source.kind };
            this.s.ask = false;
            this.save();
            const ask = root.querySelector("input");
            if (ask) ask.checked = false;
            draw();
        };
        const draw = () => {
            current.replaceChildren();
            const text = this.s.ask ? this.t("Спрошу при входе в канал", "I'll ask when you join") : this.s.source ? this.s.source.name : this.t("Ничего не выбрано, спрошу при входе", "Nothing selected, I'll ask when you join");
            current.append(make("b", "", text));
            if (this.s.source && !this.s.ask) {
                const reset = make("button", "cdas-btn alt", this.t("Сбросить", "Reset"));
                reset.onclick = () => { this.s.source = null; this.save(); draw(); };
                current.append(reset);
            }
            const hit = this.s.ask ? null : this.match(list, this.s.source);
            this.fill(scroll, list, hit && hit.id, pick);
        };
        const refresh = make("button", "cdas-btn", this.t("Обновить список", "Refresh list"));
        const reload = async () => {
            refresh.disabled = true;
            list = await this.sources();
            refresh.disabled = false;
            draw();
        };
        refresh.onclick = reload;
        const head = make("div", "cdas-head");
        head.append(make("h3", "cdas-title", this.t("Что показывать", "What to share")), refresh);
        root.append(
            this.option("ask", this.t("Спрашивать каждый раз", "Ask every time"), this.t("При входе в канал появится окно с выбором.", "A picker opens when you join a channel."), () => draw()),
            this.option("sound", this.t("Со звуком", "Share sound"), this.t("Передавать звук выбранного окна или экрана.", "Share audio of the window or screen."), null),
            this.option("dm", this.t("И в личных звонках", "In private calls too"), this.t("По умолчанию только на серверах.", "Servers only by default."), null),
            head, current, scroll,
            make("p", "cdas-note", this.t("Если выбранное окно закрыто, плагин не покажет другое сам, а спросит. Качество берётся из настроек демонстрации Discord.", "If the selected window is closed, the plugin asks instead of sharing another one. Quality comes from Discord's stream settings."))
        );
        scroll.append(make("p", "cdas-note", this.t("Загружаю список окон", "Loading windows")));
        reload();
        return root;
    }
};
