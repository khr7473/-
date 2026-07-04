const canvas = document.getElementById("playlistCanvas");
const ctx = canvas.getContext("2d");
const saveState = document.getElementById("saveState");
const trackList = document.getElementById("trackList");
const guide = document.getElementById("guide");

const W = canvas.width;
const H = canvas.height;
const imageCache = new Map();
const CANVAS_SANS = '"Pretendard", "SUIT", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", system-ui, sans-serif';
const CANVAS_SERIF = '"Gowun Batang", "Noto Serif KR", "AppleMyungjo", serif';

function copyTrack(data = {}) {
  return {
    title: data.title || "",
    artist: data.artist || "",
    lyric: data.lyric || "",
    youtubeUrl: data.youtubeUrl || "",
    audio: data.audio || "",
    start: Number(data.start) || 0,
    duration: Math.max(3, Number(data.duration) || 18),
    cover: data.cover || "",
    accent: data.accent || "#ffffff",
    panelColor: data.panelColor || "#171717",
    buttonColor: data.buttonColor || "#ffffff"
  };
}

const defaultTracks = [1, 2, 3, 4, 5].map((n) => copyTrack({
  title: `곡 ${String(n).padStart(2, "0")}`,
  artist: "",
  lyric: "",
  start: 0,
  duration: 18,
  accent: "#ffffff",
  panelColor: "#171717",
  buttonColor: "#ffffff"
}));

const state = {
  playlistTitle: "",
  tracks: defaultTracks.map(copyTrack),
  currentIndex: 0,
  playing: false,
  pendingPlay: false,
  loadedVideoId: "",
  busy: false,
  exportJob: null,
  pausedProgress: 0
};

let autoTimer = null;
let playStartMs = 0;
const localAudio = new Audio();
localAudio.preload = "auto";
localAudio.crossOrigin = "anonymous";

function buildYouTubeEmbedSrc(videoId, startSeconds = 0) {
  const start = Math.max(0, Math.floor(Number(startSeconds) || 0));
  const params = new URLSearchParams({
    autoplay: "1",
    mute: "0",
    playsinline: "1",
    rel: "0",
    controls: "1",
    modestbranding: "1",
    enablejsapi: "1",
    start: String(start)
  });

  // YouTube 오류 153은 referrer/origin이 비어 있으면 자주 발생한다.
  // GitHub Pages처럼 http/https 주소가 있을 때만 origin을 붙인다. file://에서는 origin이 null이라 붙이지 않는다.
  if (window.location && /^https?:$/.test(window.location.protocol)) {
    params.set("origin", window.location.origin);
  }

  return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
}

function stopYoutubeEmbed() {
  const holder = document.getElementById("youtubePlayer");
  if (!holder) return;
  holder.classList.remove("is-active");
  holder.innerHTML = "";
}

function startYoutubeEmbed(videoId, startSeconds = 0) {
  if (!videoId) return false;
  const holder = document.getElementById("youtubePlayer");
  if (!holder) return false;

  const isLocalFile = window.location && window.location.protocol === "file:";
  const iframe = document.createElement("iframe");
  iframe.width = "320";
  iframe.height = "180";
  iframe.src = buildYouTubeEmbedSrc(videoId, startSeconds);
  iframe.title = "YouTube audio player";
  iframe.allow = "autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.setAttribute("frameborder", "0");
  iframe.setAttribute("allowfullscreen", "");

  holder.innerHTML = `
    <div class="yt-mini-head">
      <span>YOUTUBE AUDIO</span>
      <small>${isLocalFile ? "오류 153이 뜨면 GitHub Pages나 로컬 서버에서 열어 주세요." : "소리가 나지 않으면 여기의 ▶를 한 번 눌러 주세요."}</small>
    </div>
  `;
  holder.appendChild(iframe);
  holder.classList.add("is-active");
  return true;
}

function stopLocalAudio() {
  try {
    localAudio.pause();
    localAudio.removeAttribute("src");
    localAudio.load();
  } catch (_) {}
}

function waitForAudioReady(audio) {
  return new Promise((resolve, reject) => {
    if (audio.readyState >= 1) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("audio metadata timeout"));
    }, 5000);
    const cleanup = () => {
      window.clearTimeout(timer);
      audio.removeEventListener("loadedmetadata", onReady);
      audio.removeEventListener("canplay", onReady);
      audio.removeEventListener("error", onError);
    };
    const onReady = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("audio load error")); };
    audio.addEventListener("loadedmetadata", onReady, { once: true });
    audio.addEventListener("canplay", onReady, { once: true });
    audio.addEventListener("error", onError, { once: true });
  });
}

