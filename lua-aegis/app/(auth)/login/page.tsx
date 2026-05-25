'use client'

// - lua-aegis login / sign-up page — full HeroUI - \\
import { useState, useEffect, Suspense } from 'react'
import { useRouter, useSearchParams }    from 'next/navigation'
import { Key, Eye, EyeClosed,
         LockPassword }             from '@solar-icons/react'

import { LoadingButton, Button }      from '@hui-component/button'
import { Input, TextField }         from '@hui-component/input'
import { Separator }                from '@hui-component/separator'
import { Tabs }                     from '@hui-component/tabs'
import { useSession }               from '@/components/layout/topbar'
import { api_url }                   from '@/lib/utils'
import { Label, FieldError,
         Description }              from '@heroui/react'

/**
 * @description login + sign-up page — full HeroUI redesign
 * @returns {JSX.Element}
 */
function LoginPageInner() {
  const router      = useRouter()
  const search_params = useSearchParams()
  const { user }      = useSession()

  // - initialize directly from url params — avoids flash back to login tab after oauth redirect - \\
  const __url_tab        = search_params.get('tab')
  const __url_dc_id      = search_params.get('discord_id')
  const __url_dc_user    = search_params.get('discord_username')
  const __url_error      = search_params.get('error')
  // - ?invite=CODE handoff from the management bot's /invite generate DM (Create Account button). - \\
  // - strips to the same alphanumeric+16-char shape the form's onChange enforces, so a tampered    - \\
  // - link can't bypass input validation. forces tab=signup so the user lands on the right form.   - \\
  const __url_invite     = (search_params.get('invite') ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 16)

  const [tab,          set_tab]          = useState<'login' | 'signup'>(__url_invite || __url_tab === 'signup' ? 'signup' : 'login')
  const [api_key,      set_api_key]      = useState('')
  const [show_key,     set_show_key]     = useState(false)
  const [discord_id,       set_discord_id]       = useState(__url_dc_id   ?? '')
  const [discord_username, set_discord_username] = useState(__url_dc_user ?? '')
  const [discord_connected, set_discord_connected] = useState(!!__url_dc_id)
  const [invite_code,  set_invite_code]  = useState(__url_invite)
  const [loading,      set_loading]      = useState(false)
  const [signup_loading, set_signup_loading] = useState(false)
  const [error,        set_error]        = useState<string | null>(
    __url_error === 'discord_token_failed'  ? 'Discord sign-in failed — try again'
    : __url_error === 'discord_user_failed' ? 'Could not fetch Discord profile'
    : __url_error === 'invalid_state'       ? 'OAuth state mismatch — please try again'
    : __url_error                           ? 'Discord error, please try again'
    : null
  )

  const handle_discord = () => { window.location.href = api_url('/api/v3/auth/by-discord') }

  // - if already authenticated, skip login and go straight to dashboard - \\
  // - reads session from TopbarProvider context — no extra /auth/me roundtrip - \\
  useEffect(() => {
    if (user) router.replace('/dashboard')
  }, [user, router])

  // - restore discord connect state from cookie if url params are absent (page refresh) - \\
  useEffect(() => {
    if (discord_id) return  // - already set from url params - \\
    try {
      const match = document.cookie.split('; ').find(c => c.startsWith('__atmc__signup_ui__='))
      if (!match) return
      const raw   = decodeURIComponent(match.split('=').slice(1).join('='))
      const ui    = JSON.parse(raw) as unknown
      if (
        ui !== null &&
        typeof ui === 'object' &&
        'id'       in ui && typeof (ui as Record<string, unknown>).id       === 'string' &&
        'username' in ui && typeof (ui as Record<string, unknown>).username === 'string'
      ) {
        const { id, username } = ui as { id: string; username: string }
        if (id && id.length <= 32) {
          set_discord_id(id)
          set_discord_username(username.slice(0, 64))
          set_discord_connected(true)
          set_tab('signup')
        }
      }
    } catch { /* ignore malformed cookie */ }
  }, [])

  const handle_key_login = async (e: React.FormEvent) => {
    e.preventDefault()
    if (api_key.length !== 32) return
    set_loading(true)
    set_error(null)
    try {
      const res  = await fetch('/api/v3/auth/sign-in', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ api_key }),
      })
      const json = await res.json()
      if (!res.ok) { set_error(json?.error ?? 'Sign in failed'); return }
      window.location.href = json?.data?.redirect ?? '/dashboard'
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_loading(false)
    }
  }

  const handle_signup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!discord_connected || !invite_code) return
    set_signup_loading(true)
    set_error(null)
    try {
      // - signup_token is read from httpOnly cookie by the server — not sent in body - \\
      const res  = await fetch('/api/v3/auth/sign-up', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ invite_code }),
      })
      const json = await res.json()
      if (!res.ok) {
        set_error(json?.error ?? 'Registration failed')
        return
      }
      document.cookie = '__atmc__signup_ui__=; path=/; max-age=0'
      window.location.href = '/dashboard'
    } catch {
      set_error('Network error, please try again')
    } finally {
      set_signup_loading(false)
    }
  }

  const handle_discord_connect = () => {
    window.location.href = api_url('/api/v3/auth/by-discord?mode=link&return=/login?tab=signup')
  }

  return (
    <div className="login-mobile-glow min-h-screen bg-[#0e0e10] flex flex-col relative overflow-hidden" suppressHydrationWarning>

      {/* - mobile glow handled via .login-mobile-glow::before in globals.css - */}

      {/* - desktop ambient blurs — full intensity, two-source - */}
      <div className="hidden sm:block pointer-events-none absolute top-0 left-[58%] -translate-x-1/2 w-[520px] h-[320px] rounded-full bg-[#4ade80]/[0.07] blur-[120px]" />
      <div className="hidden sm:block pointer-events-none absolute bottom-0 left-[38%] -translate-x-1/2 w-[520px] h-[320px] rounded-full bg-[#4ade80]/[0.06] blur-[120px]" />

      {/* - center content - */}
      <div className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[400px] space-y-6">

          {/* - heading - */}
          <div className="space-y-1 px-1">
            <h1 className="text-[22px] font-medium text-white/90" style={{ letterSpacing: '-0.55px' }}>
              Welcome to Lua<span className="text-emerald-400">Aegis</span>
            </h1>
            <p className="text-[13px] text-white/30">The Right Way to Secure Your Lua Scripts</p>
          </div>

          {/* - form area - */}
          <div className="w-full space-y-4">
            <Tabs
              selectedKey={tab}
              onSelectionChange={k => { set_tab(k as typeof tab); set_error(null) }}
              className="w-full"
            >
              <Tabs.ListContainer>
                <Tabs.List className="w-full mb-5">
                  <Tabs.Tab id="login"  className="flex-1">
                    Sign in
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="signup" className="flex-1">
                    Sign up
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>

                {/* !!! LOGIN !!! */}
                <Tabs.Panel id="login">
                  <form onSubmit={handle_key_login} className="space-y-3" suppressHydrationWarning method="post" action="#">

                    {/* - hidden username so password managers (1Password, Bitwarden, Chrome, etc.) - */}
                    {/* - have a stable identifier to pair the API key with. value is fixed because  - */}
                    {/* - this flow doesn't ask for a username — the API key IS the credential.       - */}
                    <input
                      type        ="text"
                      name        ="username"
                      value       ="lua-aegis"
                      readOnly
                      autoComplete="username"
                      tabIndex    ={-1}
                      aria-hidden ={true}
                      style       ={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
                    />

                    {/* - api key field - */}
                    <TextField
                      name="api_key"
                      variant="secondary"
                      isInvalid={!!error}
                      className="w-full"
                    >
                      <Label className="text-[11px] text-foreground/35">API Key</Label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/20">
                          <Key size={14} color="currentColor" />
                        </span>
                        <Input
                          type={show_key ? 'text' : 'password'}
                          name="password"
                          value={api_key}
                          onChange={e => { set_api_key((e as React.ChangeEvent<HTMLInputElement>).target.value.replace(/\s/g, '').slice(0, 32)); set_error(null) }}
                          placeholder="32-character API key"
                          autoComplete="current-password"
                          spellCheck={false}
                          className="w-full pl-9 pr-10"
                          suppressHydrationWarning
                        />
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={show_key ? 'Hide API key' : 'Show API key'}
                          onClick={() => set_show_key(v => !v)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center justify-center h-7 w-7 text-white/20 hover:text-white/50 transition-colors"
                        >
                          {show_key
                            ? <Eye       size={15} color="currentColor" />
                            : <EyeClosed size={15} color="currentColor" />
                          }
                        </button>
                      </div>
                      {api_key.length > 0 && (
                        <Description className={api_key.length === 32 ? 'text-emerald-400' : undefined}>
                          {api_key.length} / 32
                        </Description>
                      )}
                      {error && <FieldError>{error}</FieldError>}
                    </TextField>

                    <LoadingButton
                      type="submit"
                      className="w-full !text-white/80"
                      isDisabled={api_key.length !== 32 || loading}
                      is_pending={loading}
                      variant="secondary"
                    >
                      Sign In
                    </LoadingButton>

                    <div className="flex items-center gap-3 py-0.5">
                      <Separator className="flex-1" />
                      <span className="text-[11px] text-white/20">or</span>
                      <Separator className="flex-1" />
                    </div>

                    {/* - discord login - */}
                    <Button
                      type="button"
                      className="w-full bg-[#5865F2] hover:bg-[#4752c4] text-white border-transparent text-[13px] font-medium"
                      size="md"
                      onPress={handle_discord}
                    >
                      <DiscordIcon />
                      Continue with Discord
                    </Button>

                    {/* - footer - */}
                    <p className="text-center text-[11px] text-white/20 pt-1">
                      By continuing you agree to our{' '}
                      <span className="text-white/40">Terms of Service</span>
                      {' '}and{' '}
                      <span className="text-white/40">Privacy Policy</span>
                    </p>

                  </form>
                </Tabs.Panel>

                {/* !!! SIGN UP !!! */}
                <Tabs.Panel id="signup">
                  <form onSubmit={handle_signup} className="space-y-3" suppressHydrationWarning>

                    {/* - invite code - */}
                    <TextField name="invite_code" variant="secondary" isInvalid={!!error} className="w-full">
                      <Label className="text-[11px] text-foreground/35">Invite Code</Label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/20">
                          <LockPassword size={14} color="currentColor" />
                        </span>
                        <Input
                          type="text"
                          value={invite_code}
                          onChange={e => { set_invite_code((e as React.ChangeEvent<HTMLInputElement>).target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 16)); set_error(null) }}
                          placeholder="vo7PA5f7TIhawpjI"
                          autoComplete="off"
                          className="w-full pl-9"
                          suppressHydrationWarning
                        />
                      </div>
                      {error && <FieldError>{error}</FieldError>}
                    </TextField>

                    {/* - discord connect - */}
                    <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-medium text-foreground/35">Discord Account</span>
                    {discord_id ? (
                      <div className="relative w-full h-10 rounded-2xl flex items-center pl-9 pr-3.5 bg-[#5865F2]">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/60">
                          <DiscordIcon />
                        </span>
                        <span className="flex-1 truncate text-[13px] text-white/90 font-normal">
                          {discord_username ? `${discord_username} (${discord_id})` : discord_id}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onPress={() => {
                            set_discord_id('')
                            set_discord_username('')
                            set_discord_connected(false)
                            document.cookie = '__atmc__signup_ui__=; path=/; max-age=0'
                          }}
                          className="text-[11px] text-white/50 hover:text-white/80 shrink-0 !h-7"
                        >
                          disconnect
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        className="w-full bg-[#5865F2] hover:bg-[#4752c4] text-white border-transparent text-[13px] font-medium"
                        size="md"
                        onPress={handle_discord_connect}
                      >
                        <DiscordIcon />
                        Connect Discord
                      </Button>
                    )}
                    </div>

                  <LoadingButton
                      type="submit"
                      className="w-full !text-white/80"
                      isDisabled={!discord_connected || !invite_code || signup_loading}
                      is_pending={signup_loading}
                      variant="secondary"
                    >
                      Create Account
                    </LoadingButton>

                    {/* - footer - */}
                    <p className="text-center text-[11px] text-white/20 pt-1">
                      By continuing you agree to our{' '}
                      <span className="text-white/40">Terms of Service</span>
                      {' '}and{' '}
                      <span className="text-white/40">Privacy Policy</span>
                    </p>

                  </form>
                </Tabs.Panel>
              </Tabs>
            </div>

        </div>
      </div>
    </div>
  )
}

