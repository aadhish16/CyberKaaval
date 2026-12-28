import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import i18n from '../i18n'
import { api, ApiError, setCsrf } from './api'
import type { AppConfig, User } from './types'

interface AuthState {
  user: User | null
  loading: boolean
  config: AppConfig | undefined
  sessionExpired: boolean
  login: (email: string, password: string) => Promise<User>
  demoLogin: (account: string) => Promise<User>
  register: (email: string, name: string, password: string, preferred_language: string) => Promise<User>
  logout: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

interface LoginResponse { user: User; csrf_token: string }

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [sessionExpired, setExpired] = useState(false)
  const config = useQuery({ queryKey: ['config'], queryFn: () => api.get<AppConfig>('/api/config'), staleTime: 60_000 })
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const r = await api.get<{ user: User; csrf_token: string }>('/api/auth/me')
        setCsrf(r.csrf_token)
        return r.user
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
    retry: false,
    staleTime: 30_000,
  })

  useEffect(() => {
    const h = (ev: Event) => {
      const code = (ev as CustomEvent).detail
      if (code === 'session_expired' || code === 'session_invalid') setExpired(true)
      qc.setQueryData(['me'], null)
    }
    window.addEventListener('ck:unauthorized', h)
    return () => window.removeEventListener('ck:unauthorized', h)
  }, [qc])

  // Drop every case/user query but keep the observed 'me' and 'config' queries alive,
  // otherwise the mounted useQuery would keep watching a removed query object.
  const resetData = useCallback(() => qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' && q.queryKey[0] !== 'config' }), [qc])

  const finish = useCallback((r: LoginResponse) => {
    setCsrf(r.csrf_token)
    setExpired(false)
    resetData()
    qc.setQueryData(['me'], r.user)
    if (r.user.preferred_language && r.user.preferred_language !== i18n.language && !localStorage.getItem('ck-lang')) void i18n.changeLanguage(r.user.preferred_language)
    return r.user
  }, [qc, resetData])

  const value: AuthState = {
    user: me.data ?? null,
    loading: me.isLoading,
    config: config.data,
    sessionExpired,
    login: async (email, password) => finish(await api.post<LoginResponse>('/api/auth/login', { email, password })),
    demoLogin: async (account) => finish(await api.post<LoginResponse>('/api/auth/demo-login', { account })),
    register: async (email, name, password, preferred_language) => finish(await api.post<LoginResponse>('/api/auth/register', { email, name, password, preferred_language })),
    logout: async () => {
      try { await api.post('/api/auth/logout') } catch { /* already signed out */ }
      setCsrf(null)
      resetData()
      qc.setQueryData(['me'], null)
    },
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth outside AuthProvider')
  return v
}

export function homeFor(user: User | null): string {
  if (!user) return '/'
  if (user.role === 'citizen') return '/my'
  if (user.role === 'reviewer') return '/review'
  return '/cases'
}
