import { NavLink, Route, Routes } from 'react-router-dom'
import CustomerBooking from './pages/CustomerBooking'
import AdminDashboard from './pages/AdminDashboard'
import DriverView from './pages/DriverView'

function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-surface">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-navy text-white font-extrabold">R</div>
            <div>
              <div className="text-lg font-extrabold leading-tight text-brand-navy">RideWith</div>
              <div className="text-[11px] text-slate-500">Rental Mobil + Sopir ? Tanpa Lepas Kunci</div>
            </div>
          </div>
          <nav className="flex items-center gap-2 text-sm">
            <NavLink to="/" className={({isActive})=>`rounded-lg px-3 py-2 font-medium ${isActive?'bg-brand-navy text-white':'text-slate-600 hover:bg-slate-100'}`}>Booking</NavLink>
            <NavLink to="/admin" className={({isActive})=>`rounded-lg px-3 py-2 font-medium ${isActive?'bg-brand-navy text-white':'text-slate-600 hover:bg-slate-100'}`}>Admin</NavLink>
            <NavLink to="/driver/1" className={({isActive})=>`rounded-lg px-3 py-2 font-medium ${isActive?'bg-brand-navy text-white':'text-slate-600 hover:bg-slate-100'}`}>Driver</NavLink>
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="border-t border-slate-200 bg-white py-6 text-center text-xs text-slate-500">
        ? {new Date().getFullYear()} RideWith ? Paket flat 12 jam/sesi ? Buffer 1 jam antar sesi
      </footer>
    </div>
  )
}

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<CustomerBooking />} />
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/driver/:driverId" element={<DriverView />} />
        <Route path="*" element={<CustomerBooking />} />
      </Routes>
    </Layout>
  )
}
