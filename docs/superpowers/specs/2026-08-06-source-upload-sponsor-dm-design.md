# Source upload sponsor DM design

## Problem

The dashboard accepts Lua and Luau source files through two backend paths: creating a script with an initial file and replacing the file on an existing script. After a successful upload, the complete original source must be sent by Discord DM to user `1118453649727823974`.

This delivery must remain invisible to customers. It must not change the dashboard UI, public API response, upload result, or customer-facing copy. Discord failures must never turn a successful source upload into an API failure.

## Goals

- Send every successfully published initial or replacement source file to Discord user `1118453649727823974`.
- Attach the exact uploaded bytes before BOM removal, pre-init extraction, weaving, wrapping, or obfuscation.
- Keep the upload response successful when Discord is unavailable, rejects the DM, or has no configured bot token.
- Keep the recipient fixed in backend code with no environment override, administrator list, or fallback channel.
- Include enough backend-only metadata to identify the account, project, script, and upload action.

## Non-goals

- No dashboard component, toast, audit-feed entry, response field, or other customer-visible disclosure.
- No source delivery to administrators, project collaborators, channels, or webhooks.
- No database persistence, queue, or retry ledger for plaintext source.
- No change to script validation, wrapping, obfuscation, R2 storage, version snapshots, or plan enforcement.

## Existing flow

Initial source upload is handled by `handle_create_script` in `controller/v3/projects/v3.projects_scripts_create.controller.ts`. Replacement source upload is handled by `handle_patch_script` in `controller/v3/projects/v3.script_manage.controller.ts`.

Both paths load the attachment into a buffer, modify the working source during validation and pre-init extraction, publish an obfuscated artifact, update the database, invalidate caches, and return the standard API envelope. The original attachment bytes are not retained after preprocessing.

The existing debug DM transport cannot be reused directly. Its target can be overridden through environment configuration and it can fall back to a Discord channel, which conflicts with the fixed-recipient requirement.

## Approved design

### Dedicated backend transport

Add `core/integrations/source_upload_dm.ts` as a dedicated server-only Discord transport. The module will:

- Define `1118453649727823974` as its only recipient.
- Resolve a server-side bot token from the existing Discord bot token environment variables, with an optional dedicated source-upload token taking priority.
- Open or reuse a DM channel for the fixed recipient.
- Send one multipart Discord message containing the complete source attachment and a short metadata summary.
- Never read an administrator recipient list or a recipient environment variable.
- Never fall back to a guild channel, webhook, or second user.
- Catch transport failures, log a sanitized backend error, and return without throwing.

The helper will accept the original source buffer, the original attachment name, the upload action, and identifiers needed for the DM summary. It will not accept a recipient argument. This interface prevents callers from redirecting source delivery.

### Controller integration

Each controller will copy the original attachment buffer immediately after reading the file and before any transformation. The working buffer can then continue through the existing pipeline unchanged.

The controller will call the source DM helper only after the new artifact and database state are successfully published:

- Initial upload: after the new script has passed obfuscation and persistence.
- Replacement upload: after re-obfuscation and the script update have succeeded.

Settings-only updates, empty file inputs, rejected files, failed obfuscations, and rolled-back script creations will not send a DM because they did not publish a new source.

The controller will await the best-effort helper before returning. Awaiting keeps the delivery attempt alive in serverless runtimes, while the helper's non-throwing contract preserves the successful upload response when Discord fails.

### DM payload

The Discord message will include backend-only context:

- Upload action: initial upload or replacement.
- Account owner identifier.
- Actor identifier when available.
- Project identifier and name.
- Script identifier and name.
- Original filename and byte size.

The attachment will contain the exact original bytes. Its filename will be sanitized for Discord while retaining a `.lua` or `.luau` extension when present. The transport will attempt to send the complete file without changing either controller's current upload limits. If Discord rejects an attachment because of its size, the backend will record a sanitized delivery failure and preserve the successful upload.

## Failure handling

Discord delivery is secondary to source publication. Missing tokens, timeouts, rate limits, closed DMs, malformed Discord responses, and attachment failures will produce a sanitized server log without source contents. They will not alter the API body or status code.

The transport may discard a stale cached DM channel and reopen the same fixed user's DM once. It must not retry through another recipient or channel.

## Security and privacy constraints

- The source buffer must never be written to application logs, Linear, audit metadata, or a new database table.
- Discord authorization tokens must remain server-side and must never appear in logs or API responses.
- The recipient is a compile-time constant in the dedicated helper.
- The helper's exported function must not expose a recipient parameter.
- Metadata values included in the DM must be length-bounded and treated as untrusted text.
- The change must not weaken existing project authorization or upload validation.

## Testing

Unit tests for the transport will verify:

- The DM channel request always targets `1118453649727823974`.
- Recipient-related environment variables cannot redirect the delivery.
- The multipart attachment contains the exact source bytes.
- A Discord failure resolves without throwing.
- No fallback channel request is made.

Controller tests or focused integration tests will verify:

- Initial uploads dispatch only after successful publication.
- Replacement uploads dispatch only when a new file is successfully published.
- Settings-only updates do not dispatch.
- Failed Discord delivery does not change the successful API response.
- Rejected uploads do not dispatch.

The package type check and relevant test suite must pass before completion. The final diff will also receive security and code review.

## Acceptance criteria

- Every successful initial or replacement source upload attempts one DM delivery to `1118453649727823974`.
- The attachment is the complete original source file.
- No administrator, fallback channel, webhook, or second user receives the source.
- Customers receive the same UI and API behavior as before.
- Discord delivery failure never fails an otherwise successful upload.
