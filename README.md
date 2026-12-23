# LearnLoop — YouTube Course Planner

Turn a long YouTube video or playlist into a real course: paste the link, pick how many
minutes a day you can study, and get lessons spread across a day-by-day plan, with progress
tracking, a daily streak, and a 4-question AI quiz after every lesson (with explanations and
a "rewatch from the exact timestamp" button when you get one wrong).

This is an original MVP inspired by the idea, with its own name and code. Rename it freely —
the name lives in `app/layout.js` and `app/page.js`.

## Tech stack (and why)

- **Next.js (App Router) + React** — the standard, best-supported way to deploy on Vercel:
  one project gives you the website *and* the two small server endpoints (`/api/youtube`,
  `/api/quiz`), so your AI API key stays on the server and is never exposed to visitors.
- **No database, no accounts (MVP)** — courses, progress, streak and quiz scores are saved in
  the visitor's browser `localStorage`. That means: progress is per-browser/per-device, and
  clearing browser data clears it. Add accounts + a database (e.g. Supabase/Neon) later if
  you want sync across devices.
- **No YouTube API key needed** — video title/thumbnail come from YouTube oEmbed; duration and
  chapters are read best-effort from the public watch page. If chapters exist, lessons follow
  them; otherwise the video is split into segments of the size the user picks, and if the
  duration can't be read the user types it in. Playlists are listed best-effort from the public
  playlist page (private playlists won't work).
- **AI quizzes use Google Gemini** — set `GEMINI_API_KEY` (free tier available from Google AI
  Studio). When captions are available, questions are grounded in the transcript of that exact
  lesson segment; when they aren't, questions are based on the lesson topic and the UI says so.
  **Without the key, the site still works, but quizzes show a clear "not set up yet" message.**
  Quiz quality/cost depends on your Gemini quota — check Google AI Studio for current limits.

## Run it on your own computer (optional)

You need Node.js 18+ installed.

```bash
npm install
cp .env.example .env.local   # then paste your GEMINI_API_KEY into .env.local
npm run dev
```

Open http://localhost:3000

## Deploy free on Vercel (step by step, beginner version)

You do **not** need to buy anything for this part. You'll get a free link like
`your-project-name.vercel.app`.

### 1. Create free accounts
- GitHub: https://github.com/signup
- Vercel: https://vercel.com/signup — choose **Continue with GitHub** so they're linked.
- Google AI Studio (for the quiz key): https://aistudio.google.com/apikey → **Create API key**.
  Copy the key and keep it private. Never paste it into chat, code, or GitHub.

### 2. Put the code on GitHub
Easiest no-terminal way:
1. Unzip `youtube-course-planner-site.zip` on your computer.
2. On GitHub, click **+ → New repository**. Name it e.g. `learnloop`, keep it **Public** or
   **Private** (either works with Vercel), and click **Create repository**.
3. On the new repo page, click **uploading an existing file**.
4. Drag in **everything inside** the unzipped folder (including the `app` and `lib` folders —
   not the zip itself, and not `node_modules` if it's there). Wait for the upload, then click
   **Commit changes**.

If you're comfortable with a terminal instead:
```bash
cd youtube-course-planner-site
git init && git add . && git commit -m "LearnLoop MVP"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/learnloop.git
git push -u origin main
```

### 3. Import the project into Vercel
1. Go to https://vercel.com/new
2. Find your `learnloop` repo and click **Import**.
3. Leave the defaults (Framework Preset should auto-detect **Next.js**). Don't deploy yet —
   first add the API key in the next step, or deploy and add it after (then redeploy).

### 4. Add your AI key as an environment variable
1. In the import screen, open **Environment Variables** (or later:
   Project → **Settings → Environment Variables**).
2. Add:
   - Name: `GEMINI_API_KEY`
   - Value: the key you copied from Google AI Studio
3. Optional: `GEMINI_MODEL` = `gemini-3.5-flash-lite` (this is the default if you skip it).
4. Click **Add**, then **Deploy**.

> If you added the key *after* the first deploy, go to **Deployments → ⋯ → Redeploy** so the
> live site picks it up. Environment variables only apply to deployments made after they're set.

### 5. Open your free link
Vercel shows your live URL, like `https://learnloop-xyz.vercel.app`. Open it, paste a long
YouTube lecture, build a course, watch a lesson, and take a quiz to confirm the key works.
Share that link with anyone — each visitor's progress saves in their own browser, and quiz
generation uses *your* Gemini quota, so keep an eye on usage if it gets popular.

### 6. Update the site later
Edit files in GitHub (or push new commits) — Vercel redeploys automatically on every push to
the main branch.

## Connect your own custom domain (later, when you're ready)

1. Buy a domain from a registrar such as Cloudflare Registrar or Namecheap
   (roughly ₹800–1,200/year for a `.com`, prices vary). Pick your own brand name — don't use
   someone else's product name.
2. In Vercel: your Project → **Settings → Domains** → type your domain (e.g. `learnloop.in`)
   → **Add**.
3. Vercel shows you DNS records to add (usually an `A` record for the root domain and a
   `CNAME` for `www`). Add exactly those records in your registrar's DNS settings.
4. Wait for DNS to propagate (minutes to a few hours). Vercel issues the HTTPS certificate
   automatically. Your free `vercel.app` link keeps working too.

## Project structure

```
app/
  layout.js          Page title/metadata
  page.js            The whole UI (builder, plan, player, quiz, streak)
  globals.css        All styling (dark, mobile + desktop)
  api/youtube/route.js   Reads a video/playlist link (title, duration, chapters)
  api/quiz/route.js      Generates a lesson quiz with Gemini (server-side key)
lib/youtube.js       URL parsing, lesson splitting, day-plan logic
.env.example         Names of the environment variables (no real keys)
```

## Known limitations of this MVP

- No user accounts; progress lives in one browser's `localStorage`.
- Chapter/duration/playlist reading is best-effort scraping of public YouTube pages — it can
  break if YouTube changes its pages, and private/unlisted-restricted videos may not read.
  The manual-duration fallback covers single videos.
- Quizzes need your `GEMINI_API_KEY`; without captions for a segment, questions are
  topic-based rather than transcript-based (the UI labels this).
- Every visitor's quiz uses your Gemini quota. Before promoting it widely, consider rate
  limiting, accounts, or a paid plan.
