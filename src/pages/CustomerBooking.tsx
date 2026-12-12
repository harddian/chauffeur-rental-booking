import { useEffect, useMemo, useState } from 'react'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import type { Car, ScheduleDraft, DurationHours } from '../types'
import { Badge, Button, Card, Input, Label, Textarea } from '../components/ui'
import { DURATION_OPTIONS, calcSessionTimes, durationLabel, formatDateDay, formatDateLong, formatDateShort, formatIDR, formatTime, getRateForDuration, isNextDay, makeBookingCode, overlaps, toDateStr } from '../lib/utils'

type Step = 'catalog' | 'configure' | 'checkout' | 'ticket'

const SEED_CARS: Car[] = [
  { id: 1, name: 'Toyota Kijang Innova Zenix', plate_number: 'B 1234 UZH', capacity: 6, luggage: 2, flat_rate_12h: 650000, rate_4h: 300000, rate_6h: 400000, rate_8h: 500000, rate_10h: 600000, rate_24h: 1200000, image_url: 'https://images.unsplash.com/photo-1542362567-b07e54358753?auto=format&fit=crop&w=1200&q=70', is_active: true },
  { id: 2, name: 'Toyota Avanza', plate_number: 'B 5678 KLM', capacity: 6, luggage: 2, flat_rate_12h: 500000, rate_4h: 250000, rate_6h: 325000, rate_8h: 400000, rate_10h: 475000, rate_24h: 900000, image_url: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=70', is_active: true },
  { id: 3, name: 'Toyota HiAce Commuter', plate_number: 'B 7788 RWC', capacity: 10, luggage: 4, flat_rate_12h: 1100000, rate_4h: 550000, rate_6h: 700000, rate_8h: 850000, rate_10h: 1000000, rate_24h: 1900000, image_url: 'https://images.unsplash.com/photo-1541899481282-d53bffe3c35d?auto=format&fit=crop&w=1200&q=70', is_active: true },
  { id: 4, name: 'Toyota Alphard', plate_number: 'B 9001 ALP', capacity: 6, luggage: 3, flat_rate_12h: 1800000, rate_4h: 900000, rate_6h: 1200000, rate_8h: 1450000, rate_10h: 1650000, rate_24h: 3200000, image_url: 'https://images.unsplash.com/photo-1619767886558-efdc259cde1a?auto=format&fit=crop&w=1200&q=70', is_active: true },
]

function nextDays(count = 14) {
  const out: { date: string; label: string; day: string; d: number }[] = []
  const now = new Date()
  for (let i = 0; i < count; i++) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)
    const date = toDateStr(dt)
    out.push({ date, label: formatDateShort(date), day: formatDateDay(date), d: dt.getDate() })
  }
  return out
}

