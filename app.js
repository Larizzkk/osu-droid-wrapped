/* =========================================================
   osu!droid Wrapped: client logic (API v2)
   ========================================================= */

// API отдаёт Access-Control-Allow-Origin для любого origin,
// поэтому прокси (Cloudflare Workers и т.п.) не требуется.
const API_ORIGIN = "https://new.osudroid.moe/api2/frontend";

const I18N = {
  ru: {
    eyebrow: "ИТОГИ ГОДА",
    heroSub: "Введи свой ник в osu!droid: статистика за год, лучшие скоры, любимые моды и карточка для шеринга.",
    inputPlaceholder: "Никнейм (например, NeroYuki)",
    startBtn: "Собрать итоги",
    demoBtn: "Посмотреть демо",
    done: "Готово!",
    fetchingMaps: "Ищем данные карт...",
    fetchingProfile: "Загружаем профиль...",
    fetchingScores: (p, n) => `Читаем историю скоров (стр. ${p}, ${n} скоров)...`,
    notFound: "Игрок не найден или его профиль скрыт/заблокирован.",
    networkError: "Не удалось связаться с API. Проверь соединение и попробуй ещё раз.",
    rateLimit: "Слишком много запросов к API (лимит 20/мин). Подожди минуту и попробуй снова.",
    noScoresYear: (y) => `За ${y} год скоров не найдено. Показана статистика профиля.`,
    partialNoData: (y) => `История за ${y} год прочитана не до конца, точное число скоров неизвестно.`,
    playsYear: "сыгранных карт за этот год",
    playsYearPartial: "сыгранных карт за этот год (история неполная, реальное число больше)",
    accYear: "средняя точность за год",
    accYearPartial: "средняя точность за год (данные неполные)",
    accOverall: "общая точность профиля, в этом году скоров нет",
    bestPlayAllTime: "В этом году скоров нет, показан лучший скор профиля за всё время.",
    months: ["Я", "Ф", "М", "А", "М", "И", "И", "А", "С", "О", "Н", "Д"],
  },
  en: {
    eyebrow: "YEAR IN REVIEW",
    heroSub: "Enter your osu!droid username: your year in stats, best plays, favorite mods, and a share card.",
    inputPlaceholder: "Username (e.g. NeroYuki)",
    startBtn: "Generate Wrapped",
    demoBtn: "View demo",
    done: "Done!",
    fetchingMaps: "Looking up beatmap data...",
    fetchingProfile: "Fetching player profile...",
    fetchingScores: (p, n) => `Loading score history (page ${p}, ${n} scores)...`,
    notFound: "Player not found, restricted, or banned.",
    networkError: "Could not reach the API. Check your connection and try again.",
    rateLimit: "API rate limit hit (20 req/min). Wait a minute and retry.",
    noScoresYear: (y) => `No scores found in ${y}. Showing overall profile data.`,
    partialNoData: (y) => `History for ${y} was only partially read, so the exact play count is unknown.`,
    playsYear: "plays submitted this year",
    playsYearPartial: "plays submitted this year (partial history, the real number may be higher)",
    accYear: "average accuracy this year",
    accYearPartial: "average accuracy this year (partial history)",
    accOverall: "overall profile accuracy, no plays this year",
    bestPlayAllTime: "No plays this year, showing your all-time best play instead.",
    months: ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"],
  }
};

let lang = "ru";
let sfxEnabled = false;
let audioCtx = null;
let currentSlide = 0;
let slidesData = [];
let wrappedStats = null;

const $ = (id) => document.getElementById(id);

/* ---------- Lightweight osu!lazer Triangle Canvas ---------- */
(function initTriangles() {
  const canvas = $("bg-canvas");
  const ctx = canvas.getContext("2d");
  let w, h, tris = [];

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resize);
  resize();

  for (let i = 0; i < 22; i++) {
    tris.push({
      x: Math.random() * w,
      y: Math.random() * h,
      size: 18 + Math.random() * 52,
      speed: 0.15 + Math.random() * 0.45,
      alpha: 0.025 + Math.random() * 0.055,
      pink: i % 5 === 0
    });
  }

  function tick() {
    ctx.clearRect(0, 0, w, h);
    for (const t of tris) {
      t.y -= t.speed;
      if (t.y < -t.size) {
        t.y = h + t.size;
        t.x = Math.random() * w;
      }
      ctx.beginPath();
      ctx.moveTo(t.x, t.y - t.size * 0.6);
      ctx.lineTo(t.x - t.size * 0.52, t.y + t.size * 0.4);
      ctx.lineTo(t.x + t.size * 0.52, t.y + t.size * 0.4);
      ctx.closePath();
      ctx.fillStyle = t.pink
        ? `rgba(255, 102, 170, ${t.alpha * 1.4})`
        : `rgba(244, 241, 234, ${t.alpha})`;
      ctx.fill();
    }
    requestAnimationFrame(tick);
  }
  tick();
})();

/* ---------- Web Audio SFX ---------- */
function playClick(freq = 540, dur = 0.045) {
  if (!sfxEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.65, audioCtx.currentTime + dur);
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
  } catch (_) {}
}

/* ---------- Helpers ---------- */
function cleanMapName(filename = "") {
  return filename.replace(/\.osu$/i, "").replace(/_/g, " ");
}

function beatmapMetaOf(st, hash) {
  return (hash && st.beatmapMeta && st.beatmapMeta[hash]) || null;
}

// Название из osu.direct, если успели получить, иначе имя файла из скоров.
function mapTitle(meta, fallback) {
  return meta ? `${meta.artist} - ${meta.title} [${meta.version}]` : fallback;
}

// Фон карты с затемняющим градиентом, чтобы текст оставался читаемым.
function mapCardStyle(meta) {
  if (!meta) return "";
  return (
    "background-image:linear-gradient(90deg,rgba(14,14,19,0.95),rgba(14,14,19,0.55))," +
    `url('${meta.bg}');background-size:cover;background-position:center;`
  );
}

function mapFacts(meta) {
  if (!meta) return "";
  return [
    meta.stars ? `★ ${meta.stars.toFixed(2)}` : "",
    meta.bpm ? `${meta.bpm} BPM` : "",
    meta.maxCombo ? `${meta.maxCombo}x` : "",
  ].filter(Boolean).join(" · ");
}

function parseMods(mods) {
  if (!mods) return [];
  if (Array.isArray(mods)) {
    return mods.map((m) => (typeof m === "string" ? m : m.acronym)).filter(Boolean);
  }
  if (typeof mods === "string") {
    try {
      const parsed = JSON.parse(mods);
      if (Array.isArray(parsed)) return parseMods(parsed);
    } catch (_) {
      return mods.split(/[\s,]+/).filter(Boolean);
    }
  }
  return [];
}

