/**
 * @name MessageLogger
 * @author CrystalDiscord
 * @description Оставляет удалённые сообщения в чате, подсвечивая их, и хранит прежний текст у изменённых. Работает локально, ничего никуда не отправляет.
 * @version 1.0.0
 */

const W = BdApi.Webpack;
const DEFAULTS = { deleted: true, edits: true, ignoreSelf: false, ignoreBots: true };
const STYLE_ID = "cd-ml-style";
const CSS = `
li.cd-ml-del{position:relative;background:rgba(240,71,90,.07) !important;box-shadow:inset 2px 0 0 #f0475a}
.cd-ml-badge{position:absolute;top:2px;right:10px;padding:0 6px;border-radius:6px;font:700 10px/16px var(--font-primary,sans-serif);background:#f0475a;color:#fff;z-index:1;pointer-events:none}
.cd-ml-edited{color:var(--text-muted,#8a8f98);font-size:11px;margin-top:2px;white-space:pre-wrap}
`;

module.exports = class MessageLogger {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.del = new Map();
        this.edits = new Map();
        this.active = false;
        this.observer = null;
        this.timer = 0;
        this.tick = 0;
    }

    load() { this.s = { ...DEFAULTS, ...(this.api.Data.load("settings") || {}) }; }
    ru() { return String(document.documentElement.lang || navigator.language || "ru").toLowerCase().startsWith("ru"); }
    t(ru, en) { return this.ru() ? ru : en; }

    modules() {
        if (this.m) return this.m;
        this.m = {
            Dispatcher: W.getByKeys("dispatch", "subscribe", "unsubscribe") || W.getByKeys("dispatch", "subscribe"),
            MessageStore: W.getStore("MessageStore"),
            UserStore: W.getStore("UserStore")
        };
        return this.m;
    }

    ignore(msg) {
        if (!msg || !msg.author) return false;
        if (this.s.ignoreBots && msg.author.bot) return true;
        if (this.s.ignoreSelf) { const me = this.modules().UserStore?.getCurrentUser?.(); if (me && msg.author.id === me.id) return true; }
        return false;
    }

    onDelete(cid, id) {
        if (!this.s.deleted || !cid || !id) return false;
        const msg = this.modules().MessageStore?.getMessage?.(cid, id);
        if (!msg || this.ignore(msg)) return false;
        this.del.set(id, { cid, time: Date.now() });
        this.scheduleSweep();
        return true;
    }

    onEdit(action) {
        if (!this.s.edits) return;
        const m = action && action.message;
        if (!m || !m.id || typeof m.content !== "string") return;
        const cid = m.channel_id || m.channelId;
        const prev = this.modules().MessageStore?.getMessage?.(cid, m.id);
        if (!prev || this.ignore(prev) || typeof prev.content !== "string") return;
        if (prev.content === m.content) return;
        const hist = this.edits.get(m.id) || [];
        if (!hist.length || hist[hist.length - 1].content !== prev.content) hist.push({ content: prev.content, time: Date.now() });
        this.edits.set(m.id, hist);
        this.scheduleSweep();
    }

    intercept(action) {
        if (!this.active || !action || typeof action.type !== "string") return false;
        try {
            if (action.type === "MESSAGE_DELETE") return this.onDelete(action.channelId, action.id);
            if (action.type === "MESSAGE_DELETE_BULK") {
                let keep = false;
                for (const id of (action.ids || [])) if (this.onDelete(action.channelId, id)) keep = true;
                return keep;
            }
            if (action.type === "MESSAGE_UPDATE") { this.onEdit(action); return false; }
        } catch { }
        return false;
    }

    liFor(cid, id) {
        return document.getElementById("chat-messages-" + cid + "-" + id) || document.querySelector('li[id$="-' + id + '"]');
    }

    sweep() {
        if (this.s.deleted) for (const [id, info] of this.del) {
            const li = this.liFor(info.cid, id);
            if (!li) continue;
            li.classList.add("cd-ml-del");
            if (!li.querySelector(".cd-ml-badge")) {
                const b = document.createElement("span");
                b.className = "cd-ml-badge";
                b.textContent = this.t("удалено", "deleted");
                li.appendChild(b);
            }
        }
        if (this.s.edits) for (const [id, hist] of this.edits) {
            const node = document.getElementById("message-content-" + id);
            if (!node || node.querySelector(".cd-ml-edited")) continue;
            const line = document.createElement("div");
            line.className = "cd-ml-edited";
            line.textContent = this.t("Было: ", "Was: ") + hist.map((x) => x.content).join(" ⟵ ");
            node.appendChild(line);
        }
    }

    scheduleSweep() {
        if (this.tick) return;
        this.tick = setTimeout(() => { this.tick = 0; try { this.sweep(); } catch { } }, 120);
    }

    start() {
        this.load();
        const m = this.modules();
        if (!m.Dispatcher || !m.MessageStore) { this.api.UI.showToast("MessageLogger: не найден диспетчер Discord", { type: "error" }); return; }
        this.api.DOM.addStyle(STYLE_ID, CSS);
        this.active = true;
        this.boundIntercept = (a) => this.intercept(a);
        if (typeof m.Dispatcher.addInterceptor === "function") { m.Dispatcher.addInterceptor(this.boundIntercept); this.usedInterceptor = true; }
        else { this.api.Patcher.instead(m.Dispatcher, "dispatch", (self, args, orig) => { if (this.active && this.intercept(args[0]) === true) return; return orig(...args); }); }
        this.observer = new MutationObserver(() => this.scheduleSweep());
        this.observer.observe(document.body, { childList: true, subtree: true });
        this.poll = setInterval(() => this.scheduleSweep(), 1500);
    }

    stop() {
        this.active = false;
        try { this.api.Patcher.unpatchAll(); } catch { }
        try { this.observer?.disconnect(); } catch { }
        clearInterval(this.poll);
        clearTimeout(this.tick);
        document.querySelectorAll("li.cd-ml-del").forEach((li) => { li.classList.remove("cd-ml-del"); li.querySelector(".cd-ml-badge")?.remove(); });
        document.querySelectorAll(".cd-ml-edited").forEach((x) => x.remove());
        this.api.DOM.removeStyle(STYLE_ID);
    }

    getSettingsPanel() {
        const s = this.s;
        return this.api.UI.buildSettingsPanel({
            settings: [
                { type: "switch", id: "deleted", name: this.t("Оставлять удалённые", "Keep deleted messages"), note: this.t("Удалённое сообщение не исчезает, а остаётся в чате с красной пометкой.", "A deleted message stays in the chat with a red mark instead of disappearing."), value: s.deleted },
                { type: "switch", id: "edits", name: this.t("Хранить историю изменений", "Keep edit history"), note: this.t("Под изменённым сообщением показывается прежний текст.", "The previous text is shown under an edited message."), value: s.edits },
                { type: "switch", id: "ignoreSelf", name: this.t("Пропускать свои сообщения", "Ignore your own messages"), value: s.ignoreSelf },
                { type: "switch", id: "ignoreBots", name: this.t("Пропускать ботов", "Ignore bots"), value: s.ignoreBots }
            ],
            onChange: (_c, id, v) => { s[id] = v; this.api.Data.save("settings", s); }
        });
    }
};