export default function CustomerBooking() {
  const [cars, setCars] = useState<Car[]>([])
  const [loadingCars, setLoadingCars] = useState(true)
  const [step, setStep] = useState<Step>('catalog')
  const [mode, setMode] = useState<'consecutive' | 'split'>('split')
  const [selectedDates, setSelectedDates] = useState<string[]>(() => {
    const days = nextDays(14)
    return [days[1]?.date, days[3]?.date].filter(Boolean) as string[]
  })
  const [selectedCar, setSelectedCar] = useState<Car | null>(null)
  const [drafts, setDrafts] = useState<ScheduleDraft[]>([])
  const [sameLocation, setSameLocation] = useState(true)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bookingResult, setBookingResult] = useState<{ booking_code: string; total_sessions: number; total_amount: number; schedules: ScheduleDraft[]; car: Car } | null>(null)
  const [availabilityMsg, setAvailabilityMsg] = useState<string | null>(null)

  const days = useMemo(() => nextDays(14), [])

  useEffect(() => {
    let mounted = true
    async function load() {
      setLoadingCars(true)
      if (!isSupabaseConfigured()) {
        if (mounted) { setCars(SEED_CARS); setLoadingCars(false) }
        return
      }
      const { data, error } = await supabase.from('cars').select('*').eq('is_active', true).order('name', { ascending: true })
      if (!mounted) return
      if (error || !data || data.length === 0) {
        console.warn('Fallback to seed cars:', error?.message)
        setCars(SEED_CARS)
      } else {
        // normalize missing new rate columns from older DB rows
        const normalized = (data as any[]).map((c) => ({
          ...c,
          rate_4h: Number(c.rate_4h ?? getRateForDuration(c, 4)),
          rate_6h: Number(c.rate_6h ?? getRateForDuration(c, 6)),
          rate_8h: Number(c.rate_8h ?? getRateForDuration(c, 8)),
          rate_10h: Number(c.rate_10h ?? getRateForDuration(c, 10)),
          rate_24h: Number(c.rate_24h ?? getRateForDuration(c, 24)),
        })) as Car[]
        setCars(normalized)
      }
      setLoadingCars(false)
    }
    load()
    return () => { mounted = false }
  }, [])

  function toggleDate(date: string) {
    setSelectedDates(prev => {
      if (prev.includes(date)) return prev.filter(d => d !== date)
      const next = [...prev, date].sort()
      // consecutive mode: enforce continuous range based on min/max selection
      if (mode === 'consecutive' && next.length >= 2) {
        const all = days.map(d => d.date)
        const min = next[0]; const max = next[next.length - 1]
        const start = all.indexOf(min); const end = all.indexOf(max)
        return all.slice(start, end + 1)
      }
      return next
    })
  }

  function onModeChange(m: 'consecutive' | 'split') {
    setMode(m)
    if (m === 'consecutive' && selectedDates.length > 1) {
      const all = days.map(d => d.date)
      const min = selectedDates[0]; const max = selectedDates[selectedDates.length - 1]
      const start = all.indexOf(min); const end = all.indexOf(max)
      setSelectedDates(all.slice(start, end + 1))
    }
  }

  function startConfigure(car: Car) {
    setError(null)
    if (selectedDates.length === 0) { setError('Pilih minimal 1 tanggal terlebih dahulu.'); return }
    const sorted = [...selectedDates].sort()
    setSelectedCar(car)
    setDrafts(sorted.map((date) => ({
      date,
      pickupTime: '08:00',
      durationHours: 24 as DurationHours,
      pickupLocation: '',
      notes: '',
    })))
    setSameLocation(true)
    setStep('configure')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function updateDraft(index: number, patch: Partial<ScheduleDraft>) {
    setDrafts(prev => {
      const next = [...prev]
      next[index] = { ...next[index], ...patch }
      if (sameLocation && patch.pickupLocation !== undefined) {
        for (let i = 0; i < next.length; i++) next[i].pickupLocation = patch.pickupLocation
      }
      return next
    })
  }

  useEffect(() => {
    if (sameLocation && drafts.length > 0) {
      const first = drafts[0].pickupLocation
      setDrafts(prev => prev.map(d => ({ ...d, pickupLocation: first })))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sameLocation])

  const totalAmount = drafts.reduce((sum, d) => sum + (selectedCar ? getRateForDuration(selectedCar, d.durationHours) : 0), 0)

  async function validateAvailability(): Promise<string | null> {
    if (!selectedCar) return 'Mobil belum dipilih'
    // local validation: check overlap within selected drafts itself (same car)
    for (let i = 0; i < drafts.length; i++) {
      const a = calcSessionTimes(drafts[i].date, drafts[i].pickupTime, drafts[i].durationHours)
      for (let j = i + 1; j < drafts.length; j++) {
        const b = calcSessionTimes(drafts[j].date, drafts[j].pickupTime, drafts[j].durationHours)
        if (overlaps(a.start_at, a.buffer_end_at, b.start_at, b.buffer_end_at)) {
          return `Sesi ${i + 1} dan Sesi ${j + 1} bentrok (termasuk buffer 1 jam).`
        }
      }
    }

    if (!isSupabaseConfigured()) return null // demo mode: skip remote check

    // remote check via RPC (works with hardened RLS; server checks active schedules + 1h buffer)
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i]
      const { start_at, buffer_end_at } = calcSessionTimes(d.date, d.pickupTime, d.durationHours)
      const { data, error } = await supabase.rpc('check_car_availability', {
        p_car_id: selectedCar.id,
        p_start_at: start_at.toISOString(),
        p_buffer_end_at: buffer_end_at.toISOString(),
      })
      if (error) return `Gagal cek ketersediaan: ${error.message}`
      if (data === false) {
        return `Mobil tidak tersedia untuk Sesi ${i + 1} (${formatDateShort(d.date)} ${d.pickupTime}, ${durationLabel(d.durationHours)}). Bentrok dengan jadwal lain (termasuk buffer 1 jam).`
      }
    }
    return null
  }

  async function goCheckout() {
    setError(null); setAvailabilityMsg(null)
    for (const [i, d] of drafts.entries()) {
      if (!d.pickupTime) return setError(`Jam jemput Sesi ${i + 1} wajib diisi.`)
      if (!d.pickupLocation.trim()) return setError(`Alamat jemput Sesi ${i + 1} wajib diisi.`)
      if (![4,6,8,10,12,24].includes(d.durationHours)) return setError(`Durasi Sesi ${i + 1} tidak valid.`)
    }
    setSubmitting(true)
    const availErr = await validateAvailability()
    setSubmitting(false)
    if (availErr) { setError(availErr); return }
    setAvailabilityMsg('Jadwal tersedia. Lanjutkan checkout.')
    setStep('checkout')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function validateCustomerInput(): string | null {
    const name = customerName.trim()
    const phone = customerPhone.trim()
    if (name.length < 2 || name.length > 100) return 'Nama lengkap harus 2-100 karakter.'
    if (!/^[0-9+()\-\s]{9,20}$/.test(phone)) return 'Nomor WhatsApp tidak valid.'
    if (drafts.length === 0 || drafts.length > 31) return 'Jumlah sesi tidak valid.'
    for (const [i, d] of drafts.entries()) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return `Tanggal sesi ${i + 1} tidak valid.`
      if (!/^\d{2}:\d{2}$/.test(d.pickupTime)) return `Jam jemput sesi ${i + 1} tidak valid.`
      if (![4,6,8,10,12,24].includes(d.durationHours)) return `Durasi sesi ${i + 1} tidak valid.`
      if (d.pickupLocation.trim().length < 3 || d.pickupLocation.trim().length > 300) return `Alamat jemput sesi ${i + 1} harus 3-300 karakter.`
      if ((d.notes || '').length > 500 || notes.length > 500) return 'Catatan terlalu panjang (maks 500 karakter).'
    }
    return null
  }

  async function submitBooking() {
    setError(null)
    if (!selectedCar) return setError('Mobil belum dipilih.')
    const inputErr = validateCustomerInput()
    if (inputErr) return setError(inputErr)

    setSubmitting(true)
    const availErr = await validateAvailability()
    if (availErr) { setSubmitting(false); setError(availErr); return }

    const schedulesPayload = drafts.map(d => {
      const { start_at } = calcSessionTimes(d.date, d.pickupTime, d.durationHours)
      return {
        car_id: selectedCar.id,
        service_date: d.date,
        start_at: start_at.toISOString(),
        duration_hours: d.durationHours,
        pickup_location: d.pickupLocation.trim(),
        notes: (d.notes || notes || '').trim() || null,
      }
    })

    try {
      if (!isSupabaseConfigured()) {
        // demo mode fallback
        const code = makeBookingCode()
        setBookingResult({ booking_code: code, total_sessions: drafts.length, total_amount: totalAmount, schedules: drafts, car: selectedCar })
        setStep('ticket')
        return
      }

      // Atomic transaction on DB via RPC (creates booking + schedules, validates overlap & computes end/buffer)
      const { data, error } = await supabase.rpc('create_booking_with_schedules', {
        p_customer_name: customerName.trim(),
        p_customer_phone: customerPhone.trim(),
        p_schedules: schedulesPayload,
      })
      if (error) throw error
      const result = data as any
      setBookingResult({
        booking_code: result.booking_code,
        total_sessions: result.total_sessions,
        total_amount: Number(result.total_amount),
        schedules: drafts,
        car: selectedCar,
      })
      setStep('ticket')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e: any) {
      console.error(e)
      setError(e?.message || 'Gagal membuat pesanan.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      {!isSupabaseConfigured() && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <b>Mode demo (tanpa Supabase):</b> set <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code> di <code>.env</code> lalu jalankan migrasi <code>supabase/migration.sql</code>.
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
        {(['catalog','configure','checkout','ticket'] as Step[]).map((s, i) => (
          <div key={s} className={`flex items-center gap-2 ${step===s?'text-brand-navy font-semibold':'text-slate-400'}`}>
            <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${step===s?'bg-brand-navy text-white':'bg-slate-200 text-slate-600'}`}>{i+1}</span>
            <span>{s==='catalog'?'Pilih Mobil & Tanggal':s==='configure'?'Atur Jadwal':s==='checkout'?'Checkout':'E-Ticket'}</span>
            {i<3 && <span className="mx-1 text-slate-300">/</span>}
          </div>
        ))}
      </div>

      {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}
      {availabilityMsg && step==='checkout' && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{availabilityMsg}</div>}

      {step === 'catalog' && (
        <div className="grid gap-6 lg:grid-cols-[1.1fr_1.4fr]">
          <Card className="p-5">
            <div className="mb-4">
              <h2 className="text-xl font-bold text-brand-navy">Pilih Jadwal Sewa</h2>
              <p className="text-sm text-slate-500">Pilih durasi per sesi: <b>4 jam, 6 jam, 8 jam, 10 jam, atau 1 hari</b>. Bisa pilih tanggal terpisah (split schedule).</p>
            </div>
            <div className="mb-4 inline-flex rounded-xl bg-slate-100 p-1">
              <button onClick={()=>onModeChange('consecutive')} className={`rounded-lg px-3 py-2 text-sm font-medium ${mode==='consecutive'?'bg-white text-brand-navy shadow':'text-slate-500'}`}>Sewa Berurutan</button>
              <button onClick={()=>onModeChange('split')} className={`rounded-lg px-3 py-2 text-sm font-medium ${mode==='split'?'bg-white text-brand-navy shadow':'text-slate-500'}`}>Pilih Tanggal Terpisah (Split)</button>
            </div>

            <div className="mb-3 text-sm font-semibold text-slate-700">Tanggal (14 hari ke depan)</div>
            <div className="grid grid-cols-7 gap-2">
              {days.map(d => {
                const active = selectedDates.includes(d.date)
                return (
                  <button key={d.date} onClick={()=>toggleDate(d.date)}
                    className={`flex flex-col items-center rounded-xl border px-1 py-2 text-center transition ${active?'border-brand-navy bg-brand-navy text-white':'border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`}>
                    <span className={`text-[10px] ${active?'text-slate-300':'text-slate-400'}`}>{d.day}</span>
                    <span className="text-sm font-bold tabular-nums">{d.d}</span>
                  </button>
                )
              })}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {selectedDates.length === 0 && <span className="text-sm text-slate-400">Belum ada tanggal dipilih.</span>}
              {selectedDates.sort().map(d => (
                <span key={d} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                  {formatDateShort(d)}
                  <button onClick={()=>toggleDate(d)} className="ml-1 text-slate-400 hover:text-slate-700">×</button>
                </span>
              ))}
            </div>
            <div className="mt-4 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800 ring-1 ring-emerald-200">
              <b>{selectedDates.length} sesi</b> dipilih. Harga dihitung per sesi sesuai durasi yang dipilih.
            </div>
          </Card>

          <div>
            <div className="mb-3 flex items-end justify-between">
              <div>
                <h2 className="text-xl font-bold text-brand-navy">Pilih Mobil</h2>
                <p className="text-sm text-slate-500">Harga berbeda per durasi (sudah termasuk sopir).</p>
              </div>
            </div>
            {loadingCars ? <div className="text-sm text-slate-500">Memuat mobil...</div> : (
              <div className="grid gap-4 sm:grid-cols-2">
                {cars.map(car => (
                  <Card key={car.id} className="overflow-hidden">
                    <div className="h-40 bg-slate-200">
                      {car.image_url ? <img src={car.image_url} alt={car.name} className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-slate-400">Foto Mobil</div>}
                    </div>
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-bold text-brand-navy">{car.name}</h3>
                          <p className="text-xs text-slate-500">{car.capacity} penumpang • {car.luggage} koper</p>
                        </div>
                        <Badge tone="green">Tersedia</Badge>
                      </div>
                      <div className="mt-3"><Badge tone="green">Include Driver • Pilih Durasi</Badge></div>
                      <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600">
                        <div className="rounded bg-slate-50 px-2 py-1">4 jam: <b className="text-slate-800">{formatIDR(getRateForDuration(car,4))}</b></div>
                        <div className="rounded bg-slate-50 px-2 py-1">6 jam: <b className="text-slate-800">{formatIDR(getRateForDuration(car,6))}</b></div>
                        <div className="rounded bg-slate-50 px-2 py-1">8 jam: <b className="text-slate-800">{formatIDR(getRateForDuration(car,8))}</b></div>
                        <div className="rounded bg-slate-50 px-2 py-1">10 jam: <b className="text-slate-800">{formatIDR(getRateForDuration(car,10))}</b></div>
                        <div className="col-span-2 rounded bg-emerald-50 px-2 py-1 text-emerald-800 ring-1 ring-emerald-100">1 hari (24 jam): <b>{formatIDR(getRateForDuration(car,24))}</b></div>
                      </div>
                      <div className="mt-4 flex items-end justify-between gap-3">
                        <div>
                          <div className="text-xs text-slate-500">Mulai dari</div>
                          <div className="text-lg font-extrabold tabular-nums text-brand-navy">{formatIDR(getRateForDuration(car,4))}</div>
                        </div>
                        <Button onClick={() => startConfigure(car)} className="px-5 py-2.5">Pilih</Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {step === 'configure' && selectedCar && (
        <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <button onClick={()=>setStep('catalog')} className="rounded-full border border-slate-200 bg-white px-3 py-2 text-sm hover:bg-slate-50">← Kembali</button>
              <div>
                <h2 className="text-xl font-bold text-brand-navy">Atur Jadwal Sesi (Split Schedule)</h2>
                <p className="text-sm text-slate-500">Pilih durasi per sesi. Buffer 1 jam otomatis disiapkan sistem setelah sesi selesai.</p>
              </div>
            </div>

            <Card className="p-4">
              <div className="flex items-center gap-4">
                <img src={selectedCar.image_url || ''} alt={selectedCar.name} className="h-16 w-24 rounded-lg object-cover bg-slate-200" />
                <div className="flex-1">
                  <div className="font-semibold text-brand-navy">{selectedCar.name}</div>
                  <div className="text-xs text-slate-500">{selectedCar.capacity} penumpang • {selectedCar.luggage} koper • Include Driver</div>
                  <div className="mt-1 text-sm font-bold text-brand-navy tabular-nums">Harga sesuai durasi dipilih</div>
                </div>
                <button onClick={()=>setStep('catalog')} className="text-sm font-semibold text-emerald-600 hover:underline">Ganti</button>
              </div>
            </Card>

            {drafts.map((draft, idx) => {
              const { start_at, end_at } = calcSessionTimes(draft.date, draft.pickupTime || '00:00', draft.durationHours)
              const nextDay = isNextDay(start_at, end_at)
              const sessionPrice = getRateForDuration(selectedCar, draft.durationHours)
              return (
                <Card key={`${draft.date}-${idx}`} className="p-5">
                  <div className="mb-4 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-emerald-600">Sesi {idx + 1}</div>
                      <div className="text-lg font-bold text-brand-navy">{formatDateLong(draft.date)}</div>
                    </div>
                    <Badge tone="slate">Split Schedule</Badge>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <Label>Jam Jemput</Label>
                      <Input type="time" value={draft.pickupTime} onChange={e => updateDraft(idx, { pickupTime: e.target.value })} />
                    </div>
                    <div>
                      <Label>Durasi</Label>
                      <select value={draft.durationHours} onChange={e => updateDraft(idx, { durationHours: Number(e.target.value) as DurationHours })} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-brand-navy focus:outline-none">
                        {DURATION_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label} - {formatIDR(getRateForDuration(selectedCar, o.value))}</option>)}
                      </select>
                    </div>
                    <div>
                      <Label>Selesai Otomatis</Label>
                      <div className="flex h-[42px] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-bold tabular-nums text-slate-700">
                        {formatTime(end_at)} {nextDay && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">+1 hari</span>}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 ring-1 ring-emerald-100">
                    Durasi {durationLabel(draft.durationHours)} ({formatTime(start_at)} - {formatTime(end_at)}{nextDay ? ' +1 hari' : ''}) • Harga sesi: <b>{formatIDR(sessionPrice)}</b> • Buffer 1 jam setelah selesai
                  </div>

                  <div className="mt-4">
                    <Label>Alamat Jemput</Label>
                    <Input placeholder="Contoh: Hotel Grand Indonesia, Lobby Utama" value={sameLocation && idx > 0 ? drafts[0].pickupLocation : draft.pickupLocation}
                      onChange={e => updateDraft(idx, { pickupLocation: e.target.value })} disabled={sameLocation && idx > 0} />
                    {sameLocation && idx > 0 && <p className="mt-1 text-[11px] text-slate-500">Mengikuti alamat sesi 1 (lokasi sama).</p>}
                  </div>

                  {idx === 0 && (
                    <label className="mt-4 flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" checked={sameLocation} onChange={e=>setSameLocation(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500" />
                      Gunakan lokasi jemput yang sama untuk semua sesi
                    </label>
                  )}
                </Card>
              )
            })}
          </div>

          <div className="lg:sticky lg:top-20 h-fit">
            <Card className="p-5">
              <h3 className="text-base font-bold text-brand-navy">Ringkasan Harga</h3>
              <p className="mt-1 text-sm text-slate-500">Harga dihitung per sesi sesuai durasi.</p>
              <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 text-sm">
                <div className="flex justify-between"><span className="text-slate-600">Mobil</span><span className="font-medium text-slate-800">{selectedCar.name}</span></div>
                {drafts.map((d, i) => (
                  <div key={i} className="flex justify-between gap-3">
                    <span className="text-slate-600">Sesi {i+1} ({durationLabel(d.durationHours)})</span>
                    <span className="font-medium tabular-nums">{formatIDR(getRateForDuration(selectedCar, d.durationHours))}</span>
                  </div>
                ))}
                <div className="border-t border-slate-100 pt-3 flex items-end justify-between">
                  <div>
                    <div className="text-xs text-slate-500">{drafts.length} Sesi • Total</div>
                    <div className="text-xs text-slate-400">Termasuk sopir • Buffer 1 jam antar blok</div>
                  </div>
                  <div className="text-2xl font-extrabold tabular-nums text-brand-navy">{formatIDR(totalAmount)}</div>
                </div>
              </div>
              <Button onClick={goCheckout} disabled={submitting} className="mt-5 w-full">{submitting ? 'Mengecek ketersediaan...' : 'Lanjut Checkout'}</Button>
              <p className="mt-3 text-[11px] text-slate-500">Sistem akan memvalidasi bentrok jadwal (termasuk buffer 1 jam) sebelum checkout.</p>
            </Card>
          </div>
        </div>
      )}

      {step === 'checkout' && selectedCar && (
        <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <Card className="p-5">
            <div className="mb-4 flex items-center gap-3">
              <button onClick={()=>setStep('configure')} className="rounded-full border border-slate-200 bg-white px-3 py-2 text-sm hover:bg-slate-50">← Kembali</button>
              <h2 className="text-xl font-bold text-brand-navy">Checkout</h2>
            </div>
            <div className="space-y-4">
              <div>
                <Label>Nama Lengkap</Label>
                <Input value={customerName} onChange={e=>setCustomerName(e.target.value)} placeholder="Nama pemesan" />
              </div>
              <div>
                <Label>Nomor WhatsApp</Label>
                <Input value={customerPhone} onChange={e=>setCustomerPhone(e.target.value)} placeholder="0812xxxxxxx" />
              </div>
              <div>
                <Label>Catatan untuk Sopir (opsional)</Label>
                <Textarea rows={3} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Contoh: tunggu di lobby, bawa papan nama" />
              </div>
              <div className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800 ring-1 ring-emerald-200">
                Tanpa lepas kunci. Harga sudah termasuk sopir. Durasi bisa dipilih per sesi (4/6/8/10 jam atau 1 hari). Penyimpanan booking bersifat atomik.
              </div>
              <Button onClick={submitBooking} disabled={submitting} className="w-full">{submitting ? 'Memproses...' : 'Konfirmasi Pesanan'}</Button>
            </div>
          </Card>

          <Card className="p-5 h-fit">
            <h3 className="text-base font-bold text-brand-navy">Ringkasan Pesanan</h3>
            <div className="mt-4 flex items-center gap-3">
              <img src={selectedCar.image_url || ''} className="h-14 w-20 rounded-lg object-cover bg-slate-200" />
              <div>
                <div className="font-semibold text-brand-navy">{selectedCar.name}</div>
                <div className="text-xs text-slate-500">Include Driver • Durasi per sesi</div>
              </div>
            </div>
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
              {drafts.map((d, i) => {
                const { start_at, end_at } = calcSessionTimes(d.date, d.pickupTime, d.durationHours)
                const nextDay = isNextDay(start_at, end_at)
                return (
                  <div key={d.date+i} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-slate-600">Sesi {i+1} • {formatDateShort(d.date)} • {durationLabel(d.durationHours)}</span>
                    <span className="font-semibold tabular-nums text-slate-800">{formatTime(start_at)} - {formatTime(end_at)}{nextDay?' (+1 hari)':''}</span>
                  </div>
                )
              })}
            </div>
            <div className="mt-4 border-t border-slate-100 pt-3 flex items-center justify-between">
              <span className="text-sm text-slate-600">Total ({drafts.length} sesi)</span>
              <span className="text-xl font-extrabold tabular-nums text-brand-navy">{formatIDR(totalAmount)}</span>
            </div>
          </Card>
        </div>
      )}

      {step === 'ticket' && bookingResult && (
        <div className="mx-auto max-w-3xl">
          <Card className="overflow-hidden">
            <div className="bg-emerald-500 px-6 py-8 text-center text-white">
              <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-white/20 text-2xl">✓</div>
              <h2 className="text-2xl font-extrabold">Pesanan Dikonfirmasi</h2>
              <p className="mt-1 text-emerald-100">Kode Booking: <span className="font-semibold text-white">{bookingResult.booking_code}</span></p>
            </div>
            <div className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div>
                  <div className="font-bold text-brand-navy">{bookingResult.car.name}</div>
                  <div className="text-xs text-slate-500">{bookingResult.total_sessions} Sesi • Split Schedule • Tanpa Lepas Kunci</div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500">Total</div>
                  <div className="text-xl font-extrabold tabular-nums text-brand-navy">{formatIDR(bookingResult.total_amount)}</div>
                </div>
              </div>

              <h3 className="mt-6 mb-3 text-sm font-bold text-brand-navy">Status Per Sesi</h3>
              <div className="space-y-3">
                {bookingResult.schedules.map((d, i) => {
                  const { start_at, end_at } = calcSessionTimes(d.date, d.pickupTime, d.durationHours)
                  const nextDay = isNextDay(start_at, end_at)
                  return (
                    <div key={i} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-brand-navy">Sesi {i+1} • {formatDateLong(d.date)}</div>
                          <div className="text-sm text-slate-600 tabular-nums">{formatTime(start_at)} - {formatTime(end_at)}{nextDay?' (+1 hari)':''} <span className="text-slate-400">({durationLabel(d.durationHours)})</span></div>
                          <div className="mt-1 text-xs text-slate-500">Jemput: {d.pickupLocation}</div>
                        </div>
                        <Badge tone={i===0?'blue':'amber'}>{i===0?'Sopir Ditugaskan':'Menunggu Penugasan'}</Badge>
                      </div>
                      <div className="mt-3 flex items-center gap-3 rounded-lg bg-slate-50 p-3">
                        <div className={`flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold ${i===0?'bg-brand-navy text-white':'bg-slate-200 text-slate-500'}`}>{i===0?'BP':'?'}</div>
                        <div className="flex-1">
                          <div className="text-sm font-medium text-slate-800">{i===0?'Budi Prasetyo':'Sopir akan ditugaskan'}</div>
                          <div className="text-xs text-slate-500">{i===0?`${bookingResult.car.name} • ${bookingResult.car.plate_number}`:'Info plat & nama sopir muncul di sini'}</div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="mt-6 flex flex-wrap gap-3">
                <Button onClick={() => { setStep('catalog'); setBookingResult(null); setSelectedDates([]); setDrafts([]); setCustomerName(''); setCustomerPhone(''); setNotes(''); }} variant="secondary">Buat Pesanan Baru</Button>
                <a href="/admin" className="inline-flex items-center rounded-xl bg-brand-navy px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800">Buka Admin Dashboard</a>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
