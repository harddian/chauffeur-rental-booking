import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import type { BookingSchedule, Driver } from '../types'
import { Badge, Button, Card } from '../components/ui'
import { formatDateLong, formatDurationMinutes, formatTime, minutesBetween, toDateStr } from '../lib/utils'

export default function DriverView() {
  const { driverId } = useParams()
  const id = Number(driverId || 0)
  const [driver, setDriver] = useState<Driver | null>(null)
  const [tasks, setTasks] = useState<BookingSchedule[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [now, setNow] = useState(new Date())

  const today = toDateStr(new Date())

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000)
    return () => clearInterval(t)
  }, [])

  async function load() {
    setLoading(true); setErr(null)
    if (!isSupabaseConfigured()) {
      setDriver({ id: id || 1, name: 'Budi Prasetyo', phone: '0812-1111-2222', status: 'AVAILABLE' })
      setTasks([])
      setLoading(false)
      return
    }
    const [dRes, tRes] = await Promise.all([
      supabase.from('drivers').select('*').eq('id', id).maybeSingle(),
      supabase.from('booking_schedules').select('*, bookings(*), cars(*)').eq('driver_id', id).eq('service_date', today).in('session_status', ['SCHEDULED','ON_GOING','COMPLETED']).order('start_at', { ascending: true })
    ])
    if (dRes.error) setErr(dRes.error.message)
    if (tRes.error) setErr(tRes.error.message)
    setDriver((dRes.data as Driver) || null)
    setTasks((tRes.data as BookingSchedule[]) || [])
    setLoading(false)
  }

  useEffect(() => { load() /* eslint-disable-next-line */ }, [id, today])

  async function updateStatus(task: BookingSchedule, next: 'ON_GOING' | 'COMPLETED') {
    setErr(null); setMsg(null)
    if (!isSupabaseConfigured()) { setMsg('Demo mode: status tidak disimpan.'); return }
    const { error } = await supabase.from('booking_schedules').update({ session_status: next }).eq('id', task.id)
    if (error) { setErr(error.message); return }
    // also update driver status best-effort
    if (next === 'ON_GOING') await supabase.from('drivers').update({ status: 'ON_TRIP' }).eq('id', id)
    if (next === 'COMPLETED') await supabase.from('drivers').update({ status: 'AVAILABLE' }).eq('id', id)
    setMsg(`Status sesi diperbarui menjadi ${next}.`)
    await load()
  }

  const active = useMemo(() => tasks.find(t => t.session_status === 'ON_GOING') || tasks.find(t => t.session_status === 'SCHEDULED') || tasks[0] || null, [tasks])

  function remainingLabel(task: BookingSchedule) {
    const start = new Date(task.start_at)
    const end = new Date(task.end_at)
    if (task.session_status === 'COMPLETED') return 'Sesi selesai'
    if (task.session_status === 'SCHEDULED') {
      if (now < start) return `Mulai dalam ${formatDurationMinutes(minutesBetween(now, start))}`
      return `Sisa waktu: ${formatDurationMinutes(minutesBetween(now, end))} (dari 12 jam)`
    }
    // ON_GOING
    if (now >= end) return 'Waktu 12 jam sudah habis (segera selesaikan)'
    return `Sisa waktu: ${formatDurationMinutes(minutesBetween(now, end))} (dari 12 jam)`
  }

  function progressPct(task: BookingSchedule) {
    const start = new Date(task.start_at).getTime()
    const end = new Date(task.end_at).getTime()
    const total = Math.max(1, end - start)
    const elapsed = Math.min(total, Math.max(0, now.getTime() - start))
    return Math.round((elapsed / total) * 100)
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-5 rounded-2xl bg-brand-navy p-6 text-white">
        <div className="text-xs font-semibold tracking-widest text-slate-300">TUGAS HARI INI</div>
        <h1 className="mt-2 text-2xl font-extrabold">{formatDateLong(today)}</h1>
        <p className="mt-1 text-sm text-slate-300">Driver: <span className="font-semibold text-white">{driver?.name || `#${id}`}</span> {driver?.phone ? `? ${driver.phone}` : ''}</p>
        <div className="mt-3 inline-flex rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-medium text-emerald-200">
          {tasks.length} sesi hari ini ? Paket 12 Jam/sesi
        </div>
      </div>

      {!isSupabaseConfigured() && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"><b>Mode demo:</b> Supabase belum dikonfigurasi. Halaman ini akan menampilkan tugas setelah koneksi DB aktif.</div>}
      {err && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{err}</div>}
      {msg && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{msg}</div>}

      {loading ? <div className="text-sm text-slate-500">Memuat tugas...</div> : tasks.length === 0 ? (
        <Card className="p-8 text-center">
          <div className="text-lg font-semibold text-brand-navy">Tidak ada tugas hari ini</div>
          <p className="mt-2 text-sm text-slate-500">Jadwal yang ditugaskan admin untuk Anda akan muncul di sini.</p>
        </Card>
      ) : (
        <div className="space-y-4">
          {tasks.map((task) => {
            const start = new Date(task.start_at)
            const end = new Date(task.end_at)
            const isActive = active?.id === task.id
            return (
              <Card key={task.id} className={`p-5 ${isActive ? 'ring-2 ring-emerald-400' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-emerald-600">Sesi Booking #{task.booking_id}</div>
                    <div className="mt-1 text-3xl font-extrabold tabular-nums text-brand-navy">{formatTime(start)}</div>
                    <div className="text-xs text-slate-500">Jam jemput</div>
                  </div>
                  <Badge tone={task.session_status==='SCHEDULED'?'amber':task.session_status==='ON_GOING'?'blue':'green'}>{task.session_status}</Badge>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl bg-slate-50 p-3">
                  <div>
                    <div className="text-[10px] text-slate-500">Mulai</div>
                    <div className="text-base font-bold tabular-nums text-slate-800">{formatTime(start)}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] text-slate-500">Durasi</div>
                    <div className="text-sm font-semibold text-emerald-700">12 Jam</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-500">Target Selesai</div>
                    <div className="text-base font-bold tabular-nums text-slate-800">{formatTime(end)}</div>
                  </div>
                </div>

                <div className="mt-4 space-y-2 text-sm">
                  <div className="flex gap-2"><span className="w-20 text-slate-500">Tamu</span><span className="font-medium text-slate-800">{task.bookings?.customer_name || '-'}</span></div>
                  <div className="flex gap-2"><span className="w-20 text-slate-500">Jemput</span><span className="font-medium text-slate-800">{task.pickup_location}</span></div>
                  <div className="flex gap-2"><span className="w-20 text-slate-500">Unit</span><span className="font-medium text-slate-800">{task.cars?.name} ? {task.cars?.plate_number}</span></div>
                  {task.notes && <div className="flex gap-2"><span className="w-20 text-slate-500">Catatan</span><span className="text-slate-700">{task.notes}</span></div>}
                </div>

                <div className="mt-4">
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Progress waktu (12 jam)</span>
                    <span className="font-medium text-slate-700 tabular-nums">{progressPct(task)}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100">
                    <div className="h-2 rounded-full bg-emerald-500 transition-all" style={{ width: `${progressPct(task)}%` }} />
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-600">{remainingLabel(task)}</div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <a href={task.bookings?.customer_phone ? `https://wa.me/${task.bookings.customer_phone.replace(/[^0-9]/g,'').replace(/^0/,'62')}` : '#'} target="_blank" rel="noreferrer"
                    className="inline-flex items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-100">WhatsApp Tamu</a>
                  <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(task.pickup_location)}`} target="_blank" rel="noreferrer"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Buka Google Maps</a>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2">
                  {task.session_status === 'SCHEDULED' && (
                    <Button variant="success" className="w-full" onClick={() => updateStatus(task, 'ON_GOING')}>Mulai Penjemputan</Button>
                  )}
                  {task.session_status === 'ON_GOING' && (
                    <Button variant="primary" className="w-full bg-emerald-600 hover:bg-emerald-700" onClick={() => updateStatus(task, 'COMPLETED')}>Selesai Sesi</Button>
                  )}
                  {task.session_status === 'COMPLETED' && (
                    <div className="rounded-xl bg-emerald-50 px-4 py-3 text-center text-sm font-semibold text-emerald-700 ring-1 ring-emerald-200">Sesi selesai ?</div>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <p className="mt-6 text-center text-xs text-slate-500">URL driver: <code>/driver/:driverId</code> (contoh: /driver/1)</p>
    </div>
  )
}