function normAcc(acc) {
  const n = Number(acc) || 0;
  return n <= 1 ? n * 100 : n;
}

function fmtNum(n) {
  return Math.round(n).toLocaleString(lang === "ru" ? "ru-RU" : "en-US");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function fmtDuration(sec) {
  const m = Math.round((Number(sec) || 0) / 60);
  const ru = lang === "ru";
  if (m < 60) return ru ? `${m} мин` : `${m} min`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (ru) return rm ? `${h} ч ${rm} мин` : `${h} ч`;
  return rm ? `${h} h ${rm} min` : `${h} h`;
}

/* ---------- API Fetching ---------- */
// API держит фиксированное окно 20 запросов на 60 секунд, а заголовки
// ratelimit-* и Retry-After не отдаются через CORS (проверено: их нет в
// access-control-expose-headers). Поэтому считаем запросы сами: скользящее
// окно с запасом в два запроса, чтобы не упираться в 429, и запасной
// откат на 11 секунд, если 429 всё же пришёл (сервер отдаёт Retry-After: 10).
const RATE_WINDOW_MS = 60000;
const RATE_MAX = 18;
const RATE_BACKOFF_MS = 11000;
const rateStamps = [];

async function rateWait(deadline) {
  for (;;) {
    const now = Date.now();
    while (rateStamps.length && now - rateStamps[0] >= RATE_WINDOW_MS) rateStamps.shift();
    if (rateStamps.length < RATE_MAX) break;
    const wait = RATE_WINDOW_MS - (now - rateStamps[0]) + 500;
    if (Date.now() + wait > deadline) throw new Error("TIME_BUDGET");
    await sleep(wait);
  }
  rateStamps.push(Date.now());
}

// deadline ограничивает только долгую историю скоров: профиль и карты
// грузятся без него, чтобы лимит бюджета не обрушил всю загрузку.
async function apiFetch(path, opts = {}) {
  const deadline = opts.deadline ?? Infinity;
  const retries = opts.retries ?? 2;

  for (let attempt = 0; ; attempt++) {
    await rateWait(deadline);

    let res;
    try {
      res = await fetch(`${API_ORIGIN}${path}`);
    } catch (_) {
      throw new Error("NETWORK");
    }

    if (res.status === 404) throw new Error("NOT_FOUND");
    if (res.status === 429) {
      if (attempt >= retries) throw new Error("RATE_LIMIT");
      if (Date.now() + RATE_BACKOFF_MS > deadline) throw new Error("TIME_BUDGET");
      await sleep(RATE_BACKOFF_MS);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    return res.json();
  }
}

/* osu.direct: публичное зеркало osu!, отдаёт Access-Control-Allow-Origin: *.
   По хэшу карты возвращает название, сложность, BPM и id, по id — фон.
   Лимит 120 запросов в минуту, уходит не больше 2-4 запросов за генерацию. */
const OSU_DIRECT = "https://osu.direct";

async function fetchBeatmapMeta(hash) {
  if (!hash) return null;
  try {
    const res = await fetch(`${OSU_DIRECT}/api/get_beatmaps?h=${encodeURIComponent(hash)}`);
    if (!res.ok) return null;
    const list = await res.json();
    const bm = Array.isArray(list) ? list.find((b) => b.file_md5 === hash) : null;
    if (!bm) return null;
    return {
      hash,
      title: bm.title || "",
      artist: bm.artist || "",
      version: bm.version || "",
      creator: bm.creator || "",
      bpm: Number(bm.bpm) || 0,
      stars: Number(bm.difficultyrating) || 0,
      maxCombo: Number(bm.max_combo) || 0,
      url: `${OSU_DIRECT}/b/${bm.beatmap_id}`,
      bg: `${OSU_DIRECT}/api/media/background/${bm.beatmap_id}`,
    };
  } catch (_) {
    return null;
  }
}

// Собирает метаданные для карт, показанных на слайдах 3 и 5.
async function enrichBeatmaps(stats) {
  const hashes = [...new Set([stats.bestPlay?.hash, stats.topMap?.[2]].filter(Boolean))].slice(0, 4);
  if (hashes.length === 0) return stats;
  const metas = await Promise.all(hashes.map(fetchBeatmapMeta));
  stats.beatmapMeta = {};
  hashes.forEach((h, i) => {
    if (metas[i]) stats.beatmapMeta[h] = metas[i];
  });
  return stats;
}

const SCORES_PAGE_SIZE = 100;
// Чтение истории упирается в лимит 20 запросов в минуту, поэтому бюджет
// задаёт не число страниц, а время: 150 секунд это около 45 страниц и
// 4500 скоров. Не успели — показываем то, что прочитали, и помечаем
// историю неполной, а не выдаём «скоров за год нет».
const HISTORY_BUDGET_MS = 150000;

async function loadPlayerWrapped(username, year) {
  const t = I18N[lang];
  showLoading(true, t.fetchingProfile, 8);

  const profile = await apiFetch(`/profile-username/${encodeURIComponent(username)}`);

  const yearStart = Math.floor(new Date(`${year}-01-01T00:00:00Z`).getTime() / 1000);
  const yearEnd = Math.floor(new Date(`${Number(year) + 1}-01-01T00:00:00Z`).getTime() / 1000);

  const yearScores = [];
  const seen = new Set();
  const deadline = Date.now() + HISTORY_BUDGET_MS;
  let scoresComplete = true;
  let pagesRead = 0;

  // order=date отдаёт страницы от новых скоров к старым, всегда по 100 штук.
  const readPage = async (page) => {
    pagesRead++;
    const pct = Math.min(88, 20 + pagesRead * 3);
    showLoading(true, t.fetchingScores(pagesRead, yearScores.length), pct);
    const batch = await apiFetch(
      `/score-search?username=${encodeURIComponent(profile.Username)}&order=date&page=${page}`,
      { deadline }
    );
    return Array.isArray(batch) ? batch : [];
  };

  const cache = new Map();
  const getPage = async (page) => {
    if (cache.has(page)) return cache.get(page);
    if (Date.now() > deadline) return null;
    const batch = await readPage(page);
    cache.set(page, batch);
    return batch;
  };

  // Самая старая дата на странице. Пустая страница конец истории,
  // поэтому считается границей, старше которой данных уже нет.
  const oldestOf = (batch) => (batch.length ? Number(batch[batch.length - 1].date) || 0 : -Infinity);

  try {
    // Галоп по страницам: находим первую страницу, где уже есть скоры
    // старше конца нужного года, и пропускаем всё более новое.
    let lastNewer = 0;
    let boundary = 0;
    let page = 0;
    for (;;) {
      const batch = await getPage(page);
      if (batch === null) throw new Error("TIME_BUDGET");
      if (oldestOf(batch) < yearEnd || batch.length < SCORES_PAGE_SIZE) {
        boundary = page;
        break;
      }
      lastNewer = page;
      page = page === 0 ? 1 : page * 2;
      if (page > 1e6) {
        boundary = page;
        break;
      }
    }

    // Двоичный поиск уточняет границу, чтобы не читать лишние страницы.
    while (boundary - lastNewer > 1) {
      const mid = Math.floor((lastNewer + boundary) / 2);
      const batch = await getPage(mid);
      if (batch === null) throw new Error("TIME_BUDGET");
      if (oldestOf(batch) < yearEnd || batch.length < SCORES_PAGE_SIZE) boundary = mid;
      else lastNewer = mid;
    }

    // Дальше идём вперёд, пока страница содержит скоры нужного года.
    for (let p = boundary; ; p++) {
      const batch = await getPage(p);
      if (batch === null) throw new Error("TIME_BUDGET");
      let reachedOlder = false;
      for (const s of batch) {
        const ts = Number(s.date) || 0;
        if (ts < yearStart) {
          reachedOlder = true;
          break;
        }
        if (ts >= yearEnd) continue;
        const key = s.id ?? `${s.hash}|${s.date}|${s.score}`;
        if (seen.has(key)) continue;
        seen.add(key);
        yearScores.push(s);
      }
      if (reachedOlder || batch.length < SCORES_PAGE_SIZE) break;
    }
  } catch (err) {
    // Бюджет или лимит запросов: продолжаем с тем, что уже прочитано.
    if (err.message !== "TIME_BUDGET" && err.message !== "RATE_LIMIT") throw err;
    scoresComplete = false;
  }

  showLoading(true, t.fetchingMaps, 94);
  const stats = computeStats(profile, yearScores, year, scoresComplete);
  await enrichBeatmaps(stats);

  showLoading(true, t.done, 100);
  return stats;
}

/* ---------- Stats Engine ---------- */
// scoresComplete=false означает, что историю прочитали не до конца:
// тогда числа за год являются нижней границей, а не точным значением.
function computeStats(profile, scores, year, scoresComplete = true) {
  const top50InYear = (profile.Top50Plays || []).filter((p) => {
    const y = new Date(p.PlayedDate).getUTCFullYear();
    return y === Number(year);
  });

  const months = new Array(12).fill(0);
  const hours = new Array(24).fill(0);
  const daySet = new Set();
  const dayCounts = new Map();
  const mapCounts = new Map();
  const mapNames = new Map();
  const modCounts = new Map();
  const markCounts = new Map();

  let totalScore = 0;
  let accSum = 0;
  let hit300 = 0, hit100 = 0, hit50 = 0, hitMiss = 0;
  let sOrSS = 0;
  let maxCombo = 0;
  let bestAcc = 0;
  let noMiss = 0;
  let bestScorePlay = null;
  let bestAccScorePlay = null;

  for (const s of scores) {
    const dt = new Date((Number(s.date) || 0) * 1000);
    months[dt.getUTCMonth()]++;
    hours[dt.getUTCHours()]++;
    const dayKey = dt.toISOString().slice(0, 10);
    daySet.add(dayKey);
    dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);

    totalScore += Number(s.score) || 0;
    const acc = normAcc(s.accuracy);
    accSum += acc;

    const comboV = Number(s.combo) || 0;
    if (comboV > maxCombo) maxCombo = comboV;
    if (acc > bestAcc) bestAcc = acc;
    if ((Number(s.miss) || 0) === 0) noMiss++;

    hit300 += (Number(s.perfect) || 0) + (Number(s.geki) || 0);
    hit100 += (Number(s.good) || 0) + (Number(s.katu) || 0);
    hit50 += Number(s.bad) || 0;
    hitMiss += Number(s.miss) || 0;

    const mark = (s.mark || "").toUpperCase();
    if (mark) markCounts.set(mark, (markCounts.get(mark) || 0) + 1);
    if (["SS", "XH", "X", "S", "SH"].includes(mark)) sOrSS++;

    const mapName = cleanMapName(s.filename);
    // Ключом служит хэш карты: он одинаковый у всех попыток на одной карте,
    // а имя файла может отличаться. Если хэша нет, берём имя.
    const mapKey = s.hash || mapName;
    mapCounts.set(mapKey, (mapCounts.get(mapKey) || 0) + 1);
    if (!mapNames.has(mapKey)) mapNames.set(mapKey, mapName);

    const mods = parseMods(s.mods);
    if (mods.length === 0) {
      modCounts.set("NoMod", (modCounts.get("NoMod") || 0) + 1);
    } else {
      for (const m of mods) modCounts.set(m, (modCounts.get(m) || 0) + 1);
    }

    // Лучший скор: сначала по PP, затем по сумме очков.
    // pp в API бывает null, поэтому есть запасной вариант по точности.
    const ppVal = Number(s.pp) || 0;
    const bestPpVal = Number(bestScorePlay?.pp) || 0;
    if (!bestScorePlay || ppVal > bestPpVal || (ppVal === bestPpVal && (Number(s.score) || 0) > (Number(bestScorePlay.score) || 0))) {
      bestScorePlay = s;
    }
    if (!bestAccScorePlay || acc > normAcc(bestAccScorePlay.accuracy)) bestAccScorePlay = s;
  }

  // Лучший скор года с учётом Top50Plays
  let bestPlay = null;
  if (top50InYear.length > 0) {
    const tBest = [...top50InYear].sort((a, b) => (b.MapPP || 0) - (a.MapPP || 0))[0];
    bestPlay = {
      map: cleanMapName(tBest.Filename),
      hash: tBest.MapHash || null,
      pp: Number(tBest.MapPP) || 0,
      acc: normAcc(tBest.MapAccuracy),
      rank: tBest.MapRank || "S",
      combo: tBest.MapCombo || 0,
      mods: parseMods(tBest.Mods)
    };
  } else if (bestScorePlay && (Number(bestScorePlay.pp) || 0) > 0) {
    bestPlay = {
      map: cleanMapName(bestScorePlay.filename),
      hash: bestScorePlay.hash || null,
      pp: Number(bestScorePlay.pp) || 0,
      acc: normAcc(bestScorePlay.accuracy),
      rank: bestScorePlay.mark || "A",
      combo: bestScorePlay.combo || 0,
      mods: parseMods(bestScorePlay.mods)
    };
  } else if (bestAccScorePlay) {
    bestPlay = {
      map: cleanMapName(bestAccScorePlay.filename),
      hash: bestAccScorePlay.hash || null,
      pp: Number(bestAccScorePlay.pp) || null,
      acc: normAcc(bestAccScorePlay.accuracy),
      rank: bestAccScorePlay.mark || "A",
      combo: bestAccScorePlay.combo || 0,
      mods: parseMods(bestAccScorePlay.mods)
    };
  } else if (profile.Top50Plays?.length) {
    const tBest = profile.Top50Plays[0];
    bestPlay = {
      map: cleanMapName(tBest.Filename),
      hash: tBest.MapHash || null,
      pp: Number(tBest.MapPP) || 0,
      acc: normAcc(tBest.MapAccuracy),
      rank: tBest.MapRank || "S",
      combo: tBest.MapCombo || 0,
      mods: parseMods(tBest.Mods)
    };
  }

  // Лучший скор года может отсутствовать вовсе: тогда слайд 3 честно
  // покажет лучший скор профиля за всё время и подпишет это.
  const bestPlayAllTime = !scores.length && !top50InYear.length && !!bestPlay;

  // Если истории скоров нет, но Top50Plays содержит игры за год,
  // берём из них точность и комбо, иначе оставляем прочерк.
  if (!scores.length && top50InYear.length > 0) {
    bestAcc = Math.max(...top50InYear.map((p) => normAcc(p.MapAccuracy)));
    maxCombo = Math.max(...top50InYear.map((p) => Number(p.MapCombo) || 0));
  }

  // Самый долгий стрик дней
  const sortedDays = [...daySet].sort();
  let maxStreak = sortedDays.length ? 1 : 0;
  let curStreak = 1;
  for (let i = 1; i < sortedDays.length; i++) {
    const prev = new Date(sortedDays[i - 1]);
    const curr = new Date(sortedDays[i]);
    const diff = (curr - prev) / 86400000;
    if (diff === 1) {
      curStreak++;
      if (curStreak > maxStreak) maxStreak = curStreak;
    } else {
      curStreak = 1;
    }
  }

  // Любимый мод
  const sortedMods = [...modCounts.entries()].sort((a, b) => b[1] - a[1]);

  // Самая переигрываемая карта: максимум попыток по хэшу.
  // При равном счёте (например, все карты по одному разу) порядок не важен:
  // слайд 5 покажет честное «без повторов», а не случайную карту.
  const sortedTopMaps = [...mapCounts.entries()].sort((a, b) => b[1] - a[1]);
  const topEntry = sortedTopMaps[0] || [null, 0];
  const topMap = [topEntry[0] ? mapNames.get(topEntry[0]) || "—" : "—", topEntry[1], topEntry[0]];

  // Ночной / Дневной игрок. null вместо false, когда данных за год нет:
  // иначе слайд показал бы «День» просто из-за пустой истории.
  const nightPlays = hours.slice(0, 6).reduce((a, b) => a + b, 0) + hours.slice(22).reduce((a, b) => a + b, 0);
  const isNightOwl = scores.length ? nightPlays / scores.length > 0.35 : null;

  const avgAcc = scores.length ? accSum / scores.length : normAcc(profile.OverallAccuracy);
  const totalHits = hit300 + hit100 + hit50 + hitMiss;

  // Время в игре: оценка по паузам между скорами.
  // Пауза дольше 10 минут считается концом сессии.
  const times = scores.map((s) => Number(s.date) || 0).filter((t) => t > 0).sort((a, b) => a - b);
  const SESSION_GAP = 600;
  let playtimeSec = 0;
  let longestSessionSec = 0;
  let sessionCount = 0;
  if (times.length > 0) {
    sessionCount = 1;
    let runStart = times[0];
    let prev = times[0];
    for (let i = 1; i < times.length; i++) {
      const gap = times[i] - prev;
      if (gap <= SESSION_GAP) {
        playtimeSec += gap;
        if (times[i] - runStart > longestSessionSec) longestSessionSec = times[i] - runStart;
      } else {
        sessionCount++;
        runStart = times[i];
      }
      prev = times[i];
    }
    playtimeSec += sessionCount * 60; // ~1 минута на первый скор каждой сессии
    if (longestSessionSec === 0) longestSessionSec = 60;
  }

  // Самый загруженный день и пиковый час
  let busiestDay = null;
  for (const [d, c] of dayCounts) {
    if (!busiestDay || c > busiestDay.count) busiestDay = { date: d, count: c };
  }
  let peakHour = 0;
  for (let h = 1; h < 24; h++) if (hours[h] > hours[peakHour]) peakHour = h;
  if (!scores.length) peakHour = null;

  // Распределение рангов в порядке SS → D
  const MARK_ORDER = ["SS", "XH", "X", "S", "SH", "A", "B", "C", "D"];
  const sortedMarks = MARK_ORDER.filter((m) => markCounts.get(m)).map((m) => [m, markCounts.get(m)]);
  for (const [m, c] of markCounts) {
    if (!MARK_ORDER.includes(m)) sortedMarks.push([m, c]);
  }

  const registeredYear = profile.Registered ? new Date(profile.Registered).getUTCFullYear() : null;

  // Архетип игрока. Без скоров за год любые выводы из истории были бы
  // выдумкой, поэтому показываем нейтральную карточку.
  const favMod = sortedMods[0]?.[0] || "NoMod";
  let archetype = { ru: "Ритм-универсал", en: "All-Rounder", descRu: "Разные карты, разные моды, без выраженных предпочтений.", descEn: "Different maps, different mods, no single favorite." };
  if (!scores.length) {
    archetype = scoresComplete
      ? { ru: "Нет данных за год", en: "No Data This Year", descRu: "В этом году скоров не сыграно, показан общий профиль.", descEn: "No plays submitted this year, so the slide shows your overall profile." }
      : { ru: "Данные неполные", en: "Partial Data", descRu: "Историю за год не успели прочитать до конца, поэтому цифр по стилю нет.", descEn: "The year's history could not be read fully, so there is no playstyle to show." };
  } else if (topMap[1] >= 8) {
    archetype = { ru: "Король ретраев", en: "Retry Warrior", descRu: `${topMap[1]} попыток на одной карте за год.`, descEn: `${topMap[1]} retries on a single map this year.` };
  } else if (["DT", "NC"].includes(favMod)) {
    archetype = { ru: "Демон скорости", en: "Speed Demon", descRu: "Больше всего скоров собрано с Double Time или Nightcore.", descEn: "Most of your plays this year used Double Time or Nightcore." };
  } else if (avgAcc >= 97) {
    archetype = { ru: "Хирург точности", en: "Accuracy Surgeon", descRu: `Средняя точность ${avgAcc.toFixed(2)}% за год, промахи редки.`, descEn: `${avgAcc.toFixed(2)}% average accuracy this year, with few misses.` };
  } else if (isNightOwl) {
    archetype = { ru: "Ночной гриндер", en: "Night Grinder", descRu: "Больше трети скоров сделаны ночью, с 22:00 до 06:00 по UTC.", descEn: "Over a third of your plays happened between 22:00 and 06:00 UTC." };
  } else if (maxStreak >= 7) {
    archetype = { ru: "Железный стрик", en: "Streak Machine", descRu: `${maxStreak} дней подряд без пропусков.`, descEn: `${maxStreak} days in a row without a break.` };
  }

  return {
    year,
    scoresComplete,
    avgAccFromProfile: !scores.length,
    bestPlayAllTime,
    userId: profile.UserId,
    username: profile.Username,
    globalRank: profile.GlobalRank,
    countryRank: profile.CountryRank,
    region: (profile.Region || "").toUpperCase(),
    overallPP: Number(profile.OverallPP) || 0,
    avatarUrl: `${API_ORIGIN}/avatar/userid/${profile.UserId}?size=256`,
    bannerUrl: profile.BannerHash ? `${API_ORIGIN}/banner/userid/${profile.UserId}?v=${profile.BannerHash}` : null,
    playsInYear: scores.length,
    distinctMaps: mapCounts.size,
    playtimeSec,
    longestSessionSec,
    sessionCount,
    busiestDay,
    peakHour,
    avgPerActiveDay: scores.length / Math.max(daySet.size, 1),
    maxCombo,
    bestAcc,
    noMiss,
    sortedMarks,
    registeredYear,
    overallPlaycount: Number(profile.OverallPlaycount) || 0,
    top50InYearCount: top50InYear.length,
    activeDays: daySet.size,
    maxStreak,
    totalScore,
    months,
    isNightOwl,
    avgAcc,
    sOrSS,
    totalHits,
    hit300,
    hit100,
    hit50,
    hitMiss,
    bestPlay,
    sortedMods: sortedMods.slice(0, 5),
    favMod,
    topMap,
    archetype
  };
}

/* ---------- Slide Rendering ---------- */
function buildSlides(st) {
  const ru = lang === "ru";
  const mLabels = I18N[lang].months;
  const maxMonth = Math.max(...st.months, 1);

  const monthHtml = st.months
    .map((v, idx) => {
      const pct = Math.max(4, Math.round((v / maxMonth) * 100));
      const isPeak = v === maxMonth && v > 0;
      return `<div class="m-col"><div class="m-bar ${isPeak ? "peak" : ""}" style="height:${pct}%"></div><span class="m-lbl">${mLabels[idx]}</span></div>`;
    })
    .join("");

  const totalH = Math.max(st.totalHits, 1);
  const p300 = (st.hit300 / totalH) * 100;
  const p100 = (st.hit100 / totalH) * 100;
  const p50 = (st.hit50 / totalH) * 100;
  const pMiss = (st.hitMiss / totalH) * 100;

  const modsHtml = (st.sortedMods.length ? st.sortedMods : [["NoMod", st.playsInYear]])
    .map(([m, c], i) => `<span class="mod-pill ${i === 0 ? "top" : ""}">${m} ×${c}</span>`)
    .join("");

  const noData = st.playsInYear === 0;
  // Без данных за год нельзя утверждать «скоров нет», пока история
  // прочитана не до конца: 0 здесь означает «неизвестно».
  const unknownCount = noData && !st.scoresComplete;
  const bigStat = unknownCount
    ? `<div class="big-stat">?</div>`
    : `<div class="big-stat" data-count="${st.playsInYear}" data-prefix="${st.scoresComplete ? "" : "≥"}">${st.scoresComplete ? "" : "≥"}${fmtNum(st.playsInYear)}</div>`;
  const playsCaption = unknownCount
    ? I18N[lang].partialNoData(st.year)
    : noData
      ? I18N[lang].noScoresYear(st.year)
      : st.scoresComplete
        ? I18N[lang].playsYear
        : I18N[lang].playsYearPartial;
  const marksHtml = (st.sortedMarks || [])
    .map(([m, c], i) => `<span class="mod-pill ${i === 0 ? "top" : ""}">${m} ×${c}</span>`)
    .join("");
  const busiestLabel = st.busiestDay
    ? `${st.busiestDay.date.slice(8, 10)}.${st.busiestDay.date.slice(5, 7)} · ${st.busiestDay.count}`
    : "—";

  const bpMeta = beatmapMetaOf(st, st.bestPlay?.hash);
  const tmMeta = beatmapMetaOf(st, st.topMap?.[2]);
  const tmReplayed = (st.topMap?.[1] || 0) >= 2;

  return [
    // Slide 1: Activity
    `
      <div class="slide-kicker">01 // ${ru ? "АКТИВНОСТЬ" : "ACTIVITY"}</div>
      <h2 class="slide-title">${ru ? `Твой ${st.year} в цифрах` : `Your ${st.year} in numbers`}</h2>
      ${bigStat}
      <p class="stat-caption">${playsCaption}</p>
      <div class="kv-grid">
        <div class="kv-item">
          <div class="kv-label">${ru ? "Активных дней" : "Active Days"}</div>
          <div class="kv-val">${st.activeDays}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Макс. стрик" : "Best Streak"}</div>
          <div class="kv-val">${st.maxStreak} d</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Уникальных карт" : "Unique Maps"}</div>
          <div class="kv-val">${fmtNum(st.distinctMaps)}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Общий счёт" : "Total Score"}</div>
          <div class="kv-val">${fmtNum(st.totalScore)}</div>
        </div>
      </div>
      <div class="month-bars">${monthHtml}</div>
    `,
    // Slide 2: Time & Grind
    `
      <div class="slide-kicker">02 // ${ru ? "ВРЕМЯ В ИГРЕ" : "TIME IN GAME"}</div>
      <h2 class="slide-title">${ru ? "Сколько ты играл" : "How much you played"}</h2>
      <div class="big-stat compact">${fmtDuration(st.playtimeSec)}</div>
      <p class="stat-caption">${ru ? "оценка по паузам между скорами" : "estimated from gaps between scores"}</p>
      <div class="kv-grid">
        <div class="kv-item">
          <div class="kv-label">${ru ? "Длиннейшая сессия" : "Longest Session"}</div>
          <div class="kv-val">${fmtDuration(st.longestSessionSec)}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Самый загруженный день" : "Busiest Day"}</div>
          <div class="kv-val">${busiestLabel}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Пиковый час (UTC)" : "Peak Hour (UTC)"}</div>
          <div class="kv-val">${st.peakHour === null || st.peakHour === undefined ? "—" : `${String(st.peakHour).padStart(2, "0")}:00`}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Скоров в день" : "Plays / Day"}</div>
          <div class="kv-val">${st.avgPerActiveDay.toFixed(1)}</div>
        </div>
      </div>
    `,
    // Slide 3: Peak PP
    `
      <div class="slide-kicker">03 // ${ru ? "РЕКОРДЫ" : "RECORDS"}</div>
      <h2 class="slide-title">${ru ? "Лучший скор года" : "Best play of the year"}</h2>
      ${st.bestPlay ? `
        <div class="play-card" style="${mapCardStyle(bpMeta)}">
          <div class="play-map">${mapTitle(bpMeta, st.bestPlay.map)}</div>
          <div class="play-meta">
            <span class="rank-tag">${st.bestPlay.rank}</span>
            <span>${st.bestPlay.pp ? st.bestPlay.pp.toFixed(1) + " PP" : "—"}</span>
            <span>${st.bestPlay.acc.toFixed(2)}%</span>
            <span>${st.bestPlay.combo}x</span>
          </div>
          ${mapFacts(bpMeta) ? `<div class="play-facts">${mapFacts(bpMeta)}</div>` : ""}
          <div class="mod-pills">
            ${(st.bestPlay.mods.length ? st.bestPlay.mods : ["NoMod"]).map(m => `<span class="mod-pill">${m}</span>`).join("")}
          </div>
          ${bpMeta ? `<a class="map-link" href="${bpMeta.url}" target="_blank" rel="noopener noreferrer">${ru ? "Открыть карту" : "Open beatmap"}</a>` : ""}
        </div>
      ` : `<p class="stat-caption">${ru ? "Нет данных о скорах" : "No play data"}</p>`}
      ${st.bestPlayAllTime ? `<p class="stat-caption">${I18N[lang].bestPlayAllTime}</p>` : ""}
      <div class="kv-grid">
        <div class="kv-item">
          <div class="kv-label">${ru ? "Скоров в Top-50" : "Top-50 Plays"}</div>
          <div class="kv-val">${st.top50InYearCount}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Общий PP" : "Total PP"}</div>
          <div class="kv-val">${st.overallPP.toFixed(0)}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Макс. комбо" : "Max Combo"}</div>
          <div class="kv-val">${st.maxCombo ? `${fmtNum(st.maxCombo)}x` : "—"}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Лучшая точность" : "Best Accuracy"}</div>
          <div class="kv-val">${st.bestAcc ? `${st.bestAcc.toFixed(2)}%` : "—"}</div>
        </div>
      </div>
    `,
    // Slide 4: Precision
    `
      <div class="slide-kicker">04 // ${ru ? "ТОЧНОСТЬ" : "PRECISION"}</div>
      <h2 class="slide-title">${ru ? "Клики и аккуратность" : "Hits and accuracy"}</h2>
      <div class="big-stat" data-count="${st.avgAcc}" data-decimals="2" data-suffix="%">${st.avgAcc.toFixed(2)}%</div>
      <p class="stat-caption">${st.avgAccFromProfile ? I18N[lang].accOverall : (st.scoresComplete ? I18N[lang].accYear : I18N[lang].accYearPartial)}</p>
      <div class="hit-bar">
        <div class="hb-300" style="width:${p300}%"></div>
        <div class="hb-100" style="width:${p100}%"></div>
        <div class="hb-50" style="width:${p50}%"></div>
        <div class="hb-miss" style="width:${pMiss}%"></div>
      </div>
      <div class="kv-grid">
        <div class="kv-item">
          <div class="kv-label">${ru ? "Всего нажатий" : "Total Hits"}</div>
          <div class="kv-val">${fmtNum(st.totalHits)}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Без единого мисса" : "No-Miss Plays"}</div>
          <div class="kv-val">${fmtNum(st.noMiss)}</div>
        </div>
      </div>
      <div class="kv-label" style="margin-top:14px">${ru ? "Ранги за год" : "Ranks this year"}</div>
      <div class="mod-pills">${marksHtml || `<span class="mod-pill">—</span>`}</div>
    `,
    // Slide 5: Mods & Retries
    `
      <div class="slide-kicker">05 // ${ru ? "МОДЫ И РЕТРАИ" : "MODS AND RETRIES"}</div>
      <h2 class="slide-title">${ru ? "Что ты переигрывал" : "What you replayed"}</h2>
      <div class="play-card" style="${tmReplayed ? mapCardStyle(tmMeta) : ""}">
        <div class="kv-label">${ru ? "Самая частая карта года" : "Most replayed beatmap"}</div>
        ${tmReplayed ? `
          <div class="play-map">${mapTitle(tmMeta, st.topMap[0])}</div>
          <div class="mono-small" style="color:var(--lime)">${st.topMap[1]} ${ru ? "попыток" : "plays"}</div>
          ${mapFacts(tmMeta) ? `<div class="play-facts">${mapFacts(tmMeta)}</div>` : ""}
          ${tmMeta ? `<a class="map-link" href="${tmMeta.url}" target="_blank" rel="noopener noreferrer">${ru ? "Открыть карту" : "Open beatmap"}</a>` : ""}
        ` : `
          <div class="play-map">${ru ? "Переигровок нет" : "No replays"}</div>
          <div class="mono-small" style="color:var(--lime)">
            ${ru ? `Уникальных карт: ${fmtNum(st.distinctMaps)} · Скоров: ${fmtNum(st.playsInYear)}`
                 : `Unique maps: ${fmtNum(st.distinctMaps)} · Plays: ${fmtNum(st.playsInYear)}`}
          </div>
        `}
      </div>
      <div class="kv-label" style="margin-top:8px">${ru ? "Топ модов" : "Favorite mods"}</div>
      <div class="mod-pills">${modsHtml}</div>
    `,
    // Slide 6: Archetype
    `
      <div class="slide-kicker">06 // ${ru ? "СТИЛЬ ИГРЫ" : "PLAYSTYLE"}</div>
      <h2 class="slide-title">${ru ? "Твой архетип" : "Your archetype"}</h2>
      <div class="archetype-box">
        <div class="archetype-name">${ru ? st.archetype.ru : st.archetype.en}</div>
        <p class="archetype-desc">${ru ? st.archetype.descRu : st.archetype.descEn}</p>
      </div>
      <div class="kv-grid" style="margin-top:14px">
        <div class="kv-item">
          <div class="kv-label">${ru ? "В игре с" : "Playing Since"}</div>
          <div class="kv-val">${st.registeredYear || "—"}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Всего скоров" : "All-Time Plays"}</div>
          <div class="kv-val">${fmtNum(st.overallPlaycount)}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Время суток (UTC)" : "Time Window (UTC)"}</div>
          <div class="kv-val">${st.isNightOwl === null || st.isNightOwl === undefined ? "—" : (st.isNightOwl ? (ru ? "Ночь" : "Night") : (ru ? "День" : "Day"))}</div>
        </div>
        <div class="kv-item">
          <div class="kv-label">${ru ? "Регион" : "Region"}</div>
          <div class="kv-val">${st.region || "—"} #${st.countryRank || "?"}</div>
        </div>
      </div>
    `,
    // Slide 7: Share Poster
    `
      <div class="slide-kicker">07 // ${ru ? "ПОДЕЛИТЬСЯ" : "SHARE"}</div>
      <div id="share-poster" class="share-poster">
        ${st.bannerUrl ? `<div class="poster-banner" style="background-image:url('${st.bannerUrl}')"></div>` : ""}
        <div class="poster-top">
          <img class="poster-avatar" src="${st.avatarUrl}" alt="${st.username}" crossorigin="anonymous" />
          <div>
            <div style="font-family:var(--font-display);font-weight:800;font-size:18px">${st.username}</div>
            <div class="mono-small">#${st.globalRank} GLOBAL · ${st.overallPP.toFixed(0)} PP</div>
          </div>
        </div>
        <div class="poster-stats">
          <div class="poster-stat">
            <div class="kv-label">${st.year} PLAYS</div>
            <div class="kv-val">${st.scoresComplete ? "" : "≥"}${fmtNum(st.playsInYear)}</div>
          </div>
          <div class="poster-stat">
            <div class="kv-label">AVG ACC</div>
            <div class="kv-val">${st.avgAcc.toFixed(2)}%</div>
          </div>
          <div class="poster-stat">
            <div class="kv-label">TOP MOD</div>
            <div class="kv-val" style="color:var(--pink)">${st.favMod}</div>
          </div>
          <div class="poster-stat">
            <div class="kv-label">PEAK PLAY</div>
            <div class="kv-val" style="color:var(--lime)">${st.bestPlay && st.bestPlay.pp ? st.bestPlay.pp.toFixed(0) + " PP" : "—"}</div>
          </div>
          <div class="poster-stat">
            <div class="kv-label">BEST STREAK</div>
            <div class="kv-val">${st.maxStreak} d</div>
          </div>
          <div class="poster-stat">
            <div class="kv-label">IN-GAME</div>
            <div class="kv-val">${fmtDuration(st.playtimeSec)}</div>
          </div>
        </div>
        <div class="poster-foot">
          <span style="font-family:var(--font-display);font-size:12px;color:var(--lime)">${ru ? st.archetype.ru : st.archetype.en}</span>
          <span class="mono-small">OSU!DROID WRAPPED ${st.year}</span>
        </div>
      </div>
      <div class="share-actions">
        <button type="button" id="download-png-btn" class="btn-primary">${ru ? "Скачать PNG" : "Save PNG"}</button>
        <button type="button" id="copy-link-btn" class="btn-ghost">${ru ? "Копировать ссылку" : "Copy Link"}</button>
      </div>
    `
  ];
}

function renderSlide(index) {
  currentSlide = Math.max(0, Math.min(index, slidesData.length - 1));
  const stage = $("slide-stage");
  stage.innerHTML = slidesData[currentSlide];
  $("slide-counter").textContent = `${currentSlide + 1} / ${slidesData.length}`;

  // На первом слайде назад некуда, на последнем вперёд некуда.
  // visibility, а не display: иначе счётчик поедет с центра в край.
  const isFirst = currentSlide === 0;
  const isLast = currentSlide === slidesData.length - 1;
  $("prev-btn").classList.toggle("nav-hidden", isFirst);
  $("next-btn").classList.toggle("nav-hidden", isLast);

  const segs = $("progress-bars").children;
  for (let i = 0; i < segs.length; i++) {
    segs[i].className = "prog-seg" + (i < currentSlide ? " done" : i === currentSlide ? " active" : "");
  }

  if (window.gsap) {
    gsap.fromTo(stage.children, { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.35, stagger: 0.05, ease: "power2.out" });

    // Плавный счётчик для больших чисел
    const counter = stage.querySelector("[data-count]");
    const target = counter ? parseFloat(counter.dataset.count) : NaN;
    if (counter && !Number.isNaN(target)) {
      const dec = Number(counter.dataset.decimals || 0);
      const suffix = counter.dataset.suffix || "";
      const prefix = counter.dataset.prefix || "";
      const obj = { v: 0 };
      gsap.to(obj, {
        v: target,
        duration: 0.9,
        ease: "power2.out",
        onUpdate: () => {
          counter.textContent = prefix + (dec ? obj.v.toFixed(dec) : fmtNum(obj.v)) + suffix;
        },
      });
    }
  }

  playClick(currentSlide === slidesData.length - 1 ? 720 : 520);

  if (currentSlide === slidesData.length - 1) {
    if (window.confetti) {
      confetti({ particleCount: 55, spread: 65, origin: { y: 0.7 }, colors: ["#ff66aa", "#c8ff00", "#f4f1ea"] });
    }
    bindShareButtons();
  }
}

function bindShareButtons() {
  const dlBtn = $("download-png-btn");
  const cpBtn = $("copy-link-btn");
  if (dlBtn) {
    dlBtn.onclick = async () => {
      if (!window.html2canvas) return;
      dlBtn.disabled = true;
      try {
        const poster = $("share-poster");
        const cssWidth = poster.getBoundingClientRect().width || 400;
        // Фиксированного scale:2 даёт картинку шириной ~800px, это заметно мыло.
        // Считаем масштаб так, чтобы итог была около 1600px по ширине.
        const scale = Math.max(2, 1600 / cssWidth);
        const canvas = await html2canvas(poster, {
          backgroundColor: "#0e0e13",
          scale,
          useCORS: true,
          imageFormat: "png",
        });
        const link = document.createElement("a");
        link.download = `osudroid-wrapped-${wrappedStats.username}-${wrappedStats.year}.png`;
        link.href = canvas.toDataURL("image/png");
        link.click();
      } catch (_) {
        alert("PNG export failed: the avatar image could not be loaded.");
      } finally {
        dlBtn.disabled = false;
      }
    };
  }
  if (cpBtn) {
    cpBtn.onclick = async () => {
      const url = `${location.origin}${location.pathname}?user=${encodeURIComponent(wrappedStats.username)}&year=${wrappedStats.year}`;
      try {
        await navigator.clipboard.writeText(url);
        cpBtn.textContent = lang === "ru" ? "Скопировано!" : "Copied!";
      } catch (_) {
        // Clipboard API недоступна (не-HTTPS), показываем ссылку вручную
        window.prompt(lang === "ru" ? "Скопируй ссылку:" : "Copy the link:", url);
      }
    };
  }
}

function openStories(stats) {
  wrappedStats = stats;
  $("hdr-username").textContent = stats.username;
  $("hdr-rank").textContent = `#${stats.globalRank} · ${stats.year}`;
  $("hdr-avatar").src = stats.avatarUrl;

  slidesData = buildSlides(stats);
  const bars = $("progress-bars");
  bars.innerHTML = slidesData.map(() => `<div class="prog-seg"></div>`).join("");
  bars.style.gridTemplateColumns = `repeat(${slidesData.length}, 1fr)`;

  $("landing").classList.add("hidden");
  $("stories").classList.remove("hidden");
  renderSlide(0);
}

/* ---------- UI Events & Demo ---------- */
function showLoading(show, text = "", pct = 0) {
  $("loading-box").classList.toggle("hidden", !show);
  $("start-btn").disabled = show;
  if (text) $("loading-text").textContent = text;
  // Прогресс считается приблизительно и обязан оставаться в пределах 100%.
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  $("loader-fill").style.width = `${clamped}%`;
}

function showError(msg) {
  const box = $("error-box");
  box.textContent = msg;
  box.classList.toggle("hidden", !msg);
}

function applyLang(newLang) {
  lang = newLang;
  document.querySelectorAll(".lang-btn").forEach((b) => b.classList.toggle("active", b.dataset.lang === lang));
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (I18N[lang][key]) el.textContent = I18N[lang][key];
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (I18N[lang][key]) el.placeholder = I18N[lang][key];
  });
}

