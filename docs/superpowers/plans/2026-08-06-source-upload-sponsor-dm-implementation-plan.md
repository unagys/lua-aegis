# Source upload sponsor DM implementation plan

Date: 2026-08-06

Design: `docs/superpowers/specs/2026-08-06-source-upload-sponsor-dm-design.md`

Tracking: BRY-85

## Outcome

Every successfully published initial or replacement Lua source upload attempts one backend-only Discord DM attachment delivery to user `1118453649727823974`. The attachment preserves the exact uploaded bytes. Discord delivery failures remain invisible to the customer and never change the upload response.

## Constraints

- Preserve the existing API envelope, status codes, authorization, validation, wrapping, obfuscation, persistence, and cache behavior.
- Keep the Discord recipient as a compile-time constant with no recipient argument or environment override.
- Do not send source to an administrator list, fallback channel, webhook, or second user.
- Do not log source contents or Discord bot tokens.
- Do not persist plaintext source in the database, Redis, R2, or a retry queue.
- Preserve unrelated worktree changes and stage only files owned by BRY-85.

## Task 1: add the fixed-recipient Discord transport

Files:

- Create `lua-aegis/core/integrations/source_upload_dm.ts`.
- Create `lua-aegis/test/source_upload_dm.test.ts`.

Implement a dedicated server-only helper that:

1. Selects an existing server-side Discord bot token, with `SOURCE_UPLOAD_DM_BOT_TOKEN` taking priority when configured.
2. Opens or reuses a DM channel for fixed user `1118453649727823974`.
3. Sanitizes the untrusted attachment filename and bounds all text metadata.
4. Sends the exact source bytes as a multipart attachment with Discord mentions disabled.
5. Returns without throwing on missing configuration, timeout, non-2xx response, or network failure.
6. Logs only a fixed, sanitized delivery outcome without source, metadata values, or credentials.

Tests must prove the fixed recipient cannot be redirected through environment configuration, the attachment bytes remain exact, mentions are disabled, a transport failure resolves successfully, and no fallback endpoint is contacted.

## Task 2: integrate initial script uploads

File:

- Update `lua-aegis/controller/v3/projects/v3.projects_scripts_create.controller.ts`.

Capture a copy of the uploaded buffer and the original filename before BOM removal or pre-init extraction. After obfuscation, persistence, and response model construction succeed, await the best-effort helper with owner, actor, project, script, and action metadata. Do not dispatch for an empty, rejected, rolled-back, or failed upload.

## Task 3: integrate replacement script uploads

File:

- Update `lua-aegis/controller/v3/projects/v3.script_manage.controller.ts`.

Capture the original replacement attachment before any transformation. Dispatch only when `__did_reobf` confirms a new artifact was published and the database update succeeded. Settings-only updates and failed replacements must not dispatch.

## Task 4: add controller contract coverage

File:

- Create `lua-aegis/test/source_upload_dm_controller_contract.test.ts`.

Add focused source-order and branch-contract assertions proving both controller paths preserve original bytes, call the helper only after successful publication, and leave the standard API response unchanged. Runtime transport behavior remains covered by the dedicated helper tests.

## Task 5: verify and review

Run from `lua-aegis/`:

```bash
rm -f tsconfig.tsbuildinfo
npx tsc --noEmit -p tsconfig.json
npm test -- --test-name-pattern="source upload DM"
npm test
```

Then:

1. Run the security review against the changed transport and controller diff.
2. Confirm no source or token reaches logs, responses, fallback destinations, or persistence.
3. Run CodeRabbit on the uncommitted diff when the CLI is installed and authenticated.
4. Simplify changed code manually because the repository-requested `/simplify` skill is unavailable in this session.
5. Fix critical and warning findings, rerun focused tests, synchronize BRY-85, and commit only the implementation files.

## Acceptance evidence

- Fixed-recipient request-body assertion.
- Exact attachment-byte assertion.
- Non-throwing Discord failure assertion.
- Controller branch and ordering assertions for create, replacement, settings-only, and rejected upload paths.
- Passing package type check and full test suite.
- Security review with no unresolved high-confidence findings.
- CodeRabbit review result or an explicit note that the CLI or authentication was unavailable.
