'use client'

// - api tokens settings tab — list + generate bearer tokens for Developer API - \\
import { useState, useEffect }          from 'react'
import { cn, csrf_fetch }               from '@/lib/utils'

import { Button, LoadingButton }         from '@hui-component/button'
import { Card }                          from '@hui-component/card'
import { Separator }                     from '@hui-component/separator'
import { Skeleton }                      from '@hui-component/skeleton'
import { Input, TextField, TextArea }    from '@hui-component/input'
import { AppModal }                      from '@hui-component/modal'
import { useOverlayState }               from '@hui-component/alert-dialog'
import { Label, Form, Description, FieldError } from '@heroui/react'

import { Key, AddSquare,
         TrashBinMinimalistic, Copy }    from '@solar-icons/react'

// - TOKEN TYPES - \\

type token_access = 'admin' | 'update_script' | 'read_only' | 'delete'

interface api_token {
  id        : string
  name      : string
  prefix    : string
  created_at: string
  access    : token_access[]
}

const __access_options: { value: token_access; label: string; desc: string }[] = [
  { value: 'admin',         label: 'Administrator', desc: 'Full access — create, update, delete, read' },
  { value: 'update_script', label: 'Update Script', desc: 'Update script content only'                },
  { value: 'delete',        label: 'Delete',        desc: 'Delete resources'                          },
  { value: 'read_only',     label: 'Read Only',     desc: 'Read-only access to all resources'         },
]

// - API TOKENS PAGE - \\

/**
 * @description api tokens settings page — list + generate bearer tokens for Developer API
 * @returns {JSX.Element}
 */
