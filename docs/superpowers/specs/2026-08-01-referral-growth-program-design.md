# Referral growth program design

**Date:** 2026-08-01

**Status:** Approved direction, pending written-spec review

**Scope:** Lua Aegis platform referrals for acquiring developer accounts and paid plan customers

## Summary

Lua Aegis already has a double-sided referral program. A referred account receives bonus obfuscations and a first-purchase discount, while the referrer receives store credit and bonus obfuscations after the referred account completes a purchase. The existing system also has milestone rewards, a leaderboard, set-once attribution, and basic self-referral protection.

The next version turns that foundation into a visible reward ladder. Every account starts as a standard referrer. A referrer who produces five legitimate customers becomes eligible for manual review. Approved referrers become verified affiliates and earn cash commission on the first three successful Lua Aegis plan payments made by each newly referred customer.

This structure serves three acquisition goals without paying for empty signups:

- New developers get an immediate product benefit and a clear purchase incentive.
- Existing customers can reduce the cost of their own plan through store credit.
- Proven creators and community owners can unlock cash earnings.

Cash rewards never activate automatically. They require legitimate paid customers, an account review, a maturation period, and an operator-approved payout.

## Goals

- Increase referred developer signups.
- Convert referred signups into paying plan customers.
- Give creators and community owners a reason to promote Lua Aegis repeatedly.
- Make the reward path understandable from one dashboard page.
- Keep acquisition cost bounded and measurable.
- Prevent self-referrals, coordinated account farming, refund abuse, and cash double-spending.
- Preserve the existing separation between platform Referrals and project-level Invite Rewards.

## Non-goals

- Paying for a signup, Discord join, project creation, key generation, or free obfuscation.
- Giving every referrer immediate access to cash payouts.
- Paying lifetime commission.
- Creating custom HTML or arbitrary affiliate landing pages.
- Replacing Invite Rewards, marketplace referrals, or project-specific community campaigns.
- Automating external cash transfers in the first release.
- Introducing a permanent free paid plan as a referral reward.

## Considered approaches

### Signup-first rewards

This approach would grant a free paid-plan trial or a high-value reward immediately after signup. It would create the largest signup spike, but it would also make throwaway accounts valuable before Lua Aegis receives revenue. Device rotation, VPNs, and Discord account trading would turn enforcement into an expensive arms race.

This approach is rejected.

### Verified affiliates only

This approach would make the program application-only and pay commission only to approved creators. It would be easy to control, but ordinary customers would have no reason to share Lua Aegis and the program would lose its viral entry point.

This approach is not selected as the default.

### Reward ladder

This approach starts with low-risk product rewards, exposes progress toward affiliate eligibility, and unlocks cash only after a referrer has produced five legitimate customers and passed review. It combines broad participation with controlled cash access.

This is the selected approach.

## Program economics

### Referred customer offer

A newly attributed account receives:

- 20 bonus obfuscations after successful account creation and identity verification.
- 20% off the first Lua Aegis plan payment.

The discount replaces the current 15% referral discount. It is consumed atomically by the existing checkout reservation flow and cannot be restored after a completed purchase or refund.

The bonus and discount are granted only once. Later referral links cannot replace the original attribution.

For the initial release, identity verification means a linked Discord identity that has not already received a referral signup bonus. An account can remain attributed without Discord, but the signup bonus stays locked until this check passes. Payment qualification still uses the payer and transaction checks described below.

### Standard referrer rewards

For each referred account that completes its first successful Lua Aegis plan payment, a standard referrer receives:

- $1.00 in Lua Aegis store credit.
- 10 bonus obfuscations.

Existing milestone credit remains in place:

| Qualified customers | One-time bonus credit |
|---:|---:|
| 3 | $2.00 |
| 5 | $3.00 |
| 10 | $5.00 |
| 25 | $10.00 |

The five-customer milestone also makes the referrer eligible to apply for verified affiliate status. Eligibility is not approval.

Store credit continues to cover at most 50% of a Lua Aegis plan checkout. It is never withdrawable as cash.

### Verified affiliate rewards

An approved affiliate earns 10% of the amount Lua Aegis actually captures from each of the first three successful plan payments made by an eligible referred customer.

Commission rules:

