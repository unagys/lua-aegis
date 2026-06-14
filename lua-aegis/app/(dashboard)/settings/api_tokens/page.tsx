'use client'

// - api tokens settings tab — list + generate bearer tokens for Developer API - \\
import { useState, useEffect }          from 'react'
import { cn, csrf_fetch }               from '@/lib/utils'

import { Button, LoadingButton }         from '@hui-component/button'
import { Card }                          from '@hui-component/card'
import { Separator }                     from '@hui-component/separator'
import { Skeleton }                      from '@hui-component/skeleton'
import { Table }                         from '@hui-component/table'
import { Input, TextField, TextArea }    from '@hui-component/input'
import { AppModal }                      from '@hui-component/modal'
import { useOverlayState }               from '@hui-component/alert-dialog'
import { Label, Form, Description, FieldError } from '@heroui/react'
import { toast }                         from '@hui-component/toast'

import { Key, AddSquare,
         TrashBinMinimalistic, Copy,
         CheckCircle }                   from '@solar-icons/react'

// - TOKEN TYPES - \\

type token_access = 'admin' | 'update_script' | 'read_only' | 'delete'

interface api_token {
  id        : string
  name      : string
  prefix    : string
  created_at: string
  access    : token_access[]
}

// - per-permission metadata. dot/text colors are semantic: red = most privileged + destructive,    - \\
// - amber = destructive but scoped, blue = mutating, emerald = safe read. desc is shown in the      - \\
// - generate-token modal; label is reused in the list rows.                                          - \\
const __access_meta: Record<token_access, { label: string; desc: string; dot: string; text: string }> = {
  admin        : { label: 'Administrator', desc: 'Full access — create, update, delete, read', dot: 'bg-rose-400',    text: 'text-rose-300/85'    },
  delete       : { label: 'Delete',        desc: 'Delete resources',                           dot: 'bg-amber-400',   text: 'text-amber-300/85'   },
  update_script: { label: 'Update script', desc: 'Update script content only',                 dot: 'bg-sky-400',     text: 'text-sky-300/85'     },
  read_only    : { label: 'Read only',     desc: 'Read-only access to all resources',          dot: 'bg-emerald-400', text: 'text-emerald-300/85' },
}

