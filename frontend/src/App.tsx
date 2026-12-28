import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { Spinner } from './components/ui'
import { homeFor, useAuth } from './lib/auth'
import type { Role } from './lib/types'
import { CitizenSettings, MySubmissions, NewComplaint, TrackCase } from './pages/Citizen'
import { Landing, Register, SignIn } from './pages/Public'
import { CaseQueue } from './pages/staff/CaseQueue'
import { ReviewQueue, ReviewReport } from './pages/staff/Reports'
const CaseWorkspace = lazy(() => import('./pages/staff/Workspace').then((m) => ({ default: m.CaseWorkspace })))

function Guard({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user, loading } = useAuth()
  const loc = useLocation()
  if (loading) return <Spinner />
  if (!user) return <Navigate to={`/signin?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user)} replace />
  return <>{children}</>
}

export default function App() {
  return (
    <BrowserRouter>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-2">Skip to content</a>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/register" element={<Register />} />
        <Route path="/my" element={<Guard roles={['citizen']}><MySubmissions /></Guard>} />
        <Route path="/my/new" element={<Guard roles={['citizen']}><NewComplaint /></Guard>} />
        <Route path="/my/cases/:ref" element={<Guard roles={['citizen']}><TrackCase /></Guard>} />
        <Route path="/my/settings" element={<Guard roles={['citizen']}><CitizenSettings /></Guard>} />
        <Route path="/cases" element={<Guard roles={['investigator', 'reviewer']}><CaseQueue /></Guard>} />
        <Route path="/cases/:ref" element={<Guard roles={['investigator', 'reviewer']}><Suspense fallback={<Spinner />}><CaseWorkspace /></Suspense></Guard>} />
        <Route path="/review" element={<Guard roles={['reviewer']}><ReviewQueue /></Guard>} />
        <Route path="/review/:id" element={<Guard roles={['reviewer']}><ReviewReport /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
