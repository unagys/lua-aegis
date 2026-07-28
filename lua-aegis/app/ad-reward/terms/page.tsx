// - public /ad-reward/terms — terms of service for the ad-reward key system. static legal copy,  - \\
// - no slug + no data lookup. shares chrome with the privacy page via LegalShell.                  - \\

import { LegalShell, LegalSection, LegalText, LegalList } from '@/app/ad-reward/elements/legal_shell'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default function Page() {

  return (
    <LegalShell title="Ad Terms of Service" updated="May 20, 2026">

      <LegalText>{"These terms cover the reward key system on this page. By starting a session and earning a key here, you agree to them. If you don't, please don't use it."}</LegalText>

      <LegalSection title="What you get">
        <LegalText>{"This page lets you earn a key for a script by working through a few checkpoints, usually short ad steps. A key is a temporary license to run that script. It isn't something you bought, and it can expire or stop working at any time."}</LegalText>
      </LegalSection>

      <LegalSection title="Fair use">
        <LegalText>{"Earn your keys the normal way, by going through the checkpoints yourself. Please don't:"}</LegalText>
        <LegalList items={[
          'use bots, scripts, macros, or other automation to complete or skip checkpoints',
          'use VPNs, proxies, or extra browsers to farm keys or get around limits',
          'tamper with the page, the ad steps, or our API',
          'sell, trade, or hand out keys you earned here',
        ]} />
      </LegalSection>

      <LegalSection title="Your key">
        <LegalText>{"Keys are tied to you and the device or identity you used to earn them, so keep them to yourself. We can't promise how long a key lasts. The script owner sets the duration, and it can change."}</LegalText>
      </LegalSection>

      <LegalSection title="About the ads">
        <LegalText>{"The ad steps come from outside networks we don't run. We're not responsible for their content or for what happens on their sites, so use the same caution you would anywhere else online."}</LegalText>
      </LegalSection>

      <LegalSection title="Suspending access">
        <LegalText>{"If we think you're abusing the system, faking checkpoints, or breaking these terms, we can take away your keys and stop you from earning more, without warning."}</LegalText>
      </LegalSection>

      <LegalSection title="No guarantees">
        <LegalText>{"The service is provided as is. We don't promise it will always be online or bug free, or that a key will keep working, and we're not liable for any loss that comes from using it or not being able to use it."}</LegalText>
      </LegalSection>

      <LegalSection title="Changes">
        <LegalText>{"We may update these terms as the service changes. If you keep using the reward system afterward, that counts as accepting the new version."}</LegalText>
      </LegalSection>

      <LegalSection title="Questions">
        <LegalText>{"If something here isn't clear, or you have a question about your keys, get in touch."}</LegalText>
      </LegalSection>

    </LegalShell>
  )

}
