// - legal document content for the marketing legal pages (/terms, /privacy-policy, /cookies). data- - \\
// -  driven so a single shell (components/marketing/legal_shell.tsx) renders all three with identical  - \\
// -  type, spacing, numbered sections, and a generated table of contents. copy is English-only per     - \\
// -  CLAUDE.md (user-facing). edit the prose here, not the shell.                                       - \\

// - inline emphasis: wrap a term in **double asterisks** inside a text block and the shell renders it - \\
// -  bold. keep it to defined terms ("Services", "Your Content") — not whole sentences.                - \\

// - a single body block within a section: a paragraph or a bulleted list. - \\
export type legal_block =
  | { kind: 'text'; content: string }
  | { kind: 'list'; items: string[] }

// - a numbered sub-section (e.g. 8.1) nested under a section. - \\
export interface legal_subsection {
  id    : string
  number: string
  title : string
  blocks: legal_block[]
}

// - a top-level numbered section (e.g. 8). may carry its own blocks and/or sub-sections. - \\
export interface legal_section {
  id         : string
  number     : string
  title      : string
  blocks     : legal_block[]
  subsections?: legal_subsection[]
}

// - a complete legal document: title, dates, optional intro blocks (before section 1), and sections. - \\
export interface legal_doc {
  title    : string
  updated  : string
  effective?: string
  intro?   : legal_block[]
  sections : legal_section[]
}

// !!! TERMS OF SERVICE !!! \\

