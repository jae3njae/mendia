# Mendia

Instagram content workflow for creatives who collect references.
**Brainstorm → Plan → Review**, in one loop:

- **Post Inventory** — card grid of drafts with media, hashtags, status (draft / scheduled / posted), and folders. Drag to reorder, drag onto folders to file.
- **Calendar** — weekly/monthly views. Drag posts onto dates, double-click chips to edit, mark posted, or delete. Filter by status.
- **Brainstorm** — infinite canvas (EnString-style): notes, frames, tables, checklists, image uploads, reel-idea video uploads, and labeled strings between nodes. Marquee select, zoom-at-cursor, undo/redo everywhere.
- **Export** — select posts and print a designed PDF: calendar month grids, a schedule table, per-post sheets, and a vector rendering of the brainstorm board.

Vanilla HTML/CSS/JS, no build step. Persistence and auth via [Supabase](https://supabase.com) (same stack as EnString).

## Setup

**1. Create the backend (once, ~5 minutes)**

1. Create a project at [supabase.com](https://supabase.com) (free tier is fine).
2. Open **SQL Editor → New query**, paste the contents of [`schema.sql`](schema.sql), run it. This creates the `workspaces` table, the public `media` storage bucket, and all row-level-security policies.
3. In **Authentication → Providers**, make sure **Email** is enabled. Optionally turn off "Confirm email" while developing so sign-ups work instantly.
4. In **Project Settings → API**, copy the **Project URL** and the **anon public** key into [`config.js`](config.js).

> The anon key is safe to commit — it's designed to be public. Row-level security means each account can only ever read/write its own workspace and its own media folder.

**2. Run locally**

Any static server works:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

(Or the VS Code *Live Server* extension. Opening `index.html` via `file://` mostly works too, but a server is more reliable for auth redirects.)

**3. Deploy on GitHub Pages**

1. Push this folder to a GitHub repo.
2. Repo **Settings → Pages → Source: Deploy from branch**, pick `main` / root.
3. Done — the site is static, so Pages hosts it as-is.

## How syncing works

- Without configuring `config.js`, the app runs in **LOCAL MODE**: fully functional, nothing persists across refresh.
- With config set, a **Sign in** button appears in the top bar. Sign up / sign in with email + password.
- On sign-in, your workspace loads (or is created on first use). Every change — posts, folders, calendar, the whole board — auto-saves about a second after you stop, with live status in the top bar (`SAVING…` → `SYNCED 4:13 PM`).
- Photos and videos you upload while signed in go to Supabase Storage and get permanent URLs; media added while signed **out** lives only for that browser session.
- One workspace per account (latest-updated wins if multiple exist).

## Known limits / roadmap

- Media uploaded before signing in isn't retroactively uploaded — re-attach it once signed in.
- Free-tier storage caps apply to large videos.
- No realtime multi-device merge yet — last write wins.
- Next: review/approval share links, Instagram grid preview, mobile layout.
