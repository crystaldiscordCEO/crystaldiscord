/**
 * @name RoleVoice
 * @author CrystalDiscord
 * @description Кнопка справа в строке сообщения: показывает, кто с ролью «girl», «девочка» и похожими сейчас сидит в голосовых каналах твоих серверов, где именно, и даёт зайти в этот канал. Слова для поиска роли меняются в настройках.
 * @version 1.6.0
 */

const W = BdApi.Webpack;
const ok2 = (m) => m && typeof m.selectVoiceChannel === "function";
const DEFAULTS = { keywords: "girl, girls, девочк, девушк, жен, тян, female, she/her, кошечк, kitty, принцесс, princess, ♀, 🚺, 👩, 👧", byColor: true, roleIds: "" };
// Роли-значки пола: на многих серверах девушкам дают роль, в которой только символ или иконка-эмодзи
const FEMALE_EMOJI = ["♀", "🚺", "👩", "👧", "👱‍♀", "🙋‍♀", "💁‍♀", "👸"];
const EXACT = new Set(["ж", "f", "girl", "she", "her", "w", "дев", "♀"]);

module.exports = class RoleVoice {
    constructor(meta) {
        this.api = new BdApi(meta.name);
        this.observer = null;
        this.panel = null;
        this.onVoice = null;
    }

    load() {
        this.s = { ...DEFAULTS, ...(this.api.Data.load("settings") || {}) };
        // в старых сохранённых настройках нет новых слов — добавляем их, не трогая свои
        const have = String(this.s.keywords || "").toLowerCase();
        const add = ["кошечк", "kitty", "принцесс", "princess"].filter((w) => !have.includes(w));
        if (add.length) this.s.keywords = (this.s.keywords ? this.s.keywords + ", " : "") + add.join(", ");
    }
    ru() { return String(document.documentElement.lang || navigator.language || "ru").toLowerCase().startsWith("ru"); }
    t(ru, en) { return this.ru() ? ru : en; }

    stores() {
        if (this.m && this.m.VoiceStateStore) return this.m;
        const st = (n) => W.getStore(n);
        this.m = {
            VoiceStateStore: st("VoiceStateStore"),
            GuildMemberStore: st("GuildMemberStore"),
            GuildStore: st("GuildStore"),
            GuildRoleStore: st("GuildRoleStore"),
            ChannelStore: st("ChannelStore"),
            UserStore: st("UserStore"),
            SelectedChannelStore: st("SelectedChannelStore"),
            act: null,
            disp: W.getByKeys("dispatch", "subscribe", "unsubscribe") || W.getByKeys("dispatch", "subscribe", "unsubscribe", { searchExports: true })
        };
        return this.m;
    }

    keywords() {
        return String(this.s.keywords || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    }

    role(gid, rid) {
        const m = this.stores();
        const tries = [
            () => m.GuildRoleStore?.getRole?.(gid, rid), () => m.GuildRoleStore?.getRoles?.(gid)?.[rid],
            () => m.GuildStore?.getRole?.(gid, rid), () => m.GuildStore?.getRoles?.(gid)?.[rid], () => m.GuildStore?.getGuild(gid)?.roles?.[rid]
        ];
        for (const f of tries) { try { const r = f(); if (r) return r; } catch { } }
        return null;
    }

    roleIdSet() {
        if (this._ridSrc !== this.s.roleIds) { this._ridSrc = this.s.roleIds; this._rids = new Set(String(this.s.roleIds || "").split(/[\s,;]+/).filter((x) => /^\d{15,21}$/.test(x))); }
        return this._rids;
    }
    // Розовый, малиновый, сиреневый и фиолетовый: оттенок 255–359° (или около 0°) и заметная насыщенность
    isPink(c) {
        let n = typeof c === "string" ? parseInt(c.replace("#", ""), 16) : Number(c);
        if (!n || !isFinite(n)) return false;
        const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
        if (mx < 0.35 || d / mx < 0.25) return false;
        let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
        return (h >= 255 && h <= 359) || (h <= 8 && g < 0.75 && b > 0.35);
    }

    // Цвет значка роли: грузим картинку с CDN Discord и считаем средний оттенок цветных пикселей
    iconVerdict(rid, icon) {
        this.icons = this.icons || new Map();
        const key = rid + ":" + icon;
        if (this.icons.has(key)) return this.icons.get(key);
        this.icons.set(key, "?");
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
            let verdict = "n";
            try {
                const c = document.createElement("canvas"); c.width = c.height = 32;
                const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, 32, 32);
                const d = x.getImageData(0, 0, 32, 32).data;
                let sx = 0, sy = 0, n = 0;
                for (let i = 0; i < d.length; i += 4) {
                    if (d[i + 3] < 140) continue;
                    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), df = mx - mn;
                    if (mx < 0.3 || df / mx < 0.3) continue;
                    let h = mx === r ? ((g - b) / df) % 6 : mx === g ? (b - r) / df + 2 : (r - g) / df + 4;
                    h = (h * 60 + 360) % 360;
                    sx += Math.cos(h * Math.PI / 180); sy += Math.sin(h * Math.PI / 180); n++;
                }
                if (n >= 12) { const h = (Math.atan2(sy, sx) * 180 / Math.PI + 360) % 360; if ((h >= 255 && h <= 359) || h <= 8) verdict = "f"; }
            } catch { verdict = "n"; } // картинка без разрешения на чтение — не угадываем
            this.icons.set(key, verdict);
            if (verdict === "f") { clearTimeout(this.it); this.it = setTimeout(() => { this.updateCount(); if (this.panel) this.renderList(); }, 150); }
        };
        img.onerror = () => this.icons.set(key, "n");
        img.src = "https://cdn.discordapp.com/role-icons/" + rid + "/" + icon + ".png?size=32";
        return "?";
    }

    // Подходит ли роль: слово в названии, точное короткое название («Ж», «F», «♀») или иконка-эмодзи пола
    matchRole(gid, rid) {
        const r = this.role(gid, rid); if (!r) return "";
        const name = String(r.name || "").trim();
        const low = name.toLowerCase().replace(/[\uFE0F\u200D\s]+/g, (x) => (/\s/.test(x) ? " " : x));
        const emoji = String(r.unicodeEmoji || r.unicode_emoji || "");
        const bare = low.replace(/[^\p{L}\p{N}♀]+/gu, "");
        const words = this.keywords();
        const label = () => name.replace(/[\u0000-\u001F\u200B-\u200F\u2060-\u206F\u2800\u3164\uFEFF\u{E0000}-\u{E007F}\s]/gu, "") ? name : "♀";
        if (this.roleIdSet().has(String(rid))) return label();
        if (words.some((w) => low.includes(w))) return name || emoji;
        if (EXACT.has(bare) || EXACT.has(low)) return name || emoji;
        if (FEMALE_EMOJI.some((e) => low.includes(e))) return name;
        if (FEMALE_EMOJI.some((e) => emoji.includes(e))) return (emoji + " " + name).trim();
        // Роль без названия (пустое или невидимые символы), но с картинкой-иконкой и розовым цветом — как правило, «девушка»
        const visible = name.replace(/[\u0000-\u001F\u200B-\u200F\u2060-\u206F\u2800\u3164\uFEFF\u{E0000}-\u{E007F}\s]/gu, "");
        const noLetters = !/[\p{L}\p{N}]/u.test(visible);
        if (this.s.byColor && noLetters && (r.icon || emoji) && this.isPink(r.color ?? r.colorString)) return "♀";
        // Значок-картинка без названия и без подходящего цвета роли: смотрим на цвет самого значка (♀ обычно розовый, ♂ — синий)
        if (this.s.byColor && noLetters && r.icon) { const h = this.iconVerdict(rid, r.icon); if (h === "f") return "♀"; }
        return "";
    }

    // Все, кто сейчас в голосовых каналах твоих серверов и у кого есть подходящая роль
    collect() {
        const m = this.stores();
        const me = m.UserStore?.getCurrentUser()?.id;
        const out = [];
        const missing = {};
        let all = {};
        try { all = m.VoiceStateStore.getAllVoiceStates() || {}; } catch { }
        for (const gid of Object.keys(all)) {
            if (!gid || gid === "@me") continue;
            const guild = m.GuildStore?.getGuild(gid);
            for (const [uid, vs] of Object.entries(all[gid] || {})) {
                if (!vs?.channelId || uid === me) continue;
                const mem = m.GuildMemberStore?.getMember(gid, uid);
                if (!mem) { (missing[gid] = missing[gid] || []).push(uid); continue; }
                if (!mem.roles?.length) continue;
                let role = "", roleColor = "";
                for (const rid of mem.roles) { const n = this.matchRole(gid, rid); if (n) { role = n; const rr = this.role(gid, rid); const c = rr && (rr.colorString || (rr.color ? "#" + Number(rr.color).toString(16).padStart(6, "0") : "")); roleColor = c || ""; break; } }
                if (!role) continue;
                const user = m.UserStore?.getUser(uid);
                const ch = m.ChannelStore?.getChannel(vs.channelId);
                out.push({
                    uid, gid, role, roleColor,
                    channelId: vs.channelId,
                    name: mem.nick || user?.globalName || user?.username || uid,
                    avatar: (() => { try { return user?.getAvatarURL?.(gid, 40) || user?.getAvatarURL?.(null, 40) || ""; } catch { return ""; } })(),
                    channel: ch?.name || "?",
                    guild: guild?.name || ""
                });
            }
        }
        for (const gid of Object.keys(missing)) this.requestMembers(gid, missing[gid]);
        return out.sort((a, b) => a.guild.localeCompare(b.guild) || a.channel.localeCompare(b.channel) || a.name.localeCompare(b.name));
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
        if (!this.stores().VoiceStateStore) throw new Error(this.t("не найдено хранилище голосовых каналов Discord", "Discord voice state store not found"));
        const style = document.createElement("style");
        style.id = "rolevoice-style";
        style.textContent = `.rv-btn-wrap{display:flex;align-items:center}
.rv-btn{display:grid;place-items:center;width:32px;height:32px;margin:0 2px;border:0;border-radius:8px;background:transparent;color:var(--interactive-normal,#b5bac1);cursor:pointer;position:relative}
.rv-btn:hover,.rv-btn.on{color:var(--interactive-hover,#fff);background:var(--background-modifier-hover,#ffffff10)}
.rv-btn:focus-visible{outline:2px solid #b49cff;outline-offset:1px}
.rv-btn svg{width:22px;height:22px}
.rv-btn .rv-n{position:absolute;top:1px;right:0;min-width:14px;height:14px;padding:0 3px;border-radius:7px;background:#9b7bf0;color:#fff;font:700 9.5px/14px var(--font-primary,'gg sans',sans-serif);box-sizing:border-box}
.rv-pop{position:fixed;z-index:10000;width:360px;max-height:min(480px,70vh);display:flex;flex-direction:column;background:linear-gradient(180deg,#17131f 0%,#0f0d14 100%);color:var(--text-normal,#dbdee1);border:1px solid #9b7bf033;border-radius:16px;box-shadow:0 18px 50px #000c,0 0 0 1px #00000040,0 0 40px -12px #9b7bf055;font:500 14px/1.3 var(--font-primary,'gg sans',sans-serif);overflow:hidden;animation:rvIn .16s ease-out;transform-origin:bottom right}
@keyframes rvIn{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.rv-pop{animation:none}}
.rv-pop .rv-h{display:flex;align-items:center;gap:10px;padding:14px 16px 12px;background:linear-gradient(135deg,#9b7bf026,transparent 70%);border-bottom:1px solid #ffffff0d}
.rv-pop .rv-hi{flex:none;width:34px;height:34px;border-radius:10px;display:grid;place-items:center;background:linear-gradient(135deg,#b49cff,#7a5bd6);color:#fff;box-shadow:0 4px 14px #9b7bf055}
.rv-pop .rv-hi svg{width:20px;height:20px}
.rv-pop .rv-ht{flex:1;min-width:0}.rv-pop .rv-ht b{display:block;font-size:15.5px;font-weight:700}.rv-pop .rv-ht span{display:block;color:var(--text-muted,#949ba4);font-size:12px;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rv-pop .rv-cnt{flex:none;padding:3px 9px;border-radius:999px;background:#9b7bf02e;color:#d5c8ff;font-weight:700;font-size:12px}
.rv-pop .rv-list{overflow-y:auto;padding:4px 8px 10px;scrollbar-width:none}
.rv-pop .rv-list::-webkit-scrollbar{width:0;height:0;display:none}
.rv-pop .rv-g{position:sticky;top:0;z-index:1;margin:0 -8px;padding:10px 16px 6px;background:#13101acc;backdrop-filter:blur(6px);color:#b49cff;font:700 11px var(--font-primary,'gg sans',sans-serif);text-transform:uppercase;letter-spacing:.05em;display:flex;align-items:center;gap:6px}
.rv-pop .rv-g::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,#9b7bf040,transparent)}
.rv-pop .rv-i{display:flex;align-items:center;gap:11px;padding:7px 8px;border-radius:10px;transition:background .12s}
.rv-pop .rv-i:hover{background:#ffffff0a}
.rv-pop .rv-av{position:relative;flex:none;width:36px;height:36px}
.rv-pop .rv-av img{width:36px;height:36px;border-radius:50%;display:block;background:#ffffff10;object-fit:cover}
.rv-pop .rv-av::after{content:"";position:absolute;right:-2px;bottom:-2px;width:12px;height:12px;border-radius:50%;background:#3ba55d;border:2.5px solid #14111b}
.rv-pop .rv-t{flex:1;min-width:0}.rv-pop .rv-t b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rv-pop .rv-t span{display:flex;align-items:center;gap:5px;color:var(--text-muted,#949ba4);font-size:12px;margin-top:2px;min-width:0}
.rv-pop .rv-t svg{flex:none;width:13px;height:13px;color:#949ba4}
.rv-pop .rv-ch{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.rv-pop .rv-role{flex:none;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 7px;border-radius:999px;background:#9b7bf022;color:#d5c8ff;font-size:11px;font-weight:600}
.rv-pop button.rv-go{flex:none;border:0;border-radius:999px;padding:7px 14px;background:linear-gradient(135deg,#a68bf5,#7a5bd6);color:#fff;font:700 12.5px var(--font-primary,'gg sans',sans-serif);cursor:pointer;box-shadow:0 3px 10px #9b7bf040;transition:filter .12s,transform .08s}
.rv-pop button.rv-go:hover{filter:brightness(1.12)}.rv-pop button.rv-go:active{transform:scale(.95)}
.rv-pop button.rv-go[disabled]{background:#ffffff12;box-shadow:none;color:#b5bac1;cursor:default;filter:none}
.rv-pop button:focus-visible{outline:2px solid #d5c8ff;outline-offset:2px}
.rv-pop .rv-s{position:relative;margin:10px 12px 4px}
.rv-pop .rv-s svg{position:absolute;left:10px;top:50%;width:16px;height:16px;transform:translateY(-50%);color:#949ba4;pointer-events:none}
.rv-pop .rv-s input{box-sizing:border-box;width:100%;height:34px;padding:0 10px 0 34px;border-radius:10px;border:1px solid #ffffff12;background:#0b0910;color:var(--text-normal,#dbdee1);font:500 13.5px var(--font-primary,'gg sans',sans-serif);outline:none;transition:border-color .12s,box-shadow .12s}
.rv-pop .rv-s input::placeholder{color:#7d7a8c}
.rv-pop .rv-s input:focus{border-color:#9b7bf0;box-shadow:0 0 0 3px #9b7bf033}
.rv-pop .rv-s input::-webkit-search-cancel-button{filter:invert(.7)}
.rv-pop .rv-why{color:#ff9b9b;font-size:11px;font-weight:600;margin-top:2px}
.rv-pop .rv-empty{padding:30px 20px;text-align:center;color:var(--text-muted,#949ba4)}
.rv-pop .rv-empty svg{display:block;width:34px;height:34px;margin:0 auto 10px;color:#9b7bf088}`;
        document.head.append(style);

        const m = this.stores();
        this.onVoice = () => { clearTimeout(this.vt); this.vt = setTimeout(() => { this.updateCount(); if (this.panel) this.renderList(); }, 200); };
        if (m.disp) { m.disp.subscribe("VOICE_STATE_UPDATES", this.onVoice); m.disp.subscribe("GUILD_MEMBERS_CHUNK", this.onVoice); }

        let tm = 0;
        this.observer = new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(() => this.place(), 150); });
        this.observer.observe(document.body, { childList: true, subtree: true });
        this.place();
        this.onDoc = (e) => { if (this.panel && !this.panel.contains(e.target) && !e.target.closest?.(".rv-btn")) this.close(); };
        this.onKey = (e) => { if (e.key === "Escape" && this.panel) { e.stopPropagation(); this.close(); } };
        document.addEventListener("mousedown", this.onDoc, true);
        document.addEventListener("keydown", this.onKey, true);
    }

    stop() {
        try { this.observer?.disconnect(); } catch { }
        try { if (this.onVoice) { this.stores().disp?.unsubscribe("VOICE_STATE_UPDATES", this.onVoice); this.stores().disp?.unsubscribe("GUILD_MEMBERS_CHUNK", this.onVoice); } } catch { }
        document.removeEventListener("mousedown", this.onDoc, true);
        document.removeEventListener("keydown", this.onKey, true);
        this.close();
        document.querySelectorAll(".rv-btn-wrap").forEach((x) => x.remove());
        document.getElementById("rolevoice-style")?.remove();
    }

    // Ряд кнопок справа в строке сообщения (подарок, GIF, стикеры, эмодзи) — ставим свою кнопку в самый конец
    buttonsRow() {
        const area = document.querySelector('form [class*="channelTextArea"]') || document.querySelector('[class*="channelTextArea"]');
        if (!area) { this.diag("нет channelTextArea"); return null; }
        const isBtn = (e) => e.matches('button,[role="button"]');
        const btns = [...area.querySelectorAll('button,[role="button"]')].filter((b) => !b.closest(".rv-btn-wrap") && b.offsetWidth > 0 && !b.closest('[role="textbox"]'));
        // ряд справа — общий предок последних кнопок, у которого хотя бы 3 ребёнка с кнопками
        for (let i = btns.length - 1; i >= 0; i--) {
            let el = btns[i];
            while (el.parentElement && el.parentElement !== area.parentElement) {
                const p = el.parentElement;
                if ([...p.children].filter((c) => isBtn(c) || c.querySelector('button,[role="button"]')).length >= 3 && !p.querySelector('[role="textbox"]')) return p;
                el = p;
            }
        }
        this.diag("кнопок " + btns.length + ": " + btns.slice(-5).map((b) => b.tagName + "." + String(b.className).split(" ")[0] + "<" + String(b.parentElement && b.parentElement.className).split(" ")[0] + "<" + String(b.parentElement && b.parentElement.parentElement && b.parentElement.parentElement.className).split(" ")[0]).join(" | "));
        return null;
    }

    diag(msg) {
        if (this.diagDone) return;
        this.diagDone = true;
        try { document.documentElement.setAttribute("data-cd-diag", "RoleVoice: " + String(msg).slice(0, 1500)); } catch { }
    }

    place() {
        const row = this.buttonsRow();
        if (!row) return;
        if (row.querySelector(":scope > .rv-btn-wrap")) { if (row.lastElementChild?.classList.contains("rv-btn-wrap")) return; row.append(row.querySelector(":scope > .rv-btn-wrap")); return; }
        document.querySelectorAll(".rv-btn-wrap").forEach((x) => x.remove());
        const wrap = document.createElement("div"); wrap.className = "rv-btn-wrap";
        const b = document.createElement("button"); b.type = "button"; b.className = "rv-btn";
        b.setAttribute("aria-label", this.t("Кто с ролью в войсе", "Who with the role is in voice"));
        b.title = this.t("Кто с ролью в войсе", "Who with the role is in voice");
        // знак «женский» в стиле иконок Discord
        b.innerHTML = this.icon();
        b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); this.panel ? this.close() : this.open(b); };
        wrap.append(b);
        row.append(wrap);
        this.updateCount();
    }

    icon() { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-1 13.93V18H9a1 1 0 1 0 0 2h2v1a1 1 0 1 0 2 0v-1h2a1 1 0 1 0 0-2h-2v-2.07A7 7 0 0 0 12 2m0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10"/></svg>'; }

    updateCount() {
        const b = document.querySelector(".rv-btn"); if (!b) return;
        let n = 0; try { n = this.collect().length; } catch { }
        let badge = b.querySelector(".rv-n");
        if (!n) { badge?.remove(); return; }
        if (!badge) { badge = document.createElement("span"); badge.className = "rv-n"; b.append(badge); }
        badge.textContent = n > 99 ? "99+" : String(n);
    }

    open(btn) {
        this.close();
        const p = document.createElement("div"); p.className = "rv-pop"; p.setAttribute("role", "dialog");
        p.setAttribute("aria-label", this.t("Кто с ролью в войсе", "Who with the role is in voice"));
        const h = document.createElement("div"); h.className = "rv-h";
        const hi = document.createElement("div"); hi.className = "rv-hi"; hi.innerHTML = this.icon();
        const ht = document.createElement("div"); ht.className = "rv-ht";
        const title = document.createElement("b"); title.textContent = this.t("Сейчас в войсе", "In voice now");
        const sub = document.createElement("span"); sub.textContent = this.t("Роли: ", "Roles: ") + this.keywords().slice(0, 3).join(", ") + (this.keywords().length > 3 ? "…" : "");
        ht.append(title, sub);
        const cnt = document.createElement("span"); cnt.className = "rv-cnt"; this.cntEl = cnt;
        h.append(hi, ht, cnt);
        const sw = document.createElement("div"); sw.className = "rv-s";
        const q = document.createElement("input"); q.type = "search"; q.placeholder = this.t("Поиск: имя, канал, сервер, роль", "Search: name, channel, server, role");
        q.setAttribute("aria-label", this.t("Поиск", "Search")); q.value = this.query || "";
        q.oninput = () => { this.query = q.value; this.renderList(); };
        q.onkeydown = (e) => { if (e.key === "Escape" && q.value) { e.stopPropagation(); q.value = ""; this.query = ""; this.renderList(); } };
        sw.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10 3a7 7 0 1 0 4.2 12.6l4.6 4.6a1 1 0 0 0 1.4-1.4l-4.6-4.6A7 7 0 0 0 10 3m0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10"/></svg>';
        sw.append(q);
        const list = document.createElement("div"); list.className = "rv-list";
        p.append(h, sw, list);
        document.body.append(p);
        this.panel = p; this.list = list;
        btn.classList.add("on");
        this.renderList();
        const r = btn.getBoundingClientRect();
        const left = Math.max(8, Math.min(window.innerWidth - 368, r.right - 360));
        p.style.left = left + "px";
        p.style.bottom = (window.innerHeight - r.top + 8) + "px";
        q.focus();
    }

    close() {
        this.panel?.remove(); this.panel = null; this.list = null;
        document.querySelectorAll(".rv-btn.on").forEach((x) => x.classList.remove("on"));
    }

    renderList() {
        const list = this.list; if (!list) return;
        const all = this.collect();
        const qq = String(this.query || "").trim().toLowerCase();
        const items = qq ? all.filter((x) => (x.name + " " + x.channel + " " + x.guild + " " + x.role).toLowerCase().includes(qq)) : all;
        const my = (() => { try { return this.stores().SelectedChannelStore?.getVoiceChannelId(); } catch { return null; } })();
        list.replaceChildren();
        if (this.cntEl) this.cntEl.textContent = qq ? items.length + "/" + all.length : String(all.length);
        if (!items.length) {
            const e = document.createElement("div"); e.className = "rv-empty";
            e.innerHTML = this.icon();
            e.append(qq && all.length ? this.t("По запросу никого не нашлось.", "No one matches your search.") : this.t("Сейчас никого с такой ролью нет в голосовых каналах твоих серверов.", "Nobody with such a role is in voice on your servers right now."));
            list.append(e); return;
        }
        const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 3a1 1 0 0 0-1.7-.7L6.6 6H4a2 2 0 0 0-2 2v8c0 1.1.9 2 2 2h2.6l3.7 3.7A1 1 0 0 0 12 21zM15.1 8.3a1 1 0 0 1 1.4 0 5 5 0 0 1 0 7.4 1 1 0 1 1-1.4-1.4 3 3 0 0 0 0-4.6 1 1 0 0 1 0-1.4"/></svg>';
        let lastG = null;
        for (const it of items) {
            if (it.guild !== lastG) { lastG = it.guild; const g = document.createElement("div"); g.className = "rv-g"; g.textContent = it.guild; list.append(g); }
            const row = document.createElement("div"); row.className = "rv-i";
            const av = document.createElement("div"); av.className = "rv-av";
            const img = document.createElement("img"); img.alt = ""; if (it.avatar) img.src = it.avatar; av.append(img);
            const t = document.createElement("div"); t.className = "rv-t";
            const b = document.createElement("b"); b.textContent = it.name;
            const sp = document.createElement("span"); sp.innerHTML = SPK;
            const ch = document.createElement("span"); ch.className = "rv-ch"; ch.textContent = it.channel;
            const role = document.createElement("span"); role.className = "rv-role"; role.textContent = it.role; role.title = it.role;
            if (it.roleColor) { role.style.background = it.roleColor + "33"; role.style.color = it.roleColor; }
            sp.append(ch, role);
            t.append(b, sp);
            const go = document.createElement("button"); go.type = "button"; go.className = "rv-go";
            const here = it.channelId === my;
            const cj = here ? { ok: true } : this.canJoin(it.channelId);
            go.textContent = here ? this.t("Ты здесь", "You're here") : this.t("Зайти", "Join");
            go.disabled = here || !cj.ok;
            if (!cj.ok) { go.title = cj.reason; go.setAttribute("aria-label", this.t("Зайти — ", "Join — ") + cj.reason); const why = document.createElement("div"); why.className = "rv-why"; why.textContent = "🔒 " + cj.reason; t.append(why); }
            go.onclick = () => { this.doJoin(it.channelId); setTimeout(() => this.renderList(), 700); };
            row.append(av, t, go);
            list.append(row);
        }
    }

    getSettingsPanel() {
        const s = this.s;
        return this.api.UI.buildSettingsPanel({
            settings: [
                { type: "text", id: "keywords", name: this.t("Слова в названии роли", "Words in the role name"), note: this.t("Через запятую. Роль подходит, если её название содержит любое из слов.", "Comma-separated. A role matches if its name contains any of them."), value: s.keywords },
                { type: "switch", id: "byColor", name: this.t("Роли-картинки по цвету", "Icon-only roles by color"), note: this.t("Роль без названия, но с иконкой и розовым цветом считается женской (так часто делают на больших серверах)", "A role with no name but with an icon and a pink color counts (common on big servers)"), value: s.byColor },
                { type: "text", id: "roleIds", name: this.t("ID ролей вручную", "Role IDs manually"), note: this.t("Через запятую. В Discord: настройки сервера → Роли → правый клик по роли → «Копировать ID роли» (нужен режим разработчика)", "Comma-separated. Server settings → Roles → right-click a role → Copy Role ID (developer mode)"), value: s.roleIds }
            ],
            onChange: (_c, id, v) => { s[id] = v; this.api.Data.save("settings", s); this.updateCount(); if (this.panel) this.renderList(); }
        });
    }
};