export const __terms_doc: legal_doc = {
  title    : 'Terms of Service',
  updated  : 'May 22, 2026',
  effective: 'May 22, 2026',
  intro    : [
    { kind: 'text', content: 'These Terms of Service (the **Terms**) govern your access to and use of Lua Aegis: the dashboard, REST API, key and whitelist management, and the script loader and delivery infrastructure we provide (together, the **Services**). By creating an account or using the Services, you agree to these Terms. If you do not agree, do not use the Services.' },
  ],
  sections : [
    {
      id    : 'introduction',
      number: '1',
      title : 'Introduction',
      blocks: [
        { kind: 'text', content: 'Lua Aegis provides anti-leak script delivery and protection for Roblox creators, including device-locked keys, whitelist management, usage analytics, and a loader built to resist tampering and extraction. These Terms form a binding agreement between you and Lua Aegis. We may provide additional terms for certain features; where they apply, they form part of these Terms.' },
      ],
    },
    {
      id    : 'eligibility',
      number: '2',
      title : 'Eligibility',
      blocks: [
        { kind: 'text', content: 'You may use the Services only if you can form a binding contract with us and are not barred from doing so under applicable law. If you are below the age of majority in your jurisdiction, you may use the Services only with the involvement of a parent or guardian.' },
      ],
    },
    {
      id    : 'accounts',
      number: '3',
      title : 'Accounts and Security',
      blocks: [
        { kind: 'text', content: 'You sign in through Discord and are responsible for the activity that happens under your account. Keep your credentials, API keys, and session tokens confidential. Notify us promptly if you believe your account or an API key has been compromised. We are not liable for losses arising from unauthorized use of your account that results from your failure to keep your credentials secure.' },
      ],
    },
    {
      id    : 'the-service',
      number: '4',
      title : 'The Services',
      blocks: [
        { kind: 'text', content: 'The Services let you upload a script, protect and obfuscate it, distribute access through keys and a whitelist, and serve it to authorized end users through our loader. We may add, change, or remove features over time. Some features depend on third-party platforms and providers, and their availability is not guaranteed.' },
      ],
    },
    {
      id    : 'plans-billing',
      number: '5',
      title : 'Plans, Billing, and Limits',
      blocks: [
        { kind: 'text', content: 'The Services are offered across plan tiers. Each plan defines limits, including the number of active keys and the number of script obfuscations permitted per calendar month. We enforce these limits, and requests that would exceed your plan are rejected until you upgrade or the limit resets. Paid plans are billed in advance for the period you select. Except where required by law, fees are non-refundable.' },
        { kind: 'text', content: 'We may change plan features, limits, and pricing. Changes to recurring fees apply from your next billing period. Continuing to use the Services after a change takes effect means you accept it.' },
      ],
    },
    {
      id    : 'acceptable-use',
      number: '6',
      title : 'Acceptable Use',
      blocks: [
        { kind: 'text', content: 'You are responsible for the scripts and content you upload, protect, and distribute through the Services, and for how your end users use them. You agree not to use the Services to:' },
        { kind: 'list', items: [
          'Upload or distribute content that is unlawful, infringing, or that you do not have the right to use.',
          'Distribute malware, spyware, or code designed to harm users or their devices.',
          'Steal, phish for, or compromise the accounts, credentials, data, or assets of any person.',
          'Harass, abuse, defraud, or harm others, or facilitate anyone doing so.',
          'Interfere with, overload, or attempt to gain unauthorized access to the Services or related systems.',
        ] },
        { kind: 'text', content: 'We do not endorse, and are not responsible for, how you or your end users use the Services, and we may remove content or suspend accounts that create risk or legal exposure for us or others.' },
      ],
    },
    {
      id    : 'your-content',
      number: '7',
      title : 'Your Content',
      blocks: [
        { kind: 'text', content: 'You retain ownership of the scripts and other materials you upload (**Your Content**). You grant us a limited, non-exclusive license to host, process, wrap, obfuscate, store, and deliver Your Content solely to operate and provide the Services to you and your authorized end users. You represent that you have the rights necessary to grant this license and that Your Content does not violate these Terms or any law.' },
      ],
    },
    {
      id    : 'prohibited-conduct',
      number: '8',
      title : 'Prohibited Conduct',
      blocks: [
        { kind: 'text', content: 'In addition to the Acceptable Use rules above, you must not:' },
        { kind: 'list', items: [
          'Reverse engineer, decompile, or attempt to extract the source of our loader or protection systems.',
          'Circumvent, disable, or attempt to work around plan limits, security controls, or usage quotas.',
          'Resell, sublicense, or commercially exploit the Services except as expressly permitted.',
          'Use automated means to abuse the Services, scrape data, or probe for vulnerabilities outside a responsible-disclosure context.',
        ] },
      ],
    },
    {
      id    : 'intellectual-property',
      number: '9',
      title : 'Intellectual Property',
      blocks: [
        { kind: 'text', content: 'The Services, including our software, loader, designs, and trademarks, are owned by Lua Aegis and its licensors and are protected by intellectual property laws. These Terms grant you no rights in our intellectual property other than the limited right to use the Services as permitted here.' },
      ],
    },
    {
      id    : 'third-party',
      number: '10',
      title : 'Third-Party Services',
      blocks: [
        { kind: 'text', content: 'The Services rely on third parties, including Discord for authentication, Roblox as the platform your scripts run on, a payment processor for billing, and a code-protection provider for obfuscation. We do not control these services, and your use of them may be subject to their own terms. We are not responsible for third-party services or their availability.' },
      ],
    },
    {
      id    : 'termination',
      number: '11',
      title : 'Suspension and Termination',
      blocks: [
        { kind: 'text', content: 'We may suspend or terminate your access to the Services, including banning an account, if you violate these Terms, create risk or legal exposure for us, or stay inactive for a prolonged period. You may stop using the Services at any time. Sections that by their nature should survive termination (including ownership, disclaimers, limitation of liability, and indemnification) will survive.' },
      ],
    },
    {
      id    : 'disclaimers',
      number: '12',
      title : 'Disclaimers',
      blocks: [
        { kind: 'text', content: 'The Services are provided **as is** and **as available**, without warranties of any kind, whether express or implied, including warranties of merchantability, fitness for a particular purpose, and non-infringement. We do not warrant that the Services will be uninterrupted, error-free, or secure, and we do not guarantee that protected scripts cannot be leaked, copied, or reverse engineered. Protection reduces risk; it does not eliminate it.' },
      ],
    },
    {
      id    : 'liability',
      number: '13',
      title : 'Limitation of Liability',
      blocks: [
        { kind: 'text', content: 'To the maximum extent permitted by law, Lua Aegis will not be liable for any indirect, incidental, special, consequential, or punitive damages, or for any loss of profits, revenue, data, or goodwill, arising from or related to your use of the Services. Our total liability for any claim relating to the Services will not exceed the amount you paid us for the Services in the twelve months before the event giving rise to the claim.' },
      ],
    },
    {
      id    : 'indemnification',
      number: '14',
      title : 'Indemnification',
      blocks: [
        { kind: 'text', content: 'You agree to indemnify and hold harmless Lua Aegis from any claims, damages, liabilities, and expenses (including reasonable legal fees) arising from Your Content, your use of the Services, or your violation of these Terms or of any law or third-party right.' },
      ],
    },
    {
      id    : 'changes',
      number: '15',
      title : 'Changes to These Terms',
      blocks: [
        { kind: 'text', content: 'We may update these Terms from time to time. When we make material changes, we will update the date at the top of this page and, where appropriate, provide additional notice. Your continued use of the Services after the changes take effect means you accept the updated Terms.' },
      ],
    },
    {
      id    : 'contact',
      number: '16',
      title : 'Contact',
      blocks: [
        { kind: 'text', content: 'If you have questions about these Terms, contact us through our [contact page](/contact).' },
      ],
    },
  ],
}

