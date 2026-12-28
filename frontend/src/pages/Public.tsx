import { zodResolver } from '@hookform/resolvers/zod'
import { BookOpenCheck, FileSearch, Languages, MessageSquareWarning, UserRound } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { z } from 'zod'
import { PublicShell } from '../components/Shell'
import { Button, Card, CardBody, ErrorState, Input, Label, Select } from '../components/ui'
import { homeFor, useAuth } from '../lib/auth'

export function Landing() {
  const { t } = useTranslation()
  const { demoLogin, config } = useAuth()
  const nav = useNavigate()
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const sample = async () => {
    setBusy(true)
    try {
      await demoLogin('sample')
      nav('/cases/CK-DEMO-001')
    } catch (e) {
      setErr(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <PublicShell>
      <section className="bg-navy-900 text-white">
        <div className="mx-auto max-w-5xl px-6 py-14">
          <p className="mb-3 text-sm uppercase tracking-widest text-teal-50/80">{t('app.tagline')}</p>
          <h1 className="max-w-3xl text-3xl font-bold leading-tight md:text-5xl">{t('landing.headline')}</h1>
          <p className="mt-4 max-w-2xl text-white/80">{t('landing.body')}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg"><Link to="/signin?next=/my/new&as=citizen"><MessageSquareWarning className="h-5 w-5" aria-hidden /> {t('landing.report')}</Link></Button>
            <Button asChild size="lg" variant="outline"><Link to="/signin?as=investigator"><UserRound className="h-5 w-5" aria-hidden /> {t('landing.staff')}</Link></Button>
            {config?.demo_mode && <Button size="lg" variant="amber" onClick={sample} loading={busy}><FileSearch className="h-5 w-5" aria-hidden /> {t('landing.sample')}</Button>}
          </div>
          {err ? <div className="mt-4 max-w-md"><ErrorState error={err} /></div> : null}
        </div>
      </section>
      <section className="mx-auto grid max-w-5xl gap-4 px-6 py-10 md:grid-cols-3">
        {[{ icon: BookOpenCheck, text: t('landing.f1') }, { icon: Languages, text: t('landing.f2') }, { icon: MessageSquareWarning, text: t('landing.f3') }].map((f) => (
          <Card key={f.text}><CardBody className="flex items-start gap-3"><f.icon className="h-6 w-6 shrink-0 text-teal-600" aria-hidden /><p className="text-sm">{f.text}</p></CardBody></Card>
        ))}
      </section>
      <section className="mx-auto max-w-5xl px-6 pb-12 text-sm text-muted">
        <p>Case CK-DEMO-001 · Chennai · “The missing ₹1,000”. Arun reports losing ₹75,000; the statement shows a net outflow of ₹74,000. CyberKaaval shows why, with every source one click away, and says plainly what the evidence cannot establish.</p>
      </section>
    </PublicShell>
  )
}

const signInSchema = z.object({ email: z.string().min(3), password: z.string().min(1) })

export function SignIn() {
  const { t } = useTranslation()
  const { login, demoLogin, config, sessionExpired } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [err, setErr] = useState<unknown>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const { register, handleSubmit, formState } = useForm<z.infer<typeof signInSchema>>({ resolver: zodResolver(signInSchema) })
  const next = params.get('next')
  const go = (u: Awaited<ReturnType<typeof login>>) => nav(next && next.startsWith('/') && !next.startsWith('//') ? next : homeFor(u))
  const onSubmit = handleSubmit(async (v) => {
    setErr(null)
    try {
      go(await login(v.email, v.password))
    } catch (e) {
      setErr(e)
    }
  })
  const demo = async (account: string) => {
    setBusy(account)
    setErr(null)
    try {
      const u = await demoLogin(account)
      nav(account === 'sample' ? '/cases/CK-DEMO-001' : next && u.role === 'citizen' ? next : homeFor(u))
    } catch (e) {
      setErr(e)
    } finally {
      setBusy(null)
    }
  }
  const preferred = params.get('as')
  return (
    <PublicShell>
      <div className="mx-auto grid max-w-4xl gap-6 px-4 py-10 md:grid-cols-2">
        <Card>
          <CardBody>
            <h1 className="mb-4 text-xl font-semibold text-navy-900">{t('nav.signIn')}</h1>
            {sessionExpired && <p role="alert" className="mb-3 rounded-md bg-amber-50 p-2 text-sm text-amber-700">{t('auth.expired')}</p>}
            <form onSubmit={onSubmit} className="space-y-3" noValidate>
              <div><Label htmlFor="email">{t('auth.email')}</Label><Input id="email" type="email" autoComplete="username" {...register('email')} aria-invalid={!!formState.errors.email} /></div>
              <div><Label htmlFor="password">{t('auth.password')}</Label><Input id="password" type="password" autoComplete="current-password" {...register('password')} aria-invalid={!!formState.errors.password} /></div>
              {err ? <ErrorState error={err} /> : null}
              <Button type="submit" className="w-full" loading={formState.isSubmitting}>{t('nav.signIn')}</Button>
            </form>
            <p className="mt-4 text-sm"><Link className="text-teal-700 underline" to={`/register${next ? `?next=${encodeURIComponent(next)}` : ''}`}>{t('auth.noAccount')}</Link></p>
          </CardBody>
        </Card>
        {config?.demo_mode && (
          <Card>
            <CardBody>
              <h2 className="mb-1 text-lg font-semibold text-navy-900">{t('auth.demo')}</h2>
              <p className="mb-4 text-xs text-muted">Fictional accounts. Password for all: demo-password-2026</p>
              <div className="space-y-2">
                {config.demo_accounts.map((a) => (
                  <Button key={a} variant={preferred && a.startsWith(preferred) ? 'default' : 'outline'} className="w-full justify-start" loading={busy === a} onClick={() => demo(a)}>
                    <UserRound className="h-4 w-4" aria-hidden /> {t(`roles.${a}`)}
                  </Button>
                ))}
              </div>
            </CardBody>
          </Card>
        )}
      </div>
    </PublicShell>
  )
}

const registerSchema = z.object({ email: z.email(), name: z.string().min(1).max(120), password: z.string().min(8, 'At least 8 characters'), preferred_language: z.enum(['en', 'ta']) })

export function Register() {
  const { t, i18n } = useTranslation()
  const { register: doRegister } = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [err, setErr] = useState<unknown>(null)
  const { register, handleSubmit, formState } = useForm<z.infer<typeof registerSchema>>({ resolver: zodResolver(registerSchema), defaultValues: { preferred_language: i18n.language === 'ta' ? 'ta' : 'en' } })
  const onSubmit = handleSubmit(async (v) => {
    try {
      await doRegister(v.email, v.name, v.password, v.preferred_language)
      const next = params.get('next')
      nav(next && next.startsWith('/my') ? next : '/my')
    } catch (e) {
      setErr(e)
    }
  })
  return (
    <PublicShell>
      <div className="mx-auto max-w-md px-4 py-10">
        <Card>
          <CardBody>
            <h1 className="mb-1 text-xl font-semibold text-navy-900">{t('auth.register')}</h1>
            <p className="mb-4 text-xs text-muted">Use a fictional name. Do not enter real personal information.</p>
            <form onSubmit={onSubmit} className="space-y-3" noValidate>
              <div><Label htmlFor="r-name">{t('auth.name')}</Label><Input id="r-name" {...register('name')} /></div>
              <div><Label htmlFor="r-email">{t('auth.email')}</Label><Input id="r-email" type="email" {...register('email')} />{formState.errors.email && <p className="mt-1 text-xs text-red-700">{formState.errors.email.message}</p>}</div>
              <div><Label htmlFor="r-pw">{t('auth.password')}</Label><Input id="r-pw" type="password" autoComplete="new-password" {...register('password')} />{formState.errors.password && <p className="mt-1 text-xs text-red-700">{formState.errors.password.message}</p>}</div>
              <div><Label htmlFor="r-lang">Language / மொழி</Label><Select id="r-lang" {...register('preferred_language')}><option value="en">English</option><option value="ta">தமிழ்</option></Select></div>
              {err ? <ErrorState error={err} /> : null}
              <Button type="submit" className="w-full" loading={formState.isSubmitting}>{t('auth.register')}</Button>
            </form>
            <p className="mt-4 text-sm"><Link className="text-teal-700 underline" to="/signin">{t('auth.haveAccount')}</Link></p>
          </CardBody>
        </Card>
      </div>
    </PublicShell>
  )
}