async function startAudioFile(track, startSeconds = 0) {
  if (!track || !track.audio) return false;
  stopYoutubeEmbed();
  stopLocalAudio();
  localAudio.src = track.audio;
  localAudio.volume = 1;
  localAudio.load();
  await waitForAudioReady(localAudio);
  const safeStart = clamp(Number(startSeconds) || 0, 0, Math.max(0, (localAudio.duration || 0) - .05));
  try { localAudio.currentTime = safeStart; } catch (_) {}
  await localAudio.play();
  return true;
}

function setStatus(text) {
  saveState.textContent = text;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function safeColor(value, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || "")) ? value : fallback;
}

function roundedRect(x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillRounded(x, y, w, h, r, fill) {
  roundedRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRounded(x, y, w, h, r, stroke, line = 2) {
  roundedRect(x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = line;
  ctx.stroke();
}

function setFont(size, weight = "400", family = CANVAS_SANS) {
  ctx.font = `${weight} ${size}px ${family}`;
}

function fitText(text, maxWidth, startSize, minSize, weight = "400", family = CANVAS_SANS) {
  let size = startSize;
  const value = String(text || "");
  while (size > minSize) {
    setFont(size, weight, family);
    if (ctx.measureText(value).width <= maxWidth) return size;
    size -= 2;
  }
  return minSize;
}

function drawText(text, x, y, maxWidth, size, options = {}) {
  const value = String(text || "");
  if (!value) return;
  const weight = options.weight || "400";
  const family = options.family || CANVAS_SANS;
  const align = options.align || "left";
  const color = options.color || "#181416";
  const minSize = options.minSize || Math.max(14, size - 18);
  const finalSize = options.fit === false ? size : fitText(value, maxWidth, size, minSize, weight, family);

  ctx.save();
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  setFont(finalSize, weight, family);
  let display = value;
  while (ctx.measureText(display).width > maxWidth && display.length > 1) {
    display = display.slice(0, -2) + "…";
  }
  ctx.fillText(display, x, y);
  ctx.restore();
}

function parseYouTubeId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0] || "";
      return /^[a-zA-Z0-9_-]{11}/.test(id) ? id.slice(0, 11) : "";
    }
    const v = url.searchParams.get("v");
    if (v && /^[a-zA-Z0-9_-]{11}/.test(v)) return v.slice(0, 11);
    const parts = url.pathname.split("/").filter(Boolean);
    const keys = ["embed", "shorts", "live"];
    for (const key of keys) {
      const idx = parts.indexOf(key);
      if (idx >= 0 && parts[idx + 1] && /^[a-zA-Z0-9_-]{11}/.test(parts[idx + 1])) {
        return parts[idx + 1].slice(0, 11);
      }
    }
  } catch (_) {
    return "";
  }
  return "";
}

function hasPlayableUrl(track) {
  return !!parseYouTubeId(track && track.youtubeUrl);
}

function hasAudioFile(track) {
  return !!(track && track.audio);
}

function hasAnySoundSource(track) {
  return hasAudioFile(track) || hasPlayableUrl(track);
}

function findPlayableIndex(startIndex = 0, direction = 1) {
  const len = state.tracks.length;
  for (let step = 0; step < len; step++) {
    const idx = (startIndex + step * direction + len * 2) % len;
    if (hasAnySoundSource(state.tracks[idx])) return idx;
  }
  return -1;
}

function findYouTubeIndex(startIndex = 0, direction = 1) {
  const len = state.tracks.length;
  for (let step = 0; step < len; step++) {
    const idx = (startIndex + step * direction + len * 2) % len;
    if (hasPlayableUrl(state.tracks[idx])) return idx;
  }
  return -1;
}

function getImage(src) {
  if (!src) return null;
  if (imageCache.has(src)) return imageCache.get(src);
  const img = new Image();
  img.decoding = "async";
  if (!src.startsWith("data:")) img.crossOrigin = "anonymous";
  img.src = src;
  imageCache.set(src, img);
  img.onload = () => drawOnce();
  img.onerror = () => drawOnce();
  return img;
}

