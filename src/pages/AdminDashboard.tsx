import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import type { BookingSchedule, Car, Driver } from '../types'
import { Badge, Card, Button, Input, Label } from '../components/ui'
import { formatDateShort, formatIDR, formatTime, getRateForDuration, toDateStr, durationLabel } from '../lib/utils'

type AdminRow = { user_id: string; email: string | null; is_super_admin: boolean; created_at: string }

const SEED_CARS: Car[] = [
  { id: 1, name: 'Toyota Kijang Innova Zenix', plate_number: 'B 1234 UZH', capacity: 6, luggage: 2, flat_rate_12h: 650000, rate_4h:300000, rate_6h:400000, rate_8h:500000, rate_10h:600000, rate_24h:1200000, image_url: null, is_active: true },
  { id: 2, name: 'Toyota Avanza', plate_number: 'B 5678 KLM', capacity: 6, luggage: 2, flat_rate_12h: 500000, rate_4h:250000, rate_6h:325000, rate_8h:400000, rate_10h:475000, rate_24h:900000, image_url: null, is_active: true },
  { id: 3, name: 'Toyota HiAce Commuter', plate_number: 'B 7788 RWC', capacity: 10, luggage: 4, flat_rate_12h: 1100000, rate_4h:550000, rate_6h:700000, rate_8h:850000, rate_10h:1000000, rate_24h:1900000, image_url: null, is_active: true },
  { id: 4, name: 'Toyota Alphard', plate_number: 'B 9001 ALP', capacity: 6, luggage: 3, flat_rate_12h: 1800000, rate_4h:900000, rate_6h:1200000, rate_8h:1450000, rate_10h:1650000, rate_24h:3200000, image_url: null, is_active: true },
]
const SEED_DRIVERS: Driver[] = [
  { id: 1, name: 'Budi Prasetyo', phone: '0812-1111-2222', status: 'AVAILABLE' },
  { id: 2, name: 'Agus Santoso', phone: '0813-3333-4444', status: 'AVAILABLE' },
  { id: 3, name: 'Rudi Darmawan', phone: '0812-5555-6666', status: 'AVAILABLE' },
]

function startOfWeek(d: Date) {
  const date = new Date(d)
  const day = (date.getDay() + 6) % 7 // Monday=0
  date.setDate(date.getDate() - day)
  date.setHours(0,0,0,0)
  return date
}
function addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate()+n); return x }

