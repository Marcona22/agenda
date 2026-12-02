// Copy this file to config.js and fill in the two values from
// Supabase → Project Settings → API.
//
// Both values are PUBLIC by design: they end up in every visitor's browser.
// Your data is protected by Row Level Security (supabase/schema.sql), not by
// hiding this key. NEVER put the "service_role" / "secret" key here.
export const SUPABASE_URL = 'https://YOUR-PROJECT.supabase.co';
export const SUPABASE_KEY = 'YOUR-PUBLISHABLE-OR-ANON-KEY';