function drawImageCover(img, x, y, w, h) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function drawBackground(track) {
  const cover = getImage(track.cover);
  ctx.fillStyle = "#080808";
  ctx.fillRect(0, 0, W, H);

  if (cover && cover.complete && cover.naturalWidth) {
    ctx.save();
    ctx.filter = "blur(52px) saturate(110%) contrast(102%)";
    drawImageCover(cover, -170, -170, W + 340, H + 340);
    ctx.restore();
  } else {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#eeeeee");
    g.addColorStop(.5, "#575757");
    g.addColorStop(1, "#070707");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, "rgba(255,255,255,.22)");
  shade.addColorStop(.48, "rgba(0,0,0,.08)");
  shade.addColorStop(1, "rgba(0,0,0,.82)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalAlpha = .10;
  ctx.fillStyle = "#fff";
  for (let i = 0; i < 120; i++) {
    const x = (i * 151) % W;
    const y = (i * 89) % H;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function drawMainCover(track, accent) {
  const cover = getImage(track.cover);
  const frameX = 92;
  const frameY = 124;
  const frameW = 896;
  const frameH = 896;

  ctx.save();
  ctx.shadowColor = accent;
  ctx.shadowBlur = 20;
  strokeRounded(frameX, frameY, frameW, frameH, 2, "rgba(255,255,255,.78)", 3);
  ctx.restore();

  ctx.save();
  roundedRect(frameX + 20, frameY + 20, frameW - 40, frameH - 40, 2);
  ctx.clip();
  if (cover && cover.complete && cover.naturalWidth) {
    drawImageCover(cover, frameX + 20, frameY + 20, frameW - 40, frameH - 40);
  } else {
    ctx.fillStyle = "rgba(255,255,255,.15)";
    ctx.fillRect(frameX + 20, frameY + 20, frameW - 40, frameH - 40);
    drawText("커버 이미지", W / 2, frameY + frameH / 2 - 24, 720, 48, {
      align: "center", weight: "700", color: "rgba(255,255,255,.70)", family: CANVAS_SANS
    });
  }
  ctx.restore();
}

function drawProgressBar(progress, accent, buttonColor) {
  const barX = 126;
  const barY = 1485;
  const barW = 828;
  const barH = 7;
  const pos = clamp(progress, 0, 1);

  ctx.save();
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  fillRounded(barX, barY, barW, barH, 999, "rgba(255,255,255,.28)");
  fillRounded(barX, barY, Math.max(barH, barW * pos), barH, 999, buttonColor);
  ctx.beginPath();
  ctx.arc(barX + barW * pos, barY + barH / 2, 13, 0, Math.PI * 2);
  ctx.fillStyle = buttonColor;
  ctx.fill();
  ctx.restore();
}

function drawTriangle(cx, cy, size, direction, color) {
  ctx.beginPath();
  if (direction === "left") {
    ctx.moveTo(cx + size * .48, cy - size * .58);
    ctx.lineTo(cx + size * .48, cy + size * .58);
    ctx.lineTo(cx - size * .55, cy);
  } else {
    ctx.moveTo(cx - size * .48, cy - size * .58);
    ctx.lineTo(cx - size * .48, cy + size * .58);
    ctx.lineTo(cx + size * .55, cy);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawControls(accent, buttonColor, isPlaying) {
  const y = 1616;
  const color = buttonColor;
  const prevCenter = 430;
  const playCenter = 540;
  const nextCenter = 650;
  const small = 30;
  const big = 56;

  ctx.save();
  ctx.fillStyle = color;
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;

  // previous: ◀◀
  drawTriangle(prevCenter - 15, y, small, "left", color);
  drawTriangle(prevCenter + 15, y, small, "left", color);

  // play / pause
  if (isPlaying) {
    const barW = 14;
    const barH = 58;
    const gap = 15;
    fillRounded(playCenter - gap - barW, y - barH / 2, barW, barH, 3, color);
    fillRounded(playCenter + gap, y - barH / 2, barW, barH, 3, color);
  } else {
    drawTriangle(playCenter + 4, y, big, "right", color);
  }

  // next: ▶▶
  drawTriangle(nextCenter - 15, y, small, "right", color);
  drawTriangle(nextCenter + 15, y, small, "right", color);
  ctx.restore();
}

function drawScene(track, progress) {
  const accent = safeColor(track.accent, "#ffffff");
  const panelColor = safeColor(track.panelColor, "#171717");
  const buttonColor = safeColor(track.buttonColor, "#ffffff");

  drawBackground(track);
  drawMainCover(track, accent);

  ctx.save();
  ctx.fillStyle = panelColor;
  ctx.globalAlpha = .50;
  fillRounded(86, 1084, 908, 610, 24, panelColor);
  ctx.globalAlpha = 1;
  strokeRounded(86, 1084, 908, 610, 24, "rgba(255,255,255,.20)", 2);
  ctx.restore();

  let topY = 1154;
  if (state.playlistTitle) {
    drawText(state.playlistTitle, W / 2, topY, 810, 33, {
      align: "center", weight: "700", color: "rgba(255,255,255,.78)", family: CANVAS_SANS, minSize: 20
    });
    topY += 88;
  }

  drawText(track.title || `곡 ${String(state.currentIndex + 1).padStart(2, "0")}`, W / 2, topY, 840, 70, {
    align: "center", weight: "700", color: buttonColor, family: CANVAS_SERIF, minSize: 36
  });
  drawText(track.artist || "", W / 2, topY + 86, 780, 34, {
    align: "center", weight: "600", color: "rgba(255,255,255,.82)", family: CANVAS_SANS, minSize: 22
  });
  drawText(track.lyric || "", W / 2, topY + 142, 760, 28, {
    align: "center", weight: "400", color: "rgba(255,255,255,.72)", family: CANVAS_SERIF, minSize: 20
  });

  drawProgressBar(progress, accent, buttonColor);
  drawControls(accent, buttonColor, state.playing || state.pendingPlay || !!state.exportJob);
}

function currentTrack() {
  return state.tracks[state.currentIndex] || state.tracks[0];
}

function getLiveProgress() {
  if (!state.playing) return state.pausedProgress || 0;
  const track = currentTrack();
  const duration = Math.max(1, Number(track.duration) || 1);
  return clamp((performance.now() - playStartMs) / (duration * 1000), 0, 1);
}

function drawOnce() {
  if (state.exportJob) {
    const job = state.exportJob;
    const list = job.tracks && job.tracks.length ? job.tracks : state.tracks;
    const elapsed = (performance.now() - job.startedAt) / 1000;
    let cursor = 0;
    let idx = 0;
    for (let i = 0; i < list.length; i++) {
      const d = Math.max(1, Number(list[i].duration) || 1);
      if (elapsed <= cursor + d) { idx = i; break; }
      cursor += d;
      idx = i;
    }
    const track = list[idx];
    const duration = Math.max(1, Number(track.duration) || 1);
    drawScene(track, clamp((elapsed - cursor) / duration, 0, 1));
  } else {
    drawScene(currentTrack(), getLiveProgress());
  }
}

function draw() {
  drawOnce();
  requestAnimationFrame(draw);
}

function updateCurrentCard() {
  document.querySelectorAll(".track-card").forEach((card, idx) => {
    card.classList.toggle("is-current", idx === state.currentIndex);
  });
}

function setBusy(on) {
  state.busy = on;
  document.querySelectorAll("button").forEach((el) => {
    el.disabled = on;
  });
}

function clearAutoTimer() {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = null;
}

function scheduleAutoNext() {
  clearAutoTimer();
  const duration = Math.max(1, Number(currentTrack().duration) || 1);
  const left = Math.max(0.35, duration * (1 - getLiveProgress()));
  autoTimer = setTimeout(() => nextTrack(true), left * 1000 + 160);
}

async function playTrack(index = state.currentIndex, resumeProgress = 0) {
  let target = clamp(index, 0, state.tracks.length - 1);
  if (!hasAnySoundSource(state.tracks[target])) {
    const firstPlayable = findPlayableIndex(target, 1);
    if (firstPlayable === -1) {
      state.playing = false;
      state.pendingPlay = false;
      state.pausedProgress = 0;
      clearAutoTimer();
      stopYoutubeEmbed();
      stopLocalAudio();
      setStatus("음원 또는 URL 필요");
      return false;
    }
    target = firstPlayable;
  }

  state.currentIndex = target;
  const track = currentTrack();
  const duration = Math.max(1, Number(track.duration) || 1);
  const start = Math.max(0, Number(track.start) || 0);
  const offset = clamp(Number(resumeProgress) || 0, 0, .98);

  updateCurrentCard();
  clearAutoTimer();
  state.pendingPlay = true;
  state.playing = false;
  state.pausedProgress = offset;

  try {
    if (hasAudioFile(track)) {
      setStatus("음원 파일 재생 중");
      await startAudioFile(track, start + offset * duration);
    } else {
      const videoId = parseYouTubeId(track.youtubeUrl);
      state.loadedVideoId = videoId;
      setStatus(window.location.protocol === "file:" ? "로컬 파일에서는 YouTube 오류 153이 날 수 있음" : "YouTube 플레이어 여는 중");
      const ok = startYoutubeEmbed(videoId, start + offset * duration);
      if (!ok) throw new Error("youtube embed failed");
      window.setTimeout(() => {
        if (state.playing) setStatus(window.location.protocol === "file:" ? "GitHub Pages나 로컬 서버에서 다시 열어 주세요" : "소리가 나지 않으면 오른쪽 아래 YouTube 플레이어의 ▶를 눌러 주세요");
      }, 1800);
    }
  } catch (error) {
    console.error(error);
    state.playing = false;
    state.pendingPlay = false;
    state.pausedProgress = 0;
    clearAutoTimer();
    setStatus("재생 실패");
    return false;
  }

  state.pendingPlay = false;
  state.playing = true;
  playStartMs = performance.now() - offset * duration * 1000;
  scheduleAutoNext();
  if (hasAudioFile(track)) setStatus("재생 중");
  return true;
}


function resumeOrPlay() {
  let target = state.currentIndex;
  if (!hasAnySoundSource(currentTrack())) {
    const found = findPlayableIndex(target, 1);
    if (found === -1) {
      setStatus("URL 필요");
      return;
    }
    target = found;
  }
  playTrack(target, state.pausedProgress || 0);
}

function pauseTrack() {
  if (state.playing) state.pausedProgress = getLiveProgress();
  state.playing = false;
  state.pendingPlay = false;
  clearAutoTimer();
  stopYoutubeEmbed();
  stopLocalAudio();
  setStatus("정지됨");
}

function nextPlayableIndex(from, direction = 1) {
  const len = state.tracks.length;
  for (let step = 1; step <= len; step++) {
    const idx = (from + step * direction + len * 2) % len;
    if (hasAnySoundSource(state.tracks[idx])) return idx;
  }
  return (from + direction + len) % len;
}

function nextTrack(auto = false) {
  if (auto && !state.playing) return;
  const wasPlaying = state.playing;
  const next = wasPlaying ? nextPlayableIndex(state.currentIndex, 1) : (state.currentIndex + 1) % state.tracks.length;
  state.currentIndex = next;
  state.pausedProgress = 0;
  updateCurrentCard();
  if (wasPlaying || auto) playTrack(next, 0);
  else setStatus(`곡 ${String(next + 1).padStart(2, "0")}`);
}

function prevTrack() {
  const wasPlaying = state.playing;
  const prev = wasPlaying ? nextPlayableIndex(state.currentIndex, -1) : (state.currentIndex - 1 + state.tracks.length) % state.tracks.length;
  state.currentIndex = prev;
  state.pausedProgress = 0;
  updateCurrentCard();
  if (wasPlaying) playTrack(prev, 0);
  else setStatus(`곡 ${String(prev + 1).padStart(2, "0")}`);
}

function buildTrackEditor() {
  trackList.innerHTML = "";
  state.tracks.forEach((track, index) => {
    const card = document.createElement("section");
    card.className = "track-card";
    if (index === state.currentIndex) card.classList.add("is-current");
    card.innerHTML = `
      <div class="track-top">
        <h2 class="track-title"><span class="track-num">${String(index + 1).padStart(2, "0")}</span> 곡 설정</h2>
        <span class="now-badge">선택됨</span>
      </div>
      <div class="track-grid">
        <label class="wide"><span>곡 이름</span><input data-key="title" type="text" value="${escapeAttr(track.title)}" placeholder="곡 이름"></label>
        <label class="wide"><span>아티스트</span><input data-key="artist" type="text" value="${escapeAttr(track.artist)}" placeholder="아티스트 이름"></label>
        <label class="wide"><span>가사 한 줄</span><input data-key="lyric" type="text" value="${escapeAttr(track.lyric)}" placeholder="곡이 바뀔 때 함께 바뀌는 문장"></label>
        <div class="wide mini-file">
          <label>음원 파일<input data-file="audio" type="file" accept="audio/*"></label>
          <p class="tiny-note inline-note">음원 파일이 있으면 YouTube보다 전환과 저장이 안정적입니다.</p>
        </div>
        <label class="wide"><span>YouTube URL</span><input data-key="youtubeUrl" type="url" value="${escapeAttr(track.youtubeUrl)}" placeholder="https://youtu.be/..."></label>
        <label><span>하이라이트 시작 초</span><input data-key="start" type="number" min="0" step="1" value="${Number(track.start) || 0}"></label>
        <label><span>재생 길이 초</span><input data-key="duration" type="number" min="3" step="1" value="${Number(track.duration) || 18}"></label>
        <label><span>빛 색상</span><input data-key="accent" type="color" value="${escapeAttr(safeColor(track.accent, "#ffffff"))}"></label>
        <label><span>패널 색상</span><input data-key="panelColor" type="color" value="${escapeAttr(safeColor(track.panelColor, "#171717"))}"></label>
        <label><span>버튼 색상</span><input data-key="buttonColor" type="color" value="${escapeAttr(safeColor(track.buttonColor, "#ffffff"))}"></label>
        <div class="wide mini-file">
          <label>커버 파일<input data-file="cover" type="file" accept="image/*"></label>
          <input data-key="cover" type="url" value="${isDataUrl(track.cover) ? "" : escapeAttr(track.cover)}" placeholder="커버 이미지 URL">
        </div>
        <p class="wide tiny-note">커버 이미지는 원본 색을 유지하고, 같은 이미지를 확대·블러 처리해서 배경으로 씁니다.</p>
      </div>
    `;

    card.addEventListener("click", (event) => {
      if (event.target.matches("input, label")) return;
      state.currentIndex = index;
      state.pausedProgress = 0;
      updateCurrentCard();
      setStatus(`곡 ${String(index + 1).padStart(2, "0")}`);
    });

    card.querySelectorAll("input[data-key]").forEach((input) => {
      input.addEventListener("input", () => {
        const key = input.dataset.key;
        const value = input.type === "number" ? Number(input.value) : input.value;
        state.tracks[index][key] = value;
        if (key === "cover") imageCache.delete(value);
      });
    });

    card.querySelectorAll("input[data-file]").forEach((input) => {
      input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const key = input.dataset.file;
          state.tracks[index][key] = reader.result;
          if (key === "cover") imageCache.delete(reader.result);
          buildTrackEditor();
          setStatus(key === "audio" ? "음원 불러옴" : "커버 불러옴");
        };
        reader.readAsDataURL(file);
      });
    });

    trackList.appendChild(card);
  });
}

function escapeAttr(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function isDataUrl(value) {
  return String(value || "").startsWith("data:");
}

function downloadBlob(blob, filename) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
    link.remove();
  }, 1000);
}