- Only referrals attributed after affiliate approval enter the cash program.
- The commission base is the captured `payments.amount_cents` value after discounts and store credit.
- A completed one-time purchase, subscription payment, or renewal can count as one payment.
- Test payments, failed payments, free grants, invite-code redemptions, storefront purchases, taxes, credits, and refunded amounts do not produce commission.
- Each provider transaction can create at most one commission entry.
- Cash commission replaces the standard $1.00 credit for that referral. The two rewards never stack.
- The affiliate still receives the standard 10 bonus obfuscations on the referred customer's first successful payment.
- Cash-eligible referrals still count toward milestones and can trigger the existing one-time milestone credit. Milestone credit remains non-withdrawable and is never paid per billing event.
- Commission stops after the third successful eligible payment from that customer.
- Commission is recorded immediately as pending, matures after 30 days, and becomes withdrawable only if the payment remains valid.

The three-payment limit rewards affiliates for bringing customers who stay, while keeping Lua Aegis's acquisition cost finite.

### Cash withdrawal

- Minimum matured balance: $20.00.
- An affiliate can have only one pending withdrawal request at a time.
- Payout requests reserve the requested balance atomically.
- An operator reviews and settles the transfer manually in the first release.
- The payout record stores the provider and external transfer reference.
- A failed payout releases the reserved amount back to the affiliate wallet.
- A paid payout is immutable except for an explicit reversal entry.

The wallet, append-only ledger, payout reservation, and settlement behavior should follow the existing Invite Rewards economy pattern rather than introduce a second balance-mutation pattern.

## Program states

### Referral lifecycle

Each referred account moves through these states:

1. `pending`: account attribution exists, but no qualifying payment has completed.
2. `qualified`: the first eligible payment completed and the standard reward or first affiliate commission was created.
3. `reversed`: the qualifying payment was refunded, charged back, or determined to be abusive.

Additional payment commissions are separate ledger entries. They move through `pending`, `matured`, `reserved`, `paid`, or `reversed` without changing the original attribution.

### Affiliate lifecycle

An account moves through these states:

1. `standard`: default state for every account.
2. `eligible`: at least five qualified customers whose first payment has remained non-refunded for 30 days.
3. `under_review`: the account submitted an affiliate application.
4. `verified`: an operator approved cash commission.
5. `suspended`: new cash earnings and withdrawals are frozen while an issue is reviewed.
6. `rejected`: the application was denied; the account remains able to use standard referral rewards.

A suspended or rejected account never loses legitimate standard referral access. An operator must record a reason for every review decision and status change.

## Attribution and eligibility

- Attribution remains first-touch and set-once.
- The referral code survives the sign-in and Discord OAuth round trip through the existing referral cookie.
- A person cannot refer the same Lua Aegis account more than once.
- The same Discord identity cannot be used as both referrer and referred customer.
- Cash eligibility is based on the affiliate status at the time the referred account is attributed. Approval is not retroactive.
- Referrals attributed while an affiliate is suspended enter the standard reward program and never become retroactively cash eligible.
- A referral remains attached if the customer waits before purchasing.
- Leaderboards count non-reversed qualified customers, not raw signups.
- Affiliate commissions count only platform plan payments. They do not apply to revenue earned by Lua Aegis customers through their own storefronts.

## Abuse prevention

### Hard blocks

The system rejects or excludes:

- Self-referral by account or Discord identity.
- Reuse of a payment provider transaction.
- Test, zero-value, failed, refunded, or charged-back payments.
- A commission that exceeds the configured percentage or the captured amount.
- More than three commissions for one referred customer.
- Withdrawal above the matured wallet balance.
- A second pending withdrawal for the same affiliate.
- Any direct client attempt to set affiliate status, commission values, maturation dates, or wallet balances.

### Risk signals

Cash activity is scored using server-known signals. The first release should use data already available in authentication and billing wherever possible:

- Matching or repeatedly reused Discord identities.
- Matching normalized payer identities from the payment provider.
- Repeated signup or checkout network prefixes.
- Unusual signup-to-purchase timing.
- Referral velocity inconsistent with the affiliate's history.
- High refund, chargeback, or failed-payment rates.
- Dense clusters of accounts that share several signals.

