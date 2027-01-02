// Reads a public Pinterest board or a shared Google Drive folder and files each item by kind of reel.
// Only these fixed addresses are ever fetched. A pasted link is taken apart and rebuilt, never fetched as given.
const PIN = Deno.env.get("PIN_BASE") ?? "https://www.pinterest.com";
const PINIT = Deno.env.get("PINIT_BASE") ?? "https://pin.it";
const DRIVE = Deno.env.get("DRIVE_BASE") ?? "https://www.googleapis.com/drive/v3";
const DRIVE_KEY = Deno.env.get("GOOGLE_API_KEY") ?? "";

export const REEL_TYPES = ["Talking to camera", "How-to", "Behind the scenes", "Product close-up", "Day in the life",
  "Before and after", "Skit or trend", "Interview", "Mood or aesthetic", "Text or voiceover"] as const;

// A first guess from the words around a reference. Claude, Muse or a person can change it.
const HINTS: [RegExp, typeof REEL_TYPES[number]][] = [
  [/before\s*(&|and|\/|-)?\s*after|transformation|makeover|glow.?up/i, "Before and after"],
  [/behind.the.scenes|\bbts\b|making of|studio vlog|process video|packing orders/i, "Behind the scenes"],
  [/day in (the|my|a) life|\bditl\b|\bgrwm\b|get ready with|morning routine|\bvlog\b/i, "Day in the life"],
  [/how.to\b|tutorial|step.by.step|\bdiy\b|\brecipe|\btips\b|\bguide\b|hacks?\b/i, "How-to"],
  [/interview|testimonial|street question|q\s?&\s?a|podcast/i, "Interview"],
  [/talking.head|talking to camera|piece to camera|storytime/i, "Talking to camera"],
  [/\bskit\b|\btrend(ing)?\b|\bpov\b|\bmeme\b|funny|lip.?sync|dance/i, "Skit or trend"],
  [/voice.?over|text.on.screen|kinetic typography|quote/i, "Text or voiceover"],
  [/product (shot|video|photo)|close.?up|macro|unboxing|packaging|b.?roll/i, "Product close-up"],
  [/aesthetic|mood.?board|\bmood\b|cinematic|\bvibes?\b|ambien/i, "Mood or aesthetic"],
];
export const guessType = (...words: string[]) => { const t = words.join(" "); return HINTS.find(([r]) => r.test(t))?.[1] ?? ""; };

export class Problem extends Error {}
export type Source = { kind: "pinterest" | "drive"; ref: string; resource_key: string; url: string };
export type Found = { key: string; title: string; body: string; url: string; image: string; format: string; tags: string[]; reel_type: string };

const PIN_HOST = /^(?:[a-z]{2,3}\.|www\.)?pinterest\.(?:com|ca|de|fr|es|it|jp|at|ch|ie|nz|pt|se|dk|ph|cl|com\.au|com\.mx|co\.uk|co\.kr)$/;

async function get(url: string, headers: Record<string, string> = {}, max = 3_000_000) {
  const r = await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(12000) });
  const chunks: Uint8Array[] = []; let n = 0;
  if (r.body) for await (const c of r.body) { n += c.length; if (n > max) throw new Problem("That was too large to read."); chunks.push(c); }
  const bytes = new Uint8Array(n); let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return { status: r.status, headers: r.headers, bytes, text: () => new TextDecoder().decode(bytes) };
}