function getMp4MimeType() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  const candidates = [
    'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
    'video/mp4;codecs="avc1.42E01E"',
    "video/mp4;codecs=h264",
    "video/mp4"
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function getWebmMimeType() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function playableTracks() {
  return state.tracks.filter(hasAnySoundSource);
}

function totalPlayableDuration() {
  const list = playableTracks();
  return list.reduce((sum, track) => sum + Math.max(1, Number(track.duration) || 1), 0);
}

function savePng() {
  try {
    canvas.toBlob((blob) => {
      if (!blob) {
        setStatus("PNG 실패");
        return;
      }
      downloadBlob(blob, "pair-playlist.png");
      setStatus("PNG 저장됨");
    }, "image/png");
  } catch (error) {
    console.error(error);
    setStatus("이미지 저장 막힘");
    alert("외부 이미지 URL 때문에 저장이 막혔을 수 있어요. 커버는 파일 업로드 방식이 가장 안정적입니다.");
  }
}

function saveSilentMp4() {
  const mimeType = getMp4MimeType();
  if (!mimeType) {
    setStatus("MP4 미지원");
    alert("이 브라우저에서는 MP4 녹화를 지원하지 않아요. Chrome/Edge/Safari 최신 버전에서 다시 시도해 주세요.");
    return;
  }
  if (!canvas.captureStream) {
    setStatus("녹화 미지원");
    alert("이 브라우저에서는 캔버스 녹화를 지원하지 않아요.");
    return;
  }

  setBusy(true);
  pauseTrack();
  const duration = state.tracks.reduce((sum, track) => sum + Math.max(1, Number(track.duration) || 1), 0);
  const stream = canvas.captureStream(30);
  const chunks = [];
  let recorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 9000000 });
  } catch (error) {
    console.error(error);
    setBusy(false);
    setStatus("MP4 실패");
    alert("MP4 녹화를 시작하지 못했어요. 다른 브라우저에서 시도해 주세요.");
    return;
  }

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    state.exportJob = null;
    stream.getTracks().forEach((track) => track.stop());
    const blob = new Blob(chunks, { type: mimeType });
    downloadBlob(blob, "pair-playlist.mp4");
    setBusy(false);
    setStatus("MP4 저장됨");
  };

  state.exportJob = { startedAt: performance.now(), tracks: state.tracks.map(copyTrack) };
  recorder.start(250);
  setStatus(`녹화 중 ${Math.ceil(duration)}초`);
  setTimeout(() => {
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }, duration * 1000 + 350);
}


