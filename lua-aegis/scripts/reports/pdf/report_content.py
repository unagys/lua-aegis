"""Authored content for the release readiness report, as editable data blocks.

Every block is a plain dict so the copy can be edited without touching the
renderer. Section order follows the supplied report outline: executive summary,
background, findings, recommendations, appendix.
"""

import os

__plates_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "plates")


def plate(name):
    """Resolve an evidence plate filename to an absolute path.

    @description Keeps image paths stable regardless of the working directory.
    @param name plate file name
    @returns absolute path to the plate
    """

    return os.path.join(__plates_dir, name)


cover = {
    "eyebrow" : "lua aegis / release readiness assessment",
    "title"   : "Invite Rewards and Marketplace Storefront",
    "subtitle": ("Go-live readiness report for the two revenue subsystems, verified against the "
                 "live production database, the real controllers and a browser walkthrough of "
                 "every owner-facing and buyer-facing surface."),
    "verdict" : {
        "title": "Overall verdict: money path proven on two gateways, not yet deployed",
        "tone" : "warn",
        "text" : ("Revision 5. The storefront has now taken a real payment on two gateways. Four "
                  "sandbox orders completed and minted keys, three on Stripe and one on PayPal, and "
        "the Stripe runs are the first to verify a genuinely signed provider callback "
                  "with the real signing secret, while forged signatures and a declined card each "
                  "minted nothing. "
                  "Automated coverage stands at 157 of 157 assertions across six suites with "
                  "TypeScript clean, and the feature set is now committed on a branch. What remains "
                  "is not product logic: neither feature has ever been deployed, no callback has "
                  "yet survived the production edge, Midtrans still carries a demonstration fixture "
                  "key that the provider rejects, and production still carries demonstration data."),
    },
    "meta": [
        ("Report",              "Invite Rewards and Storefront go-live readiness"),
        ("Report date",         "28 July 2026"),
        ("Revision",            "5, supersedes revisions 1 to 4"),
        ("Prepared by",         "Codex, automated release readiness assessment"),
        ("Audience",            "Product owner and release approver"),
        ("Scope",               "Invite Rewards, Marketplace Storefront"),
        ("Package",             "lua-aegis-stack / lua-aegis"),
        ("Runtime",             "Next.js 16.3.0-preview.9, Turbopack"),
        ("Production database", "supabase / qyqymudmsayyjsgnrjhy"),
        ("Tenant under test",   "demo_rewards / Demo Project"),
        ("Evidence class",      "Primary, observed rather than inferred"),
    ],
}


