import { NavLink, Route, Routes, Navigate } from 'react-router-dom'
import CustomerBooking from './pages/CustomerBooking'
import AdminDashboard from './pages/AdminDashboard'
import DriverView from './pages/DriverView'
import AdminLogin from './pages/AdminLogin'
import { AuthProvider, useAuth } from './lib/auth'

function ProtectedAdmin({ children }: { children: JSX.Element }) {
  const { session, loading, isAdmin } = useAuth()
  if (loading) return <div className="p-8 text-sm text-slate-500">Memuat sesi...</div>
  if (!session) return <Navigate to="/admin/login" replace />
  if (!isAdmin) return <Navigate to="/admin/login" replace />
  return children
}

function Layout({ children }: { children: React.ReactNode }) {
  const { session, isAdmin, signOut } = useAuth()
  return (
    <div className="min-h-screen bg-surface">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-navy text-white font-extrabold">R</div>
            <div>
              <div className="text-lg font-extrabold leading-tight text-brand-navy">RideWith</div>
              <div className="text-[11px] text-slate-500">Rental Mobil + Sopir - Tanpa Lepas Kunci</div>
            </div>
          </div>
          <nav className="flex items-center gap-2 text-sm">
            <NavLink to="/" className={({isActive})=>`rounded-lg px-3 py-2 font-medium ${isActive?'bg-brand-navy text-white':'text-slate-600 hover:bg-slate-100'}`}>Booking</NavLink>
            <NavLink to="/admin" className={({isActive})=>`rounded-lg px-3 py-2 font-medium ${isActive?'bg-brand-navy text-white':'text-slate-600 hover:bg-slate-100'}`}>Admin</NavLink>
            {session && isAdmin ? (
              <button onClick={() => signOut()} className="rounded-lg px-3 py-2 font-medium text-slate-600 hover:bg-slate-100">Logout</button>
            ) : null}
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="border-t border-slate-200 bg-white py-6 text-center text-xs text-slate-500">
        (c) {new Date().getFullYear()} RideWith - Paket flat 12 jam/sesi - Buffer 1 jam antar sesi
      </footer>
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<CustomerBooking />} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<ProtectedAdmin><AdminDashboard /></ProtectedAdmin>} />
          <Route path="/driver" element={<DriverView />} />
          <Route path="/driver/:token" element={<DriverView />} />
          <Route path="*" element={<CustomerBooking />} />
        </Routes>
      </Layout>
    </AuthProvider>
  )
}
