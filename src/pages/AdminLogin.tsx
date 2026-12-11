import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Card, Button, Input, Label } from '../components/ui'

export default function AdminLogin() {
  const { session, loading, isAdmin } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (loading) return <div className="p-8 text-sm text-slate-500">Memuat...</div>
  if (session && isAdmin) return <Navigate to="/admin" replace />
  if (session && !isAdmin) {
    return (
      <div className="mx-auto max-w-md px-4 py-10">
        <Card className="p-6">
          <h1 className="text-xl font-bold text-brand-navy">Akses ditolak</h1>
          <p className="mt-2 text-sm text-slate-600">Akun ini login, tapi belum terdaftar sebagai admin.</p>
          <Button className="mt-4" onClick={() => supabase.auth.signOut()}>Keluar</Button>
        </Card>
      </div>
    )
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setErr(error.message)
    setBusy(false)
  }

  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <Card className="p-6">
        <h1 className="text-xl font-bold text-brand-navy">Login Admin</h1>
        <p className="mt-1 text-sm text-slate-500">Halaman admin dilindungi Supabase Auth + allowlist admin.</p>
        {err && <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
        <form onSubmit={onSubmit} className="mt-4 space-y-3">
          <div><Label>Email</Label><Input type="email" value={email} onChange={e=>setEmail(e.target.value)} required /></div>
          <div><Label>Password</Label><Input type="password" value={password} onChange={e=>setPassword(e.target.value)} required /></div>
          <Button type="submit" disabled={busy} className="w-full">{busy?'Masuk...':'Masuk'}</Button>
        </form>
        <p className="mt-4 text-[11px] text-slate-500">Catatan: user harus ada di Supabase Auth dan terdaftar di tabel <code>rental_mobil.admin_users</code>.</p>
      </Card>
    </div>
  )
}
