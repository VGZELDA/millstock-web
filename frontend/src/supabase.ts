import { createClient } from "@supabase/supabase-js";
import { storage } from "@/src/utils/storage";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
export const configurationError = !url || !key
  ? "MillStock needs its Supabase settings. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY, then rebuild the website."
  : null;
export const supabase = createClient(url || "https://unconfigured.supabase.co", key || "unconfigured", {
  auth: {
    storage: {
      getItem: async (name) => storage.secureGet<string | null>(name, null),
      setItem: async (name, value) => { if (!await storage.secureSet(name, value)) throw new Error("Could not save your session. Enable browser storage and try again."); },
      removeItem: async (name) => { await storage.secureRemove(name); },
    },
    persistSession: true, autoRefreshToken: true, detectSessionInUrl: false,
  },
});
