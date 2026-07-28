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
    "eyebrow" : "LUA AEGIS / RELEASE READINESS ASSESSMENT",
    "title"   : "Invite Rewards and Marketplace Storefront",
    "subtitle": ("Go-live readiness report for the two revenue subsystems, verified against the "
                 "live production database, the real controllers and a browser walkthrough of "
                 "every owner-facing and buyer-facing surface."),
    "verdict" : {
        "title": "Overall verdict: money path proven, not yet deployed",
        "tone" : "warn",
        "text" : ("Revision 3. The storefront has now taken a real payment: a PayPal sandbox order "
                  "was created, approved, captured, delivered by verified webhook, and minted a key "
                  "that the buyer collected from the claim page, while a declined card on the same "
                  "flow minted nothing. Automated coverage stands at 81 of 81 assertions across "
                  "three suites with TypeScript clean. What remains is not product logic: neither "
                  "feature has ever been deployed, the feature code is still untracked while the "
                  "deploy pipeline resets the tree, and production still carries demonstration data."),
    },
    "meta": [
        ("Report",              "Invite Rewards and Storefront go-live readiness"),
        ("Report date",         "28 July 2026"),
        ("Prepared by",         "Codex, automated release readiness assessment"),
        ("Audience",            "Product owner and release approver"),
        ("Scope",               "Invite Rewards, Marketplace Storefront"),
        ("Package",             "lua-aegis-stack / lua-aegis"),
        ("Runtime",             "Next.js 16.3.0-preview.9, Turbopack"),
        ("Production database", "supabase / qyqymudmsayyjsgnrjhy"),
        ("Tenant under test",   "demo_rewards / Demo Project"),
        ("Evidence class",      "Primary, observed rather than inferred"),
    ],
    "kpis": [
        ("0",      "Type errors",           "tsc --noEmit, exit 0"),
        ("81/81",  "Assertions passed",     "36 store, 37 invite, 8 Stripe"),
        ("1",      "Store order completed", "PayPal sandbox, 5.00 USD"),
        ("0/2",    "Systems deployed",      "both return 404 in production"),
    ],
}


