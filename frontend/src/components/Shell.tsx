import { ClipboardCheck, FileText, FolderSearch, Home, LogOut, Menu, PlusCircle, Settings, ShieldCheck, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, useNavigate } from 'react-router'
import { useAuth } from '../lib/auth'
import { cn } from '../lib/utils'
import { Badge, Button } from './ui'

export function DemoBanner() {
  const { t } = useTranslation()
  return (
    <div role="note" className="bg-amber-50 border-b border-amber-500/40 px-4 py-1.5 text-center text-xs font-semibold text-amber-700">
      {t('app.banner')}
    </div>
  )
}

export function LanguageToggle({ className }: { className?: string }) {
  const { t, i18n } = useTranslation()
  return (
    <Button variant="ghost" size="sm" className={className} onClick={() => void i18n.changeLanguage(i18n.language === 'ta' ? 'en' : 'ta')} aria-label="Switch language / மொழியை மாற்று">
      {t('nav.language')}
    </Button>
  )
}

export function Wordmark({ light }: { light?: boolean }) {
  return (
    <Link to="/" className={cn('flex items-center gap-2 font-bold tracking-tight', light ? 'text-white' : 'text-navy-900')}>
      <span className="grid h-8 w-8 place-items-center rounded-md bg-teal-600 text-white" aria-hidden><ShieldCheck className="h-5 w-5" /></span>
      <span>Cyber<span className="text-teal-600">Kaaval</span></span>
      <span className={cn('text-xs font-normal', light ? 'text-white/70' : 'text-muted')}>சைபர்காவல்</span>
    </Link>
  )
}

export function ModeBadge() {
  const { config } = useAuth()
  const { t } = useTranslation()
  if (!config) return null
  return <Badge tone={config.ai_mode === 'live' ? 'teal' : 'amber'} title={config.model}>{config.ai_mode === 'live' ? `${t('mode.live')} · ${config.model}` : t('mode.local')}</Badge>
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth()
  const { t } = useTranslation()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const links =
    user?.role === 'citizen'
      ? [{ to: '/my', label: t('nav.mySubmissions'), icon: FileText }, { to: '/my/new', label: t('nav.newComplaint'), icon: PlusCircle }, { to: '/my/settings', label: t('nav.settings'), icon: Settings }]
      : user?.role === 'reviewer'
        ? [{ to: '/review', label: t('nav.review'), icon: ClipboardCheck }]
        : [{ to: '/cases', label: t('nav.cases'), icon: FolderSearch }]
  const sidebar = (
    <nav aria-label="Main" className="flex h-full flex-col gap-1 p-3">
      <div className="mb-4 px-2 pt-1"><Wordmark light /></div>
      {links.map((l) => (
        <NavLink key={l.to} to={l.to} end onClick={() => setOpen(false)} className={({ isActive }) => cn('flex items-center gap-3 rounded-md px-3 py-2 text-sm text-white/80 hover:bg-white/10', isActive && 'bg-white/15 text-white font-medium')}>
          <l.icon className="h-4 w-4" aria-hidden /> {l.label}
        </NavLink>
      ))}
      <div className="mt-auto space-y-2 border-t border-white/10 pt-3 text-xs text-white/70">
        <div className="px-2">{user?.name}<br /><span className="text-white/50">{user ? t(`roles.${user.role}`) : ''}{user?.read_only ? ' · read-only' : ''}</span></div>
        <LanguageToggle className="w-full justify-start text-white hover:bg-white/10" />
        <Button variant="ghost" size="sm" className="w-full justify-start text-white hover:bg-white/10" onClick={async () => { await logout(); nav('/') }}>
          <LogOut className="h-4 w-4" aria-hidden /> {t('nav.signOut')}
        </Button>
      </div>
    </nav>
  )
  return (
    <div className="flex min-h-screen flex-col">
      <DemoBanner />
      <div className="flex flex-1">
        <aside className="hidden w-60 shrink-0 bg-navy-900 md:block">{sidebar}</aside>
        {open && (
          <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
            <div className="w-64 bg-navy-900">{sidebar}</div>
            <button className="flex-1 bg-black/40" aria-label="Close menu" onClick={() => setOpen(false)} />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-2 border-b border-line bg-white px-3 py-2 md:hidden">
            <Button variant="ghost" size="icon" aria-label="Open menu" onClick={() => setOpen(true)}>{open ? <X /> : <Menu />}</Button>
            <Wordmark />
            <div className="ml-auto"><LanguageToggle /></div>
          </header>
          <main id="main" className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </div>
  )
}

export function PublicShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { user } = useAuth()
  return (
    <div className="flex min-h-screen flex-col">
      <DemoBanner />
      <header className="flex items-center gap-3 border-b border-line bg-white px-4 py-3">
        <Wordmark />
        <div className="ml-auto flex items-center gap-2">
          <LanguageToggle />
          {!user && <Button asChild variant="outline" size="sm"><Link to="/signin">{t('nav.signIn')}</Link></Button>}
          {user && <Button asChild variant="outline" size="sm"><Link to={user.role === 'citizen' ? '/my' : user.role === 'reviewer' ? '/review' : '/cases'}><Home className="h-4 w-4" aria-hidden /> {t('nav.home')}</Link></Button>}
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
    </div>
  )
}
