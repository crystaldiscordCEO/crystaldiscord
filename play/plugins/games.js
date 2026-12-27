Crystal.plugin({
  id: "games",
  name: "Игры",
  icon: "🎮",
  description: "«Угадай песню»: десять отрывков, четыре ответа, очки за скорость. «Битва песен»: сталкивай любимые песни по две, пока не останется одна",
  tags: ["Веселье"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const { games, icons, state, lang } = Crystal;
    const { norm, lead } = Crystal.artists;
    const ARTISTS = 8;
    const PAUSE = 1700;
    const LEAST = 4;
    const catalog = () => Crystal.services?.catalog;
    const taste = () => Crystal.services?.taste;
    const shown = () => state.view === "page" && state.param === "games";
    const show = () => { if (shown()) api.ui.render(); };
    const cover = t => `<span class="cover" style="background:${esc(t.cover.css)}"></span>`;

    let play = null;
    let turn = 0;
    let timer = 0;
    let notice = "";

    const leave = () => {
      turn++;
      clearTimeout(timer);
      games.snippet.stop();
      play = null;
    };
    const quit = () => { leave(); notice = ""; show(); };

    const mine = () => {
      const heard = Object.entries(taste()?.profile()?.artists || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([name]) => name);
      const names = [...heard, ...state.tracks.map(t => lead(t.artist))];
      return [...new Map(names.filter(Boolean).map(name => [norm(name), name])).values()].slice(0, 30);
    };
    const some = (list, n) => list.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).slice(0, n).map(([, x]) => x);

    const best = () => api.storage.get("best", 0);
    const startQuiz = async genre => {
      leave();
      games.snippet.prime();
      const now = turn;
      notice = "";
      const names = genre ? taste()?.byId[genre]?.artists || [] : mine();
      play = { kind: "quiz", genre, status: "loading" };
      show();
      const lists = catalog() ? await Promise.all(some(names, ARTISTS).map(name => catalog().top(name, 15).catch(() => []))) : [];
      if (now !== turn) return;
      const rounds = games.quiz(lists.flat().map(api.lib.makeTrack));
      if (rounds.length < LEAST) {
        play = null;
        notice = !catalog() ? "Для игры нужен плагин «Deezer: каталог»" : names.length < 3 ? "Послушай еще немного разной музыки или выбери жанр" : "Каталог сейчас не отвечает, попробуй чуть позже";
        show();
        return;
      }
      play = { kind: "quiz", genre, status: "play", rounds, at: 0, score: 0, row: 0, right: 0, picked: null, began: 0, gained: 0 };
      ask();
    };

    const ask = async () => {
      const now = ++turn;
      Object.assign(play, { picked: null, began: 0, gained: 0, blocked: false });
      show();
      try {
        const ok = await games.snippet.play(play.rounds[play.at].answer.src);
        if (!ok || now !== turn) return;
      } catch (e) {
        if (now !== turn) return;
        if (e.name === "NotAllowedError") { play.blocked = true; show(); return; }
        console.warn("quiz", e.message);
        play.rounds.splice(play.at, 1);
        if (play.rounds.length > play.at) { ask(); return; }
        finish();
        return;
      }
      play.began = performance.now();
      show();
      timer = setTimeout(() => answer(-1), games.CLIP * 1000);
    };

    const answer = i => {
      if (play?.status !== "play" || play.picked !== null || !play.began) return;
      clearTimeout(timer);
      const { answer: right, choices } = play.rounds[play.at];
      const good = choices[i] === right;
      play.picked = i;
      play.gained = good ? games.points((performance.now() - play.began) / 1000, play.row) : 0;
      play.score += play.gained;
      play.row = good ? play.row + 1 : 0;
      if (good) play.right++;
      show();
      const now = turn;
      timer = setTimeout(() => {
        if (now !== turn) return;
        if (++play.at < play.rounds.length) ask(); else finish();
      }, PAUSE);
    };

    const finish = () => {
      turn++;
      games.snippet.stop();
      if (!play.rounds.length) { play = null; notice = "Отрывки не загрузились, проверь интернет"; show(); return; }
      play.record = play.score > best();
      if (play.record) api.storage.set("best", play.score);
      play.status = "done";
      show();
    };

    const quizView = () => {
      if (play.status === "loading") return '<div class="game-wait"><i class="pl-spin"></i><span>Подбираю песни</span></div>';
      if (play.status === "done") return `<div class="game-end"><small>${play.record ? "Новый рекорд" : "Готово"}</small><b>${play.score.toLocaleString(lang.locale)}</b><p>Угадано ${play.right} из ${play.rounds.length}</p>
        <div class="game-tools"><button class="btn" data-again>Еще раз</button><button class="btn ghost" data-quit>К играм</button></div></div>
        <h3>Песни из игры</h3>${Crystal.ui.trackTable(play.rounds.map(r => r.answer), "games")}`;
      const { answer: right, choices } = play.rounds[play.at];
      const open = play.picked !== null;
      const mark = (t, i) => (!open ? "" : t === right ? "good" : i === play.picked ? "bad" : "off");
      return `<div class="quiz"><div class="quiz-top"><span>Песня ${play.at + 1} из ${play.rounds.length}</span><b>${play.score.toLocaleString(lang.locale)}</b><button class="chip" data-quit>Закончить</button></div>
        <div class="quiz-stage ${open ? "open" : play.began ? "live" : ""}">${open ? cover(right) : '<div class="quiz-bars"><i></i><i></i><i></i><i></i><i></i></div>'}<p>${open ? (play.gained ? `<span>Верно! +${play.gained}</span>${play.row > 1 ? `<span>Подряд: ${play.row}</span>` : ""}` : play.picked < 0 ? "<span>Время вышло</span>" : "<span>Мимо</span>") : play.blocked ? '<button class="btn" data-sound>Включить отрывок</button>' : "<span>Что это за песня?</span>"}</p></div>
        <div class="quiz-time ${play.began && !open ? "run" : ""}" style="--clip:${games.CLIP}s;--gone:${play.began ? (play.began - performance.now()) / 1000 : 0}s"><i></i></div>
        <div class="quiz-choices">${choices.map((t, i) => `<button class="${mark(t, i)}" data-answer="${i}" ${open ? "disabled" : ""}><kbd>${i + 1}</kbd><span><b translate="no">${esc(t.title)}</b><small translate="no">${esc(t.artist)}</small></span></button>`).join("")}</div></div>`;
    };

    const distinct = list => [...new Map(list.map(t => [`${norm(t.title)}|${norm(lead(t.artist))}`, t])).values()];
    const pools = () => {
      const lists = api.lib.playlists().map(p => ({ id: p.id, name: p.name, mine: p.mine, tracks: distinct(api.lib.tracksFor(p.id)) }));
      return lists.filter(p => p.tracks.length >= LEAST);
    };
    const startCup = id => {
      const pool = pools().find(p => p.id === id);
      if (!pool) return;
      leave();
      notice = "";
      play = { kind: "cup", pool: id, name: pool.name, cup: games.cup(some(pool.tracks, pool.tracks.length)), hearing: null };
      show();
    };
    const choose = i => {
      if (play?.kind !== "cup" || play.cup.done()) return;
      games.snippet.stop();
      play.hearing = null;
      play.cup.pick(i);
      show();
    };
    const listen = async i => {
      games.snippet.prime();
      const mineTurn = ++turn;
      const same = play.hearing === i;
      games.snippet.stop();
      play.hearing = same ? null : i;
      show();
      if (same) return;
      const t = play.cup.pair()[i];
      const src = await games.sample(t).catch(() => "");
      if (mineTurn !== turn || !play) return;
      const silent = () => { if (mineTurn === turn && play) { play.hearing = null; show(); } };
      if (!src) { api.ui.toast("Для этой песни отрывка нет"); silent(); return; }
      try { await games.snippet.play(src, silent); } catch { api.ui.toast("Отрывок не загрузился"); silent(); }
    };

    const STAGE = { 16: "1/8 финала", 8: "Четвертьфинал", 4: "Полуфинал", 2: "Финал" };
    const cupView = () => {
      const { cup } = play;
      if (cup.done()) {
        const ranks = cup.ranks();
        return `<div class="game-end champion"><small>Победитель</small>${cover(ranks[0])}<h2 translate="no">${esc(ranks[0].title)}</h2><p translate="no">${esc(ranks[0].artist)}</p>
          <div class="game-tools"><button class="btn" data-cup-play>${icons.play}Слушать</button><button class="btn ghost" data-cup-keep>Сохранить плейлистом</button><button class="btn ghost" data-again>Еще раз</button><button class="btn ghost" data-quit>К играм</button></div></div>
          <h3>Все места</h3>${Crystal.ui.trackTable(ranks, "games")}`;
      }
      const { match, of } = cup.at();
      const side = (t, i) => `<div class="duel-side"><button data-pick="${i}">${cover(t)}<b translate="no">${esc(t.title)}</b><small translate="no">${esc(t.artist)}</small></button><button class="chip ${play.hearing === i ? "active" : ""}" data-hear="${i}">${play.hearing === i ? "Остановить" : "Послушать"}</button></div>`;
      const [a, b] = cup.pair();
      return `<div class="duel-top"><span><span>${STAGE[of * 2]}</span>${of > 1 ? `<span>пара ${match} из ${of}</span>` : ""}</span><button class="chip" data-quit>Закончить</button></div>
        <div class="duel">${side(a, 0)}<em>VS</em>${side(b, 1)}</div><p class="hint duel-hint">Нажми на песню, которая нравится больше</p>`;
    };

    const menu = () => {
      const lists = pools();
      const genres = taste()?.genres || [];
      return `<h1>Игры</h1><div class="sub">Проверь, как хорошо ты знаешь свою музыку</div>${notice ? `<div class="empty">${esc(notice)}</div>` : ""}
        <div class="game-cards"><section class="game-card"><h2>Угадай песню</h2><p>Десять отрывков, четыре ответа. Чем быстрее ответишь, тем больше очков</p>${best() ? `<p>Твой рекорд: ${best().toLocaleString(lang.locale)}</p>` : ""}
          <button class="btn" data-quiz="">${icons.play}По моей музыке</button><div class="chips">${genres.map(g => `<button class="chip" data-quiz="${esc(g.id)}">${esc(g.name)}</button>`).join("")}</div></section>
        <section class="game-card"><h2>Битва песен</h2><p>Две песни, выбираешь одну. В конце остается самая любимая</p>
          ${lists.length ? `<div class="chips">${lists.map(p => `<button class="chip" data-cup="${esc(p.id)}"${p.mine ? ' translate="no"' : ""}>${esc(p.name)}</button>`).join("")}</div>` : `<p class="hint">Лайкни хотя бы 4 песни, и битва начнется</p>`}</section></div>`;
    };

    const again = () => (play.kind === "quiz" ? startQuiz(play.genre) : startCup(play.pool));
    const render = view => {
      const box = document.createElement("div");
      box.className = "games-page";
      box.innerHTML = !play ? menu() : play.kind === "quiz" ? quizView() : cupView();
      view.appendChild(box);
      box.onclick = e => {
        const hit = name => e.target.closest(`[data-${name}]`);
        if (hit("quiz")) startQuiz(hit("quiz").dataset.quiz);
        else if (hit("cup")) startCup(hit("cup").dataset.cup);
        else if (hit("answer")) answer(+hit("answer").dataset.answer);
        else if (hit("sound")) ask();
        else if (hit("hear")) listen(+hit("hear").dataset.hear);
        else if (hit("pick")) choose(+hit("pick").dataset.pick);
        else if (hit("again")) again();
        else if (hit("quit")) quit();
        else if (hit("cup-play")) api.player.playList(play.cup.ranks());
        else if (hit("cup-keep")) Crystal.myPlaylists.keep(lang.say("Битва песен"), "", play.cup.ranks());
      };
    };

    const onKey = e => {
      if (!shown() || !play || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (play.kind === "quiz" && play.status === "play" && /^(Digit|Numpad)[1-4]$/.test(e.code)) answer(+e.code.slice(-1) - 1);
      else if (play.kind === "cup" && !play.cup.done() && !e.shiftKey && /^Arrow(Left|Right)$/.test(e.code)) choose(e.code === "ArrowRight" ? 1 : 0);
      else if (!(play.kind === "quiz" && play.status === "play" && e.code === "Space")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    api.on("render", () => { if (play && !shown()) leave(); });
    api.onDispose(() => { document.removeEventListener("keydown", onKey, true); leave(); });

    api.ui.addPage({
      id: "games",
      title: "Игры",
      icon: '<svg viewBox="0 0 24 24"><path d="M7 6h10a5 5 0 0 1 5 5v3a4 4 0 0 1-7.5 2h-5A4 4 0 0 1 2 14v-3a5 5 0 0 1 5-5zm0 3v2H5v2h2v2h2v-2h2v-2H9V9zm9.5 1a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zM18 13a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z"/></svg>',
      render
    });
    api.ui.addCommand({ title: "Угадай песню", run: () => { api.ui.navigate("page", "games"); startQuiz(""); } });
    api.ui.addCommand({ title: "Битва песен", run: () => { leave(); api.ui.navigate("page", "games"); } });
  }
});
