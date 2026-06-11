import { make_gpl_shortener_adapter } from '@core/integrations/rewards/providers/_trust_redirect'

// - Cuty.io (cuty.io) — GPL URL shortener. trust-the-redirect model (manual paste or API auto-     - \\
// - link). anti-bypass enforced upstream by userscript_defense probes + velocity floor. see         - \\
// - _trust_redirect.ts for the full rationale.                                                       - \\

export const cutyio = make_gpl_shortener_adapter('cuty.io')
