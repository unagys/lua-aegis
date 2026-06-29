import {
  Html, Head, Preview, Body, Container, Section,
  Heading, Text, Button, Img,
}                            from '@react-email/components'

// - transactional email body, rendered to HTML by @react-email/render in resend.ts. ports the ad-reward - \\
// - / login aesthetic to email as a CARD: the reward painting as a full-width BANNER on top, then a     - \\
// - white content panel below (brand lockup + copy + charcoal CTA). monochrome on purpose — the         - \\
// - painting carries the colour, exactly like the reward page.                                           - \\
// -                                                                                                       - \\
// - light-only: email can't follow the app's `rdark:` theme variant, so this is the light half. user-    - \\
// - supplied values (username inside `intro`) are auto-escaped by JSX, so no manual escaping is needed.   - \\
// - the brand mark is a hosted PNG (email clients strip inline SVG), injected as the `logo` prop.         - \\

// - palette — the LIGHT grades from the ad-reward split tokens (the rdark: halves are dropped). - \\
const __ink      = '#1b1b1b'   // - __t_head  : title + wordmark - \\
const __soft     = '#6c6c6c'   // - __t_soft  : body copy - \\
const __faint    = '#9a9a9a'   // - __t_faint : fineprint / hints - \\
const __charcoal = '#2d2d2d'   // - __pill    : primary CTA - \\
const __backdrop = '#f4f4f5'   // - inbox backdrop behind the white card - \\
const __card_bg  = '#ffffff'
const __card_bd  = '#ececec'
const __inset_bg = '#f6f6f6'   // - __inset well (link box) - \\
const __font     = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

export interface auth_email_props {
  preheader : string
  title     : string
  intro     : string
  cta_label?: string
  cta_url  ?: string
  fineprint?: string
  painting  : string
  logo      : string
}

/**
 * @description the shared transactional-email body (verify / reset / password-changed). a CTA button is
 *   emitted only when cta_label + cta_url are present; the raw url is always shown in a copy-box below
 *   it so it survives clients that strip the button.
 * @param {auth_email_props} props
 * @returns {JSX.Element}
 */
export function AuthEmail({ preheader, title, intro, cta_label, cta_url, fineprint, painting, logo }: auth_email_props) {

  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light" />
      </Head>
      <Preview>{preheader}</Preview>
      <Body style={{ margin: 0, padding: '40px 16px', background: __backdrop, fontFamily: __font }}>
        <Container style={{ maxWidth: '600px' }}>

          {/* card */}
          <Section style={{ maxWidth: '600px', background: __card_bg, border: `1px solid ${__card_bd}`, borderRadius: '22px', overflow: 'hidden' }}>

            {/* top banner — the reward painting */}
            <Img src={painting} alt="" width="600" height="190" style={{ display: 'block', width: '100%', height: '190px', objectFit: 'cover', objectPosition: 'center', borderTopLeftRadius: '22px', borderTopRightRadius: '22px' }} />

            {/* content */}
            <Section style={{ padding: '26px 30px 32px' }}>

              {/* brand lockup — logo + wordmark */}
              <Text style={{ margin: 0, fontFamily: __font, fontSize: '19px', fontWeight: 700, letterSpacing: '-0.02em', color: __ink }}>
                <Img src={logo} alt="" width="19" height="22" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: '9px' }} />
                <span style={{ verticalAlign: 'middle' }}>LuaAegis</span>
              </Text>

              {/* title */}
              <Heading as="h1" style={{ margin: '18px 0 0', fontFamily: __font, fontSize: '24px', fontWeight: 500, letterSpacing: '-0.5px', lineHeight: 1.2, color: __ink }}>{title}</Heading>

              {/* body */}
              <Text style={{ margin: '10px 0 0', fontFamily: __font, fontSize: '14px', lineHeight: 1.6, color: __soft }}>{intro}</Text>

              {/* CTA + copy-box */}
              {cta_label && cta_url && (
                <Section style={{ marginTop: '22px' }}>
                  <Button href={cta_url} style={{ background: __charcoal, color: '#ffffff', fontFamily: __font, fontSize: '14px', fontWeight: 600, lineHeight: 1, textDecoration: 'none', padding: '13px 28px', borderRadius: '999px' }}>{cta_label}</Button>
                  <Text style={{ margin: '16px 0 6px', fontFamily: __font, fontSize: '11px', color: __faint }}>Or paste this link in your browser:</Text>
                  <Text style={{ margin: 0, fontFamily: __font, fontSize: '12px', color: __soft, wordBreak: 'break-all', background: __inset_bg, border: `1px solid ${__card_bd}`, borderRadius: '12px', padding: '10px 12px' }}>{cta_url}</Text>
                </Section>
              )}

              {/* fineprint */}
              {fineprint && <Text style={{ margin: '18px 0 0', fontFamily: __font, fontSize: '12px', lineHeight: 1.6, color: __faint }}>{fineprint}</Text>}

            </Section>
          </Section>

          {/* footer */}
          <Section style={{ maxWidth: '600px', padding: '18px 6px 0' }}>
            <Text style={{ margin: 0, fontFamily: __font, fontSize: '11px', lineHeight: 1.6, color: __faint }}>You received this email from LuaAegis. If you didn&apos;t request it, you can safely ignore this message.</Text>
          </Section>

        </Container>
      </Body>
    </Html>
  )

}
