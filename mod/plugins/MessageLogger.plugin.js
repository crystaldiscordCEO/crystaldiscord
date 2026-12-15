/**
 * @name MessageLogger
 * @author CrystalDiscord
 * @description Удалённые сообщения не пропадают: остаются в чате с пометкой, кто и во сколько. У изменённых виден прежний текст и время правки. Работает локально.
 * @version 1.1.1
 */

const W = BdApi.Webpack;
const DEFAULTS = { deleted: true, edits: true, ignoreSelf: false, ignoreBots: true, audit: true };
const STYLE_ID = "cd-ml-style";
const CSS = `
li.cd-ml-del{position:relative;background:rgba(240,71,90,.08) !important;box-shadow:inset 3px 0 0 #f0475a}
.cd-ml-tag{display:inline-block;margin-left:8px;padding:0 6px;border-radius:6px;font:700 10px/16px var(--font-primary,sans-serif);background:#f0475a;color:#fff;vertical-align:middle}
.cd-ml-edit{margin-top:3px;font-size:12px;color:var(--text-muted,#8a8f98);white-space:pre-wrap;border-left:2px solid var(--background-modifier-accent,#4443);padding-left:8px}
.cd-ml-edit b{color:var(--text-muted,#8a8f98);font-weight:700}
`;

