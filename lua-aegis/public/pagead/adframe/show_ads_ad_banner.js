// - ad-reward adblock bait · served same-origin at an ad-keyword path so network filter lists drop  - \\
// - the SCRIPT LOAD by pattern. when it DOES load (no blocker) it sets the flag below; the reward    - \\
// - fingerprint (_fingerprint.ts) checks window.__azk1 — absence = the load was blocked. not under   - \\
// - /ads/ (that prefix is auth-gated by middleware); /pagead/ isn't in the matcher so it serves flat. - \\
window.__azk1 = (window.__azk1 || 0) + 1;
