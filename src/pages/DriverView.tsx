import { useEffect, useMemo, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import type { BookingSchedule, Driver } from '../types'
import { Badge, Button, Card } from '../components/ui'
import { durationLabel, formatDateLong, formatDateShort, formatDurationMinutes, formatTime, minutesBetween, toDateStr } from '../lib/utils'

export default function DriverView() {
  const { token } = useParams()
  const nav = useNavigate()
  const [driverToken, setDriverToken] = useState((token || '').trim())
  const [loginPhone, setLoginPhone] = useState('')
  const [loginPin, setLoginPin] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const [driver, setDriver] = useState<Driver | null>(null)
  const [tasks, setTasks] = useState<BookingSchedule[]>([])
  const [allTasks, setAllTasks] = useState<BookingSchedule[]>([])
  const [tab, setTab] = useState<'today' | 'assigned'>('today')
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [now, setNow] = useState(new Date())
  const today = toDateStr(new Date())

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t) }, [])
  useEffect(() => { setDriverToken((token || '').trim()) }, [token])

  async function handleDriverLogin(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setMsg(null)
    if (!isSupabaseConfigured()) { setErr('Supabase belum dikonfigurasi.'); return }
    const phone = loginPhone.trim()
    if (!phone) { setErr('Nomor HP wajib diisi.'); return }
    setLoginBusy(true)
    const { data, error } = await supabase.rpc('driver_login', { p_phone: phone, p_pin: loginPin.trim() || null })
    setLoginBusy(false)
    if (error) { setErr(error.message); return }
    const res: any = data
    if (!res?.ok || !res?.access_token) { setErr(res?.message || 'Nomor HP tidak terdaftar / PIN salah.'); return }
    const t = String(res.access_token)
    setDriverToken(t)
    nav('/driver/' + t, { replace: true })
  }

  async function load() {
    setLoading(true); setErr(null)
    if (!isSupabaseConfigured()) {
      setDriver({ id: 1, name: 'Demo Driver', phone: '0812-0000-0000', status: 'AVAILABLE' } as any)
      setTasks([]); setAllTasks([]); setLoading(false); return
    }
    if (!driverToken) { setLoading(false); return }

    const [todayRes, allRes] = await Promise.all([
      supabase.rpc('get_driver_tasks', { p_access_token: driverToken }),
      supabase.rpc('get_driver_assignments', { p_access_token: driverToken }),
    ])
    if (todayRes.error) { setErr(todayRes.error.message); setTasks([]); setAllTasks([]); setLoading(false); return }
    const payload: any = todayRes.data
    const allPayload: any = allRes.data
    if (!payload) { setErr('Akun driver tidak ditemukan.'); setTasks([]); setAllTasks([]); setLoading(false); return }

    const mapTask = (t: any) => ({
      ...t,
      bookings: { customer_name: t.customer_name, customer_phone: t.customer_phone },
      cars: { name: t.car_name, plate_number: t.car_plate },
    })
    setDriver(payload.driver || allPayload?.driver || null)
    setTasks((payload.tasks || []).map(mapTask))
    // fallback if get_driver_assignments not deployed yet
    if (!allRes.error && allPayload?.tasks) setAllTasks((allPayload.tasks || []).map(mapTask))
    else setAllTasks((payload.tasks || []).map(mapTask))
    setLoading(false)
  }

  useEffect(() => { load() /* eslint-disable-next-line */ }, [driverToken, today])

  async function updateStatus(task: BookingSchedule, next: 'ON_GOING' | 'COMPLETED') {
    setErr(null); setMsg(null)
    if (!isSupabaseConfigured()) { setMsg('Demo mode: status tidak disimpan.'); return }
    const { error } = await supabase.rpc('driver_update_task_status', { p_access_token: driverToken, p_schedule_id: task.id, p_new_status: next })
    if (error) { setErr(error.message); return }
    setMsg('Status sesi diperbarui menjadi ' + next + '.')
    await load()
  }

  const active = useMemo(() => tasks.filter(t => t.session_status === 'ON_GOING')[0] || null, [tasks])
  const completedCount = tasks.filter(t => t.session_status === 'COMPLETED').length
  const list = tab === 'today' ? tasks : allTasks

  function remainingFor(task: BookingSchedule) {
    const start = new Date(task.start_at)
    const end = new Date(task.end_at)
    const total = Math.max(1, minutesBetween(start, end))
    const remaining = Math.max(0, minutesBetween(now, end))
    const elapsed = Math.max(0, Math.min(total, total - remaining))
    const pct = Math.round((elapsed / total) * 100)
    return { total, remaining, elapsed, pct }
  }

  return (
    <div className="min-h-screen bg-surface">
      <div className="bg-brand-navy px-4 py-5 text-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 font-bold">D</div>
            <div>
              <p className="text-xs text-slate-300">Driver App</p>
              <p className="text-lg font-bold leading-tight">RideWith Driver</p>
            </div>
          </div>
          <div className="text-right text-xs text-slate-300">
            <div>{formatDateLong(today)}</div>
            <div className="mt-0.5 font-medium text-emerald-300">{completedCount}/{tasks.length} tugas hari ini selesai</div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-4xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Driver View</p>
            <h1 className="mt-1 text-2xl font-extrabold text-brand-navy">{tab === 'today' ? 'Tugas Hari Ini' : 'Tugas Di-assign ke Saya'}</h1>
            <p className="mt-1 text-sm text-slate-600">Driver: <span className="font-semibold text-slate-900">{driver?.name || (driverToken ? 'Driver' : '-')}</span> - {formatDateLong(today)}</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">Status driver: <span className="font-semibold">{driver?.status || '-'}</span></div>
            {driverToken && <Button variant="secondary" onClick={() => { setDriverToken(''); setDriver(null); setTasks([]); setAllTasks([]); setErr(null); setMsg(null); nav('/driver', { replace: true }); }}>Ganti akun</Button>}
          </div>
        </div>

        {driverToken && (
          <div className="mb-4 flex gap-2">
            <button onClick={() => setTab('today')} className={'rounded-lg px-3 py-2 text-sm font-medium ' + (tab === 'today' ? 'bg-brand-navy text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200')}>Hari ini ({tasks.length})</button>
            <button onClick={() => setTab('assigned')} className={'rounded-lg px-3 py-2 text-sm font-medium ' + (tab === 'assigned' ? 'bg-brand-navy text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200')}>Semua assigned ({allTasks.length})</button>
          </div>
        )}

        {err && <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</div>}
        {msg && <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{msg}</div>}

        {!driverToken && isSupabaseConfigured() ? (
          <Card className="mx-auto max-w-md p-6">
            <h2 className="text-lg font-bold text-brand-navy">Login Driver</h2>
            <p className="mt-1 text-sm text-slate-500">Masuk pakai nomor HP yang terdaftar. Tidak perlu link/token manual.</p>
            <form onSubmit={handleDriverLogin} className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-600">Nomor HP</label>
                <input className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand-navy" value={loginPhone} onChange={e => setLoginPhone(e.target.value)} placeholder="Contoh: 0812xxxx" required />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">PIN (opsional)</label>
                <input type="password" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand-navy" value={loginPin} onChange={e => setLoginPin(e.target.value)} placeholder="Kosongkan jika belum diset" />
              </div>
              <Button type="submit" disabled={loginBusy} className="w-full">{loginBusy ? 'Masuk...' : 'Masuk'}</Button>
            </form>
            <p className="mt-3 text-[11px] text-slate-500">Admin bisa set PIN opsional di <code>rental_mobil.drivers.login_pin</code>. Jika PIN kosong, cukup nomor HP.</p>
          </Card>
        ) : loading ? (
          <Card className="p-6 text-sm text-slate-500">Memuat tugas...</Card>
        ) : list.length === 0 ? (
          <Card className="p-8 text-center">
            <p className="text-base font-semibold text-slate-800">{tab === 'today' ? 'Belum ada tugas hari ini' : 'Belum ada jadwal yang di-assign'}</p>
            <p className="mt-1 text-sm text-slate-500">Tugas akan muncul setelah admin meng-assign jadwal ke driver ini.</p>
            <p className="mt-3 text-xs text-slate-400">Login: <code>/driver</code> (pakai nomor HP). Link token lama tetap didukung.</p>
          </Card>
        ) : (
          <div className="space-y-4">
            {tab === 'today' && active && (() => {
              const r = remainingFor(active)
              return (
                <Card className="border-emerald-200 bg-emerald-50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-emerald-800">Sedang berjalan</p>
                    <Badge tone="green">ON_GOING</Badge>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">{active.cars?.name} - {active.bookings?.customer_name}</p>
                  <div className="mt-3">
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>Sisa waktu sesi {durationLabel((active as any).duration_hours || Math.round(r.total/60))}</span>
                      <span className="font-semibold text-slate-800">{formatDurationMinutes(r.remaining)}</span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-emerald-100">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${r.pct}%` }} />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">Elapsed {Math.floor(r.elapsed / 60)}j {r.elapsed % 60}m dari {Math.round(r.total/60)}j - Selesai {formatTime(new Date(active.end_at))}</p>
                  </div>
                </Card>
              )
            })()}

            {list.map((task) => {
              const start = new Date(task.start_at)
              const end = new Date(task.end_at)
              const r = remainingFor(task)
              const isOnGoing = task.session_status === 'ON_GOING'
              const isScheduled = task.session_status === 'SCHEDULED'
              const isDone = task.session_status === 'COMPLETED'
              return (
                <Card key={task.id} className={`p-4 ${isDone ? 'opacity-80' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className={`mt-0.5 flex h-9 w-9 items-center justify-center rounded-xl ${isDone ? 'bg-emerald-100 text-emerald-700' : isOnGoing ? 'bg-brand-navy text-white' : 'bg-slate-100 text-slate-600'}`}>
                        {isDone ? 'v' : isOnGoing ? '>' : 'o'}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          {tab === 'assigned' && <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">{formatDateShort(task.service_date)}</span>}
                          <p className="text-sm font-semibold text-slate-800">{formatTime(start)} - {formatTime(end)}</p>
                          <Badge tone={isDone ? 'green' : isOnGoing ? 'green' : 'blue'}>{task.session_status}</Badge>
                          <span className="text-xs text-slate-500">{durationLabel((task as any).duration_hours || Math.round(minutesBetween(start,end)/60))}</span>
                        </div>
                        <p className="mt-1 text-base font-semibold text-brand-navy">{task.bookings?.customer_name || 'Customer'} <span className="text-sm font-normal text-slate-500">- {task.bookings?.customer_phone || '-'}</span></p>
                        <p className="mt-1 text-sm text-slate-600">{task.cars?.name} - {task.cars?.plate_number}</p>
                        <p className="mt-1 text-sm text-slate-600">Pickup: {task.pickup_location}</p>
                        {task.notes && <p className="mt-1 text-xs text-slate-500">Catatan: {task.notes}</p>}
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-[11px] text-slate-500">Sisa waktu</p>
                      <p className={`text-sm font-bold ${isOnGoing ? 'text-emerald-700' : 'text-slate-700'}`}>{isDone ? 'Selesai' : isOnGoing ? formatDurationMinutes(r.remaining) : formatDurationMinutes(r.total)}</p>
                    </div>
                  </div>

                  {!isDone && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                      {isScheduled && <Button className="!py-2" onClick={() => updateStatus(task, 'ON_GOING')}>Mulai Tugas</Button>}
                      {isOnGoing && <Button className="!py-2 !bg-emerald-600 hover:!bg-emerald-700" onClick={() => updateStatus(task, 'COMPLETED')}>Selesaikan</Button>}
                      <a className="inline-flex items-center rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(task.pickup_location)}`} target="_blank" rel="noreferrer">Buka Maps</a>
                    </div>
                  )}
                </Card>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