function waitMs(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function decodeTrackAudio(audioContext, track) {
  const response = await fetch(track.audio);
  const buffer = await response.arrayBuffer();
  return audioContext.decodeAudioData(buffer.slice(0));
}

async function saveAudioMp4() {
  const audioTracks = state.tracks.filter(hasAudioFile);
  if (!audioTracks.length) {
    setStatus("음원 파일 필요");
    alert("소리 포함 MP4 저장은 각 곡의 음원 파일을 넣은 뒤 사용할 수 있어요.");
    return;
  }

  const mimeType = getMp4MimeType();
  if (!mimeType) {
    setStatus("MP4 미지원");
    alert("이 브라우저에서는 소리 포함 MP4 녹화를 지원하지 않아요. Chrome/Edge/Safari 최신 버전에서 다시 시도해 주세요.");
    return;
  }
  if (!canvas.captureStream) {
    setStatus("녹화 미지원");
    alert("이 브라우저에서는 캔버스 녹화를 지원하지 않아요.");
    return;
  }

  setBusy(true);
  pauseTrack();
  setStatus("음원 읽는 중");

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    setBusy(false);
    setStatus("오디오 미지원");
    alert("이 브라우저에서는 오디오 합성을 지원하지 않아요.");
    return;
  }

  const audioContext = new AudioContextClass({ sampleRate: 48000 });
  const destination = audioContext.createMediaStreamDestination();
  let decoded = [];
  try {
    decoded = await Promise.all(audioTracks.map(async (track) => ({
      track: copyTrack(track),
      buffer: await decodeTrackAudio(audioContext, track)
    })));
  } catch (error) {
    console.error(error);
    await audioContext.close().catch(() => {});
    setBusy(false);
    setStatus("음원 읽기 실패");
    alert("음원 파일을 읽지 못했어요. MP3/WAV/M4A 파일로 다시 시도해 주세요.");
    return;
  }

  const totalDuration = decoded.reduce((sum, item) => sum + Math.max(1, Number(item.track.duration) || 1), 0);
  const stream = canvas.captureStream(30);
  destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));

  const chunks = [];
  let recorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 9000000,
      audioBitsPerSecond: 192000
    });
  } catch (error) {
    console.error(error);
    stream.getTracks().forEach((track) => track.stop());
    await audioContext.close().catch(() => {});
    setBusy(false);
    setStatus("MP4 실패");
    alert("소리 포함 MP4 녹화를 시작하지 못했어요. 다른 브라우저에서 시도해 주세요.");
    return;
  }

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };

  recorder.onstop = async () => {
    state.exportJob = null;
    stream.getTracks().forEach((track) => track.stop());
    await audioContext.close().catch(() => {});
    const blob = new Blob(chunks, { type: mimeType.split(";")[0] || "video/mp4" });
    downloadBlob(blob, "pair-playlist-audio.mp4");
    setBusy(false);
    setStatus("음원 MP4 저장됨");
  };

  const startDelay = 0.22;
  const visualDelayMs = startDelay * 1000;
  const audioStartAt = audioContext.currentTime + startDelay;
  let cursor = 0;

  try { await audioContext.resume(); } catch (_) {}
  state.exportJob = { startedAt: performance.now() + visualDelayMs, tracks: decoded.map((item) => item.track) };
  recorder.start(250);

  decoded.forEach((item) => {
    const source = audioContext.createBufferSource();
    const gain = audioContext.createGain();
    source.buffer = item.buffer;
    gain.gain.value = 1;
    source.connect(gain);
    gain.connect(destination);

    const clipLength = Math.max(1, Number(item.track.duration) || 1);
    const maxStart = Math.max(0, item.buffer.duration - .05);
    const clipStart = clamp(Number(item.track.start) || 0, 0, maxStart);
    const playable = Math.max(.05, Math.min(clipLength, item.buffer.duration - clipStart));
    source.start(audioStartAt + cursor, clipStart, playable);
    cursor += clipLength;
  });

  setStatus(`음원 MP4 녹화 중 ${Math.ceil(totalDuration)}초`);
  window.setTimeout(() => {
    if (recorder && recorder.state !== "inactive") {
      try { recorder.requestData(); } catch (_) {}
      window.setTimeout(() => {
        if (recorder && recorder.state !== "inactive") recorder.stop();
      }, 140);
    }
  }, totalDuration * 1000 + visualDelayMs + 450);
}

