"use client";

import { useEffect, useMemo, useState } from "react";
import { assignDays, buildLessons, fmtDuration, fmtTime } from "../lib/youtube";

const STORAGE_KEY = "learnloop-v1";

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function prettyDate(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short", day: "numeric", month: "short",
  });
}
function computeStreak(activity) {
  const set = new Set(activity);
  const cursor = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (!set.has(iso(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (set.has(iso(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export default function Home() {
  const [store, setStore] = useState({ courses: [], activity: [], completed: {}, quizScores: {} });
  const [loaded, setLoaded] = useState(false);
  const [activeCourseId, setActiveCourseId] = useState(null);
  const [showBuilder, setShowBuilder] = useState(false);

  // Builder state
  const [url, setUrl] = useState("");
  const [pace, setPace] = useState("30");
  const [customPace, setCustomPace] = useState("45");
  const [startDate, setStartDate] = useState(todayISO());
  const [segmentMinutes, setSegmentMinutes] = useState("15");
  const [preview, setPreview] = useState(null);
  const [manualDuration, setManualDuration] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  // Player + quiz state
  const [playing, setPlaying] = useState(null); // { lesson, nonce }
  const [quiz, setQuiz] = useState(null); // { lesson, questions, answers, submitted, grounded }
  const [quizBusy, setQuizBusy] = useState(false);
  const [quizError, setQuizError] = useState("");
  const [replanPace, setReplanPace] = useState("30");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        setStore({
          courses: parsed.courses || [],
          activity: parsed.activity || [],
          completed: parsed.completed || {},
          quizScores: parsed.quizScores || {},
        });
        if (parsed.courses?.length) setActiveCourseId(parsed.courses[0].id);
      }
    } catch { /* corrupted storage: start fresh */ }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  }, [store, loaded]);

  const activeCourse = store.courses.find((c) => c.id === activeCourseId) || store.courses[0] || null;
  const streak = useMemo(() => computeStreak(store.activity), [store.activity]);
  const today = todayISO();

  const courseProgress = (course) => {
    if (!course?.lessons.length) return 0;
    const done = course.lessons.filter((l) => store.completed[l.id]).length;
    return Math.round((done / course.lessons.length) * 100);
  };

  function touchActivity(next) {
    const t = todayISO();
    return next.activity.includes(t) ? next : { ...next, activity: [...next.activity, t] };
  }

  async function fetchPreview() {
    setError("");
    setPreview(null);
    if (!url.trim()) { setError("Paste a YouTube video or playlist link first."); return null; }
    setBusy("fetch");
    try {
      const res = await fetch(`/api/youtube?url=${encodeURIComponent(url.trim())}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not read that link.");
      setPreview(data);
      return data;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy("");
    }
  }

  async function buildCourse() {
    setError("");
    const data = preview || (await fetchPreview());
    if (!data) return;
    const paceMinutes = pace === "custom" ? Number(customPace) : Number(pace);
    if (!paceMinutes || paceMinutes < 5) { setError("Pick a pace of at least 5 minutes a day."); return; }

    let lessons = [];
    let title = data.title;
    let thumbnail = data.thumbnail;
    let author = data.author || "";

    if (data.kind === "playlist") {
      thumbnail = data.videos[0]?.thumbnail;
      for (const video of data.videos) {
        const parts = buildLessons({
          videoId: video.videoId,
          title: video.title,
          durationSeconds: video.durationSeconds || 600,
          chapters: [],
          segmentMinutes: Number(segmentMinutes) || 15,
        });
        lessons.push(
          ...parts.map((p) => ({
            ...p,
            title: parts.length > 1 ? `${video.title} — ${p.title}` : video.title,
          }))
        );
      }
    } else {
      const duration = data.durationSeconds || Number(manualDuration) * 60;
      if (!duration) {
        setError("YouTube did not tell us this video's length. Type its duration in minutes above, then build again.");
        return;
      }
      lessons = buildLessons({
        videoId: data.videoId,
        title: data.title,
        durationSeconds: duration,
        chapters: data.chapters,
        segmentMinutes: Number(segmentMinutes) || 15,
      });
    }
    if (!lessons.length) { setError("No lessons could be built from that link."); return; }

    const course = {
      id: `course-${Date.now()}`,
      title,
      author,
      thumbnail,
      kind: data.kind,
      paceMinutes,
      startDate,
      createdAt: new Date().toISOString(),
      lessons: assignDays(lessons, paceMinutes, startDate),
    };
    setStore((s) => ({ ...s, courses: [course, ...s.courses] }));
    setActiveCourseId(course.id);
    setShowBuilder(false);
    setPreview(null);
    setUrl("");
    setManualDuration("");
    setPlaying(null);
    setQuiz(null);
  }

  function toggleLesson(lesson) {
    setStore((s) => {
      const completed = { ...s.completed };
      const wasDone = Boolean(completed[lesson.id]);
      if (wasDone) delete completed[lesson.id];
      else completed[lesson.id] = true;
      const next = { ...s, completed };
      return wasDone ? next : touchActivity(next);
    });
  }

  function deleteCourse(course) {
    if (!confirm(`Delete "${course.title}" and its progress?`)) return;
    setStore((s) => ({ ...s, courses: s.courses.filter((c) => c.id !== course.id) }));
    setActiveCourseId(null);
    setPlaying(null);
    setQuiz(null);
  }

  function replan() {
    if (!activeCourse) return;
    const paceMinutes = Number(replanPace);
    if (!paceMinutes || paceMinutes < 5) return;
    const remaining = activeCourse.lessons.filter((l) => !store.completed[l.id]);
    const replanned = assignDays(remaining, paceMinutes, todayISO());
    const byId = new Map(replanned.map((l) => [l.id, l]));
    const lessons = activeCourse.lessons.map((l) => byId.get(l.id) || l);
    setStore((s) => ({
      ...s,
      courses: s.courses.map((c) =>
        c.id === activeCourse.id ? { ...c, lessons, paceMinutes } : c
      ),
    }));
  }

  async function startQuiz(lesson) {
    setQuizError("");
    setQuizBusy(true);
    setQuiz(null);
    try {
      const res = await fetch("/api/quiz", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          courseTitle: activeCourse?.title,
          lessonTitle: lesson.title,
          videoId: lesson.videoId,
          start: lesson.start,
          end: lesson.end,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Quiz generation failed.");
      setQuiz({
        lesson,
        questions: data.questions,
        grounded: data.groundedInTranscript,
        answers: Array(data.questions.length).fill(null),
        submitted: false,
      });
    } catch (e) {
      setQuizError(e.message);
    } finally {
      setQuizBusy(false);
    }
  }

  function submitQuiz() {
    if (!quiz || quiz.answers.some((a) => a === null)) return;
    const score = quiz.questions.filter((q, i) => quiz.answers[i] === q.answerIndex).length;
    setQuiz({ ...quiz, submitted: true, score });
    setStore((s) =>
      touchActivity({
        ...s,
        completed: { ...s.completed, [quiz.lesson.id]: true },
        quizScores: {
          ...s.quizScores,
          [quiz.lesson.id]: { score, total: quiz.questions.length },
        },
      })
    );
  }

  const days = useMemo(() => {
    if (!activeCourse) return [];
    const map = new Map();
    for (const lesson of activeCourse.lessons) {
      if (!map.has(lesson.date)) map.set(lesson.date, []);
      map.get(lesson.date).push(lesson);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [activeCourse]);

  const todayLessons = activeCourse
    ? activeCourse.lessons.filter((l) => l.date <= today && !store.completed[l.id])
    : [];
  const totalDone = activeCourse
    ? activeCourse.lessons.filter((l) => store.completed[l.id]).length
    : 0;

  const builder = (
    <div className="card builder">
      <label htmlFor="yt-url">YouTube video or playlist link</label>
      <input
        id="yt-url" className="field" value={url} placeholder="https://www.youtube.com/watch?v=…"
        onChange={(e) => { setUrl(e.target.value); setPreview(null); }}
        onKeyDown={(e) => e.key === "Enter" && fetchPreview()}
      />
      <div className="grid-3">
        <div>
          <label htmlFor="pace">Study pace</label>
          <select id="pace" className="field" value={pace} onChange={(e) => setPace(e.target.value)}>
            <option value="15">15 min / day</option>
            <option value="30">30 min / day</option>
            <option value="45">45 min / day</option>
            <option value="60">1 hour / day</option>
            <option value="90">90 min / day</option>
            <option value="custom">Custom…</option>
          </select>
        </div>
        <div>
          <label htmlFor="start">Start date</label>
          <input id="start" type="date" className="field" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <label htmlFor="segment">Lesson size</label>
          <select id="segment" className="field" value={segmentMinutes} onChange={(e) => setSegmentMinutes(e.target.value)}>
            <option value="10">~10 min lessons</option>
            <option value="15">~15 min lessons</option>
            <option value="20">~20 min lessons</option>
            <option value="30">~30 min lessons</option>
          </select>
        </div>
      </div>
      {pace === "custom" && (
        <div className="grid-2">
          <div>
            <label htmlFor="custom-pace">Custom pace (min/day)</label>
            <input id="custom-pace" type="number" min="5" max="600" className="field" value={customPace} onChange={(e) => setCustomPace(e.target.value)} />
          </div>
        </div>
      )}
      <p className="muted small" style={{ marginTop: 12 }}>
        If the video has chapters, lessons follow the chapters. Otherwise the video is split into
        lessons of about the size you picked.
      </p>
      {preview && (
        <div className="fetched">
          {(preview.thumbnail || preview.videos?.[0]?.thumbnail) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.thumbnail || preview.videos[0].thumbnail} alt="" />
          )}
          <div>
            <h3>{preview.title}</h3>
            <p>
              {preview.kind === "playlist"
                ? `${preview.videos.length} videos in this playlist`
                : `${preview.author || "YouTube"}${preview.durationSeconds ? ` · ${preview.durationEstimated ? "~" : ""}${fmtDuration(preview.durationSeconds)}${preview.durationEstimated ? " (estimated)" : ""}` : ""}${preview.chapters?.length ? ` · ${preview.chapters.length} chapters found` : ""}`}
            </p>
          </div>
        </div>
      )}
      {preview?.kind === "video" && !preview.durationSeconds && (
        <div className="grid-2">
          <div>
            <label htmlFor="duration">Video duration (minutes)</label>
            <input id="duration" type="number" min="1" className="field" value={manualDuration}
              placeholder="e.g. 240 for a 4-hour lecture" onChange={(e) => setManualDuration(e.target.value)} />
          </div>
        </div>
      )}
      {error && <div className="error">{error}</div>}
      <div className="row" style={{ marginTop: 18 }}>
        <button className="btn-ghost" onClick={fetchPreview} disabled={busy === "fetch"}>
          {busy === "fetch" ? "Reading link…" : "Preview link"}
        </button>
        <button className="btn" style={{ flex: 1 }} onClick={buildCourse} disabled={Boolean(busy)}>
          Build my course →
        </button>
      </div>
    </div>
  );

  return (
    <main className="shell">
      <header className="topbar">
        <div className="logo">
          <div className="logo-mark">▶</div>
          <div>
            LearnLoop
            <small>YouTube lectures, turned into a course</small>
          </div>
        </div>
        <div className="row">
          <div className="streak-pill">🔥 {streak}-day streak</div>
          {store.courses.length > 0 && (
            <button className="btn btn-small" onClick={() => setShowBuilder((v) => !v)}>
              {showBuilder ? "Close" : "+ New course"}
            </button>
          )}
        </div>
      </header>

      {!loaded ? (
        <p className="muted" style={{ textAlign: "center", padding: 40 }}>Loading your courses…</p>
      ) : store.courses.length === 0 ? (
        <>
          <section className="hero">
            <h1>Finish that 12-hour lecture,<br /><span className="grad">one day at a time.</span></h1>
            <p>
              Paste a YouTube video or playlist. LearnLoop splits it into lessons, builds a
              day-by-day plan around the time you actually have, keeps your streak alive, and
              quizzes you after every lesson.
            </p>
          </section>
          {builder}
          <section className="features">
            <div className="card feature"><div className="ic">🗓️</div><h3>A plan that fits your day</h3><p>15 minutes or 2 hours a day — lessons are spread across real dates, and you can re-plan anytime without losing progress.</p></div>
            <div className="card feature"><div className="ic">🔥</div><h3>Streaks that stick</h3><p>Finish a lesson or a quiz each day to grow your streak. Skipping a day should feel expensive.</p></div>
            <div className="card feature"><div className="ic">🧠</div><h3>Quiz after every lesson</h3><p>Four questions per lesson. Get one wrong and you get the explanation plus a button to rewatch the exact timestamp.</p></div>
          </section>
        </>
      ) : (
        <>
          {showBuilder && builder}
          <div className="layout" style={{ marginTop: showBuilder ? 22 : 0 }}>
            <aside className="card" style={{ padding: 14 }}>
              <h2 className="section" style={{ padding: "4px 6px 0" }}>My courses</h2>
              {store.courses.map((course) => (
                <button
                  key={course.id}
                  className={`course-item ${activeCourse?.id === course.id ? "active" : ""}`}
                  onClick={() => { setActiveCourseId(course.id); setPlaying(null); setQuiz(null); setQuizError(""); }}
                >
                  {course.thumbnail && /* eslint-disable-next-line @next/next/no-img-element */ <img src={course.thumbnail} alt="" />}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="t">{course.title}</div>
                    <div className="s">{course.lessons.length} lessons · {courseProgress(course)}% done</div>
                    <div className="progress"><div style={{ width: `${courseProgress(course)}%` }} /></div>
                  </div>
                </button>
              ))}
              <p className="muted small" style={{ padding: "10px 6px 2px" }}>
                Progress is saved in this browser on this device. There are no accounts yet, so
                clearing browser data will clear your courses.
              </p>
            </aside>

            <section>
              {activeCourse && (
                <>
                  <div className="stats">
                    <div className="card stat"><div className="v">{courseProgress(activeCourse)}%</div><div className="k">Course done</div></div>
                    <div className="card stat"><div className="v">{totalDone}/{activeCourse.lessons.length}</div><div className="k">Lessons</div></div>
                    <div className="card stat"><div className="v">🔥 {streak}</div><div className="k">Day streak</div></div>
                    <div className="card stat"><div className="v">{activeCourse.paceMinutes}m</div><div className="k">Per day</div></div>
                  </div>

                  <div className="card" style={{ marginBottom: 16 }}>
                    <div className="row">
                      <div>
                        <h2 className="section" style={{ marginBottom: 2 }}>
                          {todayLessons.length ? "🎯 Up next for you" : "🎉 Nothing due — you're ahead!"}
                        </h2>
                        <p className="muted small" style={{ margin: 0 }}>
                          {todayLessons.length
                            ? `${todayLessons[0].title} · ${fmtDuration(todayLessons[0].duration)}${todayLessons.length > 1 ? ` · ${todayLessons.length} lessons due` : ""}`
                            : "Come back on your next planned day, or keep going early below."}
                        </p>
                      </div>
                      <div className="spacer" />
                      {todayLessons.length > 0 && (
                        <button className="btn btn-small" onClick={() => setPlaying({ lesson: todayLessons[0], nonce: Date.now() })}>
                          ▶ Start lesson
                        </button>
                      )}
                    </div>
                    <div className="week">
                      {Array.from({ length: 7 }, (_, i) => {
                        const d = new Date();
                        d.setDate(d.getDate() - (6 - i));
                        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                        const done = store.activity.includes(iso);
                        return (
                          <div key={iso} className={`d ${done ? "done" : ""} ${iso === today ? "today" : ""}`}>
                            {d.toLocaleDateString(undefined, { weekday: "narrow" })}<br />{done ? "✓" : "·"}
                          </div>
                        );
                      })}
                    </div>
                    <div className="row" style={{ marginTop: 16 }}>
                      <span className="muted small">Falling behind or speeding up? Re-plan remaining lessons at</span>
                      <select className="field" style={{ width: "auto", padding: "9px 12px" }} value={replanPace} onChange={(e) => setReplanPace(e.target.value)}>
                        <option value="15">15 min/day</option>
                        <option value="30">30 min/day</option>
                        <option value="45">45 min/day</option>
                        <option value="60">1 hour/day</option>
                        <option value="90">90 min/day</option>
                      </select>
                      <button className="btn-ghost btn-small" onClick={replan}>Re-plan from today</button>
                      <div className="spacer" />
                      <button className="btn-ghost btn-small" onClick={() => deleteCourse(activeCourse)}>Delete course</button>
                    </div>
                  </div>

                  {playing && (
                    <div className="card player-wrap">
                      <div className="player-head">
                        <div>
                          <h3>{playing.lesson.title}</h3>
                          <p>{fmtTime(playing.lesson.start)} – {fmtTime(playing.lesson.end)} · {fmtDuration(playing.lesson.duration)}</p>
                        </div>
                        <div className="row">
                          <button className="btn-ghost btn-small" onClick={() => toggleLesson(playing.lesson)}>
                            {store.completed[playing.lesson.id] ? "✓ Completed" : "Mark complete"}
                          </button>
                          <button className="btn btn-small" onClick={() => startQuiz(playing.lesson)} disabled={quizBusy}>
                            {quizBusy ? "Writing quiz…" : "Take the quiz"}
                          </button>
                          <button className="btn-ghost btn-small" onClick={() => setPlaying(null)}>Close</button>
                        </div>
                      </div>
                      <div className="player">
                        <iframe
                          key={playing.nonce}
                          title={playing.lesson.title}
                          src={`https://www.youtube-nocookie.com/embed/${playing.lesson.videoId}?start=${playing.lesson.start}&end=${playing.lesson.end}&autoplay=1&rel=0`}
                          allow="accelerometer; autoplay; encrypted-media; picture-in-picture"
                          allowFullScreen
                        />
                      </div>
                    </div>
                  )}

                  {quizError && <div className="error" style={{ marginBottom: 16 }}>{quizError}</div>}

                  {quiz && (
                    <div style={{ marginBottom: 20 }}>
                      <h2 className="section">🧠 Quiz — {quiz.lesson.title}</h2>
                      {!quiz.grounded && (
                        <div className="notice" style={{ marginBottom: 12 }}>
                          No captions were available for this segment, so these questions are based on
                          the lesson topic rather than the exact words in the video.
                        </div>
                      )}
                      {quiz.questions.map((q, qi) => (
                        <div className="card quiz-q" key={qi}>
                          <h4>{qi + 1}. {q.question}</h4>
                          {q.options.map((opt, oi) => {
                            let cls = "opt";
                            if (quiz.submitted && oi === q.answerIndex) cls += " correct";
                            else if (quiz.submitted && quiz.answers[qi] === oi) cls += " wrong";
                            else if (!quiz.submitted && quiz.answers[qi] === oi) cls += " picked";
                            return (
                              <button
                                key={oi} className={cls} disabled={quiz.submitted}
                                onClick={() => {
                                  const answers = [...quiz.answers];
                                  answers[qi] = oi;
                                  setQuiz({ ...quiz, answers });
                                }}
                              >
                                {String.fromCharCode(65 + oi)}. {opt}
                              </button>
                            );
                          })}
                          {quiz.submitted && (
                            <>
                              <p className="explain">
                                <b>{quiz.answers[qi] === q.answerIndex ? "✅ Correct." : "❌ Not quite."}</b> {q.explanation}
                              </p>
                              {quiz.answers[qi] !== q.answerIndex && (
                                <button
                                  className="btn-ghost btn-small" style={{ marginTop: 10 }}
                                  onClick={() => setPlaying({ lesson: quiz.lesson, nonce: Date.now() })}
                                >
                                  ↩ Rewatch from {fmtTime(quiz.lesson.start)}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      ))}
                      {!quiz.submitted ? (
                        <button className="btn btn-block" onClick={submitQuiz} disabled={quiz.answers.some((a) => a === null)}>
                          Submit answers
                        </button>
                      ) : (
                        <div className="card" style={{ textAlign: "center", padding: 22 }}>
                          <div style={{ fontSize: 30, fontWeight: 850 }}>{quiz.score}/{quiz.questions.length}</div>
                          <p className="muted" style={{ margin: "6px 0 14px" }}>
                            {quiz.score === quiz.questions.length
                              ? "Perfect — lesson complete and streak updated. 🔥"
                              : "Lesson marked complete. Rewatch the missed parts above, then move on."}
                          </p>
                          <button className="btn-ghost" onClick={() => setQuiz(null)}>Back to plan</button>
                        </div>
                      )}
                    </div>
                  )}

                  {days.map(([date, lessons], dayIdx) => (
                    <div key={date}>
                      <div className="day-head">
                        <h3>Day {dayIdx + 1}</h3>
                        <span>{prettyDate(date)} · {fmtDuration(lessons.reduce((a, l) => a + l.duration, 0))}</span>
                        {date === today && <span className="today-tag">Today</span>}
                        {date < today && lessons.some((l) => !store.completed[l.id]) && <span className="today-tag">Catch up</span>}
                      </div>
                      {lessons.map((lesson) => {
                        const done = Boolean(store.completed[lesson.id]);
                        const score = store.quizScores[lesson.id];
                        return (
                          <div className={`card lesson ${done ? "done" : ""}`} key={lesson.id}>
                            <button className="check" aria-label="Toggle complete" onClick={() => toggleLesson(lesson)}>
                              {done ? "✓" : ""}
                            </button>
                            <div className="info">
                              <h4>{lesson.title}</h4>
                              <p>{fmtTime(lesson.start)} – {fmtTime(lesson.end)} · {fmtDuration(lesson.duration)}</p>
                            </div>
                            {score && <span className="score-tag">Quiz {score.score}/{score.total}</span>}
                            <div className="actions">
                              <button className="btn-ghost btn-small" onClick={() => { setPlaying({ lesson, nonce: Date.now() }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                                ▶ Watch
                              </button>
                              <button className="btn-ghost btn-small" onClick={() => startQuiz(lesson)} disabled={quizBusy}>
                                {quizBusy ? "…" : "Quiz"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </>
              )}
            </section>
          </div>
        </>
      )}

      <footer className="footer">
        LearnLoop — your own YouTube course planner. Videos play through YouTube's embedded player;
        progress and streaks are saved in this browser.
      </footer>
    </main>
  );
}
