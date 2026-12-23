/**
 * @name FakeMute
 * @author CrystalDiscord
 * @description Кнопка рядом с микрофоном: все видят, что у тебя выключены микрофон и наушники, а ты продолжаешь слышать и говорить.
 * @version 1.2.0
 */

const W = BdApi.Webpack;
const STYLE_ID = "cd-fakemute";
const BUTTON_ID = "cd-fakemute-btn";
const DEFAULTS = { on: false, mic: true, headphones: true };
const CSS = `
[data-cdfm],[data-cdfm-row]{--cdfm-mic:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z%27/%3E%3Cpath d=%27M5 11a7 7 0 0 0 14 0M12 18v3M4 21 20 3%27/%3E%3C/svg%3E");--cdfm-ear:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27%3E%3Cpath d=%27M4 15v-3a8 8 0 0 1 16 0v3M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1zM4 21 20 3%27/%3E%3C/svg%3E")}
[data-cdfm-row] > [class*="content"]::after{content:"";flex:none;order:99;margin-left:auto;width:16px;height:16px;background:var(--text-muted,#80848e);-webkit-mask:var(--cdfm-row);mask:var(--cdfm-row)}
[data-cdfm-row="mic"]{--cdfm-row:var(--cdfm-mic) center/16px no-repeat}
[data-cdfm-row="headphones"]{--cdfm-row:var(--cdfm-ear) center/16px no-repeat}
[data-cdfm-row="both"]{--cdfm-row:var(--cdfm-mic) left center/16px no-repeat,var(--cdfm-ear) right center/16px no-repeat}
[data-cdfm-row="both"] > [class*="content"]::after{width:36px}
#${BUTTON_ID}{display:flex;align-items:center;justify-content:center;flex:none;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:none;color:var(--interactive-normal,var(--interactive-text-default,#b5bac1));cursor:pointer}
#${BUTTON_ID}:hover{background:var(--background-modifier-hover,#ffffff14)}
#${BUTTON_ID}:focus-visible{outline:2px solid #b49cff;outline-offset:1px}
#${BUTTON_ID}.on{color:#f23f43;background:#f23f4326}
[data-cdfm] > button[role="switch"][aria-checked="false"]{position:relative;background:#f23f4326 !important}
[data-cdfm] > button[role="switch"][aria-checked="false"] svg{opacity:0 !important}
[data-cdfm] > button[role="switch"][aria-checked="false"]::before{content:"";position:absolute;inset:0;margin:auto;width:20px;height:20px;background:#f23f43;pointer-events:none;-webkit-mask:var(--cdfm) center/contain no-repeat;mask:var(--cdfm) center/contain no-repeat}
[data-cdfm="mic"]{--cdfm:var(--cdfm-mic)}
[data-cdfm="headphones"]{--cdfm:var(--cdfm-ear)}
[data-cdfm="mic"] > button[role="switch"][aria-checked="false"]::after{content:"";position:absolute;right:3px;bottom:3px;width:7px;height:7px;border-radius:50%;background:#23a55a;pointer-events:none}
`;
const ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V11a7 7 0 0 1 14 0v10l-2.4-2-2.3 2-2.3-2-2.3 2-2.3-2z"/><path d="M9.5 11v.01M14.5 11v.01"/></svg>`;

