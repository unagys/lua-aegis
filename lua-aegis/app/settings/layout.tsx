'use client'

// - settings layout — shell with sidebar nav, shared across all /settings/* routes - \\
import { useState, useEffect, useMemo } from 'react'
import Link                             from 'next/link'
import { usePathname, useRouter }       from 'next/navigation'
import { cn }                           from '@/lib/utils'
import { useTopbarConfig,
         useSession }                   from '@/components/layout/topbar'
import type { topbar_mobile_item }      from '@/components/layout/topbar'
import type { account_detail }          from '@/models'
import { SettingsContext }              from './_context'
import { get_plan }                     from './_shared'

import { Button }                       from '@hui-component/button'
import { Card }                         from '@hui-component/card'
import { Chip }                         from '@hui-component/chip'
import { Skeleton }                     from '@hui-component/skeleton'
import { AlertDialog, useOverlayState } from '@hui-component/alert-dialog'

import { UserRounded, WalletMoney,
         Key, UsersGroupRounded,
         ShieldCheck, Logout }          from '@solar-icons/react'

// - sidebar items - \\
type solar_icon = React.ComponentType<{
  size   ?: number
  color  ?: string
  weight ?: 'Bold' | 'Linear' | 'Outline' | 'BoldDuotone'
}>

interface sidebar_item {
  id   : string
  label: string
  href : string
  Icon : solar_icon
}

const __sidebar_items: sidebar_item[] = [
  { id: 'profile',      label: 'Profile',        href: '/settings/profile',      Icon: UserRounded       },
  { id: 'billing',      label: 'Billing',        href: '/settings/billing',      Icon: WalletMoney       },
  { id: 'api_tokens',   label: 'API tokens',     href: '/settings/api_tokens',   Icon: Key               },
  { id: 'referral',     label: 'Referral',       href: '/settings/referral',     Icon: UsersGroupRounded },
  { id: 'data_privacy', label: 'Data & Privacy', href: '/settings/data_privacy', Icon: ShieldCheck       },
]

// - SETTINGS SKELETON - \\

/**
 * @description full-page skeleton shown while auth/session is loading
 * @returns {JSX.Element}
 */
function SettingsSkeleton() {
  return (
    <div className="min-h-screen bg-[#0c0c0e]">
      <div className="max-w-6xl mx-auto px-4 pt-20 sm:pt-24 pb-16">

        {/* - mobile hero - */}
        <div className="sm:hidden flex items-center gap-4 mb-6">
          <Skeleton className="w-14 h-14 rounded-2xl shrink-0" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <Skeleton className="w-28 h-4 rounded-lg" />
              <Skeleton className="w-14 h-5 rounded-full" />
            </div>
            <Skeleton className="w-16 h-3 rounded" />
          </div>
        </div>

        <div className="flex gap-7 items-start">

          {/* - desktop: hero + sidebar - */}
          <div className="hidden sm:flex shrink-0 flex-col gap-5">
            <div className="flex items-center gap-4">
              <Skeleton className="w-16 h-16 rounded-2xl shrink-0" />
              <div className="space-y-2.5">
                <Skeleton className="w-28 h-5 rounded-lg" />
                <Skeleton className="w-16 h-5 rounded-full" />
              </div>
            </div>
            <div className="flex flex-col w-52 shrink-0 gap-0.5">
              {[...Array(5)].map((_, i) => (
                <Skeleton key={i} className="w-full h-9 rounded-xl" />
              ))}
            </div>
          </div>

          {/* - content - */}
          <div className="flex-1 min-w-0 space-y-5">
            <div className="flex items-center gap-2.5">
              <Skeleton className="w-4 h-4 rounded-md" />
              <Skeleton className="w-16 h-4 rounded" />
            </div>
            <Card>
              <div className="divide-y divide-border/50 overflow-hidden">
                <div className="flex items-center gap-4 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 w-32 shrink-0">
                    <Skeleton className="w-3 h-3 rounded shrink-0" />
                    <Skeleton className="w-16 h-3 rounded" />
                  </div>
                  <Skeleton className="w-40 h-3.5 rounded" />
                </div>
                <div className="flex items-center gap-4 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 w-32 shrink-0">
                    <Skeleton className="w-3 h-3 rounded shrink-0" />
                    <Skeleton className="w-10 h-3 rounded" />
                  </div>
                  <Skeleton className="w-48 h-3.5 rounded" />
                </div>
                <div className="flex items-center gap-4 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 w-32 shrink-0">
                    <Skeleton className="w-3 h-3 rounded shrink-0" />
                    <Skeleton className="w-14 h-3 rounded" />
                  </div>
                  <div className="flex items-center gap-2 flex-1">
                    <Skeleton className="w-48 h-3.5 rounded" />
                    <Skeleton className="w-7 h-7 rounded-lg shrink-0" />
                    <Skeleton className="w-7 h-7 rounded-lg shrink-0" />
                    <Skeleton className="w-7 h-7 rounded-lg shrink-0" />
                  </div>
                </div>
                <div className="flex items-center gap-4 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 w-32 shrink-0">
                    <Skeleton className="w-3 h-3 rounded shrink-0" />
                    <Skeleton className="w-8 h-3 rounded" />
                  </div>
                  <Skeleton className="w-16 h-3.5 rounded" />
                </div>
                <div className="flex items-center gap-4 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 w-32 shrink-0">
                    <Skeleton className="w-3 h-3 rounded shrink-0" />
                    <Skeleton className="w-20 h-3 rounded" />
                  </div>
                  <Skeleton className="w-24 h-3.5 rounded" />
                </div>
                <div className="flex items-center gap-4 px-4 py-2.5">
                  <div className="flex items-center gap-2.5 w-32 shrink-0">
                    <Skeleton className="w-3 h-3 rounded shrink-0" />
                    <Skeleton className="w-12 h-3 rounded" />
                  </div>
                  <Skeleton className="w-28 h-3.5 rounded" />
                </div>
              </div>
            </Card>
            <div className="space-y-1.5">
              <Skeleton className="w-full h-3 rounded" />
              <Skeleton className="w-3/4 h-3 rounded" />
            </div>
          </div>

        </div>
      </div>
    </div>
  )
}