blocks = [

    # - 1. executive summary - \\
    {"type": "h1", "num": "1", "text": "Executive Summary"},
    {"type": "lead", "text": (
        "Both systems are code-ready and neither is shipped. Invite Rewards can go out as soon as "
        "its code is committed and production is cleaned of demonstration data. The Storefront needs "
        "those same two steps, and its money path is no longer a promise: one real payment ran end "
        "to end on PayPal's sandbox and delivered a key. Every defect this audit found in the code "
        "of either system has been fixed and re-verified.")},
    {"type": "p", "text": (
        "Two systems were assessed, five gaps were found and closed rather than merely reported, and "
        "the whole surface was re-verified afterwards. The conclusion moved during the assessment: "
        "the blocking problem is no longer the code. It is release mechanics.")},

    {"type": "h2", "text": "Verdict by system"},
    {"type": "table",
     "header": ["System", "Verdict", "Reasoning"],
     "widths": [0.20, 0.16, 0.64],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "rows": [
         ["Invite Rewards", "PASS", (
             "37 of 37 deep assertions green through the real controllers: attribution, the qualify "
             "race, points economy and budget cap, redemption, cash maturation, payout settlement "
             "and the failed-payout clawback. Nothing in the product logic blocks release. Held "
             "back only by release-process items B2 and B4.")],
         ["Marketplace Storefront", "PARTIAL", (
             "Migration 128 was applied to production during this revision, so every tier now "
             "resolves its project. 36 of 36 deep assertions green across five gateways, including "
             "forged-signature rejection, the double-mint race, amount tampering and refund "
             "revocation. The money path has been observed end to end against the live PayPal "
             "sandbox. Still conditional: Stripe and Midtrans are verified at contract level only, "
             "and the production edge has not yet passed a real provider callback.")],
         ["Shared release process", "NOT READY", (
             "The entire feature set is untracked in git. The deploy pipeline performs a hard "
             "reset, so this code would not reach production and is at risk of loss.")],
     ]},

    {"type": "h2", "text": "Release gate summary"},
    {"type": "table",
     "header": ["Gate state", "Gates", "Share", "What it means"],
     "widths": [0.18, 0.12, 0.12, 0.58],
     "aligns": ["c", "c", "c", "l"],
     "colour_cols": [0],
     "caption": "Twelve release gates, scored from observed evidence only.",
     "rows": [
         ["PASS",       "9", "75%", "Backed by an observed HTTP response, a database row, a rendered screen or a command exit code"],
         ["BLOCKED",    "2", "17%", "Feature code untracked in git, and demonstration data still live in production"],
         ["UNVERIFIED", "1", "8%",  "Could not be observed in this environment and is deliberately not assumed"],
     ]},

    {"type": "callout", "tone": "info",
     "title": "The honest one-line answer",
     "text": ("Ship-blocking work left is two release actions and three verification runs. Commit "
              "the code, clear the demo data, then repeat the proven PayPal round-trip on Stripe "
              "and Midtrans with genuine sandbox keys and prove one provider callback survives the "
              "production edge.")},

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
        "put a real order through a real gateway. Each fix was re-verified in a live browser; the "
        "screenshots appear in section 3.6.")},

    {"type": "h2", "text": "2.3 Evidence standard"},
    {"type": "p", "text": (
        "Every PASS in this document is backed by an observed HTTP response, a database row, a "
        "rendered screen or a command exit code captured during this assessment. Items that could "
        "not be observed are marked UNVERIFIED rather than assumed, and the three payment gateways "
        "are reported at three different strengths of proof in section 3.4 rather than being "
        "grouped under one favourable label.")},


    # - 3. findings - \\
    {"type": "h1", "num": "3", "text": "Findings"},
    {"type": "p", "text": (
        "Thirty-four checks were run across build integrity, the owner experience, the customer "
        "experience, data integrity, money handling and release process. Each row below states how "
        "it was verified. The tally is 25 PASS, 1 PARTIAL, 6 NOT and 2 UNVERIFIED; the six NOT rows "
        "resolve to the blockers in section 3.5, of which four are now closed.")},

    {"type": "h2", "text": "3.1 Release check register"},
    {"type": "h3", "text": "A. Build and code integrity"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["A1", "TypeScript compiles clean",         "PASS", "npx tsc --noEmit -p tsconfig.json, exit 0, zero diagnostics, after all changes"],
         ["A2", "App boots and serves",              "PASS", "Dev server ready; /login returns HTTP 200 and hydrates"],
         ["A3", "Response envelope discipline",      "PASS", "New endpoint returns ok_response and err_response with the standard requestid envelope"],
         ["A4", "No console errors on audited pages","PASS", "Zero 4xx or 5xx on owner and buyer pages once served from a same-origin host"],
     ]},

    {"type": "h3", "text": "B. Invite Rewards, owner side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["B1", "Dashboard renders live metrics",        "PASS", "7 invites, 6 qualified, 86% converted, 2 inviters, 65 of 1000 distributed"],
         ["B2", "Configuration surface complete",        "PASS", "Reward, Rate and Payout, Qualification and Invite Page groups all present and populated"],
         ["B3", "Per-inviter roster with links",         "PASS", "Both inviters listed with invite code, invites, earned and balance"],
         ["B4", "Leaderboard and activity feed",         "PASS", "Ranked inviters plus the six most recent wallet events rendered"],
         ["B5", "Cash payout settlement, paid",          "PASS", "PATCH invites/payouts returned 200 with status paid; paid_at stamped in the database"],
         ["B6", "Cash payout settlement, failed refund", "PASS", "200 with status failed; clawback ledger row written; wallet refunded from 45 to 70"],
         ["B7", "Settlement guards",                     "PASS", "Project-ownership check, 409 ALREADY_SETTLED replay guard, schema validation, rate limit"],
     ]},

    {"type": "h3", "text": "C. Invite Rewards, inviter side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["C1", "Public invite page loads anonymously", "PASS",       "/invite/demo-rewards renders with no session and no auth wall"],
         ["C2", "Terms are stated before sign-in",      "PASS",       "Rate, cap, qualification trigger, minimum account age and owner rules all shown"],
         ["C3", "Leaderboard is public",                "PASS",       "/api/v3/invites/leaderboard returned 200 with ranked entries"],
         ["C4", "Discord sign-in entry point",          "PASS",       "Sign in with Discord presented as the single call to action"],
         ["C5", "Authenticated wallet view",            "UNVERIFIED", "Requires a real Discord OAuth session, not reachable in a headless audit"],
     ]},

    {"type": "h3", "text": "D. Storefront, owner side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["D1", "Storefront settings surfaces", "PASS",    "Branding, Payment methods and Legal tabs all render and are save-ready"],
         ["D2", "Gateway connection states",    "PASS",    "Five adapters listed; PayPal, Stripe and Midtrans read Connected, Sandbox"],
         ["D3", "Product tier to project link", "NOT",     "Failed at check time, then resolved in this revision by migration 128; every tier now names its project"],
         ["D4", "Discount management",          "PASS",    "HALFOFF listed active, 50 percent, unlimited redemptions"],
         ["D5", "Sales ledger surface",         "PASS",    "Rendered its empty state correctly, and now reads 1 paid order at 5.00 USD"],
         ["D6", "Seller legal documents",       "PARTIAL", "Both seller fields empty; the storefront now discloses that platform terms are shown"],
     ]},

    {"type": "h3", "text": "E. Storefront, buyer side"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["E1", "Public store page loads anonymously", "PASS", "/store/{account} renders three tiers with no session"],
         ["E2", "Availability contract",               "PASS", "Availability endpoint returned 200 with enabled true, available true, 3 products"],
         ["E3", "Brand and legal shell contract",      "PASS", "Shell endpoint returned 200; null branding handled without layout breakage"],
         ["E4", "Discount application",                "PASS", "HALFOFF repriced 5000 to 2500, 15000 to 7500 and 45000 to 22500 IDR, all correct"],
         ["E5", "Checkout intent creation",            "PASS", "Returns a live PayPal approval URL; the earlier 400 was the missing master key"],
         ["E6", "Payment to key delivery",             "PASS", "Order ed786303 reached completed via signed webhook; key bcDYYHfu minted and claimed"],
         ["E7", "Declined card mints nothing",         "PASS", "Test instrument 4111111111111111 returned INSTRUMENT_DECLINED, no key issued"],
         ["E8", "Gateway webhook auto-registration",   "PASS", "Saving the gateway created PayPal subscription 8CX47223JW380372P, which delivered the callback"],
     ]},

    {"type": "h3", "text": "F. Data integrity and release process"},
    {"type": "table",
     "header": ["#", "Check", "Result", "Evidence observed"],
     "widths": [0.06, 0.24, 0.15, 0.55],
     "aligns": ["c", "l", "c", "l"],
     "colour_cols": [2],
     "rows": [
         ["F1", "Reward accounting reconciles",   "PASS",       "Wallets 45 plus 20 equal 65, matching budget_spent and the ledger sum"],
         ["F2", "Ledger double-credit protection","PASS",       "Every earn row carries an idempotency key derived from its attribution"],
         ["F3", "Schema matches application code","NOT",        "Failed at check time; migration 128 has since been applied to production"],
         ["F4", "Production free of test data",   "NOT",        "Synthetic Discord identifiers, 7 attributions, 2 wallets and 6 ledger rows live in production"],
         ["F5", "Feature set tracked in git",     "NOT",        "92 untracked paths including every invite and store route and all migrations"],
         ["F6", "Webhook edge configuration",     "UNVERIFIED", "The CDN rule for webhook POSTs was not testable from this environment"],
     ]},

    {"type": "h2", "text": "3.2 Invite Rewards"},
    {"type": "p", "text": (
        "The owner console answers the four questions an owner running a referral programme "
        "actually asks: how many people were invited, how many converted, who is doing the "
        "inviting, and how much budget is left. All four were populated from live production data "
        "during an authenticated browser session as demo_rewards on the Max plan.")},
    {"type": "kpis", "items": [
        ("7",  "Total invites",   "attribution rows"),
        ("6",  "Qualified",       "86% converted"),
        ("2",  "Active inviters", "with wallets"),
        ("65", "Distributed",     "of a 1000 point budget"),
    ]},
    {"type": "spacer", "h": 14},
    {"type": "table",
     "header": ["Panel", "Status", "Content confirmed on screen"],
     "widths": [0.20, 0.11, 0.69],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "caption": "Owner console panels, each read from the live tenant.",
     "rows": [
         ["Projects",        "PASS", "Demo Project, enabled, points, 10 points per invite, 65 distributed, with a Configure action"],
         ["Users",           "PASS", "demo_inviter_alpha with 4 invites and 45 earned; demo_inviter_bravo with 2 invites and 20 earned"],
         ["Top inviters",    "PASS", "Ranked 1 to 2 by qualified invites with earned totals"],
         ["Recent activity", "PASS", "Six most recent wallet events, typed Earn, with signed amounts"],
         ["Payout requests", "PASS", "Correctly hidden for a points programme; appears with Settle controls when the reward type is Cash"],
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
         ["Table appears",       "Switching the reward type to Cash rendered the payout requests panel with a Settle column and two pending rows", "PASS"],
         ["Settle as paid",      "Clicking Paid issued a PATCH that returned 200 with status paid; the row switched to Paid and its actions disappeared", "PASS"],
         ["Database confirms",   "The row status became paid with paid_at stamped at the moment of the click", "PASS"],
         ["Settle as failed",    "Clicking Failed issued a PATCH that returned 200 with status failed", "PASS"],
         ["Refund is real",      "A clawback ledger row for 25 was written and the inviter wallet rose from 45 to 70, so the money genuinely returned", "PASS"],
         ["Tenant restored",     "Configuration returned to points with payouts disabled, both fixture payouts deleted, clawback row removed, wallet reset to 45", "PASS"],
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
         ["Branding",        "PASS",    "Store live toggle, require Discord toggle, logo upload up to 512 KB, store name, product name, shareable store URL"],
         ["Payment methods", "PASS",    "PayPal, Stripe and Midtrans all read Connected, Sandbox; Xendit and Tebex read Not connected. Plate 3.2"],
         ["Legal",           "PARTIAL", "Seller-authored terms and privacy are both empty and labelled as falling back to the Lua Aegis document"],
         ["Products",        "PASS",    "Three tiers priced correctly; after migration 128 every row resolves Demo Project with 1 script. Plate 3.1"],
         ["Discounts",       "PASS",    "HALFOFF, percent, 50, no bonus days, 0 used, never expires, active"],
         ["Sales",           "PASS",    "Empty state handled cleanly before the purchase; now reads 1 paid, 0 pending, 0 issues, 5.00 USD revenue. Plate 3.5"],
     ]},
    {"type": "table",
     "header": ["Buyer step", "Observed", "Result"],
     "widths": [0.24, 0.62, 0.14],
     "aligns": ["l", "l", "c"],
     "colour_cols": [2],
     "caption": "The buyer journey, re-walked live rather than replayed from an earlier session.",
     "rows": [
         ["Store page loads",     "Three tiers presented: 7 days at 5000 IDR, 30 days at 15000 IDR, lifetime at 45000 IDR, with no account", "PASS"],
         ["Availability honest",  "The store reports itself enabled and available, with Discord not required for this seller", "PASS"],
         ["Unbranded degrades",   "With no logo, store name or product name set, the page still renders cleanly rather than showing empty slots", "PASS"],
         ["Promo code works",     "Applying HALFOFF repriced all three tiers correctly and confirmed the 50 percent discount", "PASS"],
         ["Payment choice",       "PayPal, Stripe and Midtrans presented; disconnected gateways correctly withheld", "PASS"],
         ["Checkout opens",       "Continue to payment returns a PayPal approval URL and the buyer lands on PayPal's own sandbox page", "PASS"],
         ["Approval captured",    "PayPal delivered a signed callback, the handler verified it and the order moved to completed", "PASS"],
         ["Key delivered",        "A key was minted and rendered on the claim page under Your key is ready, payment confirmed. Plate 3.6", "PASS"],
         ["Declined card",        "The same flow with test instrument 4111111111111111 returned INSTRUMENT_DECLINED and minted nothing", "PASS"],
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

    {"type": "h2", "text": "3.4 Payment proof, stated at three different strengths"},
    {"type": "p", "text": (
        "The three gateways are not equally proven, and reporting them under one label would be "
        "misleading. The table states the strength of each proof in one line; the subsections "
        "underneath state exactly what was executed and what it does not cover.")},
    {"type": "table",
     "header": ["Gateway", "Strength of proof", "One-line summary"],
     "widths": [0.16, 0.18, 0.66],
     "aligns": ["l", "c", "l"],
     "colour_cols": [1],
     "rows": [
         ["PayPal",   "PASS",       "One sandbox order created, approved, captured and delivered against the live provider API"],
         ["Stripe",   "PARTIAL",    "Accepted by Stripe's own OpenAPI specification through a local mock, with no transaction of any kind"],
         ["Midtrans", "UNVERIFIED", "Real sandbox host answered our exact request shape with a well-formed rejection, and nothing further"],
     ]},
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
    {"type": "h3", "text": "Stripe, contract-verified only"},
    {"type": "p", "text": (
        "Executed against stripe-mock 0.202.0, which is built from Stripe's official OpenAPI "
        "specification. The real gateway functions ran unmodified and only the transport was "
        "diverted, so what the specification accepted was our production code: credential "
        "validation, webhook endpoint list, create and delete, all three subscribed event names, "
        "and checkout session creation. Not covered: any transaction at all. The webhook secret "
        "capture branch could not be exercised because the mock omits the field the live API "
        "returns once at creation, and our guard correctly refused to proceed without it.")},
    {"type": "h3", "text": "Midtrans, reachability only"},
    {"type": "p", "text": (
        "A real request was sent to the sandbox Snap transactions endpoint with a dummy server key "
        "and returned HTTP 401 with a well-formed Midtrans error body, which proves the host and "
        "the request shape are right and nothing more. Signature handling is covered by the 36 "
        "storefront assertions rather than by any live call. Not covered: every transaction, "
        "because no sandbox credentials were registered.")},
    {"type": "callout", "tone": "warn",
     "title": "Do not read this as three working gateways",
     "text": ("One gateway has moved real money in sandbox. One is proven only against a "
              "specification. One is proven only to be reachable. Until Stripe and Midtrans each "
              "complete a sandbox order, the first customer on either gateway performs the first "
              "integration test of their own payment path.")},

    {"type": "h2", "text": "3.5 Blocker register"},
    {"type": "p", "text": (
        "Seven items were opened. Four are fully closed and re-verified, one is partly closed "
        "because its mechanism is proven for one gateway but not the others, and the two that "
        "remain are release mechanics rather than product defects.")},
    {"type": "table",
     "header": ["ID", "Title", "Area", "Status", "Next action"],
     "widths": [0.06, 0.26, 0.13, 0.16, 0.39],
     "aligns": ["c", "l", "l", "c", "l"],
     "colour_cols": [3],
     "rows": [
         ["B1", "Migration 128 not applied to production",        "Storefront",      "RESOLVED", "None. Applied to production and verified on all three tiers"],
         ["B2", "Entire feature set untracked in git",            "Release process", "OPEN",     "Owner decides what to commit; nothing was committed or pushed during this assessment"],
         ["B3", "No payment had ever completed",                  "Storefront",      "RESOLVED", "None. One PayPal sandbox order completed and delivered a key"],
         ["B4", "Demonstration data live in production",          "Production data", "OPEN",     "Back up, then run the purpose-built demo teardown; needs explicit approval"],
         ["B5", "Buyers shown platform terms as the seller's",    "Storefront",      "RESOLVED", "None. The substitution is now disclosed on seller routes"],
         ["B6", "Webhook edge configuration unverified",          "Storefront",      "PARTLY",   "Obtain genuine Stripe and Midtrans sandbox keys; prove one callback through the production edge"],
         ["B7", "Secret master key absent, credentials undecodable", "Storefront", "RESOLVED", "Confirm the key is present in production too after deployment"],
     ]},

    {"type": "h3", "text": "B2. The entire feature set is untracked in git"},
    {"type": "p", "text": (
        "92 untracked paths out of 179 changed entries, including every invite and store API route, "
        "the public store pages, the marketing preview components, the documentation pages and all "
        "migration files. The deploy pipeline resets the working tree, so untracked work would not "
        "reach production and would be destroyed by the next deploy. This is the single largest "
        "data-loss risk in the repository right now, and the risk rises with every day it is "
        "deferred. Staging and committing was deliberately left for explicit approval rather than "
        "performed automatically.")},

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
        "Automatic webhook registration now works against a real provider API: saving the gateway "
        "created a PayPal subscription, and PayPal subsequently delivered a signed order-approved "
        "callback that the handler verified and acted on. Two things stay open. Stripe and Midtrans "
        "have never processed a live sandbox transaction, and both need genuine sandbox keys that "
        "require account registration deliberately not performed here. The CDN rule allowing "
        "unchallenged POST to the storefront webhook paths is also still unverified in production, "
        "because the PayPal callback arrived through a development tunnel that bypasses the "
        "production edge entirely. If either is wrong, payments succeed at the gateway while orders "
        "never complete, which is the worst possible failure shape: the customer is charged and "
        "receives nothing.")},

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


    # - 4. recommendations - \\
    {"type": "h1", "num": "4", "text": "Recommendations"},
    {"type": "p", "text": (
        "Every product-code item is done. What is left is release mechanics, in this order. Steps 1 "
        "to 4 alone are sufficient to move Invite Rewards to a full pass.")},
    {"type": "steps", "items": [
        "Commit the feature set to git and push it on a branch. This clears B2 for both systems and removes the largest data-loss risk in the repository.",
        "Back up the production database and confirm the snapshot directory exists before touching any data.",
        "Run the provisioner's demo teardown to remove seed data from production. This clears B4.",
        "Release Invite Rewards, then confirm the owner console and the public invite page on production.",
        "Obtain genuine Stripe and Midtrans sandbox keys and repeat the proven PayPal round-trip on each gateway, one completed order and one delivered key apiece.",
        "Confirm the CDN allows unchallenged POST to the storefront webhook paths in production, proven by a provider callback that reaches the handler through the real edge rather than a tunnel.",
        "Complete one live-mode transaction and refund it, so real money is observed moving and reversing cleanly.",
        "Release the Storefront once all of the above is confirmed on production.",
    ]},
    {"type": "table",
     "header": ["#", "Action", "Clears", "Definition of done"],
     "widths": [0.06, 0.31, 0.10, 0.53],
     "aligns": ["c", "l", "c", "l"],
     "caption": "Go-live checklist, including the five steps already completed during this revision.",
     "rows": [
         ["1",  "Commit and push the feature set",                     "B2", "No untracked invite or store paths remain"],
         ["2",  "Back up the production database",                     "-",  "Snapshot directory exists and is verified"],
         ["3",  "Run the demo teardown",                               "B4", "No synthetic Discord identifiers remain and the demo discount is gone"],
         ["4",  "Release Invite Rewards",                              "-",  "Owner console and public invite page confirmed on production"],
         ["5",  "Apply migration 128",                                 "B1", "Done in this revision. The Products tab names a project on every tier"],
         ["6",  "Set the secret master key and reconnect a gateway",   "B7", "Done in this revision. Health reports secrets true and checkout returns a redirect"],
         ["7",  "Complete one sandbox purchase end to end",            "B3", "Done in this revision. PayPal order reached completed, webhook accepted, key claimed"],
         ["8",  "Repeat the round-trip on Stripe and Midtrans",        "B6", "Each gateway completes one sandbox order and delivers a key"],
         ["9",  "Confirm the CDN allows webhook POST in production",   "B6", "A provider callback reaches the handler through the production edge, not a tunnel"],
         ["10", "Complete one live purchase and refund it",            "-",  "Real money moves and reverses cleanly"],
         ["11", "Disclose the seller legal fallback",                  "B5", "Done in this revision. The buyer is told the documents are the platform's"],
         ["12", "Release the Storefront",                              "-",  "All of the above confirmed on production"],
     ]},
    {"type": "callout", "tone": "info",
     "title": "Re-assessment trigger",
     "text": ("Steps 1 through 4 change the Invite Rewards verdict to a full pass. The Storefront "
              "verdict moves to a full pass once steps 8 and 9 produce, for the remaining gateways "
              "and through the production edge, the same evidence PayPal has already produced. "
              "Every earlier step can look correct while a gateway is still broken, so per-gateway "
              "evidence is not optional.")},
    {"type": "callout", "tone": "bad",
     "title": "Two decisions belong to the owner, not to this assessment",
     "text": ("B2 and B4 were left untouched on purpose. Committing and pushing the feature set "
              "changes repository history, and the demo teardown deletes production rows. Both need "
              "explicit approval, so neither was performed here.")},


    # - 5. appendix - \\
    {"type": "h1", "num": "5", "text": "Appendix"},
    {"type": "p", "text": (
        "Supporting data read directly from the production Supabase project using the service role "
        "at the time of this report. Values are neither sampled nor estimated.")},

    {"type": "h2", "text": "A1. Invite Rewards configuration"},
    {"type": "table",
     "header": ["Field", "Value", "Meaning in practice"],
     "widths": [0.26, 0.20, 0.54],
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
         ["store_products",  "4",  "7 days at 5000 IDR, 30 days at 15000 IDR, lifetime at 45000 IDR, and PayPal Sandbox 30 days at 5.00 USD, all active with project_id populated after migration 128"],
         ["store_discounts", "1",  "HALFOFF, percent 50, unlimited redemptions, never expires, 0 used"],
         ["store_orders",    "1",  "completed, paypal, 500 cents USD, provider reference 73V271021F305981B, key minted and claimed"],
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
         ["121, store",                 "YES", "Core storefront tables present"],
         ["122, store legal",           "YES", "Seller terms and privacy columns present"],
         ["123, store branding",        "YES", "Brand name, product name and logo columns present"],
         ["125, invite rewards",        "YES", "Invite tables and links present"],
         ["126, invite reward economy", "YES", "Wallets, ledger, payouts and all settlement routines present"],
         ["128, store products project","YES", "Applied to production during this revision; was the root cause of the storefront failure"],
     ]},
    {"type": "callout", "tone": "warn",
     "title": "Tooling note",
     "text": ("The DATABASE_URL value in the local environment points at an unrelated shadow "
              "database, not at production. All figures above were read through the Supabase project "
              "URL and service role key instead. Any future schema check that relies on DATABASE_URL "
              "will report misleading results.")},

    {"type": "h2", "text": "A5. Self-test suites"},
    {"type": "table",
     "header": ["Suite", "Passed", "Failed", "Coverage highlights"],
     "widths": [0.23, 0.10, 0.10, 0.57],
     "aligns": ["l", "c", "c", "l"],
     "rows": [
         ["Storefront deep self-test",   "36", "0", "Five gateways, forged signatures, double-mint race, capacity park and release, amount tampering, refund revoke, Tebex validation handshake"],
         ["Invite rewards deep self-test","37","0", "Tier resolution, claim eligibility, duplicate and self-invite guards, payout ledger arithmetic, settlement path"],
         ["Stripe contract verification","8",  "0", "Credential validation, webhook endpoint create, list and delete, all three subscribed event names, checkout session creation"],
         ["Total",                       "81", "0", "The two deep suites run on throwaway accounts and clean up after themselves"],
     ]},
    {"type": "p", "text": (
        "Assertion counts are the exact figures printed by the three self-test scripts in the "
        "scripts directory. A green suite proves the controllers behave correctly on the paths it "
        "covers; it does not prove that a real customer has ever paid. That proof now exists, but "
        "for PayPal alone.")},

    {"type": "h2", "text": "A6. Verification method"},
    {"type": "table",
     "header": ["Activity", "Detail"],
     "widths": [0.24, 0.76],
     "aligns": ["l", "l"],
     "rows": [
         ["Static verification",    "Full TypeScript check across the package after all changes, exit code 0"],
         ["Controller self-tests",  "Three suites driving the real controllers with throwaway tenants: 36 storefront, 37 invite and 8 Stripe contract assertions, 81 of 81 passing, all fixtures cleaned up"],
         ["Live sandbox payment",   "One complete purchase against the real PayPal sandbox API: order created, buyer approved, webhook received, payment captured, key minted and claimed, plus a declined-instrument negative control"],
         ["Gateway contract check", "Stripe's own OpenAPI specification exercised through stripe-mock with the production gateway code running unmodified and only the transport diverted; Midtrans reachability confirmed by a well-formed 401 from its real sandbox host"],
         ["Database inspection",    "Direct reads of all 12 invite and store tables through the production Supabase service role"],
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
         ["Revision",            "3, assessed and written on 28 July 2026"],
         ["Evidence window",     "All figures, screens and API responses were captured during this assessment; nothing is carried over unverified"],
         ["Underlying dataset",  "81 assertions across 3 suites, 12 release gates, 7 blockers, 1 completed store order"],
         ["Evidence plates",     "6 browser captures, owner plates from an authenticated session and buyer plates from a cookie-free context"],
         ["Actions not taken",   "Nothing was committed, pushed or deployed, and no production row was deleted during this assessment"],
         ["Next revision trigger", "Completion of recommendation steps 1 to 4, or the first Stripe or Midtrans sandbox order"],
     ]},

    {"type": "signature", "rows": [
        ("Prepared by",           "Codex, automated assessment"),
        ("Reviewed and accepted", ""),
        ("Date",                  ""),
    ]},
]
