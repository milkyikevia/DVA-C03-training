// DVA 修行場のアプリ本体。
// 問題は questions/*.json から読み込み、記録は localStorage にだけ保存する（サーバーとは通信しない）。
// 全体を即時関数で包み、グローバル変数を作らないようにしている。
(() => {
  "use strict";

  // ---------- 設定値 ----------
  const STORAGE_KEY = "dva-shugyo-v1"; // localStorage のキー。形式を変えるときは番号を上げる
  const KEYS = "123456";               // 選択肢を選ぶキーボードのキー（上から順）
  const UNLOCK = 10;                   // ボス出現に必要な、その分野で正解した問題の数（同じ問題は 1 回だけ数える）
  const PLAYER_HP = 100;               // ボス戦でのプレイヤーの HP
  // 修行の結果画面のランク。正答率（%）が min 以上の最初のものを使うので、大きい順に並べる
  // 名前は道場の段位にちなんだもの
  const RANKS = [
    { min: 100, name: "免許皆伝" },
    { min: 80, name: "師範代" },
    { min: 60, name: "一人前" },
    { min: 40, name: "見習い" },
    { min: 0, name: "修行中" },
  ];

  // オリジナルのボス。AWS 開発のアンチパターンを擬人化したもの。
  //   domain: 出題する分野（null は全分野の最終ボス）
  //   hp:     ボスの HP / atk: 不正解・時間切れでプレイヤーが受けるダメージ / time: 1 問の制限時間（秒）
  //   intro・taunts・defeat・win: 登場時・攻撃時・撃破時・勝利時のセリフ
  // 最終ボスは配列の最後に置く（FINAL_BOSS で取り出す）
  const BOSSES = [
    {
      id: "boss-development", domain: "development", icon: "🐉",
      name: "密結合竜 モノリス", hp: 150, atk: 25, time: 60,
      intro: "すべてを一つに束ねれば楽だろう？",
      taunts: ["変更の影響範囲は無限大だ！", "デプロイは年に一度で十分よ！", "キュー？ そんなものは要らぬ！"],
      defeat: "ば、ばかな…疎結合だと…！",
      win: "結合の重みに押しつぶされるがいい！",
    },
    {
      id: "boss-security", domain: "security", icon: "🕷️",
      name: "権限喰らい ワイルドカード", hp: 150, atk: 25, time: 60,
      intro: "Action も Resource も \"*\"…最高の自由だろう？",
      taunts: ["アクセスキーはコードに書いておけ！", "最小権限など面倒なだけよ！", "暗号化？ 平文のほうが速いぞ！"],
      defeat: "権限が…絞られていく…",
      win: "すべての権限はこのワイルドカードのものだ！",
    },
    {
      id: "boss-deployment", domain: "deployment", icon: "👹",
      name: "深夜デプロイの鬼", hp: 150, atk: 25, time: 60,
      intro: "金曜の夜こそ、本番デプロイ日和だ！",
      taunts: ["ロールバック手順？ そんなものはない！", "テストは本番でやればよい！", "タグは latest だけで十分だ！"],
      defeat: "段階的なデプロイ…見事だ…",
      win: "今夜も眠らせはせんぞ！",
    },
    {
      id: "boss-troubleshooting", domain: "troubleshooting", icon: "🌪️",
      name: "スロットル大帝", hp: 150, atk: 25, time: 60,
      intro: "429 の嵐を受けてみよ！",
      taunts: ["再試行は即座に、無限にだ！", "ログ？ メトリクス？ 勘で十分だ！", "キャッシュなど飾りにすぎぬ！"],
      defeat: "バックオフに…ジッターだと…",
      win: "スロットリングの渦に沈め！",
    },
    {
      id: "boss-final", domain: null, icon: "💀",
      name: "技術的負債王", hp: 240, atk: 34, time: 45,
      intro: "積み上げた負債の重み、思い知るがいい…！",
      taunts: ["その TODO、いつ片付けるつもりだ？", "ドキュメントなど誰も読まぬ！", "とりあえず動いている。それで十分だろう？"],
      defeat: "負債が…返済されていく…！",
      win: "負債は利子を付けて返してもらうぞ！",
    },
  ];

  const FINAL_BOSS = BOSSES[BOSSES.length - 1];
  const DOMAIN_BOSSES = BOSSES.filter((b) => b.domain);

  const $ = (id) => document.getElementById(id);

  // ---------- 保存（使えない環境でも動くように） ----------
  // 保存する内容:
  //   best:          最高戦闘力
  //   weak:          苦手な問題（問題 ID → 間違えた回数）。正解すると消える
  //   solved:        修行で一度でも正解した問題（問題 ID → 1）。ボスの出現条件に使う
  //   defeated:      撃破したボス（ボス ID → 1）
  // プライベートブラウズなどで localStorage が使えなくても、記録が残らないだけでアプリは動く。
  const store = {
    load() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const d = raw ? JSON.parse(raw) : {};
        // 壊れた値や想定外の型が入っていても動くよう、数値のマップだけを取り込む
        const counts = (v) => {
          const out = Object.create(null);
          if (v && typeof v === "object" && !Array.isArray(v)) {
            for (const [k, n] of Object.entries(v)) {
              if (n === true) out[k] = 1;
              else if (Number.isFinite(n) && n > 0) out[k] = n;
            }
          }
          return out;
        };
        return {
          best: Number.isFinite(d.best) && d.best > 0 ? d.best : 0,
          weak: counts(d.weak),
          solved: counts(d.solved),
          defeated: counts(d.defeated),
        };
      } catch {
        return { best: 0, weak: {}, solved: {}, defeated: {} };
      }
    },
    save(data) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch { /* 無視 */ }
    },
  };

  // ---------- 状態 ----------
  let bank = [];             // 読み込んだ全問題
  let byId = new Map();      // 問題 ID → 問題（記録の ID から分野を引くため）
  let domains = [];          // 分野の一覧（index.json の domains）
  let saved = store.load();  // 保存している記録
  // 今のプレイの状態。修行とボス戦で共通に使う
  //   queue / i:      出題する問題の列と、今の位置
  //   order:          画面の並び順 → 元の選択肢の index（出題のたびにシャッフル）
  //   selected:       選んでいる選択肢（元の index）
  //   results:        解いた問題と正誤の記録（結果画面で使う）
  //   unlockedBefore: 修行を始める前に出現していたボス（新しく出現したボスを知らせるため）
  //   intro:          ボスの登場演出の表示中か（表示中は制限時間を止める）
  //   over:           ボス戦の決着（"win" / "lose" / null）
  const s = {
    mode: "training", queue: [], i: 0, order: [], selected: new Set(),
    answered: false, power: 0, streak: 0, results: [], unlockedBefore: [], intro: false,
    boss: null, bossHp: 0, playerHp: 0, over: null, turn: 0, timerId: null,
  };

  // ---------- ユーティリティ ----------
  // フィッシャー–イェーツのシャッフル。元の配列は変えずに、並べ替えたコピーを返す
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  // DOM 要素を作る。文字は textContent で入れるので、問題文に HTML が含まれていても解釈されない
  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    for (const c of [].concat(children)) node.append(c);
    return node;
  }

  // CSS アニメーションを最初から再生し直す。
  // クラスを外したあとにレイアウトを読み出して（offsetWidth）、ブラウザに一度反映させてから付け直す
  function replay(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }

  // 指定した画面だけを表示し、ほかの画面は隠す
  function show(screen) {
    for (const id of ["screen-start", "screen-quiz", "screen-result", "screen-battle-end"]) {
      $(id).hidden = id !== screen;
    }
    window.scrollTo({ top: 0 });
  }

  function domainName(id) {
    return (domains.find((d) => d.id === id) || { name: id }).name;
  }

  // 戦闘力の表示を、今の値から target まで 0.6 秒かけて増やす（最後にゆっくりになる ease-out）
  function animatePower(target) {
    const node = $("power");
    const from = Number(node.dataset.value || 0);
    node.dataset.value = target;
    if (target > from) replay(node, "bump");
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / 600);
      node.textContent = Math.round(from + (target - from) * (1 - (1 - t) ** 3)).toLocaleString();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------- ボスの出現条件 ----------
  // 分野のボス: その分野で UNLOCK 問以上（別々の問題で）正解している / 最終ボス: 分野のボスをすべて倒している
  function bossUnlocked(b) {
    if (!b.domain) return DOMAIN_BOSSES.every((x) => saved.defeated[x.id]);
    return solvedCount(b.domain) >= UNLOCK;
  }

  // その分野で正解したことのある問題の数。削除された問題が記録に残っていても数えない
  function solvedCount(domain) {
    let n = 0;
    for (const id of Object.keys(saved.solved)) if (byId.get(id)?.domain === domain) n++;
    return n;
  }

  function unlockedIds() {
    return BOSSES.filter(bossUnlocked).map((b) => b.id);
  }

  // ---------- 読み込み ----------
  // JSON を取得する。通信が一時的に失敗したときのため、待ち時間を 0.3 秒、0.6 秒と延ばして 2 回まで再試行する
  async function getJson(path, retries = 2, wait = 300) {
    try {
      // 公開サイトで問題を更新したとき、古いキャッシュが使われないよう毎回サーバーに確認する
      const r = await fetch(path, { cache: "no-cache" });
      if (!r.ok) throw new Error(`${path} を読めません`);
      return await r.json();
    } catch (err) {
      if (retries <= 0) throw err;
      await new Promise((resolve) => setTimeout(resolve, wait));
      return getJson(path, retries - 1, wait * 2);
    }
  }

  // index.json に登録されたファイルを並行して読み込み、1 つの問題リストにまとめる
  async function loadBank() {
    const index = await getJson("questions/index.json");
    domains = index.domains;
    const lists = await Promise.all(index.files.map((f) => getJson(`questions/${f.file}`)));
    bank = lists.flat();
    byId = new Map(bank.map((q) => [q.id, q]));
  }

  // バージョン表記。読めなくてもアプリは動かす
  async function renderVersion() {
    try {
      const v = await getJson("version.json");
      if (typeof v.version === "string") $("app-version").textContent = `v${v.version}`;
    } catch { /* 表示しないだけ */ }
  }

  // ---------- 開始画面 ----------
  // 開始画面を作り直す。ほかの画面から戻ってきたときも、記録が変わっているのでここを通す
  function renderStart() {
    if (s.intro) hideIntro();
    clearTimer();
    // 分野ごとの問題数と問題 ID の一覧を、問題リストを 1 回たどるだけで作る
    const perDomain = new Map();
    const ids = new Set();
    for (const q of bank) {
      perDomain.set(q.domain, (perDomain.get(q.domain) || 0) + 1);
      ids.add(q.id);
    }
    const list = $("domain-list");
    // 2 回目以降は、前に選んでいた分野をそのまま残す（初回はすべて選んだ状態）
    const prev = list.children.length ? new Set(selectedDomains()) : null;
    list.replaceChildren();
    for (const d of domains) {
      const n = perDomain.get(d.id) || 0;
      // 問題がない分野は選べないようにする
      const checked = n > 0 && (!prev || prev.has(d.id));
      const input = el("input", { type: "checkbox", value: d.id, checked, disabled: n === 0 });
      input.addEventListener("change", updateStartButton);
      list.append(el("label", { className: "chip" }, [
        input,
        el("span", {}, [d.name, el("small", { textContent: `${n}` })]),
      ]));
    }
    $("bank-info").textContent = `全 ${bank.length} 問のオリジナル問題`;
    $("best-power").textContent = saved.best.toLocaleString();
    // 削除された問題が記録に残っていても数えないよう、今ある問題だけを数える
    const weakIds = Object.keys(saved.weak).filter((id) => ids.has(id));
    $("weak-count").textContent = weakIds.length;
    document.querySelector('input[name="mode"][value="weak"]').disabled = weakIds.length === 0;
    if (weakIds.length === 0) document.querySelector('input[name="mode"][value="random"]').checked = true;
    animatePower(0);
    updateStartButton();
    renderBosses(perDomain);
    show("screen-start");
  }

  // ボスの一覧。出現前は名前を隠し、出現の条件と進み具合を出す
  //   perDomain: 分野ごとの問題数（出題できる問題がないボスには挑めないようにする）
  function renderBosses(perDomain) {
    $("unlock-need").textContent = UNLOCK;
    $("domain-boss-count").textContent = DOMAIN_BOSSES.length;
    $("boss-list").replaceChildren(...BOSSES.map((b) => {
      const open = bossUnlocked(b);
      const done = !!saved.defeated[b.id];
      const playable = (b.domain ? perDomain.get(b.domain) || 0 : bank.length) > 0;
      const progress = b.domain
        ? `修行で ${Math.min(solvedCount(b.domain), UNLOCK)} / ${UNLOCK} 問正解`
        : `${DOMAIN_BOSSES.length} 体のボスを倒すと出現`;
      const children = [
        el("div", { className: "boss-card-icon", textContent: open ? b.icon : "？" }),
        el("div", { className: "boss-card-body" }, [
          el("div", { className: "boss-card-name", textContent: open ? b.name : "？？？" }),
          el("div", { className: "boss-card-sub", textContent: b.domain ? domainName(b.domain) : "全分野" }),
          !open ? el("div", { className: "boss-card-sub", textContent: progress })
            : playable ? el("div", { className: "boss-card-sub", textContent: `HP ${b.hp} / 制限時間 ${b.time} 秒` })
            : el("div", { className: "boss-card-sub", textContent: "この分野の問題がないため挑めません" }),
        ]),
      ];
      if (open && playable) {
        const btn = el("button", { className: "btn btn-power btn-small", type: "button", textContent: done ? "再戦" : "挑む" });
        btn.addEventListener("click", () => startBoss(b));
        children.push(btn);
      }
      const card = el("div", { className: `boss-card${open ? "" : " locked"}${done ? " done" : ""}${b.domain ? "" : " final"}` }, children);
      if (done) card.append(el("span", { className: "badge", textContent: "撃破済み" }));
      return card;
    }));
  }

  function selectedDomains() {
    return [...document.querySelectorAll("#domain-list input:checked")].map((i) => i.value);
  }

  function updateStartButton() {
    $("btn-start").disabled = selectedDomains().length === 0;
  }

  // 開始画面の設定（分野・問題数・出題方法）から問題を選んで修行を始める
  function startFromSettings() {
    const ds = selectedDomains();
    const count = Number(document.querySelector('input[name="count"]:checked').value);
    const mode = document.querySelector('input[name="mode"]:checked').value;
    let pool = bank.filter((q) => ds.includes(q.domain));
    if (mode === "weak") pool = pool.filter((q) => saved.weak[q.id]);
    if (pool.length === 0) {
      $("start-error").textContent = "条件に合う問題がありません。";
      $("start-error").hidden = false;
      return;
    }
    $("start-error").hidden = true;
    pool = shuffle(pool);
    startQuiz(count > 0 ? pool.slice(0, count) : pool); // count が 0 のときは「全部」
  }

  // 修行とボス戦の共通の始め方。プレイの状態を初めに戻し、出題画面を出す
  //   fields: モードごとに変える状態 / battle: ボス戦の表示にするか
  function beginRun(fields, battle) {
    Object.assign(s, { queue: [], i: 0, power: 0, streak: 0, results: [], over: null }, fields);
    $("battle").hidden = !battle;
    $("hud").hidden = battle;
    animatePower(0);
    show("screen-quiz");
  }

  function countCorrect(results) {
    return results.filter((r) => r.ok).length;
  }

  // ---------- 修行 ----------
  function startQuiz(questions) {
    beginRun({ mode: "training", queue: questions, unlockedBefore: unlockedIds(), boss: null }, false);
    renderQuestion();
  }

  // ---------- ボス戦 ----------
  // ボス戦は決着がつくまで問題を出し続ける（最後まで出したら並べ替えて最初から）
  function startBoss(boss) {
    const pool = shuffle(bank.filter((q) => !boss.domain || q.domain === boss.domain));
    if (pool.length === 0) return;
    beginRun({ mode: "boss", boss, queue: pool, bossHp: boss.hp, playerHp: PLAYER_HP, turn: 0 }, true);
    $("boss-icon").textContent = boss.icon;
    $("boss-name").textContent = boss.name;
    $("battle").classList.toggle("final", !boss.domain);
    const avatar = $("boss-avatar");
    avatar.classList.remove("defeated", "hit");
    replay(avatar, "enter");
    setMessage(`${boss.name}が現れた！「${boss.intro}」`);
    updateBars();
    showTimeLeft(boss.time * 1000, boss.time * 1000); // 前回の戦闘の残り時間が残らないよう、満タンに戻す
    s.intro = true; // 登場演出が終わるまで制限時間を動かさない
    renderQuestion();
    showIntro(boss);
  }

  // ---------- ボス登場演出 ----------
  function showIntro(boss) {
    const overlay = $("boss-intro");
    $("intro-icon").textContent = boss.icon;
    $("intro-name").textContent = boss.name;
    $("intro-line").textContent = `「${boss.intro}」`;
    $("intro-meta").textContent = `HP ${boss.hp} ／ 制限時間 ${boss.time} 秒 ／ 3 連続正解で必殺技`;
    overlay.classList.toggle("final", !boss.domain);
    overlay.hidden = false;
    // 演出の表示中は、後ろの画面にフォーカスや読み上げが届かないようにする
    document.querySelector("main").inert = true;
    replay(overlay, "show");
    $("intro-start").focus({ preventScroll: true });
  }

  function hideIntro() {
    $("boss-intro").hidden = true;
    document.querySelector("main").inert = false;
    s.intro = false;
  }

  function beginBattle() {
    if (!s.intro) return;
    hideIntro();
    replay($("flash"), "gold");
    replay($("boss-avatar"), "enter");
    setMessage(`戦闘開始！ ${s.boss.name}「${s.boss.intro}」`, "crit");
    document.querySelector(".choice")?.focus({ preventScroll: true }); // 閉じた演出のボタンにフォーカスを残さない
    startTimer();
  }

  // ボス戦の画面のメッセージ欄。tone は色分け用のクラス（good / bad / crit）
  function setMessage(text, tone = "") {
    const m = $("battle-msg");
    m.textContent = text;
    m.className = `battle-msg ${tone}`;
    replay(m, "pop");
  }

  // ボスとプレイヤーの HP バーを今の HP に合わせる
  function updateBars() {
    const b = s.boss;
    const bossPct = (s.bossHp / b.hp) * 100;
    const playerPct = (s.playerHp / PLAYER_HP) * 100;
    $("boss-hp-fill").style.width = `${bossPct}%`;
    $("boss-hp-text").textContent = `${s.bossHp} / ${b.hp}`;
    $("player-hp-fill").style.width = `${playerPct}%`;
    $("player-hp-fill").classList.toggle("danger", playerPct <= 30);
    $("player-hp-text").textContent = `${s.playerHp} / ${PLAYER_HP}`;
  }

  // 正解したときにボスへ与えるダメージ。難易度と連続正解数で増える
  function calcDamage(q) {
    const base = 14 + q.difficulty * 6;                 // ★1: 20 / ★2: 26 / ★3: 32
    const combo = Math.min(s.streak - 1, 4) * 4;        // 連続正解でじわじわ上がる
    const crit = s.streak >= 3;                         // 3 連続以上で必殺技
    const dmg = Math.round((base + combo) * (crit ? 1.5 : 1));
    return { dmg, crit };
  }

  // ダメージの数字を浮かび上がらせ、アニメーションが終わったら消す
  function popDamage(text, cls) {
    const n = el("span", { className: `dmg ${cls}`, textContent: text });
    $("dmg-layer").append(n);
    setTimeout(() => n.remove(), 1100);
  }

  // 1 問解いたあとのボス戦の処理。正解ならボスに、不正解・時間切れならプレイヤーにダメージ
  function battleTurn(q, ok, timeout) {
    const b = s.boss;
    s.turn += 1;
    if (ok) {
      const { dmg, crit } = calcDamage(q);
      s.bossHp = Math.max(0, s.bossHp - dmg);
      popDamage(crit ? `${dmg}!!` : `${dmg}`, crit ? "crit" : "");
      replay($("boss-avatar"), crit ? "crit-hit" : "hit");
      if (crit) replay($("flash"), "gold");
      setMessage(crit
        ? `必殺の一撃！ ${b.name}に ${dmg} のダメージ！`
        : `${b.name}に ${dmg} のダメージ！`, crit ? "crit" : "good");
    } else {
      s.playerHp = Math.max(0, s.playerHp - b.atk);
      replay($("flash"), "red");
      replay($("fighter"), "hit");
      setMessage(`${timeout ? "時間切れ！ " : ""}${b.name}の攻撃！「${pick(b.taunts)}」 ${b.atk} のダメージを受けた！`, "bad");
    }
    updateBars();

    if (s.bossHp <= 0) {
      s.over = "win";
      $("boss-avatar").classList.add("defeated");
      setMessage(`${b.name}「${b.defeat}」`, "crit");
      $("btn-next").textContent = "とどめ！ 結果へ";
    } else if (s.playerHp <= 0) {
      s.over = "lose";
      setMessage(`${b.name}「${b.win}」`, "bad");
      $("btn-next").textContent = "結果を見る";
    }
  }

  // 制限時間のバーと残り秒数を表示する（left・limit はミリ秒）
  function showTimeLeft(left, limit) {
    $("timer-fill").style.width = `${(left / limit) * 100}%`;
    $("timer-fill").classList.toggle("low", left <= 10000);
    $("timer-text").textContent = `残り ${Math.ceil(left / 1000)} 秒`;
  }

  // 1 問ごとの制限時間。締め切りの時刻と比べて残りを出すので、タブが裏に回って
  // setInterval が遅れても時間がずれない。0 になったら時間切れとして解答を確定する
  function startTimer() {
    clearTimer();
    const limit = s.boss.time * 1000;
    const deadline = performance.now() + limit;
    const tick = () => {
      const left = Math.max(0, deadline - performance.now());
      showTimeLeft(left, limit);
      if (left <= 0) submit(true);
    };
    tick();
    s.timerId = setInterval(tick, 200);
  }

  function clearTimer() {
    if (s.timerId) {
      clearInterval(s.timerId);
      s.timerId = null;
    }
  }

  // ---------- 出題（共通） ----------
  // 今の問題を表示する。選択肢は毎回シャッフルし、ボタンには元の index（data-orig）を持たせる
  function renderQuestion() {
    const q = s.queue[s.i];
    s.order = shuffle(q.choices.map((_, idx) => idx));
    s.selected = new Set();
    s.answered = false;

    if (s.mode === "training") {
      $("progress-text").textContent = `${s.i + 1} / ${s.queue.length}`;
      $("ki-fill").style.width = `${(s.i / s.queue.length) * 100}%`;
    }
    $("q-domain").textContent = domainName(q.domain);
    $("q-services").textContent = q.services.join(" / ");
    $("q-difficulty").textContent = "★".repeat(q.difficulty) + "☆".repeat(3 - q.difficulty);
    $("q-text").textContent = q.question;
    $("q-hint").textContent = q.type === "multi" ? `${q.answer.length} つ選べ` : "";

    const list = $("choices");
    list.replaceChildren();
    s.order.forEach((orig, pos) => {
      const btn = el("button", { className: "choice", type: "button" }, [
        el("span", { className: "key", textContent: KEYS[pos] || "" }),
        el("span", { textContent: q.choices[orig] }),
      ]);
      btn.dataset.orig = orig;
      btn.addEventListener("click", () => toggle(orig));
      list.append(el("li", {}, btn));
    });

    $("feedback").hidden = true;
    $("btn-submit").hidden = false;
    $("btn-submit").disabled = true;
    $("btn-next").hidden = true;
    renderStreak();
    $("fighter").classList.remove("aura", "hit");
    // 長い解説を下までスクロールして「次へ」を押したとき、次の問題が画面の上に隠れないようにする
    const top = $("screen-quiz").getBoundingClientRect().top;
    if (top < 0) window.scrollTo({ top: window.scrollY + top });
    if (s.mode === "boss" && !s.intro) startTimer();
  }

  // 選択肢を選ぶ・外す。1 つ選ぶ問題は選び直し、複数選ぶ問題は必要な数だけ選ぶと決定できる
  function toggle(orig) {
    if (s.answered) return;
    const q = s.queue[s.i];
    if (q.type === "single") {
      s.selected = new Set([orig]);
    } else if (s.selected.has(orig)) {
      s.selected.delete(orig);
    } else {
      s.selected.add(orig);
    }
    for (const b of document.querySelectorAll(".choice")) {
      b.classList.toggle("selected", s.selected.has(Number(b.dataset.orig)));
    }
    const need = q.type === "single" ? 1 : q.answer.length;
    $("btn-submit").disabled = s.selected.size !== need;
  }

  // 解答を確定して採点する。timeout が true のときは時間切れ（選んでいても不正解）
  function submit(timeout = false) {
    if (s.answered) return;
    if (!timeout && $("btn-submit").disabled) return;
    clearTimer();
    s.answered = true;
    const q = s.queue[s.i];
    const correctSet = new Set(q.answer);
    const ok = !timeout && s.selected.size === correctSet.size && [...s.selected].every((x) => correctSet.has(x));

    for (const b of document.querySelectorAll(".choice")) {
      const orig = Number(b.dataset.orig);
      b.disabled = true;
      if (correctSet.has(orig)) b.classList.add("correct");
      else if (s.selected.has(orig)) b.classList.add("wrong");
    }

    // 正解: 戦闘力が「1000 × 難易度」に連続正解 1 回ごとに 20% ずつ上乗せされる。苦手な問題から外す
    // 不正解: 連続正解が途切れ、苦手な問題に加える。記録はその場で保存する
    let gain = 0;
    if (ok) {
      s.streak += 1;
      gain = Math.round(1000 * q.difficulty * (1 + (s.streak - 1) * 0.2));
      s.power += gain;
      delete saved.weak[q.id];
      // ボスの出現条件は「修行で正解した問題の数」なので、ボス戦の正解は記録しない。
      // 同じ問題を何度正解しても 1 問として数える
      if (s.mode === "training") saved.solved[q.id] = 1;
    } else {
      s.streak = 0;
      saved.weak[q.id] = (saved.weak[q.id] || 0) + 1;
    }
    store.save(saved);
    s.results.push({ q, ok });

    if (ok) replay($("fighter"), "aura");
    else if (s.mode === "training") replay($("fighter"), "hit");
    animatePower(s.power);
    renderStreak();

    const verdict = $("verdict");
    verdict.className = `verdict ${ok ? "ok" : "ng"}`;
    verdict.replaceChildren(ok ? "正解！" : timeout ? "時間切れ…" : "不正解…");
    if (ok) verdict.append(el("small", { textContent: `戦闘力 +${gain.toLocaleString()}` }));
    // フォーカスは「次へ」に移るので、結果はスクリーンリーダー用の領域で読み上げる。
    // 前と同じ文（「不正解…」が続くなど）でも読み上げられるよう、一度空にしてから入れる
    // 公開直後に古い index.html がキャッシュに残っていると #announce がないので、そのときは読み上げだけ省く
    const live = $("announce");
    if (live) {
      const message = verdict.textContent;
      live.textContent = "";
      requestAnimationFrame(() => { live.textContent = message; });
    }
    $("explanation").textContent = q.explanation;
    $("refs").replaceChildren(
      // javascript: などを含む不正なデータが混ざっても、https のリンクだけを出す
      ...q.references.filter((url) => /^https:\/\//.test(url)).map((url) =>
        el("li", {}, el("a", { href: url, textContent: url, target: "_blank", rel: "noopener noreferrer" }))
      )
    );
    $("feedback").hidden = false;
    $("btn-submit").hidden = true;
    $("btn-next").hidden = false;
    $("btn-next").textContent = s.mode === "boss" || s.i + 1 < s.queue.length ? "次へ" : "結果を見る";

    if (s.mode === "boss") battleTurn(q, ok, timeout);
    $("btn-next").focus({ preventScroll: true });
  }

  // 2 連続以上の正解で連続正解数を表示する（ボス戦では 3 連続から必殺技）
  function renderStreak() {
    for (const id of ["streak", "battle-streak"]) {
      const node = $(id);
      node.hidden = s.streak < 2;
      node.textContent = s.mode === "boss" && s.streak >= 3 ? `${s.streak} 連続！ 必殺技発動中` : `${s.streak} 連続！`;
    }
  }

  // 「次へ」。ボス戦は決着がつくまで続け、修行は問題がなくなったら結果画面へ
  function next() {
    if (!s.answered) return;
    if (s.mode === "boss") {
      if (s.over) return renderBattleEnd();
      s.i += 1;
      if (s.i >= s.queue.length) {
        const last = s.queue[s.queue.length - 1];
        s.queue = shuffle(s.queue);
        s.i = 0;
        // 並べ替えた先頭が直前に解いた問題なら、最後と入れ替えて連続で出ないようにする
        if (s.queue.length > 1 && s.queue[0] === last) {
          [s.queue[0], s.queue[s.queue.length - 1]] = [s.queue[s.queue.length - 1], s.queue[0]];
        }
      }
      return renderQuestion();
    }
    s.i += 1;
    if (s.i < s.queue.length) renderQuestion();
    else renderResult();
  }

  function quit() {
    clearTimer();
    renderStart();
  }

  // ---------- 結果 ----------
  // 解いた問題の一覧（○×付き）
  function reviewItems(results) {
    return results.map(({ q, ok }) =>
      el("li", { className: ok ? "" : "ng" }, [
        el("span", { className: "mark", textContent: ok ? "○" : "×" }),
        q.question,
      ])
    );
  }

  // 修行の結果画面。正答率のランク、最高戦闘力の更新、新しく出現したボスを表示する
  function renderResult() {
    $("ki-fill").style.width = "100%";
    const total = s.results.length;
    const okCount = countCorrect(s.results);
    const pct = total ? Math.round((okCount / total) * 100) : 0;
    $("rank").textContent = RANKS.find((r) => pct >= r.min).name;
    $("result-power").textContent = s.power.toLocaleString();
    $("result-score").textContent = `${okCount} / ${total} 問正解（${pct}%）`;

    const isRecord = s.power > saved.best;
    if (isRecord) {
      saved.best = s.power;
      store.save(saved);
    }
    $("new-record").hidden = !isRecord;

    const fresh = BOSSES.filter((b) => bossUnlocked(b) && !s.unlockedBefore.includes(b.id));
    $("unlock-msg").hidden = fresh.length === 0;
    $("unlock-msg").textContent = fresh.length
      ? `強い気配を感じる…！ ${fresh.map((b) => `${b.icon} ${b.name}`).join("、")} が現れた！ トップのボス戦から挑める。`
      : "";

    $("review").replaceChildren(...reviewItems(s.results));
    $("btn-retry-wrong").hidden = okCount === total;
    show("screen-result");
    // 隠れた「次へ」にフォーカスを残さず、次に押しそうなボタンに移す
    (okCount === total ? $("btn-home") : $("btn-retry-wrong")).focus({ preventScroll: true });
  }

  // ボス戦の結果画面。勝ったら撃破を記録し、最終ボスが出現したかどうかも知らせる
  function renderBattleEnd() {
    clearTimer();
    const b = s.boss;
    const win = s.over === "win";
    const finalWasLocked = !bossUnlocked(FINAL_BOSS); // 撃破を記録する前に見ておく
    if (win) {
      saved.defeated[b.id] = 1;
      store.save(saved);
    }
    const okCount = countCorrect(s.results);

    const icon = $("end-icon");
    icon.textContent = b.icon;
    icon.className = `end-icon ${win ? "win" : "lose"}`;
    $("end-label").textContent = win ? "撃破！" : "敗北…";
    $("end-title").textContent = b.name;
    $("end-line").textContent = win ? `「${b.defeat}」` : `「${b.win}」 修行を積んで、また挑もう。`;
    $("end-score").textContent = win
      ? `${s.turn} ターンで撃破 ／ 正解 ${okCount} / ${s.results.length} ／ 残り HP ${s.playerHp}`
      : `ボスの残り HP ${s.bossHp} / ${b.hp} ／ 正解 ${okCount} / ${s.results.length}`;

    let unlock = "";
    if (win && !b.domain) unlock = "全ボス制覇！ きみは真の AWS デベロッパーだ。";
    else if (win && finalWasLocked && bossUnlocked(FINAL_BOSS)) unlock = "大地が揺れている…最後の敵が姿を現した！";
    $("end-unlock").hidden = !unlock;
    $("end-unlock").textContent = unlock;

    $("end-review").replaceChildren(...reviewItems(s.results));
    show("screen-battle-end");
    $("btn-end-retry").focus({ preventScroll: true }); // 隠れた「次へ」にフォーカスを残さない
  }

  // 修行で間違えた問題だけをもう一度解く
  function retryWrong() {
    const wrong = s.results.filter((r) => !r.ok).map((r) => r.q);
    if (wrong.length) startQuiz(shuffle(wrong));
  }

  // ---------- イベント ----------
  $("btn-start").addEventListener("click", startFromSettings);
  $("btn-submit").addEventListener("click", () => submit());
  $("btn-next").addEventListener("click", next);
  $("btn-quit").addEventListener("click", quit);
  $("btn-home").addEventListener("click", renderStart);
  $("btn-retry-wrong").addEventListener("click", retryWrong);
  $("btn-end-home").addEventListener("click", renderStart);
  $("btn-end-retry").addEventListener("click", () => startBoss(s.boss));

  $("intro-start").addEventListener("click", beginBattle);

  // キーボード操作: 1〜6 で選択肢を選ぶ、Enter で決定・次へ
  // 押しっぱなしによるキーリピートは、どのキーでも操作として扱わない。
  // （「挑む」から登場演出が飛ばされる、決定の直後に「次へ」まで進む、選択が何度も切り替わる、を防ぐ）
  document.addEventListener("keydown", (e) => {
    if (s.intro) {
      // 登場演出中は Enter / Space で開始、Esc でやめる。それ以外のキーは受け付けない
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) beginBattle(); }
      else if (e.key === "Escape" && !e.repeat) { hideIntro(); renderStart(); }
      return;
    }
    if ($("screen-quiz").hidden || e.metaKey || e.ctrlKey || e.altKey) return;
    const pos = KEYS.indexOf(e.key);
    if (pos >= 0 && pos < s.order.length) {
      if (!e.repeat) toggle(s.order[pos]);
    } else if (e.key === "Enter") {
      if (e.repeat) { e.preventDefault(); return; }
      const focused = document.activeElement;
      // 中断ボタンと参考リンクは、Enter でそのボタン・リンク本来の動きをさせる
      if (focused === $("btn-quit") || focused?.tagName === "A") return;
      // 選択肢にフォーカスがあるとき、まだ選び終わっていないか、その選択肢がまだ選ばれていなければ、
      // Enter でその選択肢を選ぶ（ボタン本来のクリック）。選んだ選択肢の上でもう一度 Enter を押すと決定
      if (focused?.classList.contains("choice") && !s.answered &&
          ($("btn-submit").disabled || !s.selected.has(Number(focused.dataset.orig)))) return;
      // 決定直後に「次へ」へフォーカスが移り、同じ Enter でクリックされるのを防ぐ
      e.preventDefault();
      if (s.answered) next();
      else submit();
    }
  });

  // 別のタブで記録が変わったら読み直す。古い記録のまま保存して、別のタブの記録を消さないようにする
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY && e.key !== null) return; // null は localStorage がまとめて消されたとき
    const before = unlockedIds();
    saved = store.load();
    // 別のタブで出現したボスは、このタブの修行の成果ではないので、結果画面で「現れた」と知らせない
    const fresh = unlockedIds().filter((id) => !before.includes(id));
    s.unlockedBefore = [...s.unlockedBefore, ...fresh];
    // 問題を読み込めていない（読み込み中・失敗した）ときは、開始画面を作り直さずエラー表示を残す
    if (bank.length && !$("screen-start").hidden) renderStart();
  });

  // ---------- 起動 ----------
  // バージョン表記は問題とは関係ないので先に読み、問題を読み込んだら開始画面を出す
  renderVersion();
  loadBank()
    .then(renderStart)
    .catch((err) => {
      $("bank-info").textContent = "問題を読み込めませんでした。";
      $("start-error").textContent =
        `${err.message}。ファイルを直接開いた場合は、README の手順でローカルサーバーから開いてください。`;
      $("start-error").hidden = false;
    });
})();