export default function ApiTokensPage() {

  const [tokens,            set_tokens]            = useState<api_token[]>([])
  const [is_loading_tokens, set_is_loading_tokens] = useState(true)
  const [token_name,        set_token_name]        = useState('')
  const [allowlist,         set_allowlist]         = useState('')
  const [access,            set_access]            = useState<token_access[]>(['read_only'])
  const [new_token,         set_new_token]         = useState<string | null>(null)
  const [copied,            set_copied]            = useState(false)
  const [is_generating,     set_is_generating]     = useState(false)
  const [generate_error,    set_generate_error]    = useState<string | null>(null)
  const [is_revoking,       set_is_revoking]       = useState<string | null>(null)
  const [confirm_revoke_id, set_confirm_revoke_id] = useState<string | null>(null)
  const confirm_modal                              = useOverlayState()
  const generate_modal                             = useOverlayState()

  // - fetch token list on mount - \\
  useEffect(() => {
    fetch('/api/v3/developers/apitoken')
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d?.data?.tokens) set_tokens(d.data.tokens) })
      .catch(() => {})
      .finally(() => set_is_loading_tokens(false))
  }, [])

  const toggle_access = (v: token_access) => {
    if (v === 'admin') { set_access(['admin']); return }
    set_access(prev => {
      const without_admin = prev.filter(x => x !== 'admin')
      return without_admin.includes(v)
        ? without_admin.filter(x => x !== v)
        : [...without_admin, v]
    })
  }

  const handle_generate = async () => {
    if (!token_name.trim() || is_generating) return
    set_is_generating(true)
    set_generate_error(null)
    try {
      const allowlist_ips = allowlist.split('\n').map(s => s.trim()).filter(Boolean)
      const res  = await csrf_fetch('/api/v3/developers/apitoken', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ name: token_name.trim(), access, allowlist: allowlist_ips }),
      })
      const json = await res.json()
      if (!res.ok || !json?.data) {
        set_generate_error(json?.message ?? 'Something went wrong. Please try again.')
        return
      }
      const { token, id, prefix, name, created_at } = json.data
      set_tokens(prev => [{ id, name, prefix, created_at: new Date(created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }), access }, ...prev])
      set_new_token(token)
      set_token_name('')
      set_allowlist('')
      set_access(['read_only'])
      generate_modal.close()
    } catch {
      set_generate_error('Something went wrong. Please try again.')
    } finally {
      set_is_generating(false)
    }
  }

  const handle_revoke = async (id: string) => {
    set_is_revoking(id)
    try {
      await csrf_fetch('/api/v3/developers/apitoken', {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ id, revoked: true }),
      })
      set_tokens(prev => prev.filter(t => t.id !== id))
    } catch {
      // - silent fail - \\
    } finally {
      set_is_revoking(null)
    }
  }

  const copy_token = () => {
    if (!new_token) return
    navigator.clipboard.writeText(new_token).then(() => {
      set_copied(true)
      setTimeout(() => set_copied(false), 2000)
    }).catch(() => {})
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5">
        <Key size={16} color="rgba(255,255,255,0.45)" weight="Bold" />
        <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
          API Tokens
        </span>
      </div>

      <p className="text-[13px] text-foreground/35 leading-relaxed">
        Bearer tokens for HTTP API calls to <code>api.luaegis.net/api/v3/*</code> — scripts, CI, third-party tools. <strong className="text-foreground/55">Not</strong> for dashboard sign-in or the Discord bot&apos;s <code>/login</code> — use your <a href="/settings/profile" className="underline hover:text-foreground/55">Login Key</a> for that.
      </p>

      {/* - new token reveal — shown once after generation - */}
      {new_token && (
        <Card>
          <div className="px-4 py-4 space-y-3">
            <p className="text-[12px] text-success/80 font-medium">
              Token generated — copy it now, it won&apos;t be shown again.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-white/[0.04] border border-white/[0.07] rounded-xl px-3 py-2 text-[11px] text-foreground/60 font-mono truncate">
                {new_token}
              </code>
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0"
                onPress={copy_token}
              >
                <Copy size={13} color="currentColor" />
                {copied ? 'Copied!' : 'Copy'}
              </Button>
            </div>
            <button
              onClick={() => set_new_token(null)}
              className="text-[11px] text-foreground/25 hover:text-foreground/50 transition-colors"
            >
              Dismiss
            </button>
          </div>
        </Card>
      )}

      {/* - tokens list - */}
      <Card>
        <div className="px-4 py-3 flex items-center justify-between">
          <p className="text-[15px] font-medium text-foreground/90" style={{ letterSpacing: '-0.3px' }}>Your tokens</p>
          <Button size="sm" variant="secondary" onPress={generate_modal.open}>
            <AddSquare size={13} color="currentColor" />
            Generate Token
          </Button>
        </div>

        <Separator />

        {is_loading_tokens ? (
          <div className="divide-y divide-border/50 overflow-hidden">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-3.5">
                <Skeleton className="shrink-0 w-8 h-8 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="w-28 h-3.5 rounded" />
                    <Skeleton className="w-16 h-4 rounded-full" />
                  </div>
                  <Skeleton className="w-40 h-3 rounded" />
                </div>
                <Skeleton className="shrink-0 w-9 h-9 rounded-xl" />
              </div>
            ))}
          </div>
        ) : tokens.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-[12px] text-foreground/20">No tokens yet — generate one above.</p>
          </div>
        ) : (
          <div className="divide-y divide-border/50 overflow-hidden">
            {tokens.map(token => {
              const date_label = (() => {
                try { return new Date(token.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) }
                catch { return token.created_at }
              })()
              return (
                <div key={token.id} className="flex items-center gap-3 px-4 py-3.5">
                  <div className="shrink-0 w-8 h-8 rounded-xl bg-foreground/[0.04] border border-white/[0.06] flex items-center justify-center">
                    <Key size={13} color="rgba(255,255,255,0.3)" weight="Bold" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[13px] font-medium text-foreground/75 leading-snug">{token.name}</p>
                      {token.access.map(a => {
                        const opt = __access_options.find(o => o.value === a)
                        return opt ? (
                          <span key={a} className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.05] text-foreground/35 border border-white/[0.07]">
                            {opt.label}
                          </span>
                        ) : null
                      })}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <code className="text-[11px] text-foreground/30 font-mono truncate">{token.prefix}</code>
                      <span className="text-foreground/15 shrink-0">·</span>
                      <span className="text-[11px] text-foreground/25 shrink-0">{date_label}</span>
                    </div>
                  </div>
                  <button
                    aria-label="Revoke token"
                    onClick={() => { set_confirm_revoke_id(token.id); confirm_modal.open() }}
                    disabled={is_revoking === token.id}
                    className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center border border-white/[0.06] hover:border-red-400/30 hover:bg-red-400/[0.06] transition-colors disabled:opacity-40"
                  >
                    <TrashBinMinimalistic size={14} color="rgba(248,113,113,0.6)" weight="Bold" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* - generate token modal - */}
      <AppModal
        state={generate_modal}
        title="Generate Token"
        size="sm"
        body_class_name="overflow-visible"
        footer={
          <>
            <Button slot="close" variant="secondary" onPress={() => { generate_modal.close(); set_generate_error(null) }}>Cancel</Button>
            <LoadingButton
              type="submit"
              form="generate_token_form"
              is_pending={is_generating}
            >
              Generate
            </LoadingButton>
          </>
        }
      >
        <Form
          id="generate_token_form"
          className="space-y-4 px-px"
          onSubmit={e => { e.preventDefault(); handle_generate() }}
        >
          <TextField name="token_name" variant="secondary" isRequired className="w-full">
            <Label>Token Name</Label>
            <Input
              value={token_name}
              onChange={e => { set_token_name((e as React.ChangeEvent<HTMLInputElement>).target.value); set_generate_error(null) }}
              placeholder="e.g. CI/CD Pipeline"
              className="w-full"
            />
            <FieldError />
          </TextField>

          <TextField name="allowlist" variant="secondary" className="w-full">
            <Label>Allowlist IPs</Label>
            <TextArea
              value={allowlist}
              onChange={e => set_allowlist((e as React.ChangeEvent<HTMLTextAreaElement>).target.value)}
              placeholder={`192.168.1.1\n10.0.0.0/8`}
              rows={3}
              className="w-full resize-none"
            />
            <Description>Optional — one IP or CIDR per line. Empty = no restriction; non-empty = client IP must match (exact or IPv4 CIDR).</Description>
          </TextField>

          <div className="space-y-1.5">
            <label className="text-[12px] text-foreground/40">Access</label>
            <div className="space-y-1">
              {__access_options.map(opt => {
                const checked = access.includes(opt.value)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggle_access(opt.value)}
                    className={cn(
                      'flex items-start gap-3 w-full px-3 py-2.5 rounded-xl border text-left transition-colors',
                      checked
                        ? 'border-foreground/20 bg-foreground/[0.05]'
                        : 'border-transparent hover:bg-foreground/[0.03]',
                    )}
                  >
                    <span className={cn(
                      'mt-0.5 w-3.5 h-3.5 rounded shrink-0 border flex items-center justify-center transition-colors',
                      checked ? 'bg-foreground/80 border-foreground/80' : 'border-foreground/20',
                    )}>
                      {checked && (
                        <svg width="8" height="8" viewBox="0 0 8 8" fill="none">
                          <path d="M1 4L3 6L7 2" stroke="#0c0c0e" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </span>
                    <span>
                      <span className="text-[13px] text-foreground/80 block">{opt.label}</span>
                      <span className="text-[11px] text-foreground/30">{opt.desc}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {generate_error && (
            <p className="text-[12px] text-danger">{generate_error}</p>
          )}
        </Form>
      </AppModal>

      {/* - confirm revoke modal - */}
      <AppModal
        state={confirm_modal}
        title="Revoke token?"
        size="xs"
        footer={
          <>
            <Button
              slot="close"
              variant="secondary"
              onPress={() => { confirm_modal.close(); set_confirm_revoke_id(null) }}
            >
              Cancel
            </Button>
            <LoadingButton
              variant="danger"
              is_pending={is_revoking !== null}
              onPress={async () => {
                if (!confirm_revoke_id) return
                await handle_revoke(confirm_revoke_id)
                confirm_modal.close()
                set_confirm_revoke_id(null)
              }}
            >
              Revoke
            </LoadingButton>
          </>
        }
      >
        <p className="text-[13px] text-foreground/50 leading-relaxed">
          This token will be permanently revoked and can no longer be used to authenticate API requests.
        </p>
      </AppModal>
    </div>
  )

}