async function recordTabAudio() {
  const mimeType = getMp4MimeType();
  if (!mimeType) {
    setStatus("MP4 미지원");
    alert("이 브라우저에서는 탭 오디오 MP4 녹화를 지원하지 않아요. Chrome/Edge/Safari 최신 버전에서 다시 시도해 주세요.");
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    setStatus("탭 녹화 미지원");
    alert("이 브라우저에서는 탭 오디오 녹화를 사용할 수 없어요.");
    return;
  }
  if (!canvas.captureStream) {
    setStatus("녹화 미지원");
    alert("이 브라우저에서는 캔버스 녹화를 지원하지 않아요.");
    return;
  }

  const firstPlayable = hasPlayableUrl(currentTrack()) ? state.currentIndex : findYouTubeIndex(state.currentIndex, 1);
  if (firstPlayable === -1) {
    setStatus("URL 필요");
    alert("탭 오디오 녹화를 하려면 YouTube URL이 최소 1개 필요해요. 음원 파일을 넣었다면 음원 MP4 저장을 사용해 주세요.");
    return;
  }

  let displayStream;
  try {
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
      preferCurrentTab: true
    });
  } catch (error) {
    console.error(error);
    setStatus("탭 녹화 취소됨");
    return;
  }

  const audioTracks = displayStream.getAudioTracks();
  const videoStream = canvas.captureStream(30);
  audioTracks.forEach((track) => videoStream.addTrack(track));

  const ordered = [];
  for (let step = 0; step < state.tracks.length; step++) {
    const idx = (firstPlayable + step) % state.tracks.length;
    if (hasPlayableUrl(state.tracks[idx])) ordered.push(state.tracks[idx]);
  }
  const duration = Math.max(1, ordered.reduce((sum, track) => sum + Math.max(1, Number(track.duration) || 1), 0));
  const chunks = [];
  let recorder;
  let stopTimer = null;

  try {
    recorder = new MediaRecorder(videoStream, { mimeType, videoBitsPerSecond: 9000000 });
  } catch (error) {
    console.error(error);
    displayStream.getTracks().forEach((track) => track.stop());
    videoStream.getTracks().forEach((track) => track.stop());
    setStatus("탭 녹화 실패");
    alert("탭 녹화를 시작하지 못했어요.");
    return;
  }

  const stopRecorder = () => {
    if (!recorder || recorder.state === "inactive") return;
    try { recorder.requestData(); } catch (_) {}
    window.setTimeout(() => {
      if (recorder && recorder.state !== "inactive") recorder.stop();
    }, 120);
  };

  setBusy(true);
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    if (stopTimer) window.clearTimeout(stopTimer);
    displayStream.getTracks().forEach((track) => track.stop());
    videoStream.getTracks().forEach((track) => track.stop());
    pauseTrack();
    const blob = new Blob(chunks, { type: mimeType.split(";")[0] || "video/mp4" });
    downloadBlob(blob, "pair-playlist-tab-audio.mp4");
    setBusy(false);
    setStatus(audioTracks.length ? "탭 녹화 저장됨" : "무음 저장됨");
  };

  state.currentIndex = firstPlayable;
  state.pausedProgress = 0;
  updateCurrentCard();
  recorder.start(250);
  setStatus(audioTracks.length ? `탭 오디오 MP4 녹화 중 ${Math.ceil(duration)}초` : `오디오 없이 MP4 녹화 중 ${Math.ceil(duration)}초`);
  playTrack(firstPlayable, 0);
  stopTimer = window.setTimeout(stopRecorder, duration * 1000 + 650);
}

