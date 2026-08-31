'use client'

// - inert visual repro of the owner's reward ledger (the wallet block inside                            - \\
// -  app/(dashboard)/rewards/elements/invite_rewards_overview.tsx) for the marketing Invite composite.   - \\
// -  the real block reads the ledger over an authenticated fetch, so this rebuilds it with fixed rows on - \\
// -  the genuine HeroUI Card and Table. every reward type the product supports appears exactly once, so  - \\
// -  the surface answers "what can I actually pay people with" at a glance. dark-locked.                 - \\
import { Card }               from '@hui-component/card'
import { Table }              from '@hui-component/table'
import { public_asset_path }  from '@/lib/public_asset_url'

// - demo avatars, keyed by hand rather than hashed: this repro has a fixed cast, so a stable index is - \\
// -  clearer than reproducing the overview's seed hash.                                                - \\
const __rows = [
  { id: 'l1', user: 'ravenbyte',   avatar: 1, reward: '+7 whitelist days', kind: 'Whitelist', when: 'just now' },
  { id: 'l2', user: 'kaizo.dev',   avatar: 3, reward: 'Free key · Atomic Hub', kind: 'Key',   when: '12m ago'  },
  { id: 'l3', user: 'nullpointer', avatar: 5, reward: 'Rp195.000 cash',    kind: 'Cash',      when: '1h ago'   },
  { id: 'l4', user: '7M Context',  avatar: 2, reward: 'Discord role · VIP', kind: 'Role',     when: '3h ago'   },
  { id: 'l5', user: 'shadowByte',  avatar: 4, reward: '+250 points',        kind: 'Points',    when: '5h ago'   },
]

/**
 * @description small round demo avatar for a ledger row, drawn from the bundled gradient templates.
 * @param {{ index: number; name: string }} props the template index and the row's display name
 * @returns {JSX.Element}
 */
function Avatar({ index, name }: { index: number; name: string }) {

  return (
    <span className="inline-flex size-[22px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-foreground/[0.08]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={public_asset_path(`/assets/avatar/template/${index}.png`)} alt={name} className="h-full w-full object-cover" />
    </span>
  )

}

/**
 * @description inert reproduction of the invite reward ledger for the marketing composite — who earned
 *   what, in which reward type, and how recently.
 * @returns {JSX.Element}
 */
export function InvitePreviewLedger() {

  return (
    // - opaque panel, not a bare stack: this surface OVERLAPS the invite page behind it, and loose text - \\
    // -  on a transparent background would read as two pages printed on top of each other.               - \\
    <div className="dark w-[1000px] space-y-3 rounded-[28px] bg-background p-5 text-foreground ring-1 ring-white/10 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.85)]">

      <div>
        <p className="text-[15px] font-normal text-foreground/95" style={{ letterSpacing: '-0.2px' }}>Rewards paid</p>
        <p className="mt-0.5 text-[12px] text-foreground/40">Settled automatically the moment an invite qualifies — you never approve one by hand.</p>
      </div>

      <Card>
        <Card.Content className="p-0">
          <Table>
            <Table.ScrollContainer>
              <Table.Content aria-label="Rewards paid">
              <Table.Header>
                <Table.Column id="user" isRowHeader className="whitespace-nowrap">Inviter</Table.Column>
                <Table.Column id="reward"             className="whitespace-nowrap">Reward</Table.Column>
                <Table.Column id="kind"               className="whitespace-nowrap">Type</Table.Column>
                <Table.Column id="status"             className="whitespace-nowrap">Status</Table.Column>
                <Table.Column id="when"               className="whitespace-nowrap">When</Table.Column>
              </Table.Header>
              <Table.Body>
                {__rows.map(r => (
                  <Table.Row key={r.id} id={r.id}>
                    <Table.Cell>
                      <div className="flex items-center gap-2">
                        <Avatar index={r.avatar} name={r.user} />
                        <span className="text-[13.5px] font-medium text-foreground">{r.user}</span>
                      </div>
                    </Table.Cell>
                    <Table.Cell><span className="whitespace-nowrap text-[12px] text-foreground/60">{r.reward}</span></Table.Cell>
                    <Table.Cell><span className="text-[12px] text-foreground/45">{r.kind}</span></Table.Cell>
                    <Table.Cell>
                      <span className="whitespace-nowrap rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-400">Paid</span>
                    </Table.Cell>
                    <Table.Cell><span className="whitespace-nowrap text-[12px] text-foreground/45">{r.when}</span></Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
              </Table.Content>
            </Table.ScrollContainer>
          </Table>
        </Card.Content>
      </Card>

    </div>
  )

}