// - ordered list for the modal — display order independent of the record above. - \\
const __access_order: token_access[] = ['admin', 'update_script', 'delete', 'read_only']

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
        // - v3 envelope puts the human-readable text in `error`, not `message`. reading the wrong   - \\
        // - field swallowed real errors (e.g. TOKEN_LIMIT) behind the generic fallback string.       - \\
        set_generate_error(json?.error ?? 'Something went wrong. Please try again.')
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

  // - revoke must be authoritative — only remove from local list once the server confirms. - \\
  // - silent removal made the UI lie about server state when the PATCH failed (network blip,  - \\
  // - 401 from expired session, etc.) — token stayed live but disappeared from the dashboard.   - \\
  const handle_revoke = async (id: string): Promise<boolean> => {
    set_is_revoking(id)
    try {
      const res = await csrf_fetch('/api/v3/developers/apitoken', {
        method : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({ id, revoked: true }),
      })
      if (!res.ok) {
        const __json = await res.json().catch(() => null) as { error?: string } | null
        toast.danger(__json?.error ?? 'Failed to revoke token')
        return false
      }
      set_tokens(prev => prev.filter(t => t.id !== id))
      toast.success('Token revoked')
      return true
    } catch {
      toast.danger('Network error — failed to revoke token')
      return false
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

      {/* - PAGE HEADER — compact icon+label pattern matching billing/profile so /settings/* feels       - */}
      {/* - consistent across surfaces. one-line subtitle points at the external API reference; aligned   - */}
      {/* - with the label (pl-6.5 = 16px icon + 10px gap) so it reads as part of the header block.       - */}
      <div>
        <div className="flex items-center gap-2.5">
          <Key size={16} color="currentColor" weight="Bold" className="text-foreground/45" />
          <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>
            API tokens
          </span>
        </div>
        <p className="mt-1.5 pl-6.5 text-[12px] text-foreground/35 leading-relaxed">
          Tokens for HTTP requests to api.luaegis.net. See the documentation at{' '}
          <a
            href      ="https://docs.luaegis.net/docs/api-reference"
            target    ="_blank"
            rel       ="noopener noreferrer"
            className ="text-foreground/55 underline decoration-foreground/20 underline-offset-2 hover:text-foreground/80 hover:decoration-foreground/45 transition-colors"
          >
            docs.luaegis.net
          </a>.
        </p>
      </div>

      {/* - NEW TOKEN REVEAL — shown once after generation. emerald accent for the "captured this moment" - */}
      {/* - feel; copy button sits inline; dismiss is a subtle X in the corner.                            - */}
      {new_token && (
        <Card>
          <div className="relative px-4 py-4">
            <button
              onClick    ={() => set_new_token(null)}
              aria-label="Dismiss"
              className  ="absolute top-3 right-3 w-6 h-6 rounded-md flex items-center justify-center text-foreground/25 hover:text-foreground/55 hover:bg-foreground/5 transition-colors"
            >
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
                <path d="M1 1l9 9M10 1l-9 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
            <div className="flex items-center gap-2 mb-3">
              <CheckCircle size={14} color="rgb(52,211,153)" weight="Bold" />
              <p className="text-[12.5px] font-medium text-emerald-300/90">
                Token generated &mdash; copy it now, it won&apos;t be shown again.
              </p>
            </div>
            <div className="flex items-stretch gap-2">
              <code className="flex-1 min-w-0 bg-foreground/[0.035] border border-foreground/[0.05] rounded-lg px-3 py-2.5 text-[12.5px] text-foreground/75 font-mono truncate">
                {new_token}
              </code>
              <Button
                variant ="secondary"
                size    ="sm"
                className="shrink-0"
                onPress ={copy_token}
              >
                <Copy size={13} color="currentColor" />
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* - TOKENS CARD — internal header ("Your tokens" + New token CTA) follows the billing card     - */}
      {/* - convention (Card.Header + Separator). list rows: key glyph inline next to the title (no    - */}
      {/* - bordered avatar frame), title in pure white, meta + permission indented under it.            - */}
      <Card>
        {/* - Card.Header stacks its children as a title block (column flex). wrapping in a single   - */}
        {/* - inner flex restores a horizontal label + CTA row inside the standard header padding.    - */}
        <Card.Header>
          <div className="flex items-center justify-between gap-4 w-full">
            <p className="text-[13px] font-medium text-foreground/50">Your tokens</p>
            <Button size="sm" onPress={generate_modal.open}>
              <AddSquare size={13} color="currentColor" />
              New token
            </Button>
          </div>
        </Card.Header>
        <Separator />

        {tokens.length === 0 && !is_loading_tokens ? (
          <Card.Content>
            <div className="py-10 flex flex-col items-center text-center">
              <div className="w-12 h-12 rounded-2xl bg-foreground/3 border border-foreground/5 flex items-center justify-center mb-4">
                <Key size={20} color="currentColor" weight="Bold" className="text-foreground/[0.28]" />
              </div>
              <p className="text-[14px] font-medium text-foreground/70">No tokens yet</p>
              <p className="text-[12.5px] text-foreground/35 mt-1.5 max-w-70 leading-relaxed">
                Create one to start calling the API from scripts, CI, or external tools.
              </p>
              <Button size="sm" className="mt-5" onPress={generate_modal.open}>
                <AddSquare size={13} color="currentColor" />
                New token
              </Button>
            </div>
          </Card.Content>
        ) : (
          <Card.Content className="p-0">
            <Table>
              <Table.ScrollContainer>
                <Table.Content>
                  <Table.Header>
                    <Table.Column id="name"        isRowHeader className="whitespace-nowrap">Name</Table.Column>
                    <Table.Column id="permissions"             className="whitespace-nowrap">Permissions</Table.Column>
                    <Table.Column id="prefix"                  className="whitespace-nowrap">Prefix</Table.Column>
                    <Table.Column id="added"                   className="whitespace-nowrap">Added</Table.Column>
                    <Table.Column id="action"                  className="w-10">
                      <span className="sr-only">Actions</span>
                    </Table.Column>
                  </Table.Header>
                  <Table.Body>
                    {is_loading_tokens
                      ? [...Array(3)].map((_, i) => (
                          <Table.Row key={`s${i}`} id={`s${i}`}>
                            <Table.Cell>
                              <div className="flex items-center gap-2.5">
                                <Skeleton className="w-3.5 h-3.5 rounded" />
                                <Skeleton className="w-28 h-3.5 rounded" />
                              </div>
                            </Table.Cell>
                            <Table.Cell><Skeleton className="w-24 h-3 rounded" /></Table.Cell>
                            <Table.Cell><Skeleton className="w-28 h-3 rounded" /></Table.Cell>
                            <Table.Cell><Skeleton className="w-20 h-3 rounded" /></Table.Cell>
                            <Table.Cell><Skeleton className="w-7 h-7 rounded-lg" /></Table.Cell>
                          </Table.Row>
                        ))
                      : tokens.map(token => {
                          const date_label = (() => {
                            try { return new Date(token.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) }
                            catch { return token.created_at }
                          })()
                          const is_busy = is_revoking === token.id
                          return (
                            <Table.Row key={token.id} id={token.id}>
                              <Table.Cell>
                                <div className="flex items-center gap-2.5">
                                  <Key size={14} color="currentColor" weight="Bold" className="shrink-0 text-foreground/45" />
                                  <span className="text-[13.5px] font-medium text-foreground">{token.name}</span>
                                </div>
                              </Table.Cell>
                              <Table.Cell>
                                <div className="flex items-center gap-x-3 gap-y-1 flex-wrap">
                                  {token.access.map(a => {
                                    const meta = __access_meta[a]
                                    return (
                                      <span key={a} className={cn('inline-flex items-center gap-1.5 text-[12px]', meta.text)}>
                                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', meta.dot)} />
                                        {meta.label}
                                      </span>
                                    )
                                  })}
                                </div>
                              </Table.Cell>
                              <Table.Cell>
                                <code className="text-[11.5px] text-foreground/45 font-mono">{token.prefix}</code>
                              </Table.Cell>
                              <Table.Cell>
                                <span className="text-[12px] text-foreground/45 whitespace-nowrap">{date_label}</span>
                              </Table.Cell>
                              <Table.Cell className="pr-2">
                                <button
                                  aria-label="Revoke token"
                                  onClick ={() => { set_confirm_revoke_id(token.id); confirm_modal.open() }}
                                  disabled={is_busy}
                                  className={cn(
                                    'w-8 h-8 rounded-lg flex items-center justify-center text-foreground/40 transition-colors duration-150',
                                    'hover:text-rose-300 hover:bg-rose-400/8',
                                    'disabled:opacity-40 disabled:hover:bg-transparent',
                                  )}
                                >
                                  <TrashBinMinimalistic size={14} color="currentColor" weight="Bold" />
                                </button>
                              </Table.Cell>
                            </Table.Row>
                          )
                        })}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          </Card.Content>
        )}
      </Card>

      {/* - generate token modal - */}
      <AppModal
        state={generate_modal}
        title="New token"
        size="sm"
        body_class_name="overflow-visible"
        footer={
          <>
            <Button
              slot   ="close"
              variant="secondary"
              onPress={() => {
                generate_modal.close()
                set_generate_error(null)
                set_token_name('')
                set_allowlist('')
                set_access(['read_only'])
              }}
            >
              Cancel
            </Button>
            <LoadingButton
              type      ="submit"
              form      ="generate_token_form"
              is_pending={is_generating}
            >
              Generate
            </LoadingButton>
          </>
        }
      >
        <Form
          id        ="generate_token_form"
          className ="space-y-4 px-px"
          onSubmit  ={e => { e.preventDefault(); handle_generate() }}
        >
          <TextField name="token_name" variant="secondary" isRequired className="w-full">
            <Label>Token name</Label>
            <Input
              value      ={token_name}
              onChange   ={e => { set_token_name((e as React.ChangeEvent<HTMLInputElement>).target.value); set_generate_error(null) }}
              placeholder="e.g. CI deploy pipeline"
              className  ="w-full"
            />
            <FieldError />
          </TextField>

          <TextField name="allowlist" variant="secondary" className="w-full">
            <Label>Allowlist IPs</Label>
            <TextArea
              value      ={allowlist}
              onChange   ={e => set_allowlist((e as React.ChangeEvent<HTMLTextAreaElement>).target.value)}
              placeholder={`192.168.1.1\n10.0.0.0/8`}
              rows       ={3}
              className  ="w-full resize-none"
            />
            <Description>Optional — one IP or CIDR per line. Empty = no restriction; non-empty = client IP must match (exact or IPv4 CIDR).</Description>
          </TextField>

          <div className="space-y-1.5">
            <label className="text-[12px] text-foreground/40">Access</label>
            <div className="space-y-1">
              {__access_order.map(value => {
                const meta    = __access_meta[value]
                const checked = access.includes(value)
                return (
                  <button
                    key      ={value}
                    type     ="button"
                    onClick  ={() => toggle_access(value)}
                    className={cn(
                      'flex items-start gap-3 w-full px-3 py-2.5 rounded-xl border text-left transition-colors',
                      checked
                        ? 'border-foreground/20 bg-foreground/5'
                        : 'border-transparent hover:bg-foreground/3',
                    )}
                  >
                    <span className={cn(
                      'mt-0.5 w-3.5 h-3.5 rounded shrink-0 border flex items-center justify-center transition-colors',
                      checked ? 'bg-foreground/80 border-foreground/80' : 'border-foreground/20',
                    )}>
                      {checked && (
                        <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
                          <path d="M1 4L3 6L7 2" stroke="var(--color-background)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', meta.dot)} />
                        <span className={cn('text-[13px] leading-none', checked ? meta.text : 'text-foreground/80')}>
                          {meta.label}
                        </span>
                      </span>
                      <span className="text-[11.5px] text-foreground/35 block mt-1 leading-snug">{meta.desc}</span>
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
                const ok = await handle_revoke(confirm_revoke_id)
                if (!ok) return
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