export default function AdminDashboard() {
  const { isSuperAdmin } = useAuth()
  const [cars, setCars] = useState<Car[]>([])
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [schedules, setSchedules] = useState<BookingSchedule[]>([])
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [selected, setSelected] = useState<BookingSchedule | null>(null)
  const [assignDriverId, setAssignDriverId] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [newDriver, setNewDriver] = useState({ name: '', phone: '' })
  const [newCar, setNewCar] = useState({ name:'', plate_number:'', capacity:'6', luggage:'2', rate_4h:'', rate_6h:'', rate_8h:'', rate_10h:'', rate_24h:'' })
  const [admins, setAdmins] = useState<AdminRow[]>([])
  const [newAdminEmail, setNewAdminEmail] = useState('')
  const [adminBusy, setAdminBusy] = useState(false)
  const [adminErr, setAdminErr] = useState<string | null>(null)
  const [adminMsg, setAdminMsg] = useState<string | null>(null)

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart])

  async function loadAll() {
    setLoading(true); setErr(null)
    if (!isSupabaseConfigured()) {
      setCars(SEED_CARS); setDrivers(SEED_DRIVERS); setSchedules([]); setLoading(false); return
    }
    const from = toDateStr(days[0])
    const to = toDateStr(days[6])
    const [carsRes, driversRes, schedRes] = await Promise.all([
      supabase.from('cars').select('*').order('id'),
      supabase.from('drivers').select('*').order('id'),
      supabase.from('booking_schedules').select('*, bookings(*), cars(*), drivers(*)').gte('service_date', from).lte('service_date', to).order('start_at', { ascending: true })
    ])
    if (carsRes.error || driversRes.error || schedRes.error) {
      setErr(carsRes.error?.message || driversRes.error?.message || schedRes.error?.message || 'Gagal memuat data')
      setCars(SEED_CARS); setDrivers(SEED_DRIVERS)
    } else {
      setCars((carsRes.data as Car[]) || [])
      setDrivers((driversRes.data as Driver[]) || [])
      setSchedules((schedRes.data as BookingSchedule[]) || [])
    }
    setLoading(false)
  }

  useEffect(() => { loadAll() /* eslint-disable-next-line */ }, [weekStart.getTime()])

  useEffect(() => {
    if (!isSuperAdmin) { setAdmins([]); return }
    loadAdmins()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin])

  async function loadAdmins() {
    if (!isSupabaseConfigured()) return
    setAdminErr(null)
    const { data, error } = await supabase.rpc('list_admins')
    if (error) { setAdminErr(error.message); return }
    setAdmins((data as AdminRow[]) || [])
  }

  async function addAdmin(e: FormEvent) {
    e.preventDefault()
    setAdminErr(null); setAdminMsg(null)
    const email = newAdminEmail.trim().toLowerCase()
    if (!email) { setAdminErr('Email wajib diisi.'); return }
    if (!isSupabaseConfigured()) { setAdminErr('Konfigurasikan Supabase untuk menambah admin.'); return }
    setAdminBusy(true)
    const { error } = await supabase.rpc('add_admin', { p_email: email })
    setAdminBusy(false)
    if (error) { setAdminErr(error.message); return }
    setNewAdminEmail('')
    setAdminMsg(`${email} berhasil ditambahkan sebagai admin.`)
    await loadAdmins()
  }

  function cellSchedules(carId: number, dateStr: string) {
    return schedules.filter(s => s.car_id === carId && s.service_date === dateStr && (s.session_status === 'SCHEDULED' || s.session_status === 'ON_GOING'))
  }

  async function saveAssignment() {
    if (!selected) return
    setMsg(null); setErr(null)
    if (!isSupabaseConfigured()) { setMsg('Demo mode: penugasan tidak disimpan (Supabase belum dikonfigurasi).'); return }
    const driverId = assignDriverId ? Number(assignDriverId) : null
    const { error } = await supabase.from('booking_schedules').update({ driver_id: driverId }).eq('id', selected.id)
    if (error) { setErr(error.message); return }
    setMsg('Sopir berhasil ditugaskan untuk sesi ini.')
    setSelected(null)
    await loadAll()
  }

  async function addDriver() {
    setErr(null); setMsg(null)
    if (!newDriver.name.trim() || !newDriver.phone.trim()) { setErr('Nama dan nomor HP sopir wajib diisi.'); return }
    if (!isSupabaseConfigured()) { setErr('Konfigurasikan Supabase untuk menambah sopir.'); return }
    const { error } = await supabase.from('drivers').insert({ name: newDriver.name.trim(), phone: newDriver.phone.trim(), status: 'AVAILABLE' })
    if (error) { setErr(error.message); return }
    setNewDriver({ name:'', phone:'' }); setMsg('Sopir ditambahkan.'); await loadAll()
  }

  async function deleteDriver(driver: Driver) {
    if (!confirm(`Hapus sopir "${driver.name}"?`)) return
    setErr(null); setMsg(null)
    if (!isSupabaseConfigured()) { setErr('Konfigurasikan Supabase untuk menghapus sopir.'); return }
    await supabase.from('booking_schedules').update({ driver_id: null }).eq('driver_id', driver.id).in('session_status', ['SCHEDULED','ON_GOING'])
    const { error } = await supabase.from('drivers').delete().eq('id', driver.id)
    if (error) { setErr(error.message); return }
    setMsg('Sopir dihapus. Jadwal aktif terkait dilepas (unassigned).'); await loadAll()
  }

  async function addCar() {
    setErr(null); setMsg(null)
    if (!newCar.name.trim() || !newCar.plate_number.trim() || !newCar.rate_4h || !newCar.rate_6h || !newCar.rate_8h || !newCar.rate_10h || !newCar.rate_24h) { setErr('Nama, plat, dan semua tarif durasi wajib diisi.'); return }
    if (!isSupabaseConfigured()) { setErr('Konfigurasikan Supabase untuk menambah armada.'); return }
    const payload: any = {
      name: newCar.name.trim(),
      plate_number: newCar.plate_number.trim(),
      capacity: Number(newCar.capacity || 4),
      luggage: Number(newCar.luggage || 2),
      rate_4h: Number(newCar.rate_4h),
      rate_6h: Number(newCar.rate_6h),
      rate_8h: Number(newCar.rate_8h),
      rate_10h: Number(newCar.rate_10h),
      rate_24h: Number(newCar.rate_24h),
      is_active: true,
    }
    const { error } = await supabase.from('cars').insert(payload)
    if (error) { setErr(error.message); return }
    setNewCar({ name:'', plate_number:'', capacity:'6', luggage:'2', rate_4h:'', rate_6h:'', rate_8h:'', rate_10h:'', rate_24h:'' })
    setMsg('Armada ditambahkan.'); await loadAll()
  }

  async function deleteCar(car: Car) {
    if (!confirm(`Hapus armada "${car.name}" (${car.plate_number})?`)) return
    setErr(null); setMsg(null)
    if (!isSupabaseConfigured()) { setErr('Konfigurasikan Supabase untuk menghapus armada.'); return }
    const { error } = await supabase.from('cars').delete().eq('id', car.id)
    if (error) { setErr(error.message + ' (Jika mobil sudah punya jadwal, nonaktifkan saja.)'); return }
    setMsg('Armada dihapus.'); await loadAll()
  }
  function statusTone(s: string): 'green'|'blue'|'amber'|'slate'|'red' {
    if (s === 'SCHEDULED') return 'blue'
    if (s === 'ON_GOING') return 'amber'
    if (s === 'COMPLETED') return 'green'
    if (s === 'CANCELLED') return 'red'
    return 'slate'
  }

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-brand-navy">Fleet & Driver Timeline</h1>
          <p className="text-sm text-slate-500">Matrix jadwal mingguan (durasi fleksibel 4-24 jam + buffer 1 jam). Klik blok untuk assign sopir per slot.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={()=>setWeekStart(addDays(weekStart,-7))}>← Minggu lalu</Button>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700">
            {formatDateShort(toDateStr(days[0]))} - {formatDateShort(toDateStr(days[6]))}
          </div>
          <Button variant="secondary" onClick={()=>setWeekStart(addDays(weekStart,7))}>Minggu depan →</Button>
        </div>
      </div>

      {!isSupabaseConfigured() && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"><b>Mode demo:</b> Supabase belum dikonfigurasi. Matrix tampil kosong; data armada/sopir contoh ditampilkan.</div>}
      {err && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{err}</div>}
      {msg && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{msg}</div>}

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Card className="overflow-auto">
          <div className="min-w-[980px]">
            <div className="grid grid-cols-[240px_repeat(7,minmax(100px,1fr))] border-b border-slate-200 bg-slate-50">
              <div className="px-4 py-3 text-xs font-semibold text-slate-500">Unit Mobil</div>
              {days.map((d) => {
                const ds = toDateStr(d)
                const isToday = ds === toDateStr(new Date())
                return <div key={ds} className={`px-2 py-3 text-center text-xs font-semibold ${isToday?'bg-emerald-50 text-emerald-700':'text-slate-600'}`}>{formatDateShort(ds)}</div>
              })}
            </div>
            {loading ? <div className="p-6 text-sm text-slate-500">Memuat data...</div> : cars.map(car => (
              <div key={car.id} className="grid grid-cols-[240px_repeat(7,minmax(100px,1fr))] border-b border-slate-100 last:border-b-0">
                <div className="border-r border-slate-100 px-4 py-4">
                  <div className="font-semibold text-brand-navy">{car.name}</div>
                  <div className="text-xs text-slate-500">{car.plate_number} ? {car.capacity} seat</div>
                  <div className="mt-2"><Badge tone={car.is_active ? 'green':'slate'}>{car.is_active?'Aktif':'Nonaktif'}</Badge></div>
                </div>
                {days.map(d => {
                  const ds = toDateStr(d)
                  const items = cellSchedules(car.id, ds)
                  return (
                    <div key={ds} className="min-h-[120px] border-r border-slate-100 p-2 last:border-r-0">
                      {items.length === 0 ? (
                        <div className="flex h-full items-center justify-center">
                          <span className="rounded-md border border-emerald-100 bg-emerald-50 px-2 py-1 text-[10px] font-medium text-emerald-700">Tersedia</span>
                        </div>
                      ) : items.map(s => {
                        const start = new Date(s.start_at); const end = new Date(s.end_at)
                        return (
                          <button key={s.id} onClick={()=>{ setSelected(s); setAssignDriverId(s.driver_id ? String(s.driver_id) : '') }}
                            className="mb-2 w-full rounded-lg border border-blue-200 bg-blue-50 p-2 text-left hover:bg-blue-100">
                            <div className="text-[10px] font-bold tabular-nums text-blue-800">{formatTime(start)} - {formatTime(end)} ({(s as any).duration_hours ? durationLabel((s as any).duration_hours) : 'durasi'})</div>
                            <div className="mt-1 truncate text-[10px] text-blue-900">{s.bookings?.customer_name || 'Customer'} ? {s.bookings?.booking_code || `#${s.booking_id}`}</div>
                            <div className={`mt-1 text-[10px] font-medium ${s.driver_id ? 'text-blue-700' : 'text-amber-700'}`}>Sopir: {s.drivers?.name || '(belum ditugaskan)'}</div>
                            <div className="mt-1"><Badge tone={statusTone(s.session_status)}>{s.session_status}</Badge></div>
                          </button>
                        )
                      })}
                      {items.length > 0 && <div className="mt-1 rounded bg-amber-100 px-1.5 py-1 text-center text-[9px] font-medium text-amber-700">+ Buffer 1 jam</div>}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-bold text-brand-navy">Assign Driver</h3>
              {selected && <button onClick={()=>setSelected(null)} className="text-slate-400 hover:text-slate-700">×</button>}
            </div>
            {!selected ? (
              <p className="text-sm text-slate-500">Klik salah satu blok jadwal di matrix untuk menugaskan sopir.</p>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700 ring-1 ring-slate-200">
                  <div className="font-semibold text-slate-900">{selected.cars?.name} ({selected.cars?.plate_number})</div>
                  <div className="mt-1">{formatDateShort(selected.service_date)} ? {formatTime(new Date(selected.start_at))} - {formatTime(new Date(selected.end_at))} ({(selected as any).duration_hours ? durationLabel((selected as any).duration_hours) : 'durasi'})</div>
                  <div className="mt-1">Pemesan: {selected.bookings?.customer_name} ({selected.bookings?.customer_phone})</div>
                  <div className="mt-1">Jemput: {selected.pickup_location}</div>
                  <div className="mt-1">Status: <b>{selected.session_status}</b></div>
                </div>
                <div>
                  <Label>Pilih Sopir</Label>
                  <select value={assignDriverId} onChange={e=>setAssignDriverId(e.target.value)} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-brand-navy focus:outline-none">
                    <option value="">-- Belum ditugaskan --</option>
                    {drivers.map(d => <option key={d.id} value={d.id}>{d.name} ({d.status})</option>)}
                  </select>
                </div>
                <Button onClick={saveAssignment} className="w-full">Simpan Penugasan</Button>
                <p className="text-[11px] text-slate-500">Penugasan berlaku untuk slot jadwal ini saja (mendukung split schedule per tanggal).</p>
              </div>
            )}
          </Card>

          <Card className="p-4">
            <h3 className="mb-3 font-bold text-brand-navy">Manajemen Sopir</h3>
            <div className="space-y-2">
              {drivers.map(d => (
                <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-800">{d.name}</div>
                    <div className="text-[11px] text-slate-500">{d.phone}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={d.status==='AVAILABLE'?'green':d.status==='ON_TRIP'?'amber':'slate'}>{d.status}</Badge>
                    <button onClick={()=>deleteDriver(d)} className="rounded-md border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50">Hapus</button>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4 border-t border-slate-100 pt-3 space-y-2">
              <Label>Tambah Sopir</Label>
              <Input placeholder="Nama sopir" value={newDriver.name} onChange={e=>setNewDriver(v=>({...v,name:e.target.value}))} />
              <Input placeholder="Nomor HP" value={newDriver.phone} onChange={e=>setNewDriver(v=>({...v,phone:e.target.value}))} />
              <Button variant="secondary" onClick={addDriver} className="w-full">Tambah Sopir</Button>
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="mb-3 font-bold text-brand-navy">Manajemen Armada</h3>
            <div className="space-y-2">
              {cars.map(c => (
                <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-800">{c.name}</div>
                    <div className="text-[11px] text-slate-500">{c.plate_number} - mulai {formatIDR(Number(c.rate_4h ?? 0))}/4j</div>
                  </div>
                  <button onClick={()=>deleteCar(c)} className="rounded-md border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50">Hapus</button>
                </div>
              ))}
            </div>
            <div className="mt-4 border-t border-slate-100 pt-3 space-y-2">
              <Label>Tambah Armada</Label>
              <Input placeholder="Nama mobil (mis. Toyota Avanza)" value={newCar.name} onChange={e=>setNewCar(v=>({...v,name:e.target.value}))} />
              <Input placeholder="Plat nomor" value={newCar.plate_number} onChange={e=>setNewCar(v=>({...v,plate_number:e.target.value}))} />
              <div className="grid grid-cols-2 gap-2">
                <Input placeholder="Kapasitas" type="number" value={newCar.capacity} onChange={e=>setNewCar(v=>({...v,capacity:e.target.value}))} />
                <Input placeholder="Koper" type="number" value={newCar.luggage} onChange={e=>setNewCar(v=>({...v,luggage:e.target.value}))} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input placeholder="Tarif 4 jam" type="number" value={newCar.rate_4h} onChange={e=>setNewCar(v=>({...v,rate_4h:e.target.value}))} />
                <Input placeholder="Tarif 6 jam" type="number" value={newCar.rate_6h} onChange={e=>setNewCar(v=>({...v,rate_6h:e.target.value}))} />
                <Input placeholder="Tarif 8 jam" type="number" value={newCar.rate_8h} onChange={e=>setNewCar(v=>({...v,rate_8h:e.target.value}))} />
                <Input placeholder="Tarif 10 jam" type="number" value={newCar.rate_10h} onChange={e=>setNewCar(v=>({...v,rate_10h:e.target.value}))} />
              </div>
              <Input placeholder="Tarif 1 hari (24 jam)" type="number" value={newCar.rate_24h} onChange={e=>setNewCar(v=>({...v,rate_24h:e.target.value}))} />
              <Button variant="secondary" onClick={addCar} className="w-full">Tambah Armada</Button>
            </div>
          </Card>

          {isSuperAdmin && (
            <Card className="p-4">
              <div className="mb-1 flex items-center justify-between">
                <h3 className="font-bold text-brand-navy">Manajemen Admin</h3>
                <Badge tone="amber">Super Admin</Badge>
              </div>
              <p className="mb-3 text-[11px] text-slate-500">
                Tambahkan admin lain memakai email akun Supabase Auth yang sudah dibuat (Authentication → Users).
              </p>

              {adminErr && <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">{adminErr}</div>}
              {adminMsg && <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-700">{adminMsg}</div>}

              <div className="space-y-2">
                {admins.length === 0 ? (
                  <p className="text-xs text-slate-500">Belum ada data admin.</p>
                ) : admins.map(a => (
                  <div key={a.user_id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-800">{a.email || '(tanpa email)'}</div>
                      <div className="text-[11px] text-slate-500">Ditambahkan {new Date(a.created_at).toLocaleDateString('id-ID')}</div>
                    </div>
                    <Badge tone={a.is_super_admin ? 'amber' : 'blue'}>{a.is_super_admin ? 'Super' : 'Admin'}</Badge>
                  </div>
                ))}
              </div>

              <form onSubmit={addAdmin} className="mt-4 border-t border-slate-100 pt-3 space-y-2">
                <Label>Tambah Admin</Label>
                <Input type="email" placeholder="email@domain.com" value={newAdminEmail} onChange={e=>setNewAdminEmail(e.target.value)} />
                <Button type="submit" variant="secondary" className="w-full" disabled={adminBusy}>
                  {adminBusy ? 'Menyimpan...' : 'Tambah Admin'}
                </Button>
              </form>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}