Signals must be stored as hashes or bounded audit metadata when the raw value is not needed. The risk system must not expose payer identifiers, network data, or internal detection rules to affiliates or public leaderboards.

### Review behavior

Risk signals should normally quarantine cash rather than reject the referred customer. A legitimate customer must still receive the plan they paid for.

- Low risk: commission follows the normal 30-day maturation path.
- Medium risk: commission remains pending and enters an operator review queue.
- High risk: affiliate cash earning and withdrawal are suspended; the customer purchase remains valid unless the payment itself fails.

The operator can approve, reject, suspend, reinstate, or reverse. Every action requires an audit reason. Reversals use compensating ledger entries; balances are never repaired with an untracked raw update.

## User experience

### Referral entry point

The current referral link remains the canonical link:

```text
https://luaegis.net/join?ref=CODE
```

The join experience should state the offer before authentication:

> Join Lua Aegis with this invite and get 20 bonus obfuscations plus 20% off your first plan.

The page may show the referrer's public account name and avatar. It must not render arbitrary affiliate HTML, scripts, or unsanitized marketing copy.

### Referral dashboard

`Settings -> Referral` remains the program home. It should show:

- Current tier and affiliate status.
- A clear next action, such as `2 more customers to unlock affiliate review`.
- Referred signups, qualified customers, and reversed referrals.
- Store credit and bonus obfuscations for standard referrers.
- Pending, matured, reserved, paid, and reversed commission for verified affiliates.
- The first three payment positions for each cash-eligible customer without exposing private customer data.
- Milestone progress.
- Weekly and all-time qualified-customer leaderboards.
- A withdrawal control when the matured balance reaches $20.00.
- A compact share kit with the referral link, code, and prewritten English copy for Discord and social posts.

The interface must not promise that an `eligible` account will be approved. It must also distinguish pending commission from withdrawable money.

### Affiliate application

An eligible account submits:

- Primary promotion channel.
- Public Discord server, social profile, website, or other traffic source.
- A short description of how Lua Aegis will be promoted.
- Agreement to the referral and payout rules.

The review page shows the account's qualified count, refund rate, payment risk summary, traffic source, and prior decisions. It does not reveal raw payment or identity data beyond what the operator needs.

### Leaderboard campaigns

The evergreen leaderboard ranks qualified, non-reversed customers and does not pay cash by default. A time-limited contest can add a fixed prize pool only when an operator creates a campaign with explicit start, end, budget, eligibility, and settlement rules. This keeps promotional spending separate from permanent referral economics.

## Architecture

The feature remains split into focused units:

- Referral configuration owns reward percentages, thresholds, maturation days, and program limits.
- Attribution attaches a new account to a referrer exactly once.
- Payment qualification consumes verified billing events and creates idempotent reward or commission entries.
- Affiliate review owns applications and state transitions.
- Risk evaluation records decisions and review reasons without granting or mutating balances directly.
- The affiliate wallet owns cash balances through an append-only ledger.
- Payout management atomically reserves matured balance and records manual settlement.
- Dashboard controllers return the caller's own referral, affiliate, wallet, and payout state through canonical API envelopes.
- Admin controllers require an explicit platform-admin authorization path and write audit records for every decision.

Cross-unit communication should use identifiers and immutable event facts. Billing remains the authority for captured, refunded, and charged-back payments. Referral code must never grant a plan or mark a payment successful by itself.

## Data flow

### Standard referral

1. A visitor opens a referral link.
2. The server stores the code through the existing set-once referral flow.
3. The visitor creates and verifies an account.
4. Attribution grants the new-user product bonus and first-purchase discount.
5. The customer completes a real Lua Aegis plan payment.
6. Billing confirms and persists the captured payment.
7. Referral qualification creates the standard reward exactly once.
8. The dashboard refreshes counts, credit, milestone progress, and leaderboard position.

### Verified affiliate referral

1. A verified affiliate refers a new account.
2. Attribution stamps that referral as cash eligible under the affiliate program version active at that moment.
3. Each eligible captured payment emits an idempotent commission fact.
4. The commission engine calculates 10% from the captured amount and appends a pending wallet entry.
5. After 30 days, valid entries become matured.
6. A refund or chargeback appends a reversal and removes the corresponding amount from available balance.
7. The affiliate requests a withdrawal after matured balance reaches $20.00.
8. The payout reservation atomically moves the amount out of available balance.
9. An operator sends the payment and records the transfer reference, or marks the payout failed and releases the reservation.