// - LAYOUT - \\

/**
 * @description settings layout — shell wrapper for all /settings/* routes
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { user, sign_out }                     = useSession()
  const pathname                               = usePathname()
  const router                                 = useRouter()
  const [loading,         set_loading]         = useState(true)
  const [account,         set_account]         = useState<account_detail | null>(null)
  const [account_loading, set_account_loading] = useState(true)
  const logout_state                           = useOverlayState()

  const active_id = __sidebar_items.find(item => pathname.startsWith(item.href))?.id ?? 'profile'

  // - fetch account details once session is ready. /settings only reads the `account` block — the - \\
  // - sidebar email/plan/region fields — so we ignore analytics + projects on the server side and  - \\
  // - get the cheapest possible response.                                                            - \\
  // - the controller wraps its payload in the v3 envelope { success, data, requestid }, so          - \\
  // - account lives under d.data.account. legacy parse of d.account silently failed and is the why  - \\
  // - plan / member-since / api-key were showing fallback "—" / "Never" / "Sign in again".            - \\
  useEffect(() => {
    if (!user?.sub) { set_account_loading(false); return }
    set_account_loading(true)
    fetch(`/api/v3/accounts/${user.sub}/details?ignore=analytics,projects`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const acct = (d?.data?.account ?? d?.account) as account_detail | undefined
        if (acct) set_account(acct)
      })
      .catch(() => {})
      .finally(() => set_account_loading(false))
  }, [user?.sub])

  // - once session resolves, stop showing skeleton - \\
  useEffect(() => {
    const t = setTimeout(() => set_loading(false), 600)
    return () => clearTimeout(t)
  }, [])

  const mobile_items = useMemo<topbar_mobile_item[]>(() =>
    __sidebar_items.map(item => ({
      id       : item.id,
      label    : item.label,
      icon     : <item.Icon size={16} color={active_id === item.id ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.28)'} weight="Bold" />,
      is_active: active_id === item.id,
      on_click : () => router.push(item.href),
    }))
  , [active_id])

  useTopbarConfig(mobile_items, 'Settings', [active_id], '/dashboard')

  if (loading) return <SettingsSkeleton />

  const avatar_url = user?.avatar
    ? `https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.png?size=128`
    : null

  return (
    <SettingsContext.Provider value={{
      user,
      account,
      account_loading,
      on_plan_update: plan => set_account(prev => prev ? { ...prev, plan: plan } : prev),
    }}>
      <div className="min-h-screen bg-[#0c0c0e] text-white">

        <div className="max-w-6xl mx-auto px-4 pt-20 sm:pt-24 pb-16">

          {/* - mobile: user hero - */}
          <div className="sm:hidden flex items-center gap-4 mb-6">
            <div className="relative w-[56px] h-[56px] shrink-0">
              {avatar_url && (
                <img
                  src={avatar_url}
                  alt=""
                  aria-hidden
                  className="absolute inset-0 w-full h-full rounded-2xl object-cover scale-[1.25] opacity-35 blur-[10px]"
                />
              )}
              <div className="relative w-[56px] h-[56px] rounded-2xl overflow-hidden bg-white/[0.06] flex items-center justify-center">
                {avatar_url ? (
                  <img
                    src={avatar_url}
                    alt={user?.username ?? ''}
                    width={56}
                    height={56}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-xl text-white/35 font-medium">
                    {user?.username?.[0]?.toUpperCase() ?? '?'}
                  </span>
                )}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-[16px] font-medium text-white/90 truncate" style={{ letterSpacing: '-0.25px' }}>
                  {user?.username ?? '—'}
                </p>
                <Chip variant="soft" size="sm" className="shrink-0">{get_plan(account)}</Chip>
              </div>
              {user?.handle && (
                <p className="text-[12px] text-white/30 mt-0.5">@{user.handle}</p>
              )}
            </div>
          </div>

          {/* - two-column layout: (hero + sidebar) | content - */}
          <div className="flex gap-7 items-start">

            {/* - left: user hero + sidebar nav — desktop only - */}
            <div className="hidden sm:flex shrink-0 flex-col gap-5">

              {/* - user hero - */}
              <div className="flex items-center gap-4">
                <div className="relative w-[64px] h-[64px] shrink-0">
                  {avatar_url && (
                    <img
                      src={avatar_url}
                      alt=""
                      aria-hidden
                      className="absolute inset-0 w-full h-full rounded-2xl object-cover scale-[1.25] opacity-35 blur-[10px]"
                    />
                  )}
                  <div className="relative w-[64px] h-[64px] rounded-2xl overflow-hidden bg-white/[0.06] flex items-center justify-center">
                    {avatar_url ? (
                      <img
                        src={avatar_url}
                        alt={user?.username ?? ''}
                        width={64}
                        height={64}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-xl text-white/35 font-medium">
                        {user?.username?.[0]?.toUpperCase() ?? '?'}
                      </span>
                    )}
                  </div>
                </div>
                <div className="min-w-0">
                  <p className="text-[20px] font-medium text-white/90 truncate" style={{ letterSpacing: '-0.25px' }}>
                    {user?.username ?? '—'}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <Chip variant="soft" size="sm">{get_plan(account)}</Chip>
                  </div>
                </div>
              </div>

              {/* - desktop sidebar nav - */}
              <aside className="hidden sm:flex flex-col w-52 shrink-0 sticky top-24 gap-0.5">
                {__sidebar_items.map(item => {
                  const is_active = item.id === active_id
                  return (
                    <Button
                      key={item.id}
                      variant={is_active ? 'secondary' : 'ghost'}
                      size="sm"
                      className="w-full justify-start"
                      onPress={() => router.push(item.href)}
                    >
                      <item.Icon
                        size={15}
                        color={is_active ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.28)'}
                        weight="Bold"
                      />
                      <span>{item.label}</span>
                      {is_active && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-success shrink-0" />}
                    </Button>
                  )
                })}
              </aside>

            </div>

            {/* - right: tab content - */}
            <main className="flex-1 min-w-0">
              {children}
            </main>

          </div>
        </div>

        {/* - footer - */}
        <footer className="border-t border-white/[0.05]">
          <div className="max-w-6xl mx-auto px-4 py-5 flex items-center justify-between">
            <span className="text-[12px] text-white/20">Lua Aegis</span>
            <div className="flex items-center gap-5">
              <Link href="/privacy-policy"   className="text-[12px] text-white/20 hover:text-white/45 transition-colors">Privacy</Link>
              <Link href="/terms-of-service" className="text-[12px] text-white/20 hover:text-white/45 transition-colors">Terms</Link>
            </div>
          </div>
        </footer>

        {/* - logout confirm dialog - */}
        <AlertDialog isOpen={logout_state.isOpen} onOpenChange={logout_state.setOpen}>
          <AlertDialog.Backdrop>
            <AlertDialog.Container size="xs">
              <AlertDialog.Dialog>
                <AlertDialog.CloseTrigger aria-label="Close" />
                <AlertDialog.Header>
                  <AlertDialog.Icon className="bg-danger/10 text-danger">
                    <Logout size={20} color="currentColor" weight="Bold" />
                  </AlertDialog.Icon>
                  <AlertDialog.Heading>Sign out?</AlertDialog.Heading>
                </AlertDialog.Header>
                <AlertDialog.Body>
                  <p className="text-[13px] text-foreground/40 leading-relaxed">
                    You'll be signed out of your account and redirected to the sign in page.
                  </p>
                </AlertDialog.Body>
                <AlertDialog.Footer>
                  <Button slot="close" variant="secondary">Cancel</Button>
                  <Button slot="close" variant="danger" onPress={sign_out}>Sign out</Button>
                </AlertDialog.Footer>
              </AlertDialog.Dialog>
            </AlertDialog.Container>
          </AlertDialog.Backdrop>
        </AlertDialog>

      </div>
    </SettingsContext.Provider>
  )
}