module.exports = class MessageLogger {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.del = new Map();
        this.edits = new Map();
        this.active = false;
        this.tick = 0;
    }

    load() { this.s = { ...DEFAULTS, ...(this.api.Data.load("settings") || {}) }; }
    ru() { return String(document.documentElement.lang || navigator.language || "ru").toLowerCase().startsWith("ru"); }
    t(ru, en) { return this.ru() ? ru : en; }
    hhmm(ts) { try { return new Date(ts).toLocaleTimeString(this.ru() ? "ru-RU" : "en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" }); } catch { return ""; } }

    modules() {
        if (this.m) return this.m;
        const MessageStore = W.getStore("MessageStore");
        this.m = {
            MessageStore,
            UserStore: W.getStore("UserStore"),
            Dispatcher: (MessageStore && MessageStore._dispatcher) || W.getByKeys("dispatch", "subscribe", "unsubscribe") || W.getByKeys("dispatch", "subscribe"),
            Rest: W.getByKeys("getAPIBaseURL", "get") || W.getModule((x) => x && typeof x.get === "function" && typeof x.getAPIBaseURL !== "undefined")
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
        if (!this.s.deleted || !cid || !id || this.del.has(id)) return this.del.has(id);
        const msg = this.modules().MessageStore?.getMessage?.(cid, id);
        if (msg && this.ignore(msg)) return false;
        const rec = { cid, time: Date.now(), author: msg && msg.author ? (msg.author.globalName || msg.author.username) : null, authorId: msg && msg.author ? msg.author.id : null, guild: msg ? (msg.guild_id || null) : null, by: null };
        this.del.set(id, rec);
        this.scheduleSweep();
        if (this.s.audit && rec.guild && rec.authorId) this.whoDeleted(rec);
        return true;
    }

    async whoDeleted(rec) {
        const api = this.modules().Rest;
        const me = this.modules().UserStore?.getCurrentUser?.();
        if (!api || !api.get) return;
        if (me && rec.authorId === me.id) return;
        try {
            const r = await api.get({ url: "/guilds/" + rec.guild + "/audit-logs", query: { action_type: 72, limit: 6 } });
            const b = r && r.body;
            if (!b || !Array.isArray(b.audit_log_entries)) return;
            const hit = b.audit_log_entries.find((e) => e.target_id === rec.authorId && (!e.options || !e.options.channel_id || e.options.channel_id === rec.cid));
            if (!hit) return;
            const u = (b.users || []).find((x) => x.id === hit.user_id);
            rec.by = u ? (u.global_name || u.username) : null;
            this.scheduleSweep();
        } catch { }
    }

    onEdit(action) {
        if (!this.s.edits) return;
        const m = action && action.message;
        if (!m || !m.id || typeof m.content !== "string") return;
        const cid = m.channel_id || m.channelId;
        const prev = this.modules().MessageStore?.getMessage?.(cid, m.id);
        if (!prev || this.ignore(prev) || typeof prev.content !== "string" || prev.content === m.content) return;
        const hist = this.edits.get(m.id) || [];
        if (!hist.length || hist[hist.length - 1].content !== prev.content) hist.push({ content: prev.content, time: Date.now() });
        this.edits.set(m.id, hist);
        this.scheduleSweep();
    }

    intercept(action) {
        if (!this.active || !action || typeof action.type !== "string") return false;
        try {
            if (action.type === "MESSAGE_DELETE") return this.onDelete(action.channelId, action.id);
            if (action.type === "MESSAGE_DELETE_BULK") { let keep = false; for (const id of (action.ids || [])) if (this.onDelete(action.channelId, id)) keep = true; return keep; }
            if (action.type === "MESSAGE_UPDATE") { this.onEdit(action); return false; }
        } catch { }
        return false;
    }

    liFor(cid, id) { return document.getElementById("chat-messages-" + cid + "-" + id) || document.querySelector('li[id$="-' + id + '"]'); }

    delTag(rec) {
        const who = rec.by ? this.t("удалил ", "deleted by ") + rec.by : (rec.author ? this.t("сообщение ", "from ") + rec.author : this.t("удалено", "deleted"));
        return "🗑 " + who + " • " + this.hhmm(rec.time);
    }

    sweep() {
        try {
            let n = 0;
            if (this.s.deleted) for (const [id, rec] of this.del) {
                const li = this.liFor(rec.cid, id);
                if (!li) continue;
                n++;
                li.classList.add("cd-ml-del");
                let tag = li.querySelector(":scope > .cd-ml-tag, .cd-ml-tag");
                if (!tag) { tag = document.createElement("span"); tag.className = "cd-ml-tag"; (li.querySelector('h3,[class*="header"]') || li).appendChild(tag); }
                const text = this.delTag(rec);
                if (tag.textContent !== text) tag.textContent = text;
            }
            if (this.s.edits) for (const [id, hist] of this.edits) {
                const node = document.getElementById("message-content-" + id);
                if (!node) continue;
                let box = node.parentElement && node.parentElement.querySelector(".cd-ml-edit");
                if (!box) { box = document.createElement("div"); box.className = "cd-ml-edit"; node.after(box); }
                const state = hist.length + ":" + hist[hist.length - 1].time;
                if (box.dataset.state === state) continue;
                box.dataset.state = state;
                box.textContent = "";
                const head = document.createElement("b");
                head.textContent = this.t("изменено", "edited") + " " + this.hhmm(hist[hist.length - 1].time) + ": ";
                box.appendChild(head);
                box.appendChild(document.createTextNode(hist.map((x) => x.content).join(this.t(" ← было: ", " ← was: "))));
            }
            const total = this.del.size + "/" + n + "/" + this.edits.size;
            if (document.documentElement.dataset.cdml !== total) document.documentElement.dataset.cdml = total;
        } catch { }
    }

    scheduleSweep(delay = 50) { if (this.tick) return; this.tick = setTimeout(() => { this.tick = 0; if (!document.hidden) this.sweep(); }, delay); }

    start() {
        this.load();
        const m = this.modules();
        if (!m.MessageStore) { this.api.UI.showToast("MessageLogger: не найден MessageStore", { type: "error" }); return; }
        if (!m.Dispatcher) { this.api.UI.showToast("MessageLogger: не найден диспетчер", { type: "error" }); return; }
        this.api.DOM.addStyle(STYLE_ID, CSS);
        this.active = true;
        this.boundIntercept = (a) => this.intercept(a);
        if (typeof m.Dispatcher.addInterceptor === "function") { m.Dispatcher.addInterceptor(this.boundIntercept); }
        else { this.api.Patcher.instead(m.Dispatcher, "dispatch", (self, args, orig) => { if (this.active && this.intercept(args[0]) === true) return; return orig(...args); }); }
        this.observer = new MutationObserver(() => { if (this.del.size || this.edits.size) this.scheduleSweep(400); });
        this.observer.observe(document.body, { childList: true, subtree: true });
        console.log("[MessageLogger] запущен, диспетчер:", !!m.Dispatcher, "addInterceptor:", typeof m.Dispatcher.addInterceptor === "function");
    }

    stop() {
        this.active = false;
        try { this.api.Patcher.unpatchAll(); } catch { }
        try { this.observer?.disconnect(); } catch { }
        clearTimeout(this.tick);
        document.querySelectorAll("li.cd-ml-del").forEach((li) => li.classList.remove("cd-ml-del"));
        document.querySelectorAll(".cd-ml-tag,.cd-ml-edit").forEach((x) => x.remove());
        delete document.documentElement.dataset.cdml;
        this.api.DOM.removeStyle(STYLE_ID);
    }

    getSettingsPanel() {
        const s = this.s;
        return this.api.UI.buildSettingsPanel({
            settings: [
                { type: "switch", id: "deleted", name: this.t("Оставлять удалённые", "Keep deleted"), note: this.t("Удалённое сообщение остаётся в чате с пометкой и временем.", "Deleted messages stay with a tag and time."), value: s.deleted },
                { type: "switch", id: "edits", name: this.t("История изменений", "Edit history"), note: this.t("Показывать прежний текст и время правки.", "Show previous text and edit time."), value: s.edits },
                { type: "switch", id: "audit", name: this.t("Кто удалил (через аудит-лог)", "Who deleted (via audit log)"), note: this.t("Для удалений модератором на сервере, если есть права. Своё удаление автора так не видно.", "For moderator deletions on a server, if you have permission. Self-deletions are not shown."), value: s.audit },
                { type: "switch", id: "ignoreSelf", name: this.t("Пропускать свои", "Ignore your own"), value: s.ignoreSelf },
                { type: "switch", id: "ignoreBots", name: this.t("Пропускать ботов", "Ignore bots"), value: s.ignoreBots }
            ],
            onChange: (_c, id, v) => { s[id] = v; this.api.Data.save("settings", s); }
        });
    }
};
