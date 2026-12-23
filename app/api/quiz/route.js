import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

// Best-effort: pull the caption track for this segment so quiz questions are
// grounded in what the teacher actually said. Returns "" when unavailable
// (no captions, private video, YouTube blocks the fetch, etc.).
async function fetchTranscriptExcerpt(videoId, start, end) {
  if (!videoId) return "";
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return "";
    const html = await res.text();
    const tracks = [...html.matchAll(/"captionTracks":\[([\s\S]*?)\]/g)];
    if (!tracks.length) return "";
    const urls = [...tracks[0][1].matchAll(/"baseUrl":"([^"]+)"/g)].map((m) =>
      m[1].replace(/\\u0026/g, "&")
    );
    if (!urls.length) return "";
    // Prefer an English track when the URL hints at one.
    const baseUrl = urls.find((u) => /[?&]lang=en/.test(u)) || urls[0];
    const capRes = await fetch(baseUrl, {
      headers: { "user-agent": UA },
      signal: AbortSignal.timeout(8000),
    });
    if (!capRes.ok) return "";
    const xml = await capRes.text();
    const lines = [];
    const re = /<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
    let m;
    while ((m = re.exec(xml)) !== null) {
      const t = Number(m[1]);
      if (t >= start - 5 && t <= end + 5) lines.push(decodeEntities(m[2]));
    }
    return lines.join(" ").slice(0, 9000);
  } catch {
    return "";
  }
}

export async function POST(request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "AI quizzes are not set up yet. The site owner needs to add a GEMINI_API_KEY environment variable in Vercel (Project > Settings > Environment Variables), then redeploy. See the README.",
        code: "missing_api_key",
      },
      { status: 503 }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const { courseTitle, lessonTitle, videoId, start = 0, end = 0 } = body || {};
  if (!lessonTitle) {
    return NextResponse.json({ error: "lessonTitle is required." }, { status: 400 });
  }

  const transcript = await fetchTranscriptExcerpt(videoId, Number(start) || 0, Number(end) || 0);
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

  const prompt = `You write a short quiz for a student who just watched one lesson segment of a YouTube course.

Course: ${courseTitle || "YouTube course"}
Lesson: ${lessonTitle}
Segment: ${Math.floor(start / 60)}:${String(start % 60).padStart(2, "0")} to ${Math.floor(end / 60)}:${String(end % 60).padStart(2, "0")}
${transcript ? `\nTranscript of this segment (may be auto-generated, ignore errors):\n"""\n${transcript}\n"""` : "\nNo transcript is available, so base questions only on the lesson topic above and keep them general and fair."}

Write exactly 4 multiple-choice questions testing understanding of this lesson, not trivia about the video itself. Each question has exactly 4 options, one correct answer, and a 1-2 sentence explanation of why the correct answer is right.
Return ONLY valid JSON in this shape, no markdown fences:
{"questions":[{"question":"...","options":["...","...","...","..."],"answerIndex":0,"explanation":"..."}]}`;

  let geminiRes;
  try {
    geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4, responseMimeType: "application/json" },
        }),
        signal: AbortSignal.timeout(45000),
      }
    );
  } catch {
    return NextResponse.json(
      { error: "Could not reach the AI service. Check your connection and try again." },
      { status: 502 }
    );
  }

  if (!geminiRes.ok) {
    const detail = await geminiRes.text().catch(() => "");
    const hint =
      geminiRes.status === 400 || geminiRes.status === 403
        ? " Your GEMINI_API_KEY may be invalid, or the model name may be wrong (check GEMINI_MODEL)."
        : geminiRes.status === 429
          ? " The AI quota/rate limit was hit — wait a bit or check your Google AI Studio quota."
          : "";
    return NextResponse.json(
      { error: `AI quiz generation failed (HTTP ${geminiRes.status}).${hint}`, detail: detail.slice(0, 300) },
      { status: 502 }
    );
  }

  const data = await geminiRes.json().catch(() => null);
  const text =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return NextResponse.json(
      { error: "The AI returned a quiz in an unexpected format. Please try again." },
      { status: 502 }
    );
  }

  const questions = (parsed.questions || [])
    .filter(
      (q) =>
        q && typeof q.question === "string" && Array.isArray(q.options) &&
        q.options.length === 4 && Number.isInteger(q.answerIndex) &&
        q.answerIndex >= 0 && q.answerIndex < 4
    )
    .slice(0, 4)
    .map((q) => ({
      question: q.question,
      options: q.options.map(String),
      answerIndex: q.answerIndex,
      explanation: String(q.explanation || ""),
    }));

  if (!questions.length) {
    return NextResponse.json(
      { error: "The AI did not return usable questions. Please try again." },
      { status: 502 }
    );
  }

  return NextResponse.json({ questions, groundedInTranscript: Boolean(transcript) });
}