document.querySelectorAll(".lang-btn").forEach((btn) => {
  btn.addEventListener("click", () => applyLang(btn.dataset.lang));
});

$("search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const username = $("username-input").value.trim();
  const year = $("year-select").value;
  if (!username) return;

  try {
    const stats = await loadPlayerWrapped(username, year);
    showLoading(false);
    openStories(stats);
  } catch (err) {
    showLoading(false);
    const t = I18N[lang];
    if (err.message === "NOT_FOUND") showError(t.notFound);
    else if (err.message === "RATE_LIMIT") showError(t.rateLimit);
    else if (err.message === "NETWORK") showError(t.networkError);
    else showError(`Ошибка: ${err.message}`);
  }
});

$("demo-btn").addEventListener("click", () => {
  const demoStats = {
    year: $("year-select").value,
    scoresComplete: true,
    avgAccFromProfile: false,
    bestPlayAllTime: false,
    userId: 5455,
    username: "NeroYuki (Demo)",
    globalRank: 223,
    countryRank: 14,
    region: "VN",
    overallPP: 6846.89,
    avatarUrl: "https://new.osudroid.moe/api2/frontend/avatar/default?size=256",
    bannerUrl: null,
    playsInYear: 412,
    top50InYearCount: 18,
    activeDays: 74,
    maxStreak: 11,
    totalScore: 1894000000,
    distinctMaps: 176,
    playtimeSec: 41 * 3600 + 12 * 60,
    longestSessionSec: 2 * 3600 + 14 * 60,
    sessionCount: 96,
    busiestDay: { date: "2026-07-18", count: 26 },
    peakHour: 23,
    avgPerActiveDay: 5.6,
    maxCombo: 2841,
    bestAcc: 99.87,
    noMiss: 137,
    sortedMarks: [["SS", 12], ["S", 58], ["A", 174], ["B", 111], ["C", 52], ["D", 5]],
    registeredYear: 2015,
    overallPlaycount: 2959,
    months: [18, 25, 42, 31, 19, 27, 64, 53, 38, 44, 29, 22],
    isNightOwl: true,
    avgAcc: 96.42,
    sOrSS: 70,
    totalHits: 284510,
    hit300: 261200,
    hit100: 18900,
    hit50: 2410,
    hitMiss: 2000,
    bestPlay: {
      map: "Green Day - Bang Bang (Rita Summers) [Plasma's Expert]",
      pp: 393.4,
      acc: 96.04,
      rank: "S",
      combo: 1402,
      mods: ["HR", "CS"]
    },
    sortedMods: [["HR", 140], ["NoMod", 125], ["DT", 88], ["HD", 59]],
    favMod: "HR",
    topMap: ["Foreground Eclipse - Songs Compilation [I Won't Say Farewell]", 14],
    archetype: {
      ru: "Король ретраев",
      en: "Retry Warrior",
      descRu: "14 попыток на одной карте за год.",
      descEn: "14 retries on a single map this year."
    }
  };
  openStories(demoStats);
});

