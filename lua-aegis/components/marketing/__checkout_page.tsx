'use client'

import Link from 'next/link'
import { ArrowRight,
         CheckCircle } from '@solar-icons/react'
import { MarketingFooterMini } from '@/components/marketing/footer_mini'
import { MARKETING_PRICING }   from '@/lib/marketing_content'
import { PLAN_PRICING }        from '@/lib/pricing'

/**BEGIN render public checkout */
export function __MarketingCheckoutPage() {

  return (

    <>
      <main className="overflow-hidden bg-black pb-24 pt-28 sm:pb-32 sm:pt-32">
        <div className="mx-auto max-w-6xl px-6 sm:px-10">

          <section aria-labelledby="checkout-title" className="relative isolate overflow-hidden border border-white/[0.1] bg-[#050505]">
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_72%_80%_at_50%_0%,rgba(52,211,153,0.12),transparent_68%)]" />
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.045)_1px,transparent_1px)] bg-[size:72px_72px]" />

            <div className="relative px-6 py-16 sm:px-10 sm:py-20 lg:px-16 lg:py-24">
              <p className="text-[12px] font-medium uppercase tracking-[0.22em] text-emerald-300/70">Lua Aegis checkout</p>
              <h1 id="checkout-title" className="mt-5 max-w-3xl text-4xl font-normal leading-[1.04] tracking-[-0.045em] text-white sm:text-5xl md:text-6xl">
                Choose the tools your script business needs.
              </h1>
              <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-white/60 sm:text-[16px]">
                Lua Aegis is a software service for developers who protect and manage their own or authorized Lua code. Review the plans below, then sign in to continue through the existing secure checkout.
              </p>

              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/buy" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-emerald-400 px-5 py-2.5 text-[13px] font-medium text-black transition-colors hover:bg-emerald-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-300">
                  Sign in and continue
                  <ArrowRight size={16} weight="Bold" aria-hidden />
                </Link>
                <Link href="/login?tab=signup&next=%2Fbuy" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/[0.14] px-5 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-white/[0.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
                  Create an account
                  <ArrowRight size={16} weight="Bold" aria-hidden />
                </Link>
              </div>

              <p className="mt-4 max-w-xl text-[12px] leading-relaxed text-white/40">
                The payment step is available after authentication. A paid plan is a one-time purchase for 30 days of access; the final amount and payment method are shown in the secure checkout.
              </p>
            </div>
          </section>

          <section id="plans" aria-labelledby="plan-title" className="pt-20 sm:pt-28">
            <div className="max-w-2xl">
              <p className="text-[12px] font-medium uppercase tracking-[0.22em] text-white/40">Plans and inclusions</p>
              <h2 id="plan-title" className="mt-4 text-3xl font-normal tracking-[-0.04em] text-white sm:text-4xl">Clear pricing, listed before checkout.</h2>
              <p className="mt-4 text-[14px] leading-relaxed text-white/55">
                Every paid tier below uses the current server-side price source. Prices are shown in USD and IDR; the secure checkout confirms the applicable currency and final amount.
              </p>
            </div>

            <div className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {MARKETING_PRICING.tiers.map(tier => {

                const price = tier.plan ? PLAN_PRICING[tier.plan] : null

                return (
                  <article key={tier.name} className={`flex h-full flex-col rounded-3xl border p-6 ${tier.highlighted ? 'border-emerald-400/35 bg-emerald-400/[0.06]' : 'border-white/[0.1] bg-white/[0.025]'}`}>
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-xl font-medium tracking-tight text-white">{tier.name}</h3>
                      {tier.highlighted && <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.14em] text-emerald-300">Popular</span>}
                    </div>
                    <p className="mt-3 min-h-10 text-[13px] leading-relaxed text-white/50">{tier.description}</p>

                    <div className="mt-6">
                      {price ? (
                        <>
                          <div className="flex items-baseline gap-2">
                            <span className="text-[14px] text-white/30 line-through">${price.usd_original}</span>
                            <span className="text-4xl font-medium tracking-[-0.06em] text-white">${price.usd}</span>
                            <span className="text-[12px] text-white/40">/ 30 days</span>
                          </div>
                          <p className="mt-2 text-[12px] text-white/45">
                            <span className="line-through">{price.idr_original}</span>{' '}
                            <span className="text-emerald-300">{price.idr}</span>
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="flex items-baseline gap-2">
                            <span className="text-4xl font-medium tracking-[-0.06em] text-white">Free</span>
                            <span className="text-[12px] text-white/40">to start</span>
                          </div>
                          <p className="mt-2 text-[12px] text-white/45">No card required</p>
                        </>
                      )}
                    </div>

                    <ul className="mt-7 flex flex-1 flex-col gap-3">
                      {tier.features.map(feature => (
                        <li key={feature.label} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-white/75">
                          <CheckCircle size={16} weight="Bold" className="mt-0.5 shrink-0 text-emerald-400/80" aria-hidden />
                          <span>{feature.label}</span>
                        </li>
                      ))}
                    </ul>

                    <Link href={tier.plan ? '/buy' : '/login?tab=signup'} className={`mt-8 inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white ${tier.highlighted ? 'bg-emerald-400 text-black hover:bg-emerald-300' : 'border border-white/[0.14] text-white hover:bg-white/[0.06]'}`}>
                      {tier.plan ? 'Continue to checkout' : 'Start for free'}
                      <ArrowRight size={16} weight="Bold" aria-hidden />
                    </Link>
                  </article>
                )

              })}
            </div>
          </section>

          <section aria-labelledby="service-title" className="mt-20 grid gap-4 border-y border-white/[0.1] py-12 sm:mt-28 sm:grid-cols-[0.9fr_1.1fr] sm:gap-12 sm:py-16">
            <div>
              <p className="text-[12px] font-medium uppercase tracking-[0.22em] text-white/40">The service</p>
              <h2 id="service-title" className="mt-4 text-3xl font-normal tracking-[-0.04em] text-white sm:text-4xl">What you’re buying.</h2>
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <h3 className="text-[15px] font-medium text-white">Code protection</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-white/55">Online obfuscation for developer-owned or authorized Lua source code before delivery.</p>
              </div>
              <div>
                <h3 className="text-[15px] font-medium text-white">Access management</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-white/55">License keys, whitelist rules, device binding, and controlled script delivery.</p>
              </div>
              <div>
                <h3 className="text-[15px] font-medium text-white">Developer workspace</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-white/55">Projects, usage analytics, REST API access, and optional storefront tools in one dashboard.</p>
              </div>
              <div>
                <h3 className="text-[15px] font-medium text-white">Help when you need it</h3>
                <p className="mt-2 text-[13px] leading-relaxed text-white/55">Documentation, Discord support, and monitored business contact channels.</p>
              </div>
            </div>
          </section>

          <section aria-labelledby="steps-title" className="py-20 sm:py-28">
            <div className="max-w-2xl">
              <p className="text-[12px] font-medium uppercase tracking-[0.22em] text-white/40">Checkout flow</p>
              <h2 id="steps-title" className="mt-4 text-3xl font-normal tracking-[-0.04em] text-white sm:text-4xl">From plan to access in four steps.</h2>
            </div>
            <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['01', 'Create or sign in', 'Use your Lua Aegis account to enter the protected purchase flow.'],
                ['02', 'Choose a plan', 'Select Pro, Pro+, or Max and review the displayed price.'],
                ['03', 'Complete payment', 'Confirm the order through the payment method shown in checkout.'],
                ['04', 'Get access', 'Your purchased 30-day plan activates after payment confirmation.'],
              ].map(([number, title, description]) => (
                <li key={number} className="rounded-2xl border border-white/[0.1] bg-white/[0.025] p-5">
                  <span className="text-[12px] font-medium tabular-nums text-emerald-300/80">{number}</span>
                  <h3 className="mt-5 text-[15px] font-medium text-white">{title}</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-white/50">{description}</p>
                </li>
              ))}
            </ol>

            <div className="mt-8 rounded-2xl border border-white/[0.1] bg-white/[0.025] p-5 text-[13px] leading-relaxed text-white/55 sm:p-6">
              Lua Aegis is an independent service. It is not affiliated with, sponsored by, or endorsed by Roblox Corporation. Only use the service with code and content you own or are authorized to manage.
              <span className="mt-3 block"><Link href="/contact" className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200">Questions before checkout? Contact the business team.</Link></span>
            </div>
          </section>

        </div>
      </main>
      <MarketingFooterMini />
    </>

  )

}