// !!! PRIVACY POLICY !!! \\

export const __privacy_doc: legal_doc = {
  title    : 'Privacy Policy',
  updated  : 'May 22, 2026',
  effective: 'May 22, 2026',
  intro    : [
    { kind: 'text', content: 'This Privacy Policy explains what information Lua Aegis collects, how we use it, and the choices you have. It applies to our dashboard, API, and loader infrastructure (the **Services**). By using the Services, you agree to the practices described here.' },
  ],
  sections : [
    {
      id    : 'introduction',
      number: '1',
      title : 'Introduction',
      blocks: [
        { kind: 'text', content: 'We collect only what we need to operate the Services: to authenticate you, deliver and protect your scripts, enforce whitelists, prevent abuse, and improve the product. This policy describes those practices in plain terms.' },
      ],
    },
    {
      id    : 'information-we-collect',
      number: '2',
      title : 'Information We Collect',
      blocks: [
        { kind: 'text', content: 'We collect information in two contexts: from **account holders** who sign in to the dashboard, and from **script users** who run a protected script through our loader.' },
      ],
      subsections: [
        {
          id    : 'collect-account-holders',
          number: '2.1',
          title : 'From account holders',
          blocks: [
            { kind: 'list', items: [
              'Discord sign-in profile: your Discord user ID, username, and avatar.',
              'Account and settings: your plan, preferences, and dashboard configuration.',
              'Your projects: the scripts, keys, whitelists, and related configuration you create.',
              'Billing details: handled by our payment processor when you purchase a paid plan.',
              'Usage and technical data: request metadata and analytics about how you use the dashboard.',
            ] },
          ],
        },
        {
          id    : 'collect-script-users',
          number: '2.2',
          title : 'From script users',
          blocks: [
            { kind: 'text', content: 'When you run a protected script through our loader, we collect the data described below. This data is visible only to the developer whose script you run, never to other customers, and we use it to operate their whitelist, anti-abuse protections, and analytics.' },
            { kind: 'list', items: [
              'Roblox identity: your Roblox username and Roblox user ID, recorded when you execute a script.',
              'Discord identity: if the script uses Discord-linked keys, your Discord user ID, username, and avatar.',
              'Access key: the script key used to authenticate your access.',
              'Device identifier (HWID): a hardware fingerprint used to bind a key to your device, stored only as an irreversible one-way hash.',
              'Network information: your IP address, stored only as an irreversible one-way hash, together with an approximate country or region.',
              'Execution details: the executor (loader) you use, the Roblox place and server (job) identifiers, the loader version, execution counts, and the times you were last active.',
              'Integrity signals: anti-tamper reports the loader produces if it detects interference.',
            ] },
            { kind: 'text', content: 'Device and network identifiers (your HWID and IP address) are stored only as irreversible hashes, so we cannot recover the originals. All script-user data is held in an access-restricted database and is scoped to the relevant script developer.' },
          ],
        },
      ],
    },
    {
      id    : 'how-we-use',
      number: '3',
      title : 'How We Use Information',
      blocks: [
        { kind: 'text', content: 'We use the information we collect to:' },
        { kind: 'list', items: [
          'Provide, operate, and maintain the Services.',
          'Authenticate users and enforce keys, whitelists, and plan limits.',
          'Protect the Services and users from abuse, fraud, and security threats.',
          'Analyze usage to understand and improve the product.',
          'Communicate with you about your account, support requests, and important changes.',
        ] },
      ],
    },
    {
      id    : 'cookies',
      number: '4',
      title : 'Cookies',
      blocks: [
        { kind: 'text', content: 'We use cookies that are essential for signing in, keeping your session active, and protecting requests. For details on each cookie and how to manage them, see our [Cookies Policy](/cookies).' },
      ],
    },
    {
      id    : 'how-we-share',
      number: '5',
      title : 'How We Share Information',
      blocks: [
        { kind: 'text', content: 'We do not sell your personal information. We share information only as needed to run the Services:' },
        { kind: 'list', items: [
          'Service providers. We rely on providers for hosting and databases, content delivery, authentication through Discord, and code obfuscation. They process data on our behalf to provide their part of the Services.',
          'Legal and safety. We may disclose information where required by law, to enforce our Terms, or to protect the rights and safety of our users and the Services.',
          'Business transfers. If we are involved in a merger, acquisition, or asset sale, information may be transferred as part of that transaction.',
        ] },
      ],
    },
    {
      id    : 'retention',
      number: '6',
      title : 'Data Retention',
      blocks: [
        { kind: 'text', content: 'We keep information for as long as your account is active or as needed to provide the Services, then retain and use it only as necessary to comply with legal obligations, resolve disputes, and enforce our agreements. Some technical and security logs are kept for a limited period before being deleted or anonymized.' },
      ],
    },
    {
      id    : 'security',
      number: '7',
      title : 'Data Security',
      blocks: [
        { kind: 'text', content: 'We use technical and organizational measures designed to protect information, including encrypted transport, device-locked keys, and access controls. No method of transmission or storage is completely secure, so we cannot guarantee absolute security, but we work to protect your information and respond to incidents responsibly.' },
      ],
    },
    {
      id    : 'your-rights',
      number: '8',
      title : 'Your Rights',
      blocks: [
        { kind: 'text', content: 'Depending on where you live, you may have rights to access, correct, export, or delete your personal information, and to object to or restrict certain processing. You can manage much of your data from the dashboard, and you can contact us to make a request. We will respond consistent with applicable law.' },
      ],
    },
    {
      id    : 'children',
      number: '9',
      title : 'Children’s Privacy',
      blocks: [
        { kind: 'text', content: 'The Services are intended for creators and are not directed to young children. If you believe a child has provided us personal information without appropriate consent, contact us and we will take reasonable steps to delete it. Where age-related requirements apply in your jurisdiction, you are responsible for complying with them.' },
      ],
    },
    {
      id    : 'international',
      number: '10',
      title : 'International Data Transfers',
      blocks: [
        { kind: 'text', content: 'We and our providers may process information in countries other than where you live. Where we transfer information across borders, we take steps intended to ensure it remains protected in line with this policy and applicable law.' },
      ],
    },
    {
      id    : 'changes',
      number: '11',
      title : 'Changes to This Policy',
      blocks: [
        { kind: 'text', content: 'We may update this Privacy Policy from time to time. When we make material changes, we will update the date at the top of this page and, where appropriate, provide additional notice. Your continued use of the Services after the changes take effect means you accept the updated policy.' },
      ],
    },
    {
      id    : 'contact',
      number: '12',
      title : 'Contact',
      blocks: [
        { kind: 'text', content: 'If you have questions about your privacy or this policy, contact us through our [contact page](/contact).' },
      ],
    },
  ],
}