/* Navigation */
$("prev-btn").addEventListener("click", () => renderSlide(currentSlide - 1));
$("next-btn").addEventListener("click", () => renderSlide(currentSlide + 1));
$("tap-prev").addEventListener("click", () => renderSlide(currentSlide - 1));
$("tap-next").addEventListener("click", () => renderSlide(currentSlide + 1));
$("close-btn").addEventListener("click", () => {
  $("stories").classList.add("hidden");
  $("landing").classList.remove("hidden");
});
$("sound-btn").addEventListener("click", () => {
  sfxEnabled = !sfxEnabled;
  $("sound-btn").textContent = sfxEnabled ? "SFX: ON" : "SFX: OFF";
  if (sfxEnabled) playClick(660);
});

window.addEventListener("keydown", (e) => {
  if ($("stories").classList.contains("hidden")) return;
  const tag = e.target?.tagName;
  const onControl = tag === "BUTTON" || tag === "INPUT" || tag === "SELECT" || tag === "A";
  if (onControl && (e.key === " " || e.key === "Enter")) return; // не дублируем клик по кнопке
  if (e.key === "ArrowRight" || e.key === " ") renderSlide(currentSlide + 1);
  if (e.key === "ArrowLeft") renderSlide(currentSlide - 1);
  if (e.key === "Escape") $("close-btn").click();
});

// Touch Swipe
let touchStartX = 0;
$("stories").addEventListener("touchstart", (e) => { touchStartX = e.changedTouches[0].clientX; }, { passive: true });
$("stories").addEventListener("touchend", (e) => {
  const dx = e.changedTouches[0].clientX - touchStartX;
  if (Math.abs(dx) > 45) renderSlide(currentSlide + (dx < 0 ? 1 : -1));
});

// Auto-load from ?user=Username&year=2026
window.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(location.search);
  const u = params.get("user");
  const y = params.get("year");
  if (y && $("year-select").querySelector(`option[value="${y}"]`)) $("year-select").value = y;
  if (u) {
    $("username-input").value = u;
    $("search-form").dispatchEvent(new Event("submit"));
  }
});
