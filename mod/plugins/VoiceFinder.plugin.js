/**
 * @name VoiceFinder
 * @author CrystalDiscord
 * @description Показывает в профиле человека, в каком голосовом канале и на каком сервере он сидит (даже если он не в друзьях), и умеет следовать за ним: куда бы он ни перешёл, тебя перенесёт следом. Работает на серверах, где вы оба есть.
 * @version 1.2.0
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
        const UserStore = st("UserStore");
        this.m = {
            VoiceStateStore: st("VoiceStateStore"),
            ChannelStore: st("ChannelStore"),
            GuildStore: st("GuildStore"),
            GuildMemberStore: st("GuildMemberStore"),
            UserStore,
            SelectedChannelStore: st("SelectedChannelStore"),
            PermissionStore: st("PermissionStore"),
            // настоящее действие Discord — модуль, где есть и selectVoiceChannel, и selectChannel
            act: W.getByKeys("selectVoiceChannel", "selectChannel") || W.getModule((x) => x && typeof x.selectVoiceChannel === "function" && typeof x.selectChannel === "function", { searchExports: true }) || null,
            disp: W.getModule((x) => x && typeof x.dispatch === "function" && typeof x.subscribe === "function" && typeof x.unsubscribe === "function", { searchExports: true })
                || W.getByKeys("dispatch", "subscribe", "unsubscribe") || UserStore?._dispatcher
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
        const hit = this.scan(uid);
        if (!hit) return null;
        const vs = hit;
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
        const prev = this.target;
        this.target = uid || null;
        this.api.Data.save("followed", this.target || "");
        this.lastSeen = uid ? (this.where(uid)?.channelId ?? null) : null;
        // подписки на серверы, нужные только прошлой цели, снимаем
        const keep = new Set(this.mutualGuilds());
        this.setSubscription([...this.subscribed].filter((g) => !keep.has(g)), false);
        if (uid) {
            this.subscribeMutual();
            const w = this.where(uid);
            if (w) { const cj = this.canJoin(w.channelId); if (cj.ok) this.join(w.channelId); else this.api.UI.showToast(this.t("Сейчас зайти нельзя: ", "Can't join now: ") + cj.reason, { type: "error" }); }
            if (this.s.toast) this.api.UI.showToast(this.t("Следую за ", "Following ") + this.userName(uid), { type: "success" });
        } else if (prev && this.s.toast) this.api.UI.showToast(this.t("Больше не следую", "Stopped following"));
        this.renderBar();
        this.refreshAll();
    }

    // Где человек: сначала по всем серверам (так видно и большие серверы), потом общий способ
    scan(uid) {
        const m = this.stores();
        try {
            const all = m.VoiceStateStore.getAllVoiceStates?.();
            if (all) for (const g of Object.keys(all)) { const st = all[g]?.[uid]; if (st?.channelId) return { channelId: st.channelId, guildId: g === "@me" ? null : g }; }
        } catch { }
        try { const st = m.VoiceStateStore.getVoiceStateForUser?.(uid); if (st?.channelId) return { channelId: st.channelId, guildId: st.guildId ?? null }; } catch { }
        return null;
    }
    async waitScan(uid, ms) {
        for (let t = 0; t < ms; t += 50) { const hit = this.scan(uid); if (hit) return hit; await new Promise((r) => setTimeout(r, 50)); }
        return this.scan(uid);
    }
    // Большие серверы не присылают переходы в войсе, пока на них не «подписаться»
    setSubscription(guilds, on) {
        const m = this.stores();
        if (!guilds.length || !m.disp) return;
        const subscriptions = {};
        for (const g of guilds) subscriptions[g] = { typing: on, activities: on, threads: on };
        try { m.disp.dispatch({ type: "GUILD_SUBSCRIPTIONS_FLUSH", subscriptions }); } catch { }
        for (const g of guilds) on ? this.subscribed.add(g) : this.subscribed.delete(g);
    }
    mutualGuilds() {
        const m = this.stores();
        if (!this.target) return [];
        try { return Object.keys(m.GuildStore.getGuilds()).filter((g) => m.GuildMemberStore?.isMember?.(g, this.target) ?? !!m.GuildMemberStore?.getMember(g, this.target)); } catch { return []; }
    }
    subscribeMutual() {
        if (!this.target) return;
        this.setSubscription(this.mutualGuilds().filter((g) => !this.subscribed.has(g)), true);
    }
    // Человек вышел из войса или пропал — ищем его на общих серверах, потом ненадолго на всех
    async hunt(uid) {
        if (this.hunting) return;
        this.hunting = true;
        try {
            let hit = this.scan(uid);
            if (!hit) { this.subscribeMutual(); hit = await this.waitScan(uid, 600); }
            let extra = [];
            if (!hit) {
                const m = this.stores();
                extra = Object.keys(m.GuildStore.getGuilds()).filter((g) => !this.subscribed.has(g));
                this.setSubscription(extra, true);
                hit = await this.waitScan(uid, 2500);
            }
            if (hit && this.target === uid) this.tryFollow(hit.channelId);
            const mutual = this.mutualGuilds();
            this.setSubscription(extra.filter((g) => g !== hit?.guildId && !mutual.includes(g)), false);
        } finally { this.hunting = false; }
    }
    tryFollow(channelId) {
        if (!channelId || channelId === this.myChannel()) return;
        const cj = this.canJoin(channelId);
        if (!cj.ok) { this.api.UI.showToast(this.userName(this.target) + this.t(" перешёл, но зайти нельзя: ", " moved, but you can't join: ") + cj.reason, { type: "error" }); return; }
        if (this.s.toast) this.api.UI.showToast(this.t("Переношу за ", "Moving after ") + this.userName(this.target));
        this.join(channelId);
    }

    // Плашка «Слежка» над панелью аккаунта внизу слева
    renderBar() {
        const uid = this.target;
        let bar = document.getElementById("vf-follow-bar");
        if (!uid) { bar?.remove(); return; }
        const panels = document.querySelector('section[class*="panels"], div[class*="panels_"]');
        if (!panels) return;
        const m = this.stores();
        const user = m.UserStore?.getUser(uid);
        if (!bar) {
            bar = document.createElement("div"); bar.id = "vf-follow-bar";
            bar.innerHTML = '<img class="vf-ava" alt=""><div class="vf-text"><span class="vf-label"></span><span class="vf-name"></span></div><button class="vf-stop" type="button"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M18.4 4L12 10.4 5.6 4 4 5.6l6.4 6.4L4 18.4 5.6 20l6.4-6.4 6.4 6.4 1.6-1.6-6.4-6.4L20 5.6z"/></svg></button>';
            bar.querySelector(".vf-stop").addEventListener("click", (e) => { e.stopPropagation(); this.follow(null); });
            const ava = bar.querySelector(".vf-ava");
            ava.addEventListener("click", () => { if (this.target) this.hunt(this.target); });
        }
        bar.querySelector(".vf-label").textContent = this.t("Слежка", "Following");
        const stop = bar.querySelector(".vf-stop"); stop.title = this.t("Перестать следить", "Stop following"); stop.setAttribute("aria-label", stop.title);
        bar.querySelector(".vf-ava").title = this.t("Найти и зайти сейчас", "Find and join now");
        const name = user?.globalName || user?.username || uid;
        const nameEl = bar.querySelector(".vf-name"); if (nameEl.textContent !== name) nameEl.textContent = name;
        let src = ""; try { src = user?.getAvatarURL?.(undefined, 40, false) || ""; } catch { }
        const img = bar.querySelector(".vf-ava"); if (img.getAttribute("src") !== src) img.setAttribute("src", src);
        if (bar.parentElement !== panels || panels.firstElementChild !== bar) panels.insertBefore(bar, panels.firstChild);
    }

    // Можно ли зайти: есть ли право подключаться и есть ли место (право «перемещать участников» пускает и в полный)
    canJoin(channelId) {
        const m = this.stores();
        if (!m.PermissionStore) m.PermissionStore = W.getStore("PermissionStore");
        const ch = m.ChannelStore?.getChannel(channelId);
        if (!ch) return { ok: false, reason: this.t("Канал недоступен", "Channel unavailable") };
        if (!ch.guild_id) return { ok: true };
        const can = (bit) => { if (!m.PermissionStore?.can) return true; try { return !!m.PermissionStore.can(1n << BigInt(bit), ch); } catch { try { return !!m.PermissionStore.can(2 ** bit, ch); } catch { return true; } } };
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
        if (m.act) ways.push(["selectVoiceChannel", () => m.act.selectVoiceChannel(channelId)]);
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
        this.subscribed = new Set();
        this.timers = [];
        const m = this.stores();
        if (!m.VoiceStateStore) throw new Error(this.t("не найдено хранилище голосовых каналов Discord", "Discord voice state store not found"));
        if (!m.disp) throw new Error(this.t("не найден диспетчер событий Discord", "Discord dispatcher not found"));
        this.target = String(this.api.Data.load("followed") || "") || null;
        this.lastSeen = this.target ? (this.scan(this.target)?.channelId ?? null) : null;

        // переходы в войсе
        this.onVoice = (e) => {
            try {
                const list = e?.voiceStates || [];
                const me = this.meId();
                if (this.target) for (const v of list) {
                    if (!v || String(v.userId) !== this.target || v.userId === me) continue;
                    if (!v.channelId) { this.hunt(this.target); continue; } // вышел или ушёл на сервер, откуда событий нет
                    this.lastSeen = v.channelId;
                    if (v.channelId !== this.myChannel()) setTimeout(() => this.tryFollow(v.channelId), 250);
                }
                if (list.length) { clearTimeout(this.rt); this.rt = setTimeout(() => this.refreshAll(), 80); }
            } catch { }
        };
        // запасная проверка: изменилось хранилище голосовых каналов
        this.onStore = () => {
            if (!this.target) return;
            const cur = this.scan(this.target)?.channelId ?? null;
            if (cur === this.lastSeen) return;
            this.lastSeen = cur;
            if (cur && cur !== this.myChannel()) this.tryFollow(cur);
        };
        this.onReconnect = () => { this.subscribed.clear(); this.timers.push(setTimeout(() => this.subscribeMutual(), 1500)); };
        m.disp.subscribe("VOICE_STATE_UPDATES", this.onVoice);
        m.disp.subscribe("CONNECTION_OPEN", this.onReconnect);
        try { m.VoiceStateStore.addChangeListener(this.onStore); } catch { }

        const style = document.createElement("style");
        style.id = "voicefinder-style";
        style.textContent = `.cdvf{flex:none;align-self:stretch;box-sizing:border-box;margin:8px 12px;padding:9px 10px;border-radius:10px;background:#9b7bf01a;border:1px solid #9b7bf040;color:var(--text-normal,#dbdee1);font:500 13px/1.3 var(--font-primary,'gg sans',sans-serif);display:flex;align-items:center;gap:8px;position:relative;z-index:1}
.cdvf .t{flex:1;min-width:0}.cdvf .t b{display:block;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cdvf .t span{display:block;opacity:.75;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cdvf .ic{flex:none;width:18px;height:18px;color:#b49cff}
.cdvf button{flex:none;border:0;border-radius:8px;padding:6px 9px;font:600 12px var(--font-primary,'gg sans',sans-serif);cursor:pointer;background:#ffffff14;color:#fff}
.cdvf button:hover,.cdvf button.on{background:#9b7bf0}.cdvf button[disabled]{opacity:.45;cursor:not-allowed;background:#ffffff14}.cdvf button:focus-visible{outline:2px solid #b49cff;outline-offset:2px}
.cdvf.off{background:#ffffff08;border-color:#ffffff12}
#vf-follow-bar{display:flex;align-items:center;gap:10px;margin:0 8px 6px;padding:7px 8px 7px 10px;border-radius:12px;background:linear-gradient(135deg,#9b7bf05c,#7a5bd62e);border:1px solid #b49cff59;box-shadow:0 0 18px -6px #9b7bf0b3,inset 0 1px 0 #ffffff24;font-family:var(--font-primary,'gg sans',sans-serif)}
#vf-follow-bar .vf-ava{width:28px;height:28px;border-radius:50%;object-fit:cover;cursor:pointer;flex:none;box-shadow:0 0 0 2px #b49cff99;background:#ffffff14}
#vf-follow-bar .vf-text{display:flex;flex-direction:column;min-width:0;flex:1;line-height:1.15}
#vf-follow-bar .vf-label{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#d5c8ff;font-weight:700}
#vf-follow-bar .vf-name{font-size:14px;font-weight:700;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#vf-follow-bar .vf-stop{width:26px;height:26px;border-radius:8px;border:0;cursor:pointer;display:grid;place-items:center;flex:none;color:#f3e8ff;background:#ffffff1a;transition:background .15s,transform .15s}
#vf-follow-bar .vf-stop:hover{background:#f43f5ebf;transform:scale(1.08)}
#vf-follow-bar .vf-stop:focus-visible{outline:2px solid #d5c8ff;outline-offset:2px}`;
        document.head.append(style);

        let tm = 0, raf = 0;
        this.observer = new MutationObserver(() => {
            clearTimeout(tm); tm = setTimeout(() => this.scan2(), 150);
            if (!raf) raf = requestAnimationFrame(() => { raf = 0; this.renderBar(); });
        });
        this.observer.observe(document.body, { childList: true, subtree: true });
        this.timers.push(setTimeout(() => this.subscribeMutual(), 2500));
        this.scan2();
        this.renderBar();
    }

    stop() {
        const m = this.m || {};
        try { this.observer?.disconnect(); } catch { }
        this.observer = null;
        try { m.disp?.unsubscribe("VOICE_STATE_UPDATES", this.onVoice); m.disp?.unsubscribe("CONNECTION_OPEN", this.onReconnect); } catch { }
        try { m.VoiceStateStore?.removeChangeListener(this.onStore); } catch { }
        (this.timers || []).forEach(clearTimeout); this.timers = [];
        try { this.setSubscription([...(this.subscribed || [])], false); } catch { }
        document.getElementById("vf-follow-bar")?.remove();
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

    scan2() {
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
                if (id === "showBlock") { if (v) this.scan2(); else document.querySelectorAll(".cdvf").forEach((x) => x.remove()); }
            }
        });
    }
};