module.exports = class FakeMute {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.active = false;
        this.last = null;
        this.load();
    }

    load() { this.s = { ...DEFAULTS, ...(this.api.Data.load("settings") || {}) }; }
    save() { this.api.Data.save("settings", this.s); }
    ru() { return String(document.documentElement.lang || navigator.language || "ru").toLowerCase().startsWith("ru"); }
    t(ru, en) { return this.ru() ? ru : en; }

    modules() {
        this.m = this.m || {
            gateway: W.getStore("GatewayConnectionStore"),
            media: W.getStore("MediaEngineStore"),
            selected: W.getStore("SelectedChannelStore"),
            channel: W.getStore("ChannelStore"),
            voice: W.getStore("VoiceStateStore"),
            auth: W.getStore("AuthenticationStore")
        };
        return this.m;
    }

    disguise(state) {
        if (!this.active || !this.s.on || !state || !state.channelId) return state;
        return { ...state, selfMute: state.selfMute || this.s.mic, selfDeaf: state.selfDeaf || this.s.headphones };
    }

    resend() {
        const m = this.modules();
        const channelId = m.selected?.getVoiceChannelId?.();
        if (!channelId || !this.socket?.isSessionEstablished?.()) return;
        const base = this.last && this.last.channelId === channelId ? this.last : { guildId: m.channel?.getChannel?.(channelId)?.guild_id || null, channelId };
        this.socket.voiceStateUpdate({
            ...base,
            selfMute: !!m.media?.isSelfMute?.(),
            selfDeaf: !!m.media?.isSelfDeaf?.(),
            selfVideo: !!m.media?.isVideoEnabled?.()
        });
    }

    schedule() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.resend(), 200);
    }

    toggle() {
        this.s.on = !this.s.on;
        this.save();
        this.schedule();
        this.paint();
        this.api.UI.showToast(this.s.on
            ? this.t("Фейк-мут включён: другие видят, что у тебя всё выключено", "Fake mute is on: others see you as muted")
            : this.t("Фейк-мут выключен", "Fake mute is off"), { type: this.s.on ? "success" : "info" });
    }

    paint() {
        this.mark(this.row());
        this.markList();
        const b = document.getElementById(BUTTON_ID);
        if (!b) return;
        const title = this.s.on ? this.t("Выключить фейк-мут", "Turn fake mute off") : this.t("Включить фейк-мут", "Turn fake mute on");
        b.classList.toggle("on", this.s.on);
        b.setAttribute("aria-pressed", String(this.s.on));
        b.setAttribute("aria-label", title);
        b.title = title;
    }

    row() {
        const switches = document.querySelectorAll('section[class*="panels"] button[role="switch"], div[class*="panels_"] button[role="switch"]');
        const last = switches[switches.length - 1];
        return last ? last.closest('[class*="buttons"]') || last.parentElement : null;
    }

    mark(row) {
        const [mic, headphones] = row ? row.querySelectorAll('button[role="switch"]') : [];
        const want = new Map();
        if (this.active && this.s.on) {
            if (mic && this.s.mic) want.set(mic.parentElement, "mic");
            if (headphones && this.s.headphones) want.set(headphones.parentElement, "headphones");
        }
        document.querySelectorAll("[data-cdfm]").forEach((el) => { if (!want.has(el)) el.removeAttribute("data-cdfm"); });
        want.forEach((kind, el) => { if (el.dataset.cdfm !== kind) el.dataset.cdfm = kind; });
    }

    userOf(el) {
        const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
        let fiber = key && el[key];
        for (let i = 0; fiber && i < 8; i++, fiber = fiber.return) {
            const id = fiber.memoizedProps?.user?.id;
            if (id) return id;
        }
        return null;
    }

    seenByOthers() {
        const m = this.modules();
        const state = this.active && this.s.on && m.voice?.getVoiceStateForSession?.(m.auth?.getId?.(), m.auth?.getSessionId?.());
        if (!state) return "";
        const mic = state.selfMute && !m.media?.isSelfMute?.();
        const headphones = state.selfDeaf && !m.media?.isSelfDeaf?.();
        return mic && headphones ? "both" : mic ? "mic" : headphones ? "headphones" : "";
    }

    markList() {
        const kind = this.seenByOthers();
        const me = kind && this.modules().auth.getId();
        const rows = kind ? [...document.querySelectorAll('[class*="voiceUser_"]')].filter((el) => this.userOf(el) === me) : [];
        document.querySelectorAll("[data-cdfm-row]").forEach((el) => { if (!rows.includes(el)) el.removeAttribute("data-cdfm-row"); });
        rows.forEach((el) => { if (el.dataset.cdfmRow !== kind) el.dataset.cdfmRow = kind; });
    }

    refresh() {
        if (this.wait) return;
        this.wait = setTimeout(() => { this.wait = 0; if (this.active) this.inject(); }, 250);
    }

    inject() {
        const row = this.row();
        this.markList();
        this.mark(row);
        const old = document.getElementById(BUTTON_ID);
        if (!row || (old && old.parentElement === row)) return;
        old?.remove();
        const b = document.createElement("button");
        b.id = BUTTON_ID;
        b.type = "button";
        b.innerHTML = ICON;
        b.onclick = (e) => { e.stopPropagation(); this.toggle(); };
        row.prepend(b);
        this.paint();
    }

    start() {
        this.load();
        this.socket = this.modules().gateway?.getSocket?.();
        if (typeof this.socket?.voiceStateUpdate !== "function") {
            this.api.UI.showToast(this.t("FakeMute: не найдено соединение Discord", "FakeMute: Discord connection not found"), { type: "error" });
            return;
        }
        this.active = true;
        this.api.DOM.addStyle(STYLE_ID, CSS);
        this.api.Patcher.before(this.socket, "voiceStateUpdate", (_, args) => {
            this.last = { ...args[0] };
            args[0] = this.disguise(args[0]);
        });
        this.onChange = () => this.refresh();
        this.stores = [this.m.voice, this.m.media].filter((s) => s?.addChangeListener);
        this.stores.forEach((s) => s.addChangeListener(this.onChange));
        this.observer = new MutationObserver(this.onChange);
        this.observer.observe(document.body, { childList: true, subtree: true });
        this.inject();
        if (this.s.on) this.schedule();
    }

    stop() {
        const was = this.active && this.s.on;
        this.active = false;
        clearTimeout(this.timer);
        clearTimeout(this.wait);
        this.wait = 0;
        this.observer?.disconnect();
        this.stores?.forEach((s) => s.removeChangeListener(this.onChange));
        this.stores = [];
        if (was) this.resend();
        this.api.Patcher.unpatchAll();
        document.getElementById(BUTTON_ID)?.remove();
        this.mark(null);
        this.markList();
        this.api.DOM.removeStyle(STYLE_ID);
    }

    getSettingsPanel() {
        return this.api.UI.buildSettingsPanel({
            settings: [
                { type: "switch", id: "on", name: this.t("Фейк-мут включён", "Fake mute is on"), note: this.t("То же самое делает кнопка внизу слева, рядом с микрофоном.", "Same as the button next to your microphone."), value: this.s.on },
                { type: "switch", id: "mic", name: this.t("Показывать выключенный микрофон", "Show microphone as muted"), note: "", value: this.s.mic },
                { type: "switch", id: "headphones", name: this.t("Показывать выключенные наушники", "Show headphones as off"), note: "", value: this.s.headphones }
            ],
            onChange: (_, id, value) => {
                this.s[id] = value;
                this.save();
                this.paint();
                if (this.active) this.schedule();
            }
        });
    }
};
