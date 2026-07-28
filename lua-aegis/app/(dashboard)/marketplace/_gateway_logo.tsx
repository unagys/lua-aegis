'use client'

// - official brand logo marks for the payment gateways (no text placeholders). rendered MONOCHROME via  - \\
// - `currentColor` (the caller sets the colour — white/foreground) so every mark reads as one clean set. - \\
// - PayPal / Stripe / Xendit use the official single-path glyphs (Simple Icons); Midtrans uses its       - \\
// - OFFICIAL 3-bar logogram (github.com/veritrans/logo), recoloured to currentColor.                     - \\

interface gw_spec { viewBox: string; body: React.ReactNode }

const __specs: Record<string, gw_spec> = {
  paypal: {
    viewBox: '0 0 24 24',
    body   : <path fill="currentColor" d="M15.607 4.653H8.941L6.645 19.251H1.82L4.862 0h7.995c3.754 0 6.375 2.294 6.473 5.513-.648-.478-2.105-.86-3.722-.86m6.57 5.546c0 3.41-3.01 6.853-6.958 6.853h-2.493L11.595 24H6.74l1.845-11.538h3.592c4.208 0 7.346-3.634 7.153-6.949a5.24 5.24 0 0 1 2.848 4.686M9.653 5.546h6.408c.907 0 1.942.222 2.363.541-.195 2.741-2.655 5.483-6.441 5.483H8.714Z" />,
  },
  stripe: {
    viewBox: '0 0 24 24',
    body   : <path fill="currentColor" d="M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z" />,
  },
  xendit: {
    viewBox: '0 0 24 24',
    body   : <path fill="currentColor" d="M11.781 2.743H7.965l-5.341 9.264 5.341 9.263-1.312 2.266L0 12.007 6.653.464h6.454l-1.326 2.279Zm-5.128 2.28 1.312-2.28L9.873 6.03 8.561 8.296 6.653 5.023Zm9.382-2.28 1.312 2.28L7.965 21.27l-1.312-2.279 9.382-16.248Zm-5.128 20.793 1.298-2.279h3.83L14.1 17.931l1.312-2.267 1.926 3.337 4.038-6.994-5.341-9.264L17.347.464 24 12.007l-6.653 11.529h-6.44Z" />,
  },
  midtrans: {
    // - official Midtrans logogram (3 bars), recoloured monochrome. - \\
    viewBox: '0 0 55.42 59.793',
    body   : (
      <>
        <path fillRule="evenodd" fill="currentColor" d="M3.959,48.243A3.958,3.958,0,0,1,0,44.285v-28.8a3.959,3.959,0,1,1,7.917,0v28.8A3.958,3.958,0,0,1,3.959,48.243Z" />
        <path fillRule="evenodd" fill="currentColor" d="M51.461,48.243A3.958,3.958,0,0,1,47.5,44.285V15.508a3.959,3.959,0,1,1,7.917,0V44.285A3.959,3.959,0,0,1,51.461,48.243Z" />
        <path fillRule="evenodd" fill="currentColor" d="M27.71,59.793a3.96,3.96,0,0,1-3.959-3.959V3.959a3.959,3.959,0,1,1,7.917,0V55.834A3.959,3.959,0,0,1,27.71,59.793Z" />
      </>
    ),
  },
  tebex: {
    // - official Tebex logogram (icon path lifted from the tebex.io wordmark), recoloured monochrome. - \\
    viewBox: '0 0 21.25 50',
    body   : <path fill="currentColor" d="M11.9031 12.7052C13.8816 9.5737 17.4647 8.66646 17.4647 8.66646C17.4647 8.66646 10.6263 6.93188 10.6263 0C10.6263 6.93188 3.78397 8.66646 3.78397 8.66646C3.78397 8.66646 7.36838 9.5737 9.34826 12.7052H0V24.7107L2.12526 20.9928H6.37447V41.7124L14.8742 50V24.6308C12.7066 23.6565 9.59277 21.1797 8.47727 19.2904C10.3818 19.851 12.9366 20.5882 14.9258 20.9941H21.25V12.7052H11.9031Z" />,
  },
}

/**
 * @description monochrome brand logo mark for a payment gateway id (inherits `currentColor`). renders
 *   nothing for an unknown id.
 * @param {{ id: string; size?: number }} props
 * @returns {JSX.Element | null}
 */
export function GatewayLogo({ id, size = 18 }: { id: string; size?: number }) {

  const spec = __specs[id]
  if (!spec) return null

  return (
    <svg width={size} height={size} viewBox={spec.viewBox} aria-hidden="true">
      {spec.body}
    </svg>
  )

}
