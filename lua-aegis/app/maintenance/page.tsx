import type { Metadata } from 'next'
import {
  Fragment_Mono,
  Google_Sans_Flex,
  Instrument_Serif,
}                        from 'next/font/google'
import { notFound }            from 'next/navigation'
import { maintenance_enabled } from '@/lib/maintenance_mode'
import { MaintenancePage }     from './_maintenance_page'

const __maintenance_sans = Google_Sans_Flex({
  subsets           : ['latin'],
  display           : 'swap',
  variable          : '--maintenance-sans',
  adjustFontFallback: false,
})

const __maintenance_serif = Instrument_Serif({
  weight  : '400',
  subsets : ['latin'],
  display : 'swap',
  variable: '--maintenance-serif',
})

const __maintenance_mono = Fragment_Mono({
  weight  : '400',
  subsets : ['latin'],
  display : 'swap',
  variable: '--maintenance-mono',
})

export const metadata: Metadata = {
  title      : 'Lua Aegis — Under Maintenance',
  description: 'Lua Aegis is temporarily unavailable while maintenance is in progress.',
  robots     : { index: false, follow: false },
}

/**
 * @description render the public maintenance surface used by the global request gate.
 * @returns {React.ReactNode}
 */
export default function Page() {

  if (!maintenance_enabled()) notFound()

  const __font_class_name = [
    __maintenance_sans.variable,
    __maintenance_serif.variable,
    __maintenance_mono.variable,
  ].join(' ')

  return <MaintenancePage font_class_name={__font_class_name} />

}
