/**
 * @name ServerPresence
 * @author CrystalDiscord
 * @description Ставит тебе активность с аватаркой сервера и кнопкой «Join the Discord», ведущей на твой сервер. Кнопку и аватар видят другие люди в твоём профиле. Нужен Application ID. Своя кнопка в своём профиле не видна (так у Discord).
 * @version 1.0.2
 */

const W = BdApi.Webpack;
const DEFAULTS = {
    appId: "1580364198121054321",
    name: "Crystal",
    details: "",
    state: "",
    buttonLabel: "Join the Discord",
    invite: "https://discord.gg/YjK6tgUEAr",
    imageUrl: "https://cdn.discordapp.com/icons/1578550147347128544/d1820bcb5d5537f04df8865c68da0b86.png?size=256"
};
const SOCKET = "CrystalServerPresence";

module.exports = class ServerPresence {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.start0 = Date.now();
        this.onConn = null;
    }

    load() { this.s = { ...DEFAULTS, ...(this.api.Data.load("settings") || {}) }; }
    ru() { return String(document.documentElement.lang || navigator.language || "ru").toLowerCase().startsWith("ru"); }
    t(ru, en) { return this.ru() ? ru : en; }

    mods() {
        if (this.m) return this.m;
        this.m = {
            Dispatcher: W.getByKeys("dispatch", "subscribe", "unsubscribe") || W.getByKeys("dispatch", "subscribe"),
            Assets: W.getByKeys("fetchAssetIds", "getAssetImage") || W.getByKeys("fetchAssetIds"),
            Invites: W.getByKeys("resolveInvite")
        };
        return this.m;
    }

    inviteCode(url) { return (/(?:discord\.gg|discord(?:app)?\.com\/invite)\/([\w-]+)/i.exec(String(url || "")) || [])[1] || ""; }

    async resolveImage() {
        const m = this.mods();
        let url = (this.s.imageUrl || "").trim();
        if (!url) {
            const code = this.inviteCode(this.s.invite);
            if (code && m.Invites && m.Invites.resolveInvite) {
                try {
                    const r = await m.Invites.resolveInvite(code, "Join");
                    const g = r && r.invite && r.invite.guild;
                    if (g && g.icon) url = "https://cdn.discordapp.com/icons/" + g.id + "/" + g.icon + (g.icon.startsWith("a_") ? ".gif" : ".png") + "?size=256";
                } catch { }
            }
        }
        if (!url || !this.s.appId || !m.Assets || !m.Assets.fetchAssetIds) return undefined;
        try { const ids = await m.Assets.fetchAssetIds(this.s.appId, [url]); return ids && ids[0]; } catch { return undefined; }
    }

    async buildActivity() {
        if (!this.s.appId) return null;
        const img = await this.resolveImage();
        const a = {
            name: this.s.name || "Crystal",
            application_id: this.s.appId,
            type: 0,
            flags: 1,
            timestamps: { start: this.start0 }
        };
        if (this.s.details) a.details = this.s.details;
        if (this.s.state) a.state = this.s.state;
        if (img) a.assets = { large_image: img, large_text: this.s.name || "Crystal" };
        const label = (this.s.buttonLabel || "").trim();
        const url = (this.s.invite || "").trim();
        if (label && url) { a.buttons = [label]; a.metadata = { button_urls: [url] }; }
        return a;
    }

    async apply() {
        const m = this.mods();
        if (!m.Dispatcher) return;
        if (!this.s.appId) { this.api.UI.showToast(this.t("ServerPresence: укажи Application ID в настройках плагина", "ServerPresence: set an Application ID in the plugin settings"), { type: "info" }); return; }
        const activity = await this.buildActivity();
        if (!this.active) return;
        m.Dispatcher.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity, socketId: SOCKET });
        if (!this.toasted) { this.toasted = true; this.api.UI.showToast(this.t("ServerPresence: активность включена (" + (this.s.name || "Crystal") + ")", "ServerPresence: activity set (" + (this.s.name || "Crystal") + ")"), { type: "success" }); }
    }

    clear() {
        try { this.mods().Dispatcher?.dispatch({ type: "LOCAL_ACTIVITY_UPDATE", activity: null, socketId: SOCKET }); } catch { }
    }

    start() {
        this.load();
        this.active = true;
        const m = this.mods();
        if (!m.Dispatcher) { this.api.UI.showToast(this.t("ServerPresence: не найден диспетчер Discord", "ServerPresence: Discord dispatcher not found"), { type: "error" }); return; }
        this.apply();
        this.onConn = () => { if (this.active) this.apply(); };
        try { m.Dispatcher.subscribe("CONNECTION_OPEN", this.onConn); } catch { }
        this.poll = setInterval(() => { if (this.active) this.apply(); }, 60000);
    }

    stop() {
        this.active = false;
        clearInterval(this.poll);
        try { if (this.onConn) this.mods().Dispatcher?.unsubscribe("CONNECTION_OPEN", this.onConn); } catch { }
        this.clear();
    }

    getSettingsPanel() {
        const s = this.s;
        const changed = () => { this.api.Data.save("settings", s); if (this.active) this.apply(); };
        return this.api.UI.buildSettingsPanel({
            settings: [
                { type: "text", id: "appId", name: this.t("Application ID", "Application ID"), note: this.t("Обязательно для аватара и кнопки. Создай приложение на discord.com/developers/applications, назови как сервер, залей иконкой аватар, скопируй Application ID сюда.", "Required for the avatar and button. Create an app at discord.com/developers/applications, name it like your server, set its icon, copy the Application ID here."), value: s.appId },
                { type: "text", id: "name", name: this.t("Название активности", "Activity name"), note: this.t("Показывается как «Играет в …».", "Shown as 'Playing …'."), value: s.name },
                { type: "text", id: "invite", name: this.t("Ссылка-приглашение", "Invite link"), note: this.t("Куда ведёт кнопка.", "Where the button leads."), value: s.invite },
                { type: "text", id: "buttonLabel", name: this.t("Текст кнопки", "Button label"), value: s.buttonLabel },
                { type: "text", id: "details", name: this.t("Строка 1 (details)", "Line 1 (details)"), value: s.details },
                { type: "text", id: "state", name: this.t("Строка 2 (state)", "Line 2 (state)"), value: s.state },
                { type: "text", id: "imageUrl", name: this.t("Своя картинка (URL)", "Custom image (URL)"), note: this.t("Если пусто, берётся аватар сервера по ссылке-приглашению.", "If empty, the server avatar is taken from the invite."), value: s.imageUrl }
            ],
            onChange: (_c, id, v) => { s[id] = typeof v === "string" ? v.trim() : v; changed(); }
        });
    }
};
