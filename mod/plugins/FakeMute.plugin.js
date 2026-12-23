/**
 * @name FakeMute
 * @author CrystalDiscord
 * @description Кнопка рядом с микрофоном: все видят, что у тебя выключены микрофон и наушники, а ты продолжаешь слышать и говорить.
 * @version 1.0.0
 */

const W = BdApi.Webpack;
const STYLE_ID = "cd-fakemute";
const BUTTON_ID = "cd-fakemute-btn";
const DEFAULTS = { on: false, mic: true, headphones: true };
const CSS = `
#${BUTTON_ID}{display:flex;align-items:center;justify-content:center;flex:none;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:none;color:var(--interactive-normal,var(--interactive-text-default,#b5bac1));cursor:pointer}
#${BUTTON_ID}:hover{background:var(--background-modifier-hover,#ffffff14)}
#${BUTTON_ID}:focus-visible{outline:2px solid #b49cff;outline-offset:1px}
#${BUTTON_ID}.on{color:#f23f43;background:#f23f4326}
`;
const ICON = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><path d="M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z"/><path class="cdfm-slash" d="M4 20 20 4"/></svg>`;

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
            channel: W.getStore("ChannelStore")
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
        const b = document.getElementById(BUTTON_ID);
        if (!b) return;
        const title = this.s.on ? this.t("Выключить фейк-мут", "Turn fake mute off") : this.t("Включить фейк-мут", "Turn fake mute on");
        b.classList.toggle("on", this.s.on);
        b.setAttribute("aria-pressed", String(this.s.on));
        b.setAttribute("aria-label", title);
        b.title = title;
        b.querySelector(".cdfm-slash").style.display = this.s.on ? "" : "none";
    }

    inject() {
        if (document.getElementById(BUTTON_ID)) return;
        const mic = document.querySelector('section[class*="panels"] button[role="switch"], div[class*="panels_"] button[role="switch"]');
        if (!mic) return;
        const row = mic.closest('[class*="buttons"]') || mic.parentElement;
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
        this.observer = new MutationObserver(() => {
            if (this.wait) return;
            this.wait = setTimeout(() => { this.wait = 0; if (this.active) this.inject(); }, 250);
        });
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
        if (was) this.resend();
        this.api.Patcher.unpatchAll();
        document.getElementById(BUTTON_ID)?.remove();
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
