Crystal.plugin({
  id: "smart-mix",
  name: "Умный микс",
  icon: "✨",
  description: "Сам добавляет в очередь похожие песни: по одной после каждых трех твоих, а после поиска сразу за выбранной. Смотрит на то, что играет, на лайки и на твой вкус. Включается вторым нажатием на кнопку перемешивания или в очереди",
  inspired: "Smart Shuffle в Spotify",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    const { weave, rank, seedsOf, nameOf } = Crystal.mixing;
    const { esc, $ } = api.ui;
    const { norm, lead } = Crystal.artists;
    const picks = Crystal.picks;
    const CALM = 1200;
    const REST = 60000;
    const MINUTE = 60000;
    const BUDGET = 24;
    const KEPT = 80;
    const EASE = "cubic-bezier(.32,.72,0,1)";
    const BAN = '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 0 1 5.6 11.2L7.8 6.4A7 7 0 0 1 12 5zM6.4 7.8l9.8 9.8A7 7 0 0 1 6.4 7.8z"/></svg>';
    const mixed = new Map(api.storage.get("mixed", []));
    const answers = new Map();
    const newest = new Set();
    let on = api.storage.get("on", false);
    let list = 0;
    let begin = 0;
    let eager = null;
    let job = null;
    let timer = 0;
    let resting = 0;
    let spent = [];

    const afford = () => {
      const now = Date.now();
      spent = spent.filter(at => now - at < MINUTE);
      if (spent.length >= BUDGET) throw new Error("слишком много вопросов за минуту");
      spent.push(now);
    };

    const cloud = () => Crystal.services?.soundcloud;
    const twin = t => {
      afford();
      return cloud().twin({ ...t, duration: t.preview && t.full || t.duration });
    };
    const songsLike = async t => {
      if (!cloud()) return [];
      const ref = t.engine === "soundcloud" ? t.ref : (await twin(t))?.ref;
      if (!ref) return [];
      afford();
      return cloud().like(ref);
    };
    const songsFrom = async (source, t) => (t.source === source ? await Crystal.registry.search.get(source).more(t) || [] : []);

    const ask = (seed, only) => {
      const key = `${only || ""}|${seed.artist ? "@" + norm(seed.artist) : nameOf(seed.track).key}`;
      if (!answers.has(key)) {
        if (answers.size >= KEPT) answers.delete(answers.keys().next().value);
        const answer = Promise.resolve().then(() => {
          if (only) return seed.track ? songsFrom(only, seed.track) : [];
          return seed.artist ? Crystal.services?.similar?.radio(seed.artist) || [] : songsLike(seed.track);
        });
        answers.set(key, answer);
        answer.catch(() => answers.delete(key));
      }
      return answers.get(key);
    };

    const gather = async () => {
      const { ids, index, source, mix } = api.player.queue();
      const only = source !== "soundcloud" && Crystal.registry.search.get(source)?.pure ? source : null;
      const now = api.player.current();
      const track = id => api.lib.byId(id);
      const own = id => !mixed.has(id);
      const anchor = track(ids.slice(0, index + 1).findLast(own)) || now;
      const taste = Crystal.services?.taste;
      const profile = taste?.profile() || {};
      const best = (what, n) => (taste ? taste.top(profile[what], n) : []);
      const names = best("artists", 10).map(([name]) => name);
      const idols = names.length > 1 ? names : [...names, ...best("genres", 2).flatMap(([id]) => taste.byId[id]?.artists || [])];
      const seeds = seedsOf({
        now,
        anchor,
        own: mix === "after" ? [] : ids.slice(Math.max(0, index - 20), index + 21).filter(own).map(track).filter(Boolean),
        liked: api.state.tracks.filter(api.player.isLiked),
        artists: idols
      });
      const lists = (await Promise.all(seeds.map(seed => ask(seed, only).then(tracks => ({ weight: seed.weight, why: seed.why, tracks }), () => null)))).filter(Boolean);
      if (!lists.length) throw new Error("поиск похожих не отвечает");
      const hearts = new Map();
      Object.entries(profile.artists || {}).forEach(([name, n]) => { const who = norm(lead(name)); hearts.set(who, (hearts.get(who) || 0) + n); });
      const heart = t => hearts.get(nameOf(t).who) || 0;
      const top = best("genres", 1)[0]?.[1] || 1;
      const mine = [...ids.map(track).filter(Boolean), ...api.state.tracks].map(nameOf);
      const known = new Set([...mine, ...[...Crystal.store.get("plugin.history.list", []), ...picks.past()].map(nameOf)].map(name => name.key));
      const titles = new Set(mine.map(name => name.plain));
      return rank(lists, {
        altered: nameOf(anchor).altered,
        skip: (t, key) => known.has(key) || titles.has(nameOf(t).plain) || picks.banned(t) || heart(t) <= -4,
        love: t => Math.tanh(heart(t) / 12) * 0.6 + (profile.genres?.[taste?.genreOf(t)] || 0) / top * 0.4
      });
    };

    const full = async raw => {
      const t = api.lib.makeTrack({ ...raw });
      if (t.engine && !t.preview && !t.needsMatch) return t;
      if (cloud()) {
        const via = await twin(t);
        return via && api.lib.makeTrack({ ...t, ...via, preview: false, needsMatch: false, duration: t.full || t.duration, home: t.link, upgradedFrom: t.source });
      }
      await api.lib.matchTrack(t, true);
      return t.preview || t.needsMatch ? null : t;
    };

    const look = (fresh = []) => {
      const { ids, index, mix } = api.player.queue();
      if (!on || mix === "off" || !ids.length) return null;
      const ahead = ids.slice(index + 1);
      let since = 0;
      for (let i = index; i >= Math.min(begin, index) && !mixed.has(ids[i]); i--) since++;
      return { ahead, ...weave(ahead, { mixed, fresh, since: ids[index] === eager ? Infinity : since, lead: mix === "after", endless: api.state.repeat !== 1 }) };
    };

    const settle = () => {
      const plan = look();
      if (plan && plan.ids.join() !== plan.ahead.join()) api.player.arrange(plan.ids);
      return plan;
    };

    const place = fresh => {
      fresh.forEach(({ t, why }) => { mixed.delete(t.id); mixed.set(t.id, why); newest.add(t.id); });
      api.storage.set("mixed", [...mixed].slice(-KEPT));
      api.player.arrange(look(fresh.map(x => x.t.id)).ids, fresh.map(x => x.t));
    };

    const fill = async mine => {
      const found = await gather();
      const fits = () => on && mine === list && look();
      const fresh = [];
      while (fits() && fresh.length < look().missing && found.length) {
        const part = found.splice(0, look().missing - fresh.length);
        const ready = await Promise.all(part.map(x => full(x.track).then(t => t && { t, why: x.why }, () => null)));
        fresh.push(...ready.filter(Boolean));
      }
      if (!fits()) return;
      if (!fresh.length) throw new Error("новых похожих песен не нашлось");
      place(fresh);
    };

    const tend = () => {
      if (job) return job;
      const plan = settle();
      if (!plan?.missing || Date.now() < resting) return null;
      const mine = list;
      const run = fill(mine).catch(e => {
        console.warn("[smart-mix]", e.message);
        if (mine === list) resting = Date.now() + REST;
      }).finally(() => {
        if (job !== run) return;
        job = null;
        paint();
      });
      job = run;
      paint();
      return run;
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(tend, CALM); };

    const btn = $("#shuffleBtn");
    btn.insertAdjacentHTML("beforeend", Crystal.icons.smart);
    const spark = btn.lastElementChild;
    spark.classList.add("mix-ico");
    const star = api.ui.element(`<span class="np-mix" hidden>${Crystal.icons.smart}</span>`);
    $("#npArtist").before(star);
    const row = api.ui.element(`<label class="mix-row"><span class="mix-star">${Crystal.icons.smart}</span><span class="mix-text"><b>Умный микс</b><small></small></span><span class="switch"><input type="checkbox"><i></i></span></label>`);
    row.remove();
    const box = row.querySelector("input");
    const note = row.querySelector("small");

    const says = () => {
      const { ids, mix } = api.player.queue();
      if (!on) return "Добавит в очередь песни под твой вкус";
      if (!ids.length) return "Включи песню, и я подберу похожие";
      if (mix === "off") return "Сейчас отдыхает: эту музыку уже подбирают без него";
      if (job) return "Подбираю похожие песни";
      if (Date.now() < resting) return "Похожего пока не нашел, скоро попробую еще раз";
      return mix === "after" ? "Дальше играет похожее на твой вкус" : "Одна новая песня после каждых трех твоих";
    };
    const paint = () => {
      btn.classList.toggle("mix", on);
      btn.classList.toggle("on", on || api.state.shuffle);
      btn.title = on ? "Умный микс включен. Нажми, чтобы выключить" : api.state.shuffle ? "Перемешивание включено. Нажми еще раз, и включится умный микс" : "Перемешать";
      row.classList.toggle("on", on);
      row.classList.toggle("busy", !!job);
      box.checked = on;
      note.textContent = says();
    };

    const itemOf = id => $(`#panelBody [data-qi="${api.player.queue().ids.indexOf(id)}"]`);
    const calm = () => api.state.eco || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const leave = async ids => {
      const items = calm() ? [] : ids.map(itemOf).filter(Boolean);
      items.forEach(x => x.animate([{ height: `${x.offsetHeight}px`, opacity: 1 }, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, transform: "translateX(24px)" }], { duration: 260, easing: EASE, fill: "forwards" }));
      if (items.length) await new Promise(done => setTimeout(done, 250));
    };
    const coming = () => { const { ids, index } = api.player.queue(); return ids.slice(index + 1).filter(id => mixed.has(id)); };
    const drop = async () => {
      await leave(coming());
      if (!on) api.player.dequeue(coming());
    };

    const set = value => {
      if (value === on) return;
      on = value;
      api.storage.set("on", on);
      eager = on ? api.player.current()?.id : null;
      if (on) tend();
      else drop();
      paint();
    };
    const hello = () => {
      const { ids, mix } = api.player.queue();
      if (!ids.length) return "Умный микс включен. Включи песню, и я подберу похожие";
      if (mix === "off") return "Умный микс включен. Сейчас он отдыхает: эту музыку уже подбирают без него";
      return mix === "after" ? "Умный микс включен: дальше играет похожее на твой вкус" : "Умный микс включен: после каждых трех твоих песен будет одна похожая";
    };
    const turn = () => {
      if (on) {
        set(false);
        api.player.setShuffle(false);
        api.ui.toast("Умный микс и перемешивание выключены");
      } else if (api.state.shuffle) {
        set(true);
        api.ui.toast(hello());
      } else {
        api.player.setShuffle(true);
        api.ui.toast("Перемешивание включено. Нажми еще раз, и включится умный микс");
      }
    };
    box.addEventListener("change", () => {
      set(box.checked);
      api.ui.toast(on ? hello() : "Умный микс выключен");
    });

    const refuse = async t => {
      picks.ban(t);
      api.ui.toast("Понял, такое больше не предложу");
      if (api.player.current() === t) { api.player.next(); return; }
      await leave([t.id]);
      api.player.dequeue([t.id]);
      tend();
    };

    const heart = (b, t) => {
      const liked = api.player.isLiked(t);
      b.classList.toggle("on", liked);
      b.innerHTML = liked ? Crystal.icons.heart : Crystal.icons.heartLine;
    };
    const mark = (item, t) => {
      item.classList.add("mix");
      item.querySelector("small").insertAdjacentHTML("afterend", `<small class="mix-why">${Crystal.icons.smart}<span>похоже на ${esc(mixed.get(t.id))}</span></small>`);
      item.insertAdjacentHTML("beforeend", `<span class="mix-acts"><button class="icon" data-mix-like="${esc(t.id)}" title="Нравится"></button><button class="icon" data-mix-ban title="Не то, больше не предлагать">${BAN}</button></span>`);
      const [like, ban] = item.querySelectorAll(".mix-acts button");
      heart(like, t);
      like.addEventListener("click", e => { e.stopPropagation(); api.player.toggleLike(t); });
      ban.addEventListener("click", e => { e.stopPropagation(); refuse(t); });
    };

    api.on("queue", el => {
      const { ids, index } = api.player.queue();
      let turnIn = 0;
      for (let i = index; i < ids.length; i++) {
        const t = mixed.has(ids[i]) && api.lib.byId(ids[i]);
        const item = t && el.querySelector(`[data-qi="${i}"]`);
        if (!item || item.classList.contains("mix")) continue;
        mark(item, t);
        if (!newest.has(t.id) || calm()) continue;
        item.animate([{ opacity: 0, transform: "translateX(28px)" }, { opacity: 1, transform: "none" }], { duration: 420, delay: 45 * turnIn++, easing: EASE, fill: "backwards" });
      }
      newest.clear();
      paint();
      if (el.firstElementChild !== row) el.prepend(row);
    });
    api.on("like", ({ track }) => {
      const b = $(`[data-mix-like="${CSS.escape(track.id)}"]`);
      if (b) heart(b, track);
    });
    api.on("nowplaying", t => {
      const why = t && mixed.get(t.id);
      star.hidden = !why;
      star.title = why ? `Умный микс: похоже на ${why}` : "";
    });
    api.on("list", () => {
      const { ids, index } = api.player.queue();
      ids.forEach(id => mixed.delete(id));
      begin = index;
      eager = null;
      job = null;
      list++;
    });
    api.on("shuffled", () => {
      paint();
      Promise.resolve().then(settle);
      soon();
    });
    api.on("trackchange", t => {
      if (mixed.has(t.id)) picks.hear(t);
      soon();
    });

    api.ui.addCommand({ title: "Умный микс: включить или выключить", run: () => { set(!on); api.ui.toast(on ? hello() : "Умный микс выключен"); } });
    Crystal.services = Crystal.services || {};
    Crystal.services.mix = { isOn: () => on, set, turn };
    const unfeed = api.player.setFeeder(() => {
      const { ids, index, mix } = api.player.queue();
      if (!on || mix === "off" || Date.now() < resting) return undefined;
      return index < ids.length - 1 ? null : tend();
    });
    api.onDispose(() => {
      clearTimeout(timer);
      unfeed();
      delete Crystal.services.mix;
      const gone = coming();
      on = false;
      api.player.dequeue(gone);
      spark.remove();
      row.remove();
      btn.classList.remove("mix");
      btn.classList.toggle("on", api.state.shuffle);
      btn.title = "Перемешать";
      if (api.state.tab === "queue") Crystal.ui.renderPanel();
    });
    paint();
    if (api.state.tab === "queue") Crystal.ui.renderPanel();
  }
});
