# grank

gRank Official.

## Friend search and chat setup

Run `supabase-social.sql` in the Supabase SQL editor after the existing
`grank_profiles` table has been created. This adds stable profile IDs and the
friend-request and message tables used by the app.

This is a public demo, not private messaging or secure authentication: the
current app keeps account PINs in the browser, and the social-table policies
allow anonymous access so the browser-only accounts can use them. Do not send
private or sensitive information. Use authenticated Supabase accounts and
user-scoped row-level-security policies before using this for real private chat.
