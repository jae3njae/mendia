/* Mendia — Supabase configuration
 *
 * 1. Create a project at https://supabase.com
 * 2. Project Settings → API → copy "Project URL" and "anon public" key below
 * 3. Run schema.sql in the Supabase SQL editor (creates the workspaces table,
 *    media bucket, and row-level-security policies)
 *
 * The anon key is SAFE to commit and expose in the browser — all data access
 * is enforced by row-level security on the server, not by hiding this key.
 * Leave the placeholders as-is to run in local (no-sync) mode.
 */
window.MENDIA_CONFIG = {
  url: "https://YOUR-PROJECT.supabase.co",
  anonKey: "YOUR-ANON-PUBLIC-KEY"
};
