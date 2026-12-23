export function parseYouTubeUrl(input) {
  if (!input) return null;
  const text = String(input).trim();
  // Bare video id
  if (/^[\w-]{11}$/.test(text)) return { videoId: text, playlistId: null };
  let url;
  try {
    url = new URL(text.startsWith("http") ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  const playlistId = url.searchParams.get("list");
  let videoId = null;
  if (host === "youtu.be") videoId = url.pathname.slice(1).split("/")[0];
  else if (host.endsWith("youtube.com")) {
    if (url.pathname === "/watch") videoId = url.searchParams.get("v");
    else if (url.pathname.startsWith("/shorts/")) videoId = url.pathname.split("/")[2];
    else if (url.pathname.startsWith("/live/")) videoId = url.pathname.split("/")[2];
    else if (url.pathname.startsWith("/embed/")) videoId = url.pathname.split("/")[2];
  }
  if (videoId && !/^[\w-]{11}$/.test(videoId)) videoId = null;
  if (!videoId && !playlistId) return null;
  return { videoId, playlistId };
}

export function fmtTime(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function fmtDuration(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds || 0));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

// Build lessons from chapters when present, otherwise equal segments.
export function buildLessons({ videoId, title, durationSeconds, chapters, segmentMinutes }) {
  const duration = Math.max(60, Math.round(durationSeconds || 0));
  let raw = [];
  if (Array.isArray(chapters) && chapters.length >= 2) {
    const sorted = [...chapters]
      .filter((c) => Number.isFinite(c.start) && c.start >= 0 && c.start < duration)
      .sort((a, b) => a.start - b.start);
    raw = sorted.map((c, i) => ({
      title: c.title || `Part ${i + 1}`,
      start: Math.round(c.start),
      end: i + 1 < sorted.length ? Math.round(sorted[i + 1].start) : duration,
    })).filter((l) => l.end > l.start);
  }
  if (!raw.length) {
    const seg = Math.max(5, segmentMinutes || 15) * 60;
    const count = Math.max(1, Math.ceil(duration / seg));
    raw = Array.from({ length: count }, (_, i) => ({
      title: count === 1 ? title || "Full lesson" : `Part ${i + 1}`,
      start: i * seg,
      end: Math.min(duration, (i + 1) * seg),
    }));
  }
  return raw.map((l, i) => ({
    id: `${videoId || "video"}-${i}-${l.start}`,
    videoId,
    title: l.title,
    start: l.start,
    end: l.end,
    duration: l.end - l.start,
  }));
}

// Group lessons into days by pace (minutes/day). A lesson longer than the
// daily pace gets its own day rather than being split mid-lesson.
export function assignDays(lessons, paceMinutes, startDateISO) {
  const pace = Math.max(5, paceMinutes || 30) * 60;
  const start = startDateISO ? new Date(`${startDateISO}T12:00:00`) : new Date();
  let day = 0;
  let used = 0;
  return lessons.map((lesson) => {
    if (used > 0 && used + lesson.duration > pace) {
      day += 1;
      used = 0;
    }
    used += lesson.duration;
    const date = new Date(start);
    date.setDate(date.getDate() + day);
    return { ...lesson, dayIndex: day, date: date.toISOString().slice(0, 10) };
  });
}