## Error handling and recovery

- Referral attribution remains best effort and must never break account creation.
- A payment must still grant the purchased plan if referral settlement fails after billing success.
- Failed referral settlement is logged with an idempotency key and retried from the persisted payment event.
- Duplicate webhook or capture callbacks return the previously settled result without creating another commission.
- If a wallet mutation fails, no payout or balance response should claim success.
- A failed external payout returns reserved money through the atomic settlement path.
- Refund processing remains safe even when the original commission is pending, matured, reserved, or paid. A paid commission reversal can create a negative wallet balance, which blocks new withdrawals until future earnings cover it.
- Public error messages remain generic. Detailed risk reasons and payment identifiers stay in operator-only audit records.

## Metrics and launch criteria

The program should report:

- Referral link visits.
- Referred account creations.
- Verified referred accounts.
- First eligible payments.
- Referral visit-to-signup and signup-to-paid conversion.
- Qualified customers per referrer.
- Affiliate application approval rate.
- Commission created, matured, reversed, and paid.
- Refund and chargeback rate by acquisition source.
- Total referral cost divided by captured referral revenue.
- Thirty-, sixty-, and ninety-day retained revenue from referred customers.

Raw signup count is not the primary success metric. The primary metric is non-refunded captured revenue from referred customers after referral cost.

Initial rollout should remain limited to standard referrals until the following pass:

- Payment idempotency tests.
- Commission cap and three-payment-limit tests.
- Refund and chargeback reversal tests for every wallet state.
- Concurrent maturation and withdrawal tests.
- Affiliate review authorization tests.
- Cross-account data isolation tests.
- Rate-limit and repeated-submission tests.
- Dashboard tests that clearly distinguish pending and matured balances.
- End-to-end tests for one standard referral and one verified affiliate referral.

Cash affiliate status can then be enabled for a small manually selected cohort before general applications open.

## Security and privacy constraints

- All reward calculations run server-side from persisted billing data.
- All monetary values use integer cents.
- Balance mutations use atomic database functions and append-only ledger entries.
- Affiliate and payout state cannot be accepted from client-supplied authority fields.
- Payer details, network signals, and risk rules never appear in public APIs.
- Operator endpoints require platform-admin authorization and audit logging.
- Referral endpoints retain rate limits and canonical `ok_response`, `msg_response`, or `err_response` envelopes.
- New database work must use an additive migration after `npm run db:backup`; no existing migration is edited.
- No destructive database operation is required by this design.

## Rollout

1. Correct refund reversal for the existing standard referral reward and add the missing audit path.
2. Increase the new-customer first-purchase discount from 15% to 20%.
3. Add program-version stamping so future reward changes do not rewrite historical economics.
4. Add affiliate application and operator review states.
5. Add the affiliate commission ledger, maturation, reversal, and payout reservation by following the existing Invite Rewards wallet pattern.
6. Update the referral dashboard and join experience.
7. Run the full standard-referral flow with cash affiliates disabled.
8. Enable verified affiliates for a small reviewed cohort.
9. Measure 30-day refund rate, acquisition cost, and retained revenue before opening applications broadly.

## Acceptance criteria

- A referred customer receives the advertised one-time bonus and discount exactly once.
- A standard referrer receives one standard reward only after the first successful eligible plan payment.
- Five valid customers make an account eligible for review without automatically approving it.
- A verified affiliate earns exactly 10% of captured amount on at most three eligible payments per newly referred customer.
- Standard credit and cash commission never stack for the same qualifying referral.
- Cash commission does not apply retroactively.
- Pending cash is unavailable for withdrawal for 30 days.
- Refunds and chargebacks reverse the associated reward or commission exactly once.
- A withdrawal below $20.00 or above matured balance is rejected.
- Concurrent requests cannot duplicate commission or overspend the wallet.
- Public leaderboards exclude raw signups and reversed referrals.
- Customers keep valid purchases even when affiliate risk review freezes commission.
- Every affiliate decision, manual adjustment, reversal, and payout settlement has an operator-visible audit record.
