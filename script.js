"use strict";
/* Отрывки первых 12 секунд. Аудиофайлы хранятся локально или в sounds/ при наличии прав. */
const TITLES = [
  "Династия",
  "Пошлая Молли — Адская колыбельная",
  "A4 — Новогодняя",
  "Mia Boyka — Как бы не было зимы",
  "Патрик",
  "Знаешь ли ты",
  "Я тебя могну",
  "А снег идёт",
  "Лампочки",
  "Руки Вверх!",
  "Зима, холода",
  "Toxic — Знак",
  "ICEGERGERT — Банк",
  "Ты не бойся ночи",
  "Новый год к нам мчится",
  "Last Christmas",
  "Название уточняется",
  "Когда тебе звоню / Когда тебя хочу",
  "MACAN — Нас укроет ночь"
];
const TRACKS = TITLES.map((title,i) => ({ id:i+1, title, file:"Песня ("+(i+1)+").mp3", start:0, end:12 }));
const PLAYED_KEY = "ny-music-2027-played-final-v1";
const THEME_KEY = "ny-music-2027-theme";
const $ = id => document.getElementById(id);
const audio = $("audio");
const getStored = (key, fallback) => {
  try { const raw = localStorage.getItem(key); return raw === null ? fallback : JSON.parse(raw); }
  catch { return fallback; }
};
const saveStored = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} };
const pad = n => String(n).padStart(2, "0");
const formatTime = seconds => {
  const value = Math.max(0, Math.round(Number(seconds) || 0));
  return pad(Math.floor(value / 60)) + ":" + pad(value % 60);
};
function parseTime(value) {
  const s = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
  const match = /^(\d+):([0-5]\d(?:\.\d+)?)$/.exec(s);
  return match ? 60 * Number(match[1]) + Number(match[2]) : NaN;
}
function validTrack(track) {
  return Number.isFinite(track.start) && Number.isFinite(track.end) &&
    track.start >= 0 && track.end > track.start && track.end <= 36000;
}
const tracks = TRACKS.map(track=>({...track}));
const storedPlayed = getStored(PLAYED_KEY, []);
const played = new Set(Array.isArray(storedPlayed) ? storedPlayed.filter(id => Number.isInteger(id) && id >= 1 && id <= 19) : []);
const localFiles = new Map(), tiles = new Map();
let selected = null, activeToken = 0, phase = "idle", endTimer = null, animation = 0, targetStart = 0, targetEnd = 0, starting = false, waitingForSeek = false;
let activeURL = null, objectURL = null, fullMode = false;
const svg = id => '<svg aria-hidden="true"><use href="#i-' + id + '"/></svg>';
function setIcon(buttonUseId, id) { $(buttonUseId).setAttribute("href", "#i-" + id); }
function setStatus(text) { $("status").textContent = text; }
function updatePlayed() {
  $("completed").textContent = played.size;
  $("completionBar").style.width = (played.size / tracks.length * 100) + "%";
  saveStored(PLAYED_KEY, [...played]);
}
function updateTiles() {
  for (const track of tracks) {
    const tile = tiles.get(track.id);
    const isCurrent = selected?.id === track.id;
    tile.classList.toggle("selected", isCurrent);
    tile.classList.toggle("playing", isCurrent && phase === "playing");
    tile.classList.toggle("played", played.has(track.id));
    tile.querySelector(".duration").textContent = (track.end - track.start).toFixed(1).replace(/\.0$/, "") + " сек";
    tile.querySelector(".tile-icon").innerHTML = svg(isCurrent && phase === "playing" ? "pause" : played.has(track.id) ? "check" : "play");
    tile.setAttribute("aria-label", "Трек " + track.id + ", " + (played.has(track.id) ? "сыгран" : "воспроизвести"));
    tile.setAttribute("aria-pressed", String(isCurrent));
  }
}
function buildGrid() {
  $("grid").replaceChildren();
  for (const track of tracks) {
    const b = document.createElement("button");
    b.className = "tile"; b.type = "button";
    b.innerHTML = '<span class="num">' + pad(track.id) + '</span><span class="duration"></span><span class="tile-icon"></span>';
    b.addEventListener("click", () => {
      if (selected?.id === track.id && (phase === "playing" || phase === "loading")) pauseClip();
      else if (selected?.id === track.id && phase === "paused") resumeClip();
      else playClip(track);
    });
    tiles.set(track.id, b); $("grid").append(b);
  }
  updateTiles(); updatePlayed();
}
function updateControls() {
  const hasTrack = !!selected;
  $("play").disabled = !hasTrack;
  $("replay").disabled = !hasTrack;
  $("continue").disabled = !hasTrack || phase !== "finished" || fullMode || !Number.isFinite(audio.duration) || audio.duration <= selected.end + 0.05;
  $("stop").disabled = !hasTrack || phase === "stopped" || phase === "finished" || phase === "error";
  $("answer").disabled = !hasTrack;
  const engaged = phase === "playing" || phase === "loading";
  setIcon("playIcon", engaged ? "pause" : "play");
  $("playLabel").textContent = engaged ? "Пауза" : phase === "paused" ? "Продолжить" : "Играть";
  updateTiles();
}
function updateProgress(elapsed) {
  const span = Math.max(0.01, targetEnd - targetStart);
  const pct = Math.max(0, Math.min(100, elapsed / span * 100));
  $("clipBar").style.width = pct + "%";
  $("progress").setAttribute("aria-valuenow", String(Math.round(pct)));
  $("clock").textContent = formatTime(Math.max(0, Math.ceil(span - Math.max(0, elapsed) - .001)));
}
function clearTimers() {
  clearTimeout(endTimer); endTimer = null;
  if (animation) cancelAnimationFrame(animation);
  animation = 0;
}
function finishClip() {
  if (!selected || phase === "finished") return;
  phase = "finished"; starting = false; waitingForSeek = false;
  clearTimers(); audio.pause(); audio.muted = true;
  updateProgress(targetEnd-targetStart); played.add(selected.id); updatePlayed();
  setStatus(fullMode ? "Песня завершена" : "12 секунд прошло"); updateControls();
}
function tick() {
  if (phase !== "playing") return;
  const pos = audio.currentTime;
  if (pos >= targetEnd - 0.025 || audio.ended) { finishClip(); return; }
  updateProgress(Math.max(0, pos - targetStart));
  animation = requestAnimationFrame(tick);
}
function scheduleEnd() {
  clearTimers();
  if (phase !== "playing" || audio.paused || audio.seeking || waitingForSeek) return;
  const token = activeToken;
  const remaining = Math.max(0, targetEnd - audio.currentTime);
  endTimer = setTimeout(() => {
    if (token !== activeToken || phase !== "playing") return;
    if (audio.currentTime >= targetEnd - .045) finishClip();
    else scheduleEnd();
  }, Math.max(12, remaining * 1000));
  animation = requestAnimationFrame(tick);
}
function stopClip() {
  activeToken++; phase = "stopped"; starting = false; waitingForSeek = false;
  clearTimers(); audio.pause(); audio.muted = true;
  updateProgress(0); setStatus("Остановлено"); updateControls();
}
function errorClip(text, token = activeToken) {
  if (token !== activeToken) return;
  activeToken++; phase = "error"; starting = false; waitingForSeek = false;
  clearTimers(); audio.pause(); audio.muted = true;
  setStatus(text); updateControls();
}
function hideAnswer() {
  $("answerPanel").hidden = true; $("answer").setAttribute("aria-expanded", "false");
}
function resetSource(track) {
  if (objectURL) { URL.revokeObjectURL(objectURL); objectURL = null; }
  const file = localFiles.get(track.id);
  if (file) objectURL = URL.createObjectURL(file);
  activeURL = objectURL || "sounds/" + encodeURIComponent(track.file);
  audio.src = activeURL;
}
function alignClip() {
  if (!selected || (phase !== "loading" && phase !== "playing")) return;
  if (Number.isFinite(audio.duration)) {
    if (targetStart >= audio.duration || targetEnd > audio.duration + .05) {
      errorClip("Интервал выходит за длительность файла"); return;
    }
  }
  if (Math.abs(audio.currentTime - targetStart) > 0.06) {
    waitingForSeek = true;
    try { audio.currentTime = targetStart; } catch { errorClip("Не удалось перейти к началу отрывка"); }
  } else {
    waitingForSeek = audio.seeking;
  }
}
function onPlaying() {
  if (!selected || (phase !== "loading" && phase !== "playing")) { audio.pause(); return; }
  if (starting && Math.abs(audio.currentTime - targetStart) > 0.10) {
    audio.muted = true; alignClip(); return;
  }
  if (waitingForSeek || audio.seeking) return;
  starting = false; phase = "playing"; audio.muted = false;
  setStatus(fullMode ? "Играет песня" : "Играет отрывок"); updateControls(); scheduleEnd();
}
function playPromise(token) {
  try {
    const promise = audio.play();
    if (promise?.catch) promise.catch(err => {
      if (token !== activeToken || phase === "paused" || phase === "stopped") return;
      if (err?.name === "NotAllowedError") errorClip("Нажмите «Играть» ещё раз", token);
      else errorClip("Не удалось открыть файл. Выберите файл кнопкой папки.", token);
    });
  } catch { errorClip("Не удалось открыть файл", token); }
}
function playClip(track) {
  if (!validTrack(track)) { setStatus("Проверьте начало и конец отрывка"); return; }
  activeToken++; const token = activeToken;
  clearTimers(); phase = "loading"; audio.pause(); audio.muted = true;
  selected = track; fullMode = false; targetStart = track.start; targetEnd = track.end;
  starting = true; waitingForSeek = true; hideAnswer();
  $("nowTitle").textContent = "Трек " + pad(track.id);
  setStatus("Загрузка отрывка…"); updateProgress(0); updateControls();
  resetSource(track);
  // Safari: play() runs directly in the user gesture, with audio muted until
  // metadata+seek confirm the requested beginning. Never play the intro by mistake.
  try { audio.currentTime = targetStart; } catch {}
  playPromise(token);
}
function continueFullSong() {
  if (!selected || phase !== "finished" || fullMode || !Number.isFinite(audio.duration) || audio.duration <= selected.end + 0.05) return;
  activeToken++; const token = activeToken;
  clearTimers(); phase = "loading"; fullMode = true;
  targetStart = selected.end; targetEnd = audio.duration;
  audio.muted = true; starting = true; waitingForSeek = true;
  setStatus("Продолжаем песню…"); updateProgress(0); updateControls();
  try {
    audio.currentTime = targetStart;
    waitingForSeek = audio.seeking;
  } catch { errorClip("Не удалось продолжить песню", token); return; }
  playPromise(token);
}
function pauseClip() {
  if (phase !== "playing" && phase !== "loading") return;
  activeToken++; phase = "paused"; starting = false; waitingForSeek = false;
  clearTimers(); audio.pause(); audio.muted = true;
  setStatus("Пауза"); updateControls();
}
function resumeClip() {
  if (!selected) return;
  if (!Number.isFinite(audio.duration) || audio.currentTime < targetStart - .05 || audio.currentTime >= targetEnd - .025) {
    playClip(selected); return;
  }
  activeToken++; phase = "loading"; starting = false; waitingForSeek = false;
  audio.muted = true; setStatus("Продолжаем…"); updateControls(); playPromise(activeToken);
}
audio.addEventListener("loadedmetadata", () => {
  if (phase !== "loading" || !starting) return;
  alignClip();
  if (phase === "error") return;
  if (!audio.paused && !waitingForSeek) onPlaying();
});
audio.addEventListener("seeked", () => {
  if (phase !== "loading" && phase !== "playing") return;
  waitingForSeek = false;
  if (!audio.paused) onPlaying();
});
audio.addEventListener("playing", onPlaying);
audio.addEventListener("waiting", () => { if (phase === "playing") clearTimers(); });
audio.addEventListener("timeupdate", () => {
  if (phase !== "playing") return;
  if (audio.currentTime >= targetEnd - .025) finishClip();
  else updateProgress(audio.currentTime - targetStart);
});
audio.addEventListener("ended", () => { if (phase === "playing") finishClip(); });
audio.addEventListener("error", () => {
  if (phase === "loading" || phase === "playing") errorClip("Файл не найден. Добавьте его в sounds или нажмите папку.");
});
$("play").addEventListener("click", () => {
  if (!selected) return;
  if (phase === "playing" || phase === "loading") pauseClip();
  else if (phase === "paused") resumeClip();
  else playClip(selected);
});
$("replay").addEventListener("click", () => { if (selected) playClip(selected); });
$("continue").addEventListener("click", continueFullSong);
$("stop").addEventListener("click", stopClip);
$("answer").addEventListener("click", () => {
  if (!selected) return;
  const open = $("answerPanel").hidden;
  $("answerText").textContent = selected.title || "Название пока не указано";
  $("answerPanel").hidden = !open; $("answer").setAttribute("aria-expanded", String(open));
});
function setTheme(theme) {
  theme = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  setIcon("themeIcon", theme === "dark" ? "sun" : "moon");
  saveStored(THEME_KEY, theme);
}
$("theme").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
function assignFile(id, file) {
  if (!file) return;
  if (selected?.id === id && (phase === "loading" || phase === "playing" || phase === "paused")) stopClip();
  localFiles.set(id, file);
}
function autoAssignFiles(files) {
  let assigned = 0;
  for (const file of files) {
    let track = tracks.find(t => t.file.toLowerCase() === file.name.toLowerCase());
    if (!track) { const m = /^(?:0?([1-9])|(1[0-9]))(?:[_. -]|$)/.exec(file.name); if (m) track = tracks[Number(m[1] || m[2]) - 1]; }
    if (!track) continue;
    assignFile(track.id, file); assigned++;
  }
  return assigned;
}
$("filePicker").addEventListener("click", () => $("importFiles").click());
$("importFiles").addEventListener("change", event => {
  const files = Array.from(event.target.files || []);
  const assigned = autoAssignFiles(files);
  setStatus(assigned === 19 || localFiles.size === 19 ? "Все 19 песен подключены" : "Подключено " + localFiles.size + " из 19");
  $("filePicker").classList.toggle("loaded", localFiles.size === 19);
  event.target.value = "";
});
$("reset").addEventListener("click", () => {
  if (confirm("Сбросить отметки сыгранных треков? Файлы и настройки останутся.")) {
    if (selected) stopClip(); played.clear(); updatePlayed(); updateTiles();
  }
});
document.addEventListener("keydown", event => {
  if (event.target.matches("input,textarea,select") || event.repeat) return;
  if (event.code === "Space" && !event.target.matches("button")) { event.preventDefault(); if (selected) $("play").click(); }
  else if (event.key === "Escape" && selected) { event.preventDefault(); stopClip(); }
  else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    event.preventDefault(); const index = selected ? selected.id - 1 : -1;
    const next = (index + (event.key==="ArrowRight"?1:-1) + tracks.length) % tracks.length;
    tiles.get(tracks[next].id).focus();
  }
});
window.addEventListener("pagehide", () => { if (selected) stopClip(); else audio.pause(); });
setTheme(getStored(THEME_KEY, "dark")); buildGrid(); updateControls();