// !!! COOKIES POLICY !!! \\

export const __cookies_doc: legal_doc = {
  title    : 'Cookies Policy',
  updated  : 'May 22, 2026',
  effective: 'May 22, 2026',
  intro    : [
    { kind: 'text', content: 'This Cookies Policy explains how Lua Aegis uses cookies and similar technologies. The cookies we set are essential: they keep you signed in and protect your requests. We do not use cookies for advertising.' },
  ],
  sections : [
    {
      id    : 'introduction',
      number: '1',
      title : 'Introduction',
      blocks: [
        { kind: 'text', content: 'When you use the dashboard, we store a small number of cookies in your browser. They enable sign-in, maintain your session, and defend against cross-site request forgery. This page explains how we use cookies and how to manage them.' },
      ],
    },
    {
      id    : 'what-are-cookies',
      number: '2',
      title : 'What Are Cookies',
      blocks: [
        { kind: 'text', content: 'Cookies are small text files a website stores in your browser. They let a site remember information between requests (for example, that you are signed in) so you do not have to authenticate on every page.' },
      ],
    },
    {
      id    : 'why-we-use',
      number: '3',
      title : 'Why We Use Them',
      blocks: [
        { kind: 'text', content: 'These cookies serve two purposes. The first is authentication, so you stay signed in across pages and visits. The second is security, so that requests changing your data can be verified as coming from you. Without them, you could not sign in or use the dashboard.' },
      ],
    },
    {
      id    : 'managing-cookies',
      number: '4',
      title : 'Managing Cookies',
      blocks: [
        { kind: 'text', content: 'You can view and delete cookies through your browser settings, and you can block cookies entirely. Because the cookies we set are essential, blocking or deleting them will sign you out and prevent the dashboard from working until you allow them again.' },
      ],
    },
    {
      id    : 'changes',
      number: '5',
      title : 'Changes to This Policy',
      blocks: [
        { kind: 'text', content: 'We may update this Cookies Policy from time to time. When we do, we will update the date at the top of this page. Your continued use of the Services after the changes take effect means you accept the updated policy.' },
      ],
    },
    {
      id    : 'contact',
      number: '6',
      title : 'Contact',
      blocks: [
        { kind: 'text', content: 'If you have questions about cookies, contact us through our [contact page](/contact).' },
      ],
    },
  ],
}
