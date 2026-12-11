import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

// Configured to use custom schema "rental_mobil" (multi-schema, no new project needed).
// IMPORTANT: Add "rental_mobil" to Supabase Dashboard > Project Settings > API > Exposed schemas.
export const supabase = createClient(supabaseUrl || '', supabaseAnonKey || '', {
  db: { schema: 'rental_mobil' },
})

export const isSupabaseConfigured = () =>
  Boolean(supabaseUrl && supabaseAnonKey && !supabaseUrl.includes('YOUR_PROJECT_REF'))