/**
 * @description page export — wraps LoginPageInner in Suspense so useSearchParams works
 * @returns {JSX.Element}
 */
export default function LoginPage() {
  return (
    <Suspense>
      <LoginPageInner />
    </Suspense>
  )
}

// - discord logo icon - \\
function DiscordIcon() {
  return (
    <svg width="16" height="12" viewBox="0 0 20 16" fill="none" aria-hidden>
      <path d="M16.93 1.33A16.5 16.5 0 0 0 12.87.02c-.18.32-.4.75-.54 1.09a15.27 15.27 0 0 0-4.64 0A11.4 11.4 0 0 0 7.13.02 16.46 16.46 0 0 0 3.06 1.34 17.47 17.47 0 0 0 .05 12.2a16.65 16.65 0 0 0 5.1 2.6 12.46 12.46 0 0 0 1.07-1.77 10.8 10.8 0 0 1-1.68-.82c.14-.1.28-.21.41-.32a11.84 11.84 0 0 0 10.1 0c.13.11.27.22.41.32-.54.32-1.1.6-1.69.82.31.63.66 1.22 1.07 1.77a16.6 16.6 0 0 0 5.1-2.6 17.44 17.44 0 0 0-3.01-10.87ZM6.68 10.01c-1 0-1.82-.93-1.82-2.07 0-1.15.8-2.08 1.82-2.08 1.01 0 1.83.93 1.82 2.08 0 1.14-.81 2.07-1.82 2.07Zm6.64 0c-1 0-1.82-.93-1.82-2.07 0-1.15.8-2.08 1.82-2.08 1.01 0 1.83.93 1.82 2.08 0 1.14-.8 2.07-1.82 2.07Z" fill="currentColor"/>
    </svg>
  )
}

