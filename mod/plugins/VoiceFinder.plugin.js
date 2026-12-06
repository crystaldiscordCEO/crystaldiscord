/**
 * @name VoiceFinder
 * @author CrystalDiscord
 * @description Показывает в профиле человека, в каком голосовом канале и на каком сервере он сидит (даже если он не в друзьях), и умеет следовать за ним: куда бы он ни перешёл, тебя перенесёт следом. Работает на серверах, где вы оба есть.
 * @version 1.1.0
 */

const W = BdApi.Webpack;
const ok2 = (m) => m && typeof m.selectVoiceChannel === "function";
const DEFAULTS = { showBlock: true, toast: true };

module.exports = class VoiceFinder {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.target = null;
        this.observer = null;
        this.onVoice = null;
    }

    load() {
        this.s = { ...DEFAULTS, ...(this.api.Data.load("settings") || {}) };
    }

    stores() {
        if (this.m && this.m.VoiceStateStore) return this.m;
        const st = (n) => W.getStore(n);
        this.m = {
            VoiceStateStore: st("VoiceStateStore"),
            ChannelStore: st("ChannelStore"),
            GuildStore: st("GuildStore"),
            UserStore: st("UserStore"),
            SelectedChannelStore: st("SelectedChannelStore"),
            act: null,
            disp: W.getByKeys("dispatch", "subscribe", "unsubscribe") || W.getByKeys("dispatch", "subscribe", "unsubscribe", { searchExports: true })
        };
        return this.m;
    }

    ru() {
        return String(document.documentElement.lang || navigator.language || "ru").toLowerCase().startsWith("ru");
    }
    t(ru, en) { return this.ru() ? ru : en; }

    where(uid) {
        const m = this.stores();
        if (!m.VoiceStateStore) return null;
        let vs = null;
        try { vs = m.VoiceStateStore.getVoiceStateForUser(uid); } catch { }
        if (!vs || !vs.channelId) return null;
        const ch = m.ChannelStore?.getChannel(vs.channelId);
        const g = ch?.guild_id ? m.GuildStore?.getGuild(ch.guild_id) : null;
        return {
            channelId: vs.channelId,
            channel: ch ? (ch.name || this.t("Личный звонок", "Private call")) : "?",
            guild: g ? g.name : (ch && !ch.guild_id ? this.t("Личные сообщения", "Direct messages") : "")
        };
    }

    myChannel() {
        try { return this.stores().SelectedChannelStore?.getVoiceChannelId() ?? null; } catch { return null; }
    }
    meId() {
        try { return this.stores().UserStore?.getCurrentUser()?.id ?? ""; } catch { return ""; }
    }
    userName(uid) {
        try { const u = this.stores().UserStore?.getUser(uid); return u ? (u.globalName || u.username) : uid; } catch { return uid; }
    }

    join(channelId) {
        const m = this.stores();
        if (!channelId || channelId === this.myChannel()) return;
        this.doJoin(channelId);
        setTimeout(() => this.refreshAll(), 500);
    }

    follow(uid) {
        this.target = uid || null;
        if (uid) {
            const w = this.where(uid);
            if (w) { const cj = this.canJoin(w.channelId); if (cj.ok) this.join(w.channelId); else this.api.UI.showToast(this.t("Сейчас зайти нельзя: ", "Can't join now: ") + cj.reason, { type: "error" }); }
            if (this.s.toast) this.api.UI.showToast(this.t("Следую за ", "Following ") + this.userName(uid), { type: "success" });
        } else if (this.s.toast) this.api.UI.showToast(this.t("Больше не следую", "Stopped following"));
        this.refreshAll();
    }

    // Можно ли зайти: есть ли право подключаться и есть ли место (право «перемещать участников» пускает и в полный)
    canJoin(channelId) {
        const m = this.stores();
        if (!m.PermissionStore) m.PermissionStore = W.getStore("PermissionStore");
        const ch = m.ChannelStore?.getChannel(channelId);
        if (!ch) return { ok: false, reason: this.t("Канал недоступен", "Channel unavailable") };
        if (!ch.guild_id) return { ok: true };
        const can = (bit) => { try { return !!m.PermissionStore?.can(1n << BigInt(bit), ch); } catch { try { return !!m.PermissionStore?.can(2 ** bit, ch); } catch { return true; } } };
        if (!can(20)) return { ok: false, reason: this.t("Закрытый канал", "Private channel") };
        const limit = ch.userLimit || ch.user_limit || 0;
        if (limit > 0 && !can(24)) {
            let n = 0; try { n = Object.keys(m.VoiceStateStore.getVoiceStatesForChannel(channelId) || {}).length; } catch { }
            if (n >= limit) return { ok: false, reason: this.t("Нет мест", "Channel is full") + " · " + n + "/" + limit };
        }
        return { ok: true };
    }
    // Большие серверы присылают участников не сразу — просим Discord прислать тех, кого не хватает
    requestMembers(gid, ids) {
        if (!ids.length) return;
        this.asked = this.asked || new Set();
        const need = ids.filter((id) => !this.asked.has(gid + ":" + id));
        if (!need.length) return;
        need.forEach((id) => this.asked.add(gid + ":" + id));
        const m = this.stores();
        for (let i = 0; i < need.length; i += 100) {
            const part = need.slice(i, i + 100);
            try { m.disp?.dispatch({ type: "GUILD_MEMBERS_REQUEST", guildIds: [gid], userIds: part, presences: false }); } catch { }
        }
    }
    // Найти все функции «зайти в голосовой канал» (по имени их может быть несколько, и не все настоящие)
    findActs() {
        const ok = (m) => m && typeof m === "object" && typeof m.selectVoiceChannel === "function";
        const list = [];
        for (const o of [{}, { searchExports: true }]) {
            let found = [];
            try { found = W.getModule(ok, Object.assign({ first: false }, o)) || []; } catch { }
            for (const f of found) if (!list.includes(f)) list.push(f);
        }
        return list;
    }
    // Зайти и проверить, что правда зашли; если нет — пробуем следующий способ
    doJoin(channelId) {
        const m = this.stores();
        const ch = m.ChannelStore?.getChannel(channelId);
        const cur = () => { try { return m.SelectedChannelStore?.getVoiceChannelId() ?? null; } catch { return null; } };
        const ways = [];
        if (m.disp) ways.push(["dispatch", () => m.disp.dispatch({ type: "VOICE_CHANNEL_SELECT", guildId: ch?.guild_id ?? null, channelId, currentVoiceChannelId: cur(), video: false, stream: false })]);
        for (const [i, a] of this.findActs().entries()) {
            ways.push(["action" + i, () => a.selectVoiceChannel(channelId)]);
            ways.push(["action" + i + "(g,c)", () => a.selectVoiceChannel(ch?.guild_id ?? null, channelId)]);
        }
        if (m.preferred != null && ways[m.preferred]) ways.unshift(ways.splice(m.preferred, 1)[0]);
        const log = [];
        const step = (i) => {
            if (cur() === channelId) { this.diagMsg("join " + channelId + ": ok (" + log.join(", ") + ")"); return; }
            if (i >= ways.length) { this.diagMsg("join " + channelId + ": не вышло (" + log.join(", ") + ") ch=" + !!ch); return; }
            const [name, fn] = ways[i];
            try { fn(); log.push(name); } catch (e) { log.push(name + " ошибка " + (e && e.message)); }
            setTimeout(() => { if (cur() === channelId) { m.preferred = this.findActs().length ? null : null; this.diagMsg("join " + channelId + ": ok через " + name); } else step(i + 1); }, 1200);
        };
        step(0);
    }
    diagMsg(t) { try { document.documentElement.setAttribute("data-cd-diag", this.constructor.name + " " + t); } catch { } }

    start() {
        this.load();
        const m = this.stores();
        if (!m.VoiceStateStore) throw new Error(this.t("не найдено хранилище голосовых каналов Discord", "Discord voice state store not found"));
        this.onVoice = (e) => {
            try {
                const list = e?.voiceStates || [];
                if (this.target) {
                    for (const v of list) {
                        if (v && String(v.userId) === this.target && v.channelId && v.channelId !== this.myChannel()) {
                            const cj = this.canJoin(v.channelId);
                            if (!cj.ok) { this.api.UI.showToast(this.userName(this.target) + this.t(" перешёл, но зайти нельзя: ", " moved, but you can't join: ") + cj.reason, { type: "error" }); continue; }
                            setTimeout(() => this.join(v.channelId), 300);
                            if (this.s.toast) this.api.UI.showToast(this.t("Переношу за ", "Moving after ") + this.userName(this.target));
                        }
                    }
                }
                if (list.length) setTimeout(() => this.refreshAll(), 50);
            } catch { }
        };
        if (m.disp) m.disp.subscribe("VOICE_STATE_UPDATES", this.onVoice);

        const style = document.createElement("style");
        style.id = "voicefinder-style";
        style.textContent = `.cdvf{flex:none;align-self:stretch;box-sizing:border-box;margin:8px 12px;padding:9px 10px;border-radius:10px;background:#9b7bf01a;border:1px solid #9b7bf040;color:var(--text-normal,#dbdee1);font:500 13px/1.3 var(--font-primary,'gg sans',sans-serif);display:flex;align-items:center;gap:8px;position:relative;z-index:1}
.cdvf .t{flex:1;min-width:0}.cdvf .t b{display:block;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cdvf .t span{display:block;opacity:.75;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdvf .ic{flex:none;width:18px;height:18px;color:#b49cff}
.cdvf button{flex:none;border:0;border-radius:8px;padding:6px 9px;font:600 12px var(--font-primary,'gg sans',sans-serif);cursor:pointer;background:#ffffff14;color:#fff}
.cdvf button:hover,.cdvf button.on{background:#9b7bf0}.cdvf button[disabled]{opacity:.45;cursor:not-allowed;background:#ffffff14}.cdvf button:focus-visible{outline:2px solid #b49cff;outline-offset:2px}
.cdvf.off{background:#ffffff08;border-color:#ffffff12}`;
        document.head.append(style);

        let tm = 0;
        this.observer = new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(() => this.scan(), 150); });
        this.observer.observe(document.body, { childList: true, subtree: true });
        this.scan();
    }

    stop() {
        try { this.observer?.disconnect(); } catch { }
        this.observer = null;
        try { if (this.onVoice) this.stores().disp?.unsubscribe("VOICE_STATE_UPDATES", this.onVoice); } catch { }
        this.onVoice = null;
        this.target = null;
        document.getElementById("voicefinder-style")?.remove();
        document.querySelectorAll(".cdvf").forEach((x) => x.remove());
    }

    // id человека — по самой крупной аватарке в окне. offsetWidth не зависит от анимации увеличения окна.
    uidIn(root) {
        let best = null, img = null, size = 0;
        root.querySelectorAll('img[src*="/avatars/"]').forEach((el) => {
            const mm = /\/avatars\/(\d{15,21})\//.exec(el.src);
            const w = el.offsetWidth || el.width || 0;
            if (mm && w >= size) { size = w; best = mm[1]; img = el; }
        });
        return size >= 48 ? { uid: best, img } : null;
    }

    scan() {
        if (!this.s.showBlock) return;
        document.querySelectorAll('[role="dialog"]').forEach((root) => {
            const found = this.uidIn(root);
            if (!found) return;
            const uid = found.uid;
            let box = root.querySelector(".cdvf");
            if (box && box.getAttribute("data-uid") === uid) return;
            if (box) box.remove();
            box = document.createElement("div");
            box.className = "cdvf";
            box.setAttribute("data-uid", uid);
            box.setAttribute("role", "group");
            this.fill(box, uid);
            // Ставим сразу под шапкой с аватаркой — в маленьком окне и в центральной колонке полного профиля.
            const head = found.img.closest('[class*="header_"]');
            if (head && root.contains(head) && head !== root) head.after(box);
            else (found.img.parentElement || root).after(box);
        });
    }

    refreshAll() {
        document.querySelectorAll(".cdvf[data-uid]").forEach((x) => { try { this.fill(x, x.getAttribute("data-uid")); } catch { } });
    }

    fill(box, uid) {
        const w = this.where(uid);
        box.classList.toggle("off", !w);
        box.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3a1 1 0 0 0-1.7-.7L6.6 6H4a2 2 0 0 0-2 2v8c0 1.1.9 2 2 2h2.6l3.7 3.7A1 1 0 0 0 12 21zM15.1 8.3a1 1 0 0 1 1.4 0 5 5 0 0 1 0 7.4 1 1 0 1 1-1.4-1.4 3 3 0 0 0 0-4.6 1 1 0 0 1 0-1.4m2.8-2.8a1 1 0 0 1 1.4 0 9 9 0 0 1 0 13 1 1 0 1 1-1.4-1.4 7 7 0 0 0 0-10.2 1 1 0 0 1 0-1.4"/></svg>';
        const t = document.createElement("div"); t.className = "t";
        const b = document.createElement("b"), sp = document.createElement("span");
        if (w) { b.textContent = w.channel; sp.textContent = w.guild || this.t("Голосовой канал", "Voice channel"); }
        else { b.textContent = this.t("Не в голосовом канале", "Not in a voice channel"); sp.textContent = this.t("На серверах, где вы оба есть", "On servers you share"); }
        t.append(b, sp);
        box.append(t);
        if (uid === this.meId()) return;
        if (w && w.channelId !== this.myChannel()) {
            const cj = this.canJoin(w.channelId);
            const go = document.createElement("button"); go.type = "button"; go.textContent = this.t("Зайти", "Join");
            if (!cj.ok) { go.disabled = true; go.title = cj.reason; sp.textContent += " · " + cj.reason; }
            go.onclick = (e) => { e.stopPropagation(); this.join(w.channelId); };
            box.append(go);
        }
        const on = this.target === uid;
        const f = document.createElement("button"); f.type = "button";
        f.className = on ? "on" : "";
        f.textContent = on ? this.t("Не следовать", "Unfollow") : this.t("Следовать", "Follow");
        f.title = this.t("Куда бы человек ни перешёл в голосе, тебя перенесёт следом", "Wherever they go in voice, you will be moved after them");
        f.onclick = (e) => { e.stopPropagation(); this.follow(on ? null : uid); };
        box.append(f);
    }

    getSettingsPanel() {
        const s = this.s;
        return this.api.UI.buildSettingsPanel({
            settings: [
                { type: "switch", id: "showBlock", name: this.t("Блок в профиле", "Block in profiles"), note: this.t("Канал, сервер и кнопки «Зайти» и «Следовать» в окне профиля", "Channel, server and Join/Follow buttons in profile popouts"), value: s.showBlock },
                { type: "switch", id: "toast", name: this.t("Уведомления", "Notifications"), note: this.t("Короткое сообщение, когда мод переносит тебя за человеком", "A short message when you are moved after someone"), value: s.toast }
            ],
            onChange: (_c, id, v) => {
                s[id] = v;
                this.api.Data.save("settings", s);
                if (id === "showBlock") { if (v) this.scan(); else document.querySelectorAll(".cdvf").forEach((x) => x.remove()); }
            }
        });
    }
};
