/// <reference types="vite/client" />
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Public Supabase configuration (publishable key is explicitly safe for browser clients).
// Can be overridden at build time via VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY.
const DEFAULT_SUPABASE_URL = 'https://ynqdvhxdxmllnkggxlkt.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_UISLvMUln3aT2i3rhgwUFA_g4Xh7tMA';

export const SUPABASE_URL: string =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || DEFAULT_SUPABASE_URL;

export const SUPABASE_PUBLISHABLE_KEY: string =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
  DEFAULT_SUPABASE_PUBLISHABLE_KEY;

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      realtime: {
        params: {
          eventsPerSecond: 20,
        },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}