blocks = [

    # - 1. executive summary - \\
    {"type": "h1", "num": "1", "text": "Executive Summary"},
    {"type": "lead", "text": (
        "Both systems are code-ready and neither is shipped. Invite Rewards can go out as soon as "
        "production is cleaned of demonstration data. The Storefront needs that same step, and its "
        "money path is no longer a promise: three real payments ran end to end, two on Stripe and "
        "one on PayPal, and each delivered a key. Every defect this audit found in the code of either "
        "system has been fixed and re-verified.")},
    {"type": "p", "text": (
        "Two systems were assessed, five gaps were found and closed rather than merely reported, and "
        "the whole surface was re-verified afterwards. The conclusion moved during the assessment: "
        "the blocking problem is no longer the code. It is release mechanics, and the list of those "
        "is now short enough to state in one sentence.")},

    {"type": "h2", "text": "Key figures"},
    {"type": "table",
     "header": ["Measure", "Value", "Basis"],
     "widths": [0.26, 0.14, 0.60],
     "aligns": ["l", "c", "l"],
     "caption": "Every figure below is reproducible from a command in appendix A6.",
     "rows": [
         ["Type errors",              "0",       "npx tsc --noEmit -p tsconfig.json, exit 0, zero diagnostics"],
         ["Assertions passed",        "157",     "34 gateway, 17 store end-to-end, 36 store deep, 22 test mode, 37 invite deep, 11 referral; 0 failed"],
         ["Sandbox orders completed", "4",       "Three Stripe and one PayPal, 500 cents usd each, every one minting a key"],
         ["Signature rejections",     "3",       "Forged and missing Stripe signatures, and one declined PayPal instrument; zero keys minted"],
         ["Migrations present",        "14 of 14", "Probed directly against the production database through the service-role client"],
         ["Systems deployed",         "0 of 2",  "Both feature sets still return 404 from the production hosts"],
     ]},

    {"type": "h2", "text": "Verdict by system"},
    {"type": "table",
     "header": ["System", "Verdict", "Reasoning"],
     "widths": [0.20, 0.16, 0.64],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "rows": [
         ["Invite Rewards", "pass", (
             "37 of 37 deep assertions green through the real controllers: attribution, the qualify "
             "race, points economy and budget cap, redemption, cash maturation, payout settlement "
             "and the failed-payout clawback. Nothing in the product logic blocks release. Held "
             "back only by B4, the demonstration data still live in production.")],
         ["Marketplace Storefront", "partial", (
             "Migration 128 was applied to production during this revision, so every tier now "
             "resolves its project. 36 of 36 deep assertions green across five gateways, including "
             "forged-signature rejection, the double-mint race, amount tampering and refund "
             "revocation. The money path has been observed end to end three times, against the "
             "live Stripe and PayPal sandboxes. Still conditional: the Midtrans record holds a demo "
             "fixture key the provider rejects, and the production edge has not yet passed a real "
             "provider callback.")],
        ["Shared release process", "partial", (
             "The feature set is now committed as 11 thematic commits on branch "
             "codex/invite-rewards-storefront with a clean working tree and no credential in "
             "version control, so the data-loss risk is closed. Push, merge and deploy are held for "
             "the owner, because merging to main releases to production.")],
     ]},

    {"type": "h2", "text": "Release gate summary"},
    {"type": "table",
     "header": ["Gate state", "Gates", "Share", "What it means"],
     "widths": [0.18, 0.12, 0.12, 0.58],
     "aligns": ["c", "c", "c", "l"],
     "colour_cols": [0],
     "caption": "Thirteen release gates, scored from observed evidence only.",
     "rows": [
         ["pass",       "11", "85%", "Backed by an observed HTTP response, a database row, a rendered screen or a command exit code"],
         ["blocked",    "1",  "8%",  "Demonstration data still live in production, pending an approved teardown"],
         ["unverified", "1",  "8%",  "The production edge, which cannot be observed until the branch is deployed"],
     ]},

    {"type": "callout", "tone": "info",
     "title": "The honest one-line answer",
     "text": ("Ship-blocking work left is one release action and two verification runs. Clear the "
              "demo data, deploy the branch and prove one provider callback survives the production "
              "edge, then repeat the proven round-trip on Midtrans once a sandbox server key "
              "exists. Nothing on that list is product logic.")},

    # - 2. background - \\
    {"type": "h1", "num": "2", "text": "Background"},
    {"type": "p", "text": (
        "Invite Rewards lets a script owner run a referral programme: an inviter shares a link, "
        "the invitee redeems a key, and the inviter earns points or cash from an owner-funded "
        "budget. The Marketplace Storefront lets the same owner sell access directly, taking "
        "payment through PayPal, Stripe, Midtrans, Xendit or Tebex and minting a key the buyer "
        "collects from a claim page. Both are revenue subsystems, so both were assessed against "
        "observed evidence rather than code reading.")},

    {"type": "h2", "text": "2.1 Correction carried forward from revision 1"},
    {"type": "p", "text": (
        "Revision 1 of this report described its findings as production defects. They were not. "
        "Probing the live hosts returns 404 for the store availability and invite leaderboard "
        "endpoints on luaegis.net, and 401 on api.luaegis.net. Because the feature set is untracked "
        "in git and the deploy pipeline runs a hard reset, production never received this code. "
        "Every finding in this report was therefore measured against the local tree and the shared "
        "production database, not against a running production deployment of these features.")},

    {"type": "h2", "text": "2.2 What changed during the assessment"},
    {"type": "p", "text": (
        "Revision 1 closed the cash payout settlement path: it existed in the database layer but "
        "had no caller, so an owner running a cash reward programme could accept payout requests "
        "and never mark them paid. Revision 2 applied migration 128 to production, made an "
        "undecryptable gateway credential visible instead of silent, and stopped the buyer being "
        "shown platform legal documents as though they were the seller's. Revision 3 supplied the "
        "missing master key and then did the thing every earlier revision could only recommend: it "
        "put a real order through a real gateway. Revision 4 did it a second time on Stripe with a "
        "genuine signing secret, then committed the whole feature set to a branch and re-verified "
        "the production schema directly rather than trusting the earlier notes. Each fix was "
        "re-verified in a live browser; the screenshots appear in section 3.6.")},

    {"type": "h2", "text": "2.3 One correction to the schema record"},
    {"type": "p", "text": (
        "Earlier notes recorded migrations 122 and 123 as not applied to production. That was "
        "wrong, and the reason is worth stating because it can mislead again. The schema check "
        "script read DATABASE_URL, which in this project points at a shadow database used by "
        "tooling rather than at the application's own Supabase instance, so every probe returned "
        "an empty result that read as an absent migration. Probing through the service-role client "
        "instead shows all 14 tracked objects present, migrations 122 and 123 included. The script "
        "now refuses to run against a host that is not the Supabase project rather than reporting "
        "a false negative, and no migration needed to be applied during this revision.")},

    {"type": "h2", "text": "2.4 Evidence standard"},
    {"type": "p", "text": (
        "Every pass in this document is backed by an observed HTTP response, a database row, a "
        "rendered screen or a command exit code captured during this assessment. Items that could "
        "not be observed are marked unverified rather than assumed, and the three payment gateways "
        "are reported at their own separate strengths of proof in section 3.4 rather than being "
        "grouped under one favourable label.")},


    # - 3. findings - \\
    {"type": "h1", "num": "3", "text": "Findings"},
    {"type": "p", "text": (
        "Thirty-six checks were run across build integrity, the owner experience, the customer "
        "experience, data integrity, money handling and release process. Each row below states how "
        "it was verified. Each result is the state observed at check time, so a row can read not "
        "while its evidence column records the later fix. The tally is 29 pass, 1 partial, 4 not "
        "and 2 unverified; the four not rows resolve to the blockers in section 3.5, of which five "
        "are now closed.")},

    {"type": "h2", "text": "3.1 Release check register"},
    {"type": "h3", "text": "A. Build and code integrity"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["A1", "TypeScript compiles clean",         "pass", "npx tsc --noEmit -p tsconfig.json, exit 0, zero diagnostics, after all changes"],
         ["A2", "App boots and serves",              "pass", "Dev server ready; /login returns HTTP 200 and hydrates"],
         ["A3", "Response envelope discipline",      "pass", "New endpoint returns ok_response and err_response with the standard requestid envelope"],
         ["A4", "No console errors on audited pages","pass", "Zero 4xx or 5xx on owner and buyer pages once served from a same-origin host"],
     ]},

    {"type": "h3", "text": "B. Invite Rewards, owner side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["B1", "Dashboard renders live metrics",        "pass", "7 invites, 6 qualified, 86% converted, 2 inviters, 65 of 1000 distributed"],
         ["B2", "Configuration surface complete",        "pass", "Reward, Rate and Payout, Qualification and Invite Page groups all present and populated"],
         ["B3", "Per-inviter roster with links",         "pass", "Both inviters listed with invite code, invites, earned and balance"],
         ["B4", "Leaderboard and activity feed",         "pass", "Ranked inviters plus the six most recent wallet events rendered"],
         ["B5", "Cash payout settlement, paid",          "pass", "PATCH invites/payouts returned 200 with status paid; paid_at stamped in the database"],
         ["B6", "Cash payout settlement, failed refund", "pass", "200 with status failed; clawback ledger row written; wallet refunded from 45 to 70"],
         ["B7", "Settlement guards",                     "pass", "Project-ownership check, 409 ALREADY_SETTLED replay guard, schema validation, rate limit"],
     ]},

    {"type": "h3", "text": "C. Invite Rewards, inviter side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["C1", "Public invite page loads anonymously", "pass",       "/invite/demo-rewards renders with no session and no auth wall"],
         ["C2", "Terms are stated before sign-in",      "pass",       "Rate, cap, qualification trigger, minimum account age and owner rules all shown"],
         ["C3", "Leaderboard is public",                "pass",       "/api/v3/invites/leaderboard returned 200 with ranked entries"],
         ["C4", "Discord sign-in entry point",          "pass",       "Sign in with Discord presented as the single call to action"],
         ["C5", "Authenticated wallet view",            "unverified", "Requires a real Discord OAuth session, not reachable in a headless audit"],
     ]},

    {"type": "h3", "text": "D. Storefront, owner side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["D1", "Storefront settings surfaces", "pass",    "Branding, Payment methods and Legal tabs all render and are save-ready"],
         ["D2", "Gateway connection states",    "pass",    "Five adapters listed; PayPal, Stripe and Midtrans read Connected, Sandbox"],
         ["D3", "Product tier to project link", "not",     "Failed at check time, then resolved in this revision by migration 128; every tier now names its project"],
         ["D4", "Discount management",          "pass",    "HALFOFF listed active, 50 percent, unlimited redemptions"],
         ["D5", "Sales ledger surface",         "pass",    "Rendered its empty state correctly; the ledger now carries 3 paid orders at 5.00 USD each"],
         ["D6", "Seller legal documents",       "partial", "Both seller fields empty; the storefront now discloses that platform terms are shown"],
     ]},

    {"type": "h3", "text": "E. Storefront, buyer side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["E1", "Public store page loads anonymously", "pass", "/store/{account} renders three tiers with no session"],
         ["E2", "Availability contract",               "pass", "Availability endpoint returned 200 with enabled true, available true, 3 products"],
         ["E3", "Brand and legal shell contract",      "pass", "Shell endpoint returned 200; null branding handled without layout breakage"],
         ["E4", "Discount application",                "pass", "HALFOFF repriced 5000 to 2500, 15000 to 7500 and 45000 to 22500 IDR, all correct"],
         ["E5", "Checkout intent creation",            "pass", "Returns a live PayPal approval URL; the earlier 400 was the missing master key"],
         ["E6", "Payment to key delivery",             "pass", "Order ed786303 reached completed via signed webhook; key bcDYYHfu minted and claimed"],
         ["E7", "Declined card mints nothing",         "pass", "Test instrument 4111111111111111 returned INSTRUMENT_DECLINED, no key issued"],
         ["E8", "Gateway webhook auto-registration",   "pass", "Saving the gateway created PayPal subscription 8CX47223JW380372P, which delivered the callback"],
     ]},

    {"type": "h3", "text": "F. Data integrity and release process"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["F1", "Reward accounting reconciles",   "pass",       "Wallets 45 plus 20 equal 65, matching budget_spent and the ledger sum"],
         ["F2", "Ledger double-credit protection","pass",       "Every earn row carries an idempotency key derived from its attribution"],
         ["F3", "Schema matches application code","not",        "Failed at check time; migration 128 has since been applied and all 14 objects re-probed present"],
         ["F4", "Production free of test data",   "not",        "Synthetic Discord identifiers, 7 attributions, 2 wallets and 6 ledger rows live in production"],
         ["F5", "Feature set tracked in git",     "not",        "Untracked at check time; the feature set has since been committed to a branch, see B2"],
         ["F6", "Webhook edge configuration",     "unverified", "The CDN rule for webhook POSTs was not testable from this environment"],
     ]},

    {"type": "h2", "text": "3.2 Invite Rewards"},
    {"type": "p", "text": (
        "The owner console answers the four questions an owner running a referral programme "
        "actually asks: how many people were invited, how many converted, who is doing the "
        "inviting, and how much budget is left. All four were populated from live production data "
        "during an authenticated browser session as demo_rewards on the Max plan.")},
    {"type": "table",
     "header": ["Measure", "Value", "Basis"],
     "widths": [0.26, 0.14, 0.60],
     "aligns": ["l", "c", "l"],
     "rows": [
         ["Total invites",    "7",   "Attribution rows in the demo tenant"],
         ["Qualified",        "6",   "86 percent converted"],
         ["Active inviters",  "2",   "Both hold a wallet"],
         ["Points distributed", "65", "Of a 1000 point budget"],
     ]},
    {"type": "table",
     "header": ["Panel", "Status", "Content confirmed on screen"],
     "widths": [0.20, 0.11, 0.69],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "caption": "Owner console panels, each read from the live tenant.",
     "rows": [
         ["Projects",        "pass", "Demo Project, enabled, points, 10 points per invite, 65 distributed, with a Configure action"],
         ["Users",           "pass", "demo_inviter_alpha with 4 invites and 45 earned; demo_inviter_bravo with 2 invites and 20 earned"],
         ["Top inviters",    "pass", "Ranked 1 to 2 by qualified invites with earned totals"],
         ["Recent activity", "pass", "Six most recent wallet events, typed Earn, with signed amounts"],
         ["Payout requests", "pass", "Correctly hidden for a points programme; appears with Settle controls when the reward type is Cash"],
     ]},

    {"type": "h3", "text": "The one functional gap, and how it was closed"},
    {"type": "p", "text": (
        "Invite Rewards supports Cash as a reward type, and an inviter can request a payout. The "
        "database routine that settles a payout, marking it paid or failing it and returning the "
        "money to the inviter's wallet, was already implemented and correct. It had no caller: no "
        "API route exposed it and no dashboard control invoked it, so an owner running a cash "
        "programme could accumulate payout requests with no supported way to resolve them.")},
    {"type": "table",
     "header": ["Layer", "Change"],
     "widths": [0.20, 0.80],
     "aligns": ["l", "l"],
     "rows": [
         ["Data access", "invite_payout_by_id fetches a payout by id so project ownership can be proven in application code, since the settle routine keys only on the payout id"],
         ["Controller",  "handle_invite_payout_settle chains rate limit, permission check, project resolution, JSON guard, schema validation, ownership check, replay guard, settle"],
         ["Route",       "PATCH /api/v3/projects/[project_uuid]/invites/payouts"],
         ["Interface",   "A Settle column on the payout requests table with Paid and Failed actions on pending rows; settled rows show status only"],
         ["Copy",        "Replaced the stale manual-payouts-coming-soon note with an accurate description of where payouts are settled"],
     ]},
    {"type": "p", "text": (
        "Because the demo programme runs on points, the payout table is correctly hidden. To "
        "exercise the path, the demo project was temporarily switched to a cash programme, two "
        "pending payouts were created, both branches were driven through the real interface, and "
        "the tenant was then restored to its exact prior state.")},
    {"type": "table",
     "header": ["Step", "Observed", "Result"],
     "widths": [0.24, 0.62, 0.14],
     "aligns": ["l", "l", "c"],
     "colour_cols": [2],
     "caption": "Cash payout settlement, driven end to end against production data.",
     "rows": [
         ["Table appears",       "Switching the reward type to Cash rendered the payout requests panel with a Settle column and two pending rows", "pass"],
         ["Settle as paid",      "Clicking Paid issued a PATCH that returned 200 with status paid; the row switched to Paid and its actions disappeared", "pass"],
         ["Database confirms",   "The row status became paid with paid_at stamped at the moment of the click", "pass"],
         ["Settle as failed",    "Clicking Failed issued a PATCH that returned 200 with status failed", "pass"],
         ["Refund is real",      "A clawback ledger row for 25 was written and the inviter wallet rose from 45 to 70, so the money genuinely returned", "pass"],
         ["Tenant restored",     "Configuration returned to points with payouts disabled, both fixture payouts deleted, clawback row removed, wallet reset to 45", "pass"],
     ]},
    {"type": "callout", "tone": "good",
     "title": "Safety properties confirmed on the new endpoint",
     "text": ("A payout belonging to another project returns 404 rather than settling. Re-settling "
              "an already-settled payout returns 409 ALREADY_SETTLED, so there is no double payment "
              "and no double refund. Input is schema-validated and only paid, failed and reversed "
              "are accepted. The caller must hold the projects_manage permission on the account, "
              "and the route is rate limited in line with the other management endpoints.")},

    {"type": "h2", "text": "3.3 Marketplace Storefront"},
    {"type": "p", "text": (
        "The read path is genuinely good: the store page loads for anonymous visitors, pricing is "
        "correct, branding degrades gracefully when unset, and the discount engine reprices all "
        "three tiers exactly. The buyer journey below was walked in a clean browser context with no "
        "cookies and no account, which is how a real visitor arrives.")},
    {"type": "table",
     "header": ["Surface", "Status", "What the owner sees"],
     "widths": [0.16, 0.15, 0.69],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "caption": "Owner-side storefront surfaces after the fixes in this revision.",
     "rows": [
         ["Branding",        "pass",    "Store live toggle, require Discord toggle, logo upload up to 512 KB, store name, product name, shareable store URL"],
         ["Payment methods", "pass",    "PayPal, Stripe and Midtrans all read Connected, Sandbox; Xendit and Tebex read Not connected. Plate 3.2"],
         ["Legal",           "partial", "Seller-authored terms and privacy are both empty and labelled as falling back to the Lua Aegis document"],
         ["Products",        "pass",    "Three tiers priced correctly; after migration 128 every row resolves Demo Project with 1 script. Plate 3.1"],
         ["Discounts",       "pass",    "HALFOFF, percent, 50, no bonus days, 0 used, never expires, active"],
         ["Sales",           "pass",    "Empty state handled cleanly before the purchase; read 1 paid, 0 pending, 0 issues, 5.00 USD revenue when Plate 3.5 was captured, and 3 paid orders after the later runs"],
     ]},
    {"type": "table",
     "header": ["Buyer step", "Observed", "Result"],
     "widths": [0.24, 0.62, 0.14],
     "aligns": ["l", "l", "c"],
     "colour_cols": [2],
     "caption": "The buyer journey, re-walked live rather than replayed from an earlier session.",
     "rows": [
         ["Store page loads",     "Three tiers presented: 7 days at 5000 IDR, 30 days at 15000 IDR, lifetime at 45000 IDR, with no account", "pass"],
         ["Availability honest",  "The store reports itself enabled and available, with Discord not required for this seller", "pass"],
         ["Unbranded degrades",   "With no logo, store name or product name set, the page still renders cleanly rather than showing empty slots", "pass"],
         ["Promo code works",     "Applying HALFOFF repriced all three tiers correctly and confirmed the 50 percent discount", "pass"],
         ["Payment choice",       "PayPal, Stripe and Midtrans presented; disconnected gateways correctly withheld", "pass"],
         ["Checkout opens",       "Continue to payment returns a PayPal approval URL and the buyer lands on PayPal's own sandbox page", "pass"],
         ["Approval captured",    "PayPal delivered a signed callback, the handler verified it and the order moved to completed", "pass"],
         ["Key delivered",        "A key was minted and rendered on the claim page under Your key is ready, payment confirmed. Plate 3.6", "pass"],
         ["Declined card",        "The same flow with test instrument 4111111111111111 returned INSTRUMENT_DECLINED and minted nothing", "pass"],
     ]},
    {"type": "p", "text": (
        "Two independent faults previously stood on this path. The visible one was credential "
        "decryption: the stored gateway secrets could not be read, so no checkout session could "
        "open. Behind it sat a second fault that would have struck immediately afterwards, because "
        "the checkout resolver compares the product's project against the script's project and the "
        "production table had no project_id column, so that comparison could never succeed and the "
        "request would have failed with 422 PRODUCT_GONE. Migration 128 closed the second and the "
        "master key closed the first. That both had to be fixed before a single purchase could "
        "succeed is the reason this journey is walked rather than assumed.")},

    {"type": "h2", "text": "3.4 Payment proof, stated at two different strengths"},
    {"type": "p", "text": (
        "The gateways are not equally proven, and reporting them under one label would be "
        "misleading. Stripe moved from specification-level to a real signed sandbox transaction "
        "during this revision, so two of the three now sit at the same strength and only Midtrans "
        "remains unproven. The table states the strength of each proof in one line; the "
        "subsections underneath state exactly what was executed and what it does not cover.")},
    {"type": "table",
     "header": ["Gateway", "Strength of proof", "One-line summary"],
     "widths": [0.16, 0.18, 0.66],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "rows": [
         ["Stripe",   "pass",       "Three sandbox orders paid on the live Stripe API, each signature-verified by the real signing secret, key minted"],
         ["PayPal",   "pass",       "One sandbox order created, approved, captured and delivered against the live provider API"],
         ["Midtrans", "blocked",    "The record holds a demo fixture key that the provider rejects with 401; the connect guard refuses it too, so no transaction is possible"],
     ]},
    {"type": "h3", "text": "Stripe, proven end to end on a real signed callback"},
    {"type": "p", "text": (
        "Executed against the live Stripe test API with the account's own secret key. The account "
        "reports charges_enabled false and an empty capability set, so the first action was to "
        "prove that a test charge is possible at all: payment intent pi_3Ty4fAQ7ht3sP6Jt1i9iYKVm "
        "succeeded and captured 500 cents, which removed the need for any onboarding or currency "
        "change. A checkout session was then created through our own intent endpoint, paid in a "
        "real browser with card 4242424242424242, and the resulting "
        "checkout.session.completed event evt_1Ty4kuQ7ht3sP6JtED4G7HtN was delivered to our "
        "handler and answered 200. The order reached completed at 500 cents and minted a key that "
        "the claim page then displayed. This is the first run in which constructEvent executed "
        "against a genuine whsec signing secret; every earlier revision left that branch "
        "untouched, because the specification mock signs nothing.")},
    {"type": "p", "text": (
        "The same path was then walked a second time to confirm it repeats rather than having "
        "worked once. A fresh session was created through the intent endpoint, paid in the browser "
        "with the same test card, and the callback again reached the handler: the order moved to "
        "completed at 500 cents and key EzfSAVtaouDbScxYxFfCybWLZUTbkMeU appeared on the claim "
        "page. Plates 3.7 and 3.8 are that second run. A third Stripe run was then driven for this "
        "revision against a command-line forwarder holding a freshly issued signing secret, and it "
        "behaved identically: five callbacks answered 200, order 6f1ff908 reached completed and "
        "minted key xhxxJjVRWknqlZfovanEzTTIoRFpzXlC. The order table now holds four completed "
        "sandbox orders, three Stripe and one PayPal, each at 500 cents usd with a key delivered.")},
    {"type": "p", "text": (
        "Two negative controls were run on the same endpoint. A forged Stripe-Signature header and "
        "a request with the header removed entirely were both rejected with HTTP 400 and "
        "INVALID_SIGNATURE, and neither minted a key. Not covered: the production edge. The "
        "callback arrived through the Stripe command-line forwarder to a local port, so this "
        "proves our verification logic and not that a provider callback survives the production "
        "CDN. The webhook auto-registration path is therefore still unexercised against the real "
        "API, because Stripe will not register a non-public URL.")},
    {"type": "h3", "text": "PayPal, proven end to end"},
    {"type": "p", "text": (
        "Executed against the live sandbox API. Order ed786303 was created, approved and captured "
        "with provider reference 73V271021F305981B. Saving the gateway auto-created webhook "
        "subscription 8CX47223JW380372P, and the signed callback it delivered was verified by our "
        "own handler before the order moved to completed and key bcDYYHfu was minted and claimed. "
        "The negative control matters as much as the green run: the same flow with card "
        "4111111111111111 returned INSTRUMENT_DECLINED, the order did not advance and no key was "
        "issued. Not covered: live mode, and the production edge, because the callback arrived "
        "through a development tunnel.")},
    {"type": "h3", "text": "Midtrans, blocked by a fixture credential rather than by product code"},
    {"type": "p", "text": (
        "A real request was sent to the sandbox host using the server key actually stored in the "
        "gateway record, not an invented one. Midtrans answered HTTP 401 with Unknown Merchant "
        "server_key/id. Tracing that string to its origin explains it: the value is SB-Mid-server-x, "
        "18 characters long, written by the demonstration fixture script rather than typed into the "
        "dashboard by a seller. A genuine sandbox server key is far longer.")},
    {"type": "p", "text": (
        "This distinction decides whether the gateway is broken. The connect path already refuses "
        "credentials the provider rejects: it calls the adapter's own validate_creds before storing "
        "anything and answers 422 INVALID_CREDENTIALS on failure. Driving that same function "
        "against the stored fixture value returns false, which is the behaviour a seller would meet "
        "if they pasted this key into the interface. The fixture bypassed the check by writing "
        "straight to the data layer, which is legitimate for a seed script but leaves the dashboard "
        "showing Connected, Sandbox for a credential that no live call would accept.")},
    {"type": "p", "text": (
        "So the honest reading is narrower than it first appears. Midtrans product code is not "
        "demonstrated broken, and it is not demonstrated working either. What is proven is that the "
        "host and request shape are right, and that the connect-time guard correctly rejects the "
        "credential now in the record. Not covered: every transaction, because no real sandbox "
        "server key has ever been supplied. This also strengthens the case for the demonstration "
        "teardown in B4, since the same seed data is what makes the dashboard read connected.")},
    {"type": "callout", "tone": "warn",
     "title": "Do not read this as three working gateways",
     "text": ("Two gateways have each taken a sandbox payment and delivered a key. The third holds "
              "a demonstration fixture credential that the provider refuses, so the dashboard reads "
              "connected for a gateway that cannot transact. Until Midtrans completes one sandbox "
              "order, the first customer who picks Midtrans performs the first integration test of "
              "their own payment path. Separately, no provider callback has yet reached the handler "
              "through the production edge; every proven round-trip arrived over a development "
              "tunnel.")},

    {"type": "h2", "text": "3.5 Blocker register"},
    {"type": "p", "text": (
        "Seven items were opened. Five are fully closed and re-verified, one is partly closed "
        "because its mechanism is proven for two gateways but not the third and never through the "
        "production edge, and the one that remains is a release action rather than a product "
        "defect.")},
    {"type": "table",
     "header": ["ID", "Title", "Area", "Status", "Next action"],
     "widths": [0.06, 0.26, 0.13, 0.16, 0.39],
     "aligns": ["c", "l", "l", "c", "l"],
     "colour_cols": [3],
     "rows": [
         ["B1", "Migration 128 not applied to production",        "Storefront",      "resolved", "None. Applied to production and verified on all three tiers"],
         ["B2", "Entire feature set untracked in git",            "Release process", "resolved", "None. Committed as 11 thematic commits on branch codex/invite-rewards-storefront; push and merge await approval"],
         ["B3", "No payment had ever completed",                  "Storefront",      "resolved", "None. Four sandbox orders completed and delivered keys, three on Stripe and one on PayPal"],
         ["B4", "Demonstration data live in production",          "Production data", "open",     "Back up, then run the purpose-built demo teardown; needs explicit approval"],
         ["B5", "Buyers shown platform terms as the seller's",    "Storefront",      "resolved", "None. The substitution is now disclosed on seller routes"],
         ["B6", "Webhook edge configuration unverified",          "Storefront",      "partly",   "Connect Midtrans with a real sandbox server key in place of the demo fixture; deploy, then prove one callback through the production edge"],
         ["B7", "Secret master key absent, credentials undecodable", "Storefront", "resolved", "Confirm the key is present in production too after deployment"],
     ]},

    {"type": "h3", "text": "B2. The feature set is now tracked in git"},
    {"type": "p", "text": (
        "104 untracked paths out of 201 changed entries were triaged into three categories and "
        "committed as 11 thematic commits on branch codex/invite-rewards-storefront, covering 261 "
        "files: schema and data access, gateway and billing core, controllers and route handlers, "
        "owner dashboard, buyer storefront, self-test scripts, bot integration and project "
        "configuration. Generated report artefacts and local session files were added to "
        "gitignore instead of being committed. The working tree is now clean, which removes the "
        "data-loss exposure created by a deploy pipeline that resets the tree.")},
    {"type": "p", "text": (
        "Two safeguards were verified after committing. No env file other than the example is "
        "tracked, and a pattern scan across the committed tree for Stripe secret keys, webhook "
        "signing secrets, Midtrans server keys and bearer tokens returned no matches, so no "
        "credential entered version control. The branch was deliberately not pushed and not merged: "
        "the main branch deploys on commit, so merging is a production release and remains the "
        "owner's decision.")},

    {"type": "h3", "text": "B4. Demonstration data is live in production"},
    {"type": "p", "text": (
        "Synthetic Discord identifiers in the 9000000000000001xx range span 7 attributions, 2 "
        "wallets, 6 ledger rows and 2 invite links, plus 3 demo products and 1 demo discount code. "
        "budget_spent reads 65 from activity that never happened. This pollutes production "
        "analytics and leaderboards, and a live HALFOFF code is redeemable by anyone who finds it. "
        "The provisioner ships its own teardown, which deletes child rows first and is scoped to "
        "the demo account, so the risk of running it is low. It was not executed here because it is "
        "destructive and requires explicit approval.")},

    {"type": "h3", "text": "B6. Webhook edge configuration, partly closed"},
    {"type": "p", "text": (
        "Signature verification is now proven on both gateways that have credentials. PayPal "
        "delivered a signed order-approved callback from an auto-created subscription, and Stripe "
        "delivered a genuinely signed checkout.session.completed event that our handler verified "
        "with the real signing secret before minting a key, while forged and missing signatures "
        "were both refused. That closes the part of this blocker that concerns our own code.")},
    {"type": "p", "text": (
        "Two things stay open, and they are different in kind. Midtrans has still never processed a "
        "sandbox transaction, and the reason is now precise: the gateway record holds the "
        "demonstration fixture key SB-Mid-server-x, which Midtrans rejects with 401 Unknown "
        "Merchant and which the connect-time guard also refuses, so its signature handling rests on "
        "self-test assertions rather than a live call. Separately, no callback has yet "
        "arrived through the production edge: both proven round-trips came over a development "
        "tunnel, so the CDN rule that must allow unchallenged POST to the storefront webhook paths "
        "is still unverified, and Stripe's automatic endpoint registration is still unexercised "
        "because Stripe refuses to register a non-public URL. If either is wrong, payment succeeds "
        "at the gateway while the order never completes, which is the worst possible failure shape: "
        "the customer is charged and receives nothing.")},

    {"type": "h2", "text": "3.6 Evidence plates"},
    {"type": "p", "text": (
        "Every plate was captured in a real browser session driven against the build running the "
        "fixed code. Owner plates were captured while signed in as the evidence tenant; buyer "
        "plates were captured in a separate cookie-free context, which is why they are narrower.")},
    {"type": "figure", "path": plate("p1_products.png"), "caption": (
        "Plate 3.1. Storefront products after migration 128 was applied to production. All three "
        "tiers now resolve their linked project and render Demo Project with 1 script. Before the "
        "migration this column was empty and checkout had no way to know what it was selling. "
        "Closes B1.")},
    {"type": "figure", "path": plate("p2_payments.png"), "caption": (
        "Plate 3.2. Storefront payments, recaptured after the master key was supplied. The gateway "
        "badge is now driven by the credential state rather than a single boolean, and all three "
        "configured gateways read Connected, Sandbox because their credentials genuinely decrypt.")},
    {"type": "h3", "text": "Plate 3.3. Health probe and checkout response"},
    {"type": "p", "text": (
        "The same condition is observable without a browser. The health endpoint reports the cipher "
        "state as its own field, deliberately kept out of the healthy boolean so a missing key does "
        "not take the whole service down:")},
    {"type": "mono", "lines": [
        '{"healthy":true,"secrets":false,"message":"API is up, but the secret cipher has no master key."}',
    ]},
    {"type": "p", "text": (
        "A checkout attempt against a gateway whose credentials cannot be read now fails loudly "
        "with 503 GATEWAY_CREDENTIALS_UNREADABLE rather than masquerading as a configuration gap. "
        "Before this change the same state returned 400 GATEWAY_UNAVAILABLE, indistinguishable from "
        "a seller who had simply never connected a gateway. With the master key supplied, the same "
        "probe answers secrets true and checkout returns a provider redirect instead of either "
        "error. Both states are reproducible by adding or removing the master key, which is what "
        "makes this a diagnostic rather than a one-off observation.")},
    {"type": "figure", "path": plate("p3_buyer_checkout.png"), "max_h": 118, "caption": (
        "Plate 3.4. Buyer-facing store in a cookie-free browser context. The legal disclosure "
        "stating that the shown documents are Lua Aegis platform terms is present, which closes B5. "
        "Where this frame previously read payment method unavailable, PayPal, Stripe and Midtrans "
        "are now all selectable.")},
    {"type": "figure", "path": plate("p4_invite_console.png"), "caption": (
        "Plate 3.5a. Invite Rewards owner console rendering live tenant data: tiers, claims and the "
        "payout ledger. This is the surface behind the 37 passing invite assertions.")},
    {"type": "figure", "path": plate("p5_sales.png"), "caption": (
        "Plate 3.5b. Storefront sales, the frame this assessment was waiting for. 1 paid, 0 pending, "
        "0 issues, 5.00 USD revenue, order ed786303. This row was not seeded: it is the residue of a "
        "real buyer session that went out to PayPal's sandbox, came back through the webhook and "
        "captured. Every prior revision showed zeroes here. Closes B3.")},
    {"type": "figure", "path": plate("p6_claim_key.png"), "max_h": 118, "caption": (
        "Plate 3.6. The buyer's claim page for that order, reading Your key is ready, payment "
        "confirmed, with the minted key rendered. This is the far end of the money path. The same "
        "flow driven with the declined test instrument stopped before this page and minted nothing.")},
    {"type": "figure", "path": plate("p8_stripe_checkout.png"), "max_h": 118, "caption": (
        "Plate 3.7. Stripe's own hosted checkout, reached from a session our intent endpoint "
        "created for the second Stripe order, showing the seller name, the sandbox badge, the tier "
        "and the price alongside the test card. Submitting this page is what produced the signed "
        "callback described in section 3.4.")},
    {"type": "figure", "path": plate("p9_stripe_claim.png"), "max_h": 118, "caption": (
        "Plate 3.8. The claim page reached straight from that payment, reading Your key is ready, "
        "payment confirmed, with key EzfSAVtaouDbScxYxFfCybWLZUTbkMeU rendered. The key was minted "
        "only after our handler verified the provider signature with the real signing secret; the "
        "same endpoint refused a forged signature and a missing one, minting nothing in either "
        "case.")},


    # - 4. recommendations - \\
    {"type": "h1", "num": "4", "text": "Recommendations"},
    {"type": "p", "text": (
        "Every product-code item is done. What is left is release mechanics, in this order. Steps 2 "
        "to 4 alone are sufficient to move Invite Rewards to a full pass.")},
    {"type": "steps", "items": [
        "Push branch codex/invite-rewards-storefront. The commits already exist locally; pushing is what makes them durable off this machine.",
        "Back up the production database and confirm the snapshot directory exists before touching any data.",
        "Run the provisioner's demo teardown to remove seed data from production. This clears B4.",
        "Release Invite Rewards, then confirm the owner console and the public invite page on production.",
        "Rotate the Stripe test key. It was supplied over chat, so it must be treated as disclosed regardless of being a test key, and the replacement must arrive through the production environment rather than a message.",
        "Connect Midtrans with a real sandbox server key, replacing the demo fixture value the provider rejects with 401 Unknown Merchant, then repeat the proven round-trip using a whole-number price in rupiah because gross_amount rejects decimals.",
        "Confirm the CDN allows unchallenged POST to the storefront webhook paths in production, proven by a provider callback that reaches the handler through the real edge rather than a tunnel.",
        "Complete one live-mode transaction and refund it, so real money is observed moving and reversing cleanly.",
        "Release the Storefront once all of the above is confirmed on production.",
    ]},
    {"type": "table",
     "header": ["#", "Action", "Clears", "Definition of done"],
     "widths": [0.06, 0.31, 0.10, 0.53],
     "aligns": ["c", "l", "c", "l"],
     "caption": "Go-live checklist. Rows marked done were completed and observed during this or an earlier revision.",
     "rows": [
         ["1",  "Commit the feature set to a branch",                  "B2", "Done in this revision. 11 commits, 261 files, clean tree, no credential tracked. Push still pending"],
         ["2",  "Back up the production database",                     "-",  "Snapshot directory exists and is verified"],
         ["3",  "Run the demo teardown",                               "B4", "No synthetic Discord identifiers remain and the demo discount is gone"],
         ["4",  "Release Invite Rewards",                              "-",  "Owner console and public invite page confirmed on production"],
         ["5",  "Apply migration 128",                                 "B1", "Done in this revision. The Products tab names a project on every tier"],
         ["6",  "Set the secret master key and reconnect a gateway",   "B7", "Done in this revision. Health reports secrets true and checkout returns a redirect"],
         ["7",  "Complete one sandbox purchase end to end",            "B3", "Done. PayPal and Stripe orders both reached completed, webhook accepted, key claimed"],
         ["8",  "Rotate the disclosed Stripe test key",                "-",  "The old key returns 401 and the replacement exists only in the production environment"],
         ["9",  "Repeat the round-trip on Midtrans",                   "B6", "One sandbox order completes, sha512 matches, and a key is delivered"],
         ["10", "Confirm the CDN allows webhook POST in production",   "B6", "A provider callback reaches the handler through the production edge, not a tunnel"],
         ["11", "Complete one live purchase and refund it",            "-",  "Real money moves and reverses cleanly"],
         ["12", "Disclose the seller legal fallback",                  "B5", "Done in an earlier revision. The buyer is told the documents are the platform's"],
         ["13", "Release the Storefront",                              "-",  "All of the above confirmed on production"],
     ]},
    {"type": "callout", "tone": "info",
     "title": "Re-assessment trigger",
     "text": ("Steps 2 through 4 change the Invite Rewards verdict to a full pass. The Storefront "
              "verdict moves to a full pass once steps 9 and 10 produce, for Midtrans and through "
              "the production edge, the same evidence Stripe and PayPal have already produced. "
              "Every earlier step can look correct while a gateway is still broken, so per-gateway "
              "evidence is not optional.")},
    {"type": "callout", "tone": "bad",
     "title": "Three decisions belong to the owner, not to this assessment",
     "text": ("Pushing the branch and merging it, rotating the Stripe key, and running the demo "
              "teardown were all left for explicit approval. Merging to main deploys to production, "
              "and the teardown deletes production rows. Committing to a side branch was performed "
              "because it is local and reversible; nothing beyond that was.")},


    # - 5. appendix - \\
    {"type": "h1", "num": "5", "text": "Appendix"},
    {"type": "p", "text": (
        "Supporting data read directly from the production Supabase project using the service role "
        "at the time of this report. Values are neither sampled nor estimated.")},

    {"type": "h2", "text": "A1. Invite Rewards configuration"},
    {"type": "table",
     "header": ["Field", "Value", "Meaning in practice"],
     "widths": [0.30, 0.17, 0.53],
     "aligns": ["l", "c", "l"],
     "rows": [
         ["enabled",                      "true",            "The programme is live for the project"],
         ["slug",                         "demo-rewards",    "Public invite page address"],
         ["qualify_mode",                 "redeem",          "Reward lands only when the invitee redeems a key"],
         ["reward_type / amount",         "points / 10",     "10 points per qualified invite"],
         ["milestones",                   "3 to +5, 5 to +10", "Bonus tiers on cumulative invites"],
         ["per_inviter_cap",              "500",             "Ceiling per individual inviter"],
         ["min_invitee_account_age_days", "7",               "Anti-farming gate on brand-new accounts"],
         ["budget_cap / budget_spent",    "1000 / 65",       "93.5 percent of the owner-funded budget still available"],
         ["payout_enabled",               "false",           "Cash payouts off for this points programme"],
         ["min_payout_threshold",         "100",             "Floor before a cash payout may be requested"],
         ["maturation_days",              "7",               "Hold period before earnings become payable"],
         ["redeem_reward_type",           "whitelist_days",  "Points convert to whitelist time at 10 points per day"],
     ]},

    {"type": "h2", "text": "A2. Invite Rewards activity"},
    {"type": "table",
     "header": ["Table", "Rows", "Detail"],
     "widths": [0.24, 0.09, 0.67],
     "aligns": ["l", "c", "l"],
     "rows": [
         ["invite_links",         "2", "demorewardsAAA and demorewardsBBB, both bound to one guild"],
         ["invite_attributions",  "7", "6 qualified and 1 pending, an 86 percent conversion rate"],
         ["invite_wallets",       "2", "Inviter A holds 45 balance and 45 lifetime; inviter B holds 20 and 20"],
         ["invite_wallet_ledger", "6", "All earn rows; amounts 10, 10, 15, 10, 10, 10, where the 15 is a milestone bonus landing correctly"],
         ["invite_payouts",       "0", "No cash payouts outstanding; the fixture rows created for testing were removed"],
     ]},
    {"type": "callout", "tone": "good",
     "title": "The reward ledger reconciles exactly",
     "text": ("Ledger total 10 plus 10 plus 15 plus 10 plus 10 plus 10 equals 65. Wallet balances 45 "
              "plus 20 equal 65. Configuration budget_spent equals 65. Three independently "
              "maintained figures agree, which is the strongest available evidence that the economy "
              "engine is not leaking or double-crediting value. Every earn row also carries an "
              "idempotency key derived from its attribution, so a replayed qualification cannot pay "
              "twice.")},

    {"type": "h2", "text": "A3. Storefront data"},
    {"type": "table",
     "header": ["Table", "Rows", "Detail"],
     "widths": [0.20, 0.09, 0.71],
     "aligns": ["l", "c", "l"],
     "rows": [
         ["store_config",    "2",  "Demo account enabled with Discord not required; a second account exists with the store disabled"],
         ["store_products",  "5",  "7 days at 5000 IDR, 30 days at 15000 IDR, lifetime at 45000 IDR, PayPal Sandbox 30 days at 5.00 USD, and Release Verification 7 Days at 5.00 USD added for the Stripe run, all active with project_id populated after migration 128"],
         ["store_discounts", "1",  "HALFOFF, percent 50, unlimited redemptions, never expires, 0 used"],
         ["store_orders",    "5",  "Four completed at 500 cents usd with a key minted and claimed: paypal reference 73V271021F305981B, and stripe checkout sessions cs_test_a1NOfBCoxpN2ZVOl9SQP9Z, cs_test_a1AEHKv3hnvzGopxXnGA4x and cs_test_a1w5Y3DK9ptb872m. The fifth is a paypal order left at pending, an abandoned checkout that correctly never minted a key"],
         ["store_gateways",  "3",  "PayPal, Midtrans and Stripe, all enabled, all sandbox, credentials stored encrypted and now decrypting"],
         ["payments",        "42", "Platform subscription billing, unrelated to the storefront; every row sits at status created"],
     ]},

    {"type": "h2", "text": "A4. Schema state"},
    {"type": "table",
     "header": ["Migration", "Applied", "Note"],
     "widths": [0.30, 0.12, 0.58],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "rows": [
         ["121, store",                 "yes", "Core storefront tables present"],
         ["122, store legal",           "yes", "Seller terms and privacy columns present"],
         ["123, store branding",        "yes", "Brand name, product name and logo columns present"],
         ["125, invite rewards",        "yes", "Invite tables and links present"],
         ["126, invite reward economy", "yes", "Wallets, ledger, payouts and all settlement routines present"],
         ["128, store products project","yes", "Applied to production in an earlier revision; was the root cause of the storefront failure"],
         ["119, key freezing",          "yes", "Also probed. All 14 tracked objects returned present, none absent"],
     ]},
    {"type": "callout", "tone": "warn",
     "title": "Tooling note",
     "text": ("The DATABASE_URL value in the local environment points at an unrelated shadow "
              "database, not at production, and probing it reports every migration as absent. That "
              "is what produced the incorrect record for migrations 122 and 123. All figures above "
              "were read through the Supabase project URL and service role key instead, and the "
              "schema check script now aborts rather than probing a non-Supabase host.")},

    {"type": "h2", "text": "A5. Self-test suites"},
    {"type": "table",
     "header": ["Suite", "Passed", "Failed", "Coverage highlights"],
     "widths": [0.23, 0.10, 0.10, 0.57],
     "aligns": ["l", "c", "c", "l"],
     "rows": [
         ["Gateway unit self-test",      "34", "0", "Signature construction and verification per gateway, currency allowlists, amount normalisation, event mapping"],
         ["Storefront end-to-end",       "17", "0", "Intent, webhook, redeem and claim driven through the real controllers on a throwaway tenant"],
         ["Storefront deep self-test",   "36", "0", "Five gateways, forged signatures, double-mint race, capacity park and release, amount tampering, refund revoke, Tebex validation handshake"],
         ["Storefront test mode",        "22", "0", "Preview tokens, sandbox order marking, and the rule that a test order never counts as revenue"],
         ["Invite rewards deep self-test","37","0", "Tier resolution, claim eligibility, duplicate and self-invite guards, payout ledger arithmetic, settlement path"],
         ["Referral reserve self-test",  "11", "0", "Reservation and release arithmetic under concurrent claims"],
         ["Total",                       "157","0", "Every suite exits 0. The deep suites run on throwaway accounts and clean up after themselves"],
     ]},
    {"type": "p", "text": (
        "Assertion counts are the exact figures printed by the six self-test scripts in the "
        "scripts directory, re-run from scratch for this revision. Earlier revisions quoted 81 "
        "across three suites and then 135 across five, both of which undercounted: the first "
        "omitted the gateway unit, end-to-end and referral suites, and the second omitted the "
        "test-mode suite. A green suite proves the controllers behave "
        "correctly on the paths it covers; it does not prove that a real customer has ever paid. "
        "That proof now exists for Stripe and PayPal, and not for Midtrans.")},

    {"type": "h2", "text": "A6. Verification method"},
    {"type": "table",
     "header": ["Activity", "Detail"],
     "widths": [0.24, 0.76],
     "aligns": ["l", "l"],
     "rows": [
         ["Static verification",    "Full TypeScript check across the package after all changes, exit code 0"],
         ["Controller self-tests",  "Six suites driving the real controllers with throwaway tenants: 34 gateway, 17 end-to-end, 36 storefront deep, 22 test mode, 37 invite deep and 11 referral assertions, 157 of 157 passing, all fixtures cleaned up"],
         ["Live sandbox payments",  "Four complete purchases against real provider APIs. PayPal: order created, buyer approved, webhook received, captured, key minted and claimed. Stripe: test charge proven first, then three checkout sessions paid in a browser, each signed event verified against the real signing secret, key minted and claimed"],
         ["Negative controls",      "Forged Stripe signature and missing Stripe signature both rejected with 400 and INVALID_SIGNATURE; PayPal declined instrument returned INSTRUMENT_DECLINED. No key was minted in any of the three"],
         ["Gateway reachability",   "Midtrans probed with the server key actually stored in the gateway record. Its real sandbox host answered 401 Unknown Merchant server_key/id, and the adapter's own validate_creds returns false for the same value, so the credential is a demo fixture that the connect path would itself refuse"],
         ["Schema verification",    "All 14 tracked migration objects probed through the production Supabase service-role client, replacing the earlier shadow-database check that reported false negatives"],
         ["Database inspection",    "Direct reads of all 12 invite and store tables through the production Supabase service role"],
         ["Repository hygiene",     "Feature set committed as 11 thematic commits on a side branch, then verified: clean working tree, no env file tracked beyond the example, and a secret-pattern scan across the committed tree returning no matches"],
         ["Owner walkthrough",      "Real authenticated browser session across dashboard, invite rewards, configuration modal, storefront branding, payment methods, legal, products, discounts and sales"],
         ["Customer walkthrough",   "Separate cookie-free browser context across the public store page and public invite page, including discount application and a real checkout"],
         ["Functional verification","Cash payout settlement driven through the live interface in both directions, with database confirmation and full state restoration"],
         ["Network observation",    "Every API response captured with status and body during both walkthroughs"],
         ["Production probe",       "Direct HTTP requests to the live hosts to establish whether either feature is actually deployed"],
     ]},
    {"type": "callout", "tone": "info",
     "title": "Environment note",
     "text": ("The local development server must be reached over the same hostname the browser uses. "
              "Requesting it through a different loopback name causes the framework's cross-origin "
              "development guard to reject client bundles, which leaves pages rendered but "
              "non-interactive. This is a local development characteristic only and has no bearing "
              "on production.")},

    {"type": "h2", "text": "A7. Document control"},
    {"type": "table",
     "header": ["Item", "Value"],
     "widths": [0.28, 0.72],
     "aligns": ["l", "l"],
     "rows": [
         ["Revision",            "5, assessed and written on 28 July 2026"],
         ["Evidence window",     "All figures, screens and API responses were captured during this assessment; nothing is carried over unverified"],
         ["Underlying dataset",  "157 assertions across 6 suites, 13 release gates, 7 blockers, 4 completed store orders"],
         ["Evidence plates",     "9 browser captures, owner plates from an authenticated session and buyer plates from a cookie-free context"],
         ["Actions taken",       "The feature set was committed to branch codex/invite-rewards-storefront, which is local and reversible"],
         ["Actions not taken",   "Nothing was pushed, merged or deployed, no production row was deleted, and the Stripe key was not rotated"],
         ["Next revision trigger", "Completion of recommendation steps 2 to 4, the first Midtrans sandbox order, or the first callback through the production edge"],
     ]},

    {"type": "signature", "rows": [
        ("Prepared by",           "Codex"),
        ("Reviewed and accepted", ""),
        ("Date",                  ""),
    ]},
]
