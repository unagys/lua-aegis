# Referral dashboard polish

## Scope

Polish `/settings/referral` without changing referral rules, API contracts, application behavior, payout behavior, or persisted data. The page should feel like a compact operational dashboard and remain consistent with the surrounding Settings pages.

## Problems in the current page

- The page stacks too many full-width cards, which makes related information feel disconnected and produces a long, repetitive scroll.
- Four separate statistic cards add visual weight without adding meaning.
- The invite link, the page's primary action, has less emphasis than passive metrics.
- Affiliate progress and milestones describe the same journey but live in separate sections.
- The leaderboard empty state occupies a large card without giving the user a useful next step.
- Six tutorial rows repeat details that can be explained in three steps and one policy note.
- Repeated icons, separators, rounded cards, and low-contrast labels flatten the hierarchy instead of clarifying it.

## Design direction

Use a compact, utilitarian treatment inspired by operational tools such as Stripe and Linear. The page should rely on alignment, grouping, and type weight rather than decoration. It will not use gradients, glow effects, decorative badges, oversized radii, or ornamental motion.

The page keeps the existing product tokens, font, HeroUI components, and Solar icons. Major containers use the same card treatment as the rest of Settings. Motion is limited to functional feedback such as the copy state and progress updates.

## Page structure

1. A plain page heading and a short description establish context without an icon-led indent.
2. A primary invite panel contains the referral URL, copy action, and a concise explanation of the reward exchange.
3. A single summary strip contains invited users, qualified referrals, store credit, and bonus obfuscations. Dividers replace four separate cards.
4. The main content uses a responsive 60/40 grid:
   - The wider column combines verified-affiliate progress, milestones, application or payout controls, cash balances, and recent cash activity.
   - The narrower column contains the leaderboard and a compact explanation of the referral flow.
5. Below the desktop breakpoint, the grid becomes one column and preserves the same reading order.

## Component behavior

The page will reuse the current `Card`, `Button`, `Input`, `Skeleton`, `Tabs`, and toast components. No new component system or dependency is needed.

- The copy button keeps its success state and disabled state.
- The summary strip uses tabular figures and clear labels. Loading placeholders must preserve its layout.
- Affiliate progress uses the existing server-provided percentage and exposes progress semantics to assistive technology.
- Milestones sit directly below progress and mark reached, next, and later rewards without relying on color alone.
- Affiliate application, review, suspension, rejection, verified payout, and ledger states keep their current conditions and handlers.
- The leaderboard keeps the weekly and all-time range control. Its empty state includes a short prompt to share the invite link.
- The explanation is reduced to three numbered steps. Fraud, refund, chargeback, and program-separation rules move into a quieter policy note underneath.

## Data and error handling

The existing requests remain unchanged:

- `/api/v3/referrals` supplies the invite link, statistics, milestones, affiliate state, and cash balances.
- `/api/v3/referrals/leaderboard` supplies the selected leaderboard range.
- `/api/v3/referrals/affiliate/ledger` supplies cash activity for non-standard affiliate accounts.
- Existing CSRF-protected application and payout requests remain unchanged.

An overview failure continues to show a recovery message without inventing progress or reward values. Leaderboard failure keeps a local empty state and must not block the invite link or account statistics. Copy failure continues to tell the user to copy manually.

## Responsive and accessibility requirements

- No horizontal overflow at 375, 768, 1024, or 1440 pixels.
- Interactive targets remain at least 40 pixels high on compact desktop layouts and 44 pixels high where the mobile layout allows it.
- The invite input keeps an accessible label and selects its contents on focus.
- Progress has an accessible name, minimum, maximum, and current value.
- Reached milestones include an icon or text treatment in addition to color.
- Keyboard focus remains visible for copy, range tabs, application fields, and payout controls.
- Reduced-motion preferences disable nonessential transitions.

## Verification

- Run the package TypeScript check after deleting `tsconfig.tsbuildinfo` if type changes occur.
- Run targeted linting for the referral page.
- Run `git diff --check`.
- Review the final diff for accidental referral-rule, request, or response-shape changes.
- Run the repository security review and code review checks on the changed file.
- Inspect `/settings/referral` at 375, 768, 1024, and 1440 pixels, including loading, overview-error, empty-leaderboard, standard affiliate, and any locally available affiliate states.

## Acceptance criteria

- The invite link is the clearest action on the page.
- Passive metrics read as one summary instead of four competing cards.
- Affiliate progress and milestones read as one task.
- Desktop users can scan the useful content without moving through a long stack of equal-weight cards.
- Mobile users get the same information in a clear single-column order.
- Existing referral, affiliate, payout, and ledger behavior remains intact.
