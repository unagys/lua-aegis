// - public /ad-reward/privacy — privacy + data notice for the ad-reward key system. static legal - \\
// - copy, no slug + no data lookup. shares chrome with the terms page via LegalShell. copy was     - \\
// - humanized from the source notice and rebranded to Lua Aegis.                                    - \\

import { LegalShell, LegalSection, LegalText } from '@/app/ad-reward/elements/legal_shell'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default function Page() {

  return (
    <LegalShell title="Ad Privacy & Security" updated="May 20, 2026">

      <LegalText>{"To use this key system, we need to collect a little non-personal information from your browser. That way, when you reload the page, you can still see the keys you've already generated and you won't lose your checkpoint progress."}</LegalText>

      <LegalSection title="What we collect">
        <LegalText>{"Once you start a reward session, our API records your browser's IP address and gives your browser a randomly generated ID, which we store in your browser's localStorage (kind of like a cookie)."}</LegalText>
        <LegalText>{"We use that ID to remember your session and how far you've gotten. The script owner never sees any of it."}</LegalText>
      </LegalSection>

      <LegalSection title="Shared IP addresses">
        <LegalText>{"Any device on the same public IP as your browser gets the same ID. So if someone else is behind that IP, they'll see your progress too."}</LegalText>
      </LegalSection>

      <LegalSection title="Where it goes">
        <LegalText>{"None of this is shared. It stays inside Lua Aegis and never goes to any third parties."}</LegalText>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <LegalText>{'Your IP address and browser ID are deleted from our server after 7 to 10 days of inactivity on the session. Some setups also give you a "Forget Browser" option, which does the same thing as clearing your session data.'}</LegalText>
      </LegalSection>

      <LegalSection title="Your choice">
        <LegalText>{"You're free to turn this down. That said, almost every site online does some version of this kind of fingerprinting, so it's really not a big deal."}</LegalText>
        <LegalText>{"If you keep using the site, we'll take that as you accepting how we handle privacy and personal data. If you have any questions about what we do with your information, get in touch."}</LegalText>
      </LegalSection>

    </LegalShell>
  )

}
