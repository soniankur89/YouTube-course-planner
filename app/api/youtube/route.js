import { NextResponse } from "next/server";
import { parseYouTubeUrl } from "../../../lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

function decodeEntities(s) {
  return String(s || "")
    .replace(/\\u0026/g, "&")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function parseTimestamp(ts) {
  const parts = ts.split(":").map(Number);
  if (parts.some(Number.isNaN)) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

// Chapters often appear in the description as "0:00 Intro" lines.
function chaptersFromDescription(html) {
  const m = html.match(/"shortDescription":"((?:\\.|[^"\\])*)"/);
  if (!m) return [];
  let desc = "";
  try {
    desc = JSON.parse(`"${m[1]}"`);
  } catch {
    return [];
  }
  const chapters = [];
  for (const line of desc.split("\n")) {
    const match = line.trim().match(/^(?:\(?(\d{1,2}:\d{2}(?::\d{2})?)\)?)[\s\-–—:]+(.{2,90})$/);
    if (match) {
      const start = parseTimestamp(match[1]);
      if (start !== null) chapters.push({ start, title: match[2].trim() });
    }
  }
  // Only trust it if it looks like a real chapter list starting near 0.
  if (chapters.length >= 2 && chapters[0].start <= 60) return chapters;
  return [];
}

function chaptersFromRenderer(html) {
  const chapters = [];
  const re = /"chapterRenderer":\{"title":\{"simpleText":"((?:\\.|[^"\\])*)"\}[^}]*?"timeRangeStartMillis":(\d+)/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      chapters.push({ title: JSON.parse(`"${m[1]}"`), start: Math.round(Number(m[2]) / 1000) });
    } catch { /* skip */ }
  }
  return chapters.length >= 2 ? chapters : [];
}

async function fetchVideo(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  let title = "";
  let author = "";
  let thumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  try {
    const o = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      { headers: { "user-agent": UA }, signal: AbortSignal.timeout(8000) }
    );
    if (o.ok) {
      const j = await o.json();
      title = j.title || title;
      author = j.author_name || "";
      thumbnail = j.thumbnail_url || thumbnail;
    }
  } catch { /* oEmbed is best-effort */ }

  let durationSeconds = null;
  let chapters = [];
  try {
    const res = await fetch(watchUrl, {
      headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const html = await res.text();
      const len = html.match(/"lengthSeconds":"(\d+)"/);
      if (len) durationSeconds = Number(len[1]);
      if (!title) {
        const t = html.match(/<title>([^<]+)<\/title>/);
        if (t) title = decodeEntities(t[1].replace(/\s*-\s*YouTube\s*$/, ""));
      }
      chapters = chaptersFromRenderer(html);
      if (!chapters.length) chapters = chaptersFromDescription(html);
    }
  } catch { /* page scrape is best-effort; UI lets the user type duration */ }

  // YouTube sometimes omits lengthSeconds. With chapters we can estimate the
  // total from the last chapter start plus a typical chapter length; the UI
  // labels this as estimated and the last lesson may end a little early/late.
  let durationEstimated = false;
  if (!durationSeconds && chapters.length >= 2) {
    const gaps = chapters.slice(1).map((c, i) => c.start - chapters[i].start).sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)] || 600;
    durationSeconds = chapters[chapters.length - 1].start + Math.min(Math.max(median, 180), 1800);
    durationEstimated = true;
  }
  return { videoId, title: title || "YouTube lesson", author, thumbnail, durationSeconds, durationEstimated, chapters };
}

async function fetchPlaylist(playlistId) {
  const url = `https://www.youtube.com/playlist?list=${playlistId}`;
  const res = await fetch(url, {
    headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error("Could not read that playlist from YouTube.");
  const html = await res.text();
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  const title = titleMatch
    ? decodeEntities(titleMatch[1].replace(/\s*-\s*YouTube\s*$/, ""))
    : "YouTube playlist";

  const videos = [];
  const seen = new Set();
  // playlistVideoRenderer blocks carry videoId, title and lengthSeconds.
  const re = /"playlistVideoRenderer":\{"videoId":"([\w-]{11})"[\s\S]{0,1200}?"title":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"\}\][\s\S]{0,1200}?"lengthSeconds":"(\d+)"/g;
  let m;
  while ((m = re.exec(html)) !== null && videos.length < 200) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    let vTitle = "Video";
    try { vTitle = JSON.parse(`"${m[2]}"`); } catch { /* keep default */ }
    videos.push({
      videoId: m[1],
      title: vTitle,
      durationSeconds: Number(m[3]) || null,
      thumbnail: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`,
      chapters: [],
    });
  }
  // Newer YouTube layout: lockupViewModel blocks with a duration badge,
  // a metadata title and a contentId. Only the first page of the playlist
  // is present in the HTML, which is fine for most study playlists.
  if (!videos.length) {
    const blocks = html.split('"lockupViewModel":{"contentImage"').slice(1);
    for (const block of blocks) {
      if (videos.length >= 200) break;
      const idMatch = block.match(/"contentId":"([\w-]{11})"/);
      if (!idMatch || seen.has(idMatch[1])) continue;
      const titleMatch = block.match(/"title":\{"content":"((?:\\.|[^"\\])*)"/);
      const durMatch = block.match(/"thumbnailBadgeViewModel":\{"text":"(\d+:\d{2}(?::\d{2})?)"/);
      seen.add(idMatch[1]);
      let vTitle = "Video";
      try { if (titleMatch) vTitle = JSON.parse(`"${titleMatch[1]}"`); } catch { /* keep default */ }
      videos.push({
        videoId: idMatch[1],
        title: vTitle,
        durationSeconds: durMatch ? parseTimestamp(durMatch[1]) : null,
        thumbnail: `https://i.ytimg.com/vi/${idMatch[1]}/hqdefault.jpg`,
        chapters: [],
      });
    }
  }
  return { title, videos };
}

export async function GET(request) {
  const input = new URL(request.url).searchParams.get("url") || "";
  const parsed = parseYouTubeUrl(input);
  if (!parsed) {
    return NextResponse.json(
      { error: "That does not look like a YouTube video or playlist link." },
      { status: 400 }
    );
  }
  try {
    if (parsed.playlistId && !parsed.videoId) {
      const playlist = await fetchPlaylist(parsed.playlistId);
      if (!playlist.videos.length) {
        return NextResponse.json(
          { error: "Could not list videos in that playlist (it may be private). Try a single video link instead." },
          { status: 422 }
        );
      }
      return NextResponse.json({ kind: "playlist", playlistId: parsed.playlistId, ...playlist });
    }
    const video = await fetchVideo(parsed.videoId);
    return NextResponse.json({ kind: "video", ...video });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Could not read that link from YouTube." },
      { status: 502 }
    );
  }
}
