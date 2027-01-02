# Enfolio

Instagram content workflow for creatives who collect references.
**Brainstorm → Plan → Review**, in one loop:

- **Home**: a grid with your next posts, saved inspiration, your live Instagram profile, what to film, messages, followers and folders. Every tile opens its page.
- **Ideas**: post ideas, sorted saves and trends for each account. Planned ideas show as dashed suggestions on the calendar until you accept them.
- **Messaging**: comments that need a reply, with suggested replies. Press Send with Muse, and Muse posts it word for word after you approve it there. DMs are answered in Meta's inbox, because Muse's rules don't allow copying them into other apps. The brief's email list is here too, and only you can read it.
- **Insights**: followers and post numbers over time.
- **Posts**: card grid with media, hashtags and status. Drag to reorder, or onto a folder to file. Folders are shared by posts, ideas and saves.
- **Calendar** — weekly/monthly views. Drag posts onto dates, click a post to edit, mark posted, or delete. Filter by status.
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

5. For Ideas, Messaging and Insights, run [`schema-v2.sql`](schema-v2.sql), [`schema-v3.sql`](schema-v3.sql), [`schema-v4.sql`](schema-v4.sql) and [`schema-v5.sql`](schema-v5.sql) the same way, in that order. v4 adds client spaces, invites and merged saving.
- `schema-v7.sql`: account types (manager, client, creator), invites, free and premium plans, and adding a manager to a space. What Premium covers is listed in `PREMIUM` in `spaces.js`, with matching rules here and in the connector.
- `theme.js`: the colors. Three picked colors become the whole theme, and text color is worked out so it stays readable.
- `schema-v6.sql`: who can take on clients (add yourself to `managers`), and account deletion. The terms and privacy pages are `terms.html` and `privacy.html`; if the product name changes, change it there too.
6. Before inviting clients: set up your own email sender in **Authentication → Emails → SMTP** (Supabase's built-in one only emails your own team, so password resets would not reach clients), add this site's address under **URL Configuration**, and turn on leaked password protection.

**2. Run locally**

Any static server works:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

(Or the VS Code *Live Server* extension. Opening `index.html` via `file://` mostly works too, but a server is more reliable for auth redirects.)

**3. Deploy on Cloudflare**

Cloudflare Workers serves this folder at enfolio.app and updates it on every push to `main` (see `wrangler.jsonc`; the Worker's name must stay `enfolio`). Pages opened at a `github.io` address forward to enfolio.app.

## Connect Claude and Muse

[`supabase/functions/enfolio`](supabase/functions/enfolio/index.ts) is a connector (MCP server) at
`https://<project-ref>.supabase.co/functions/v1/enfolio`. It can read the hub and calendar, and add or change
ideas, saves, trends, insights and inbox messages. It has no delete tool and can't post. Muse can pick up
comment replies you wrote and post them, each one once. Claude can't.
Anything you edit or archive in Enfolio is skipped by later pulls.

1. Deploy it: `supabase functions deploy enfolio --project-ref <project-ref>`. "Verify JWT" must be off (see `supabase/config.toml`), because the function checks sign-in itself.
2. For Claude, in the Supabase dashboard:
   - **Authentication → URL Configuration**: set the Site URL to the address of this site.
   - **Authentication → OAuth Server**: turn it on, set the authorization path to `/consent.html`, and allow dynamic client registration.
3. In Enfolio, open **Settings → Connect** and follow the steps for Claude and Muse. Muse uses a key you make there. Only its fingerprint is stored, and you can turn it off any time.

## How syncing works

- Without configuring `config.js`, the app runs in **LOCAL MODE**: fully functional, nothing persists across refresh.
- With config set, a **Log in** button appears in Settings. Sign up / sign in with email + password.
- On sign-in, your workspace loads (or is created on first use). Every change — posts, folders, calendar, the whole board — auto-saves about a second after you stop, with the status above the Settings button (Saving, then Saved).
- Photos and videos you upload while signed in go to Supabase Storage and get permanent URLs; media added while signed **out** lives only for that browser session.
- Only changed fields are sent, and `save_space()` merges them, so two people can edit a space at once. If both change the same field of the same post, the later save wins. Other people's changes show up within about 45 seconds.

## Clients

- Each client is a separate space. The **Clients** page shows all of them; pick one to view and edit it.
- **Settings → Client access → Invite** makes a link that works once, for 14 days. The client creates a login, adds their Instagram username and shares references.
- A client can see, edit and delete everything in their own space, except posts marked "Hide this post from the client". They can't see any other space. The database enforces this (`schema-v7.sql`).
- Uploaded pictures can be opened by anyone who has the exact link. Deleting a space doesn't delete its uploaded files.
- When you have several spaces, Claude has to name the space it works in. A Muse key works for one space only.

## References

- **Pinterest:** paste a public board. Enfolio reads the board's own feed, which holds only the newest 25 or so pins. Secret boards can't be read.
- **Google Drive:** paste a folder shared with "Anyone with the link". Pictures and videos come in, up to 400, two subfolders deep. This needs a free Google API key with the Drive API turned on, limited to that API, and saved as the function secret `GOOGLE_API_KEY`.
- Boards and folders are checked again when someone opens the space, at most once every 12 hours.
- **Instagram saves:** a client makes a key under **Add references** and gives it to their own Muse. That key can only add that person's references to that one space, and it stops working when they are removed.
- Enfolio makes a first guess at the kind of reel from the words. Claude can look at the pictures and sort properly with `unsorted_references` and `sort_references`. Anything a person sorted is left alone.

## Known limits / roadmap

- Media uploaded before signing in isn't retroactively uploaded — re-attach it once signed in.
- Free-tier storage caps apply to large videos.
- Ideas, messages and insights are saved one row at a time in their own tables, so automatic pulls can't overwrite your workspace.
- The brainstorm board is saved as a whole, so the last save wins there.
- Dragging needs a mouse or trackpad. On a phone, open a post and set its date and folder.
- The Instagram tile uses Instagram's own profile embed, so it only works for public accounts.

## Touch, sound and motion

`feedback.js` gives each kind of action its own pattern, following Apple's haptics guidance: a tick when a choice changes, a firmer tap when you pick something up or drop it, and separate patterns for success, warning and error.

| Device | Touch | Sound and motion |
|---|---|---|
| Android phone | Yes, all patterns | Yes |
| iPhone, iOS 17.4 to 26.4 | One light tap | Yes |
| iPhone, other versions | No, Safari doesn't allow it | Yes |
| Computer | No, browsers don't allow it | Yes |

Touch and Sound can be turned off in Settings.

## Colors

Settings has three color themes: Classic (white, grey, black), Soft (beige, white, warm grey) and Navy. The choice is saved on each device. Themes are lists of variables at the top of `style.css`.
