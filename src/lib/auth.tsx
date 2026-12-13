import { createContext, useContext, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

type AuthCtx = { session: Session | null; loading: boolean; isAdmin: boolean; isSuperAdmin: boolean; signOut: () => Promise<void> }
const Ctx = createContext<AuthCtx>({ session: null, loading: true, isAdmin: false, isSuperAdmin: false, signOut: async () => {} })

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [isAdmin, setIsAdmin] = useState(false)
  const [isSuperAdmin, setIsSuperAdmin] = useState(false)

  useEffect(() => {
    let mounted = true
    async function init() {
      const { data } = await supabase.auth.getSession()
      if (!mounted) return
      setSession(data.session ?? null)
      setLoading(false)
    }
    init()
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); setLoading(false) })
    return () => { mounted = false; sub.subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    let mounted = true
    async function check() {
      if (!session?.user) { if (mounted) { setIsAdmin(false); setIsSuperAdmin(false) } return }
      // check admin_users table (RLS allows user to read own row)
      const { data, error } = await supabase
        .from('admin_users')
        .select('user_id, is_super_admin')
        .eq('user_id', session.user.id)
        .maybeSingle()
      if (!mounted) return
      setIsAdmin(!error && !!data)
      setIsSuperAdmin(!error && !!data && !!data.is_super_admin)
    }
    check()
    return () => { mounted = false }
  }, [session?.user?.id])

  async function signOut() { await supabase.auth.signOut() }
  return <Ctx.Provider value={{ session, loading, isAdmin, isSuperAdmin, signOut }}>{children}</Ctx.Provider>
}

export function useAuth() { return useContext(Ctx) }