export async function parseSource(link: string): Promise<Source> {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(link) ? link : "https://" + link); } catch { throw new Problem("That is not a link."); }
  if (u.hostname === "pin.it") {          // the short link Pinterest's app shares
    const code = u.pathname.match(/^\/([\w-]{3,40})\/?$/)?.[1];
    let next = code ? `${PINIT}/${code}` : "";
    for (let i = 0; i < 4 && next; i++) {
      const to = (await get(next)).headers.get("location");
      if (!to) break;
      const t = new URL(to, next);
      if (PIN_HOST.test(t.hostname)) { u = t; break; }
      next = t.hostname === "api.pinterest.com" ? t.href : "";
    }
    if (u.hostname === "pin.it") throw new Problem("Open the board in Pinterest and copy its full link.");
  }
  if (PIN_HOST.test(u.hostname)) {
    let parts: string[];
    try { parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent); } catch { parts = []; }
    const [user, board] = parts;
    if (user === "pin") throw new Problem("That is one pin. Paste the link to a whole board.");
    if (!user || !board || ["ideas", "search", "today", "business", "settings"].includes(user) || board.startsWith("_") || !/^[\w.-]{1,60}$/.test(user) || /[\s?#%<>"'\\]/.test(board) || board.length > 150)
      throw new Problem("Open one board in Pinterest and paste its link.");
    const ref = `${user.toLowerCase()}/${board.toLowerCase()}`;
    return { kind: "pinterest", ref, resource_key: "", url: `https://www.pinterest.com/${encodeURIComponent(user)}/${encodeURIComponent(board)}/` };
  }
  if (u.hostname === "drive.google.com") {
    const id = u.pathname.match(/\/folders\/([\w-]{10,100})/)?.[1] ?? (u.pathname === "/open" ? u.searchParams.get("id")?.match(/^[\w-]{10,100}$/)?.[0] : undefined);
    if (!id) throw new Problem("Paste the link to a folder, not a single file.");
    const resource_key = u.searchParams.get("resourcekey")?.match(/^[\w-]{1,100}$/)?.[0] ?? "";
    return { kind: "drive", ref: id, resource_key, url: `https://drive.google.com/drive/folders/${id}` + (resource_key ? `?resourcekey=${resource_key}` : "") };
  }
  throw new Problem("Use a Pinterest board or a Google Drive folder.");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescape = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
  const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
});
const tag = (x: string, t: string) => {
  const v = x.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, "i"))?.[1]?.trim() ?? "";
  const c = v.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
  return c ? c[1] : unescape(v);
};
const plain = (s: string) => unescape(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

async function readPinterest(s: Source): Promise<{ label: string; items: Found[] }> {
  const [user, board] = s.ref.split("/").map(encodeURIComponent);
  const r = await get(`${PIN}/${user}/${board}.rss`, { "user-agent": "Enfolio/1.0 (feed reader)", accept: "application/rss+xml, application/xml" });
  const xml = r.status === 200 ? r.text() : "";
  if (!/<rss[\s>]/i.test(xml)) throw new Problem(r.status === 404 || r.status < 400 ? "Could not read that board. Make sure it is public, not secret." : "Pinterest would not open that board right now. Try again later.");
  const label = plain(tag(xml.split(/<item>/i)[0], "title")) || s.ref.split("/")[1];
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap(([, x]) => {
    const id = tag(x, "link").match(/\/pin\/(?:[^/]*--)?(\d{5,30})/)?.[1];
    if (!id) return [];
    const html = tag(x, "description"), img = html.match(/<img[^>]+src="(https:\/\/i\.pinimg\.com\/[\w./-]+)"/i)?.[1] ?? "";
    const body = plain(html), title = plain(tag(x, "title")) || body || "Pin";
    return [{ key: "pin:" + id, title: title.slice(0, 200), body: body === title ? "" : body.slice(0, 1000), url: `https://www.pinterest.com/pin/${id}/`, image: img.replace("/236x/", "/474x/"), format: "", tags: [], reel_type: guessType(title, body, label) }];
  });
  return { label: label.slice(0, 100), items };
}

type DFile = { id: string; name: string; mimeType: string; resourceKey?: string; description?: string };
async function readDrive(s: Source): Promise<{ label: string; items: Found[] }> {
  if (!DRIVE_KEY) throw new Problem("Google Drive is not set up in Enfolio yet. Ask the person who runs this space.");
  const keys = new Map<string, string>(); if (s.resource_key) keys.set(s.ref, s.resource_key);
  const ask = async (path: string, id: string) => {
    const h: Record<string, string> = { "x-goog-api-key": DRIVE_KEY };
    if (keys.has(id)) h["x-goog-drive-resource-keys"] = `${id}/${keys.get(id)}`;
    const r = await get(DRIVE + path, h);
    if (r.status === 404) throw new Problem("Could not open that folder. In Drive, set sharing to Anyone with the link.");
    if (r.status !== 200) { console.error("drive", r.status, r.text().slice(0, 300)); throw new Problem("Google Drive would not open that folder right now. Try again later."); }
    return JSON.parse(r.text());
  };
  const root = await ask(`/files/${s.ref}?fields=id,name,mimeType&supportsAllDrives=true`, s.ref) as DFile;
  const FOLDER = "application/vnd.google-apps.folder";
  if (root.mimeType !== FOLDER) throw new Problem("Paste the link to a folder, not a single file.");
  const items: Found[] = [], todo = [{ id: s.ref, path: [] as string[] }];
  // Subfolder names are the client's own sorting, so they are kept as tags and used for the first guess.
  for (let calls = 0; todo.length && items.length < 400 && calls < 25;) {
    const { id, path } = todo.shift()!;
    let page = "";
    do {
      calls++;
      const q = encodeURIComponent(`'${id}' in parents and trashed = false`);
      const d = await ask(`/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,resourceKey,description)&pageSize=200&orderBy=name&supportsAllDrives=true&includeItemsFromAllDrives=true${page && "&pageToken=" + encodeURIComponent(page)}`, id) as { files: DFile[]; nextPageToken?: string };
      for (const f of d.files) {
        if (f.resourceKey) keys.set(f.id, f.resourceKey);
        if (f.mimeType === FOLDER) { if (path.length < 2) todo.push({ id: f.id, path: [...path, f.name.slice(0, 60)] }); continue; }
        const video = f.mimeType.startsWith("video/");
        if (!video && !f.mimeType.startsWith("image/")) continue;
        const name = f.name.replace(/\.\w{2,5}$/, "").replace(/[_]+/g, " ").trim() || "File", rk = f.resourceKey ? "&resourcekey=" + f.resourceKey : "";
        items.push({ key: "drive:" + f.id, title: name.slice(0, 200), body: (f.description ?? "").slice(0, 1000), url: `https://drive.google.com/file/d/${f.id}/view${rk.replace("&", "?")}`,
          image: `https://drive.google.com/thumbnail?id=${f.id}&sz=w480${rk}`, format: video ? "Video" : "Picture", tags: path, reel_type: guessType(...path, name, f.description ?? "") });
      }
      page = d.nextPageToken ?? "";
    } while (page && items.length < 400 && calls < 25);
  }
  return { label: root.name.slice(0, 100), items: items.slice(0, 400) };
}
export const readSource = (s: Source) => s.kind === "pinterest" ? readPinterest(s) : readDrive(s);

// A small copy of a reference's picture, so Claude can look at it while sorting.
export async function picture(url: string, own: string) {
  const ok = (u: URL) => u.href.startsWith(own) || (u.protocol === "https:" && (u.hostname === "i.pinimg.com" || (u.hostname === "drive.google.com" && u.pathname === "/thumbnail") || /^lh\d\.googleusercontent\.com$/.test(u.hostname)));
  try {
    let u = new URL(url);
    for (let i = 0; i < 4; i++) {
      if (!ok(u)) return null;
      const r = await get(u.href, {}, 1_500_000), to = r.headers.get("location");
      if (to && r.status >= 300 && r.status < 400) { u = new URL(to, u); continue; }
      const mimeType = (r.headers.get("content-type") ?? "").split(";")[0];
      if (r.status !== 200 || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mimeType)) return null;
      let bin = ""; for (let k = 0; k < r.bytes.length; k += 8192) bin += String.fromCharCode(...r.bytes.subarray(k, k + 8192));
      return { type: "image" as const, data: btoa(bin), mimeType };
    }
  } catch { /* a missing picture is fine */ }
  return null;
}