function saveJson() {
  const data = JSON.stringify({
    playlistTitle: state.playlistTitle,
    tracks: state.tracks.map(copyTrack)
  }, null, 2);
  downloadBlob(new Blob([data], { type: "application/json" }), "pair-playlist.json");
  setStatus("JSON 저장됨");
}

function loadJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      state.playlistTitle = data.playlistTitle || "";
      const tracks = Array.isArray(data.tracks) && data.tracks.length ? data.tracks : defaultTracks;
      state.tracks = tracks.slice(0, 5).map(copyTrack);
      while (state.tracks.length < 5) state.tracks.push(copyTrack(defaultTracks[state.tracks.length]));
      state.currentIndex = 0;
      state.playing = false;
      state.pendingPlay = false;
      state.pausedProgress = 0;
      clearAutoTimer();
      syncGlobalInputs();
      buildTrackEditor();
      setStatus("JSON 불러옴");
    } catch (error) {
      console.error(error);
      alert("JSON 파일을 읽지 못했어요.");
      setStatus("JSON 실패");
    }
  };
  reader.readAsText(file);
}

function syncGlobalInputs() {
  document.getElementById("playlistTitle").value = state.playlistTitle;
}

function bindGlobalInputs() {
  document.getElementById("playlistTitle").addEventListener("input", (event) => {
    state.playlistTitle = event.target.value;
  });

  document.getElementById("playBtn").addEventListener("click", resumeOrPlay);
  document.getElementById("pauseBtn").addEventListener("click", pauseTrack);
  document.getElementById("nextBtn").addEventListener("click", () => nextTrack(false));
  document.getElementById("prevBtn").addEventListener("click", prevTrack);
  document.getElementById("savePngBtn").addEventListener("click", savePng);
  document.getElementById("saveMp4Btn").addEventListener("click", saveSilentMp4);
  document.getElementById("saveAudioMp4Btn").addEventListener("click", saveAudioMp4);
  document.getElementById("tabRecordBtn").addEventListener("click", recordTabAudio);
  document.getElementById("saveJsonBtn").addEventListener("click", saveJson);
  document.getElementById("loadJsonInput").addEventListener("change", (event) => {
    const file = event.target.files && event.target.files[0];
    if (file) loadJson(file);
    event.target.value = "";
  });
  document.getElementById("guideClose").addEventListener("click", () => {
    guide.hidden = true;
  });
}

bindGlobalInputs();
syncGlobalInputs();
buildTrackEditor();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawOnce).catch(() => {});
draw();
