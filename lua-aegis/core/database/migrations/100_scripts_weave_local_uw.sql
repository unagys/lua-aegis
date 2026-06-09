-- - 100_scripts_weave_local_uw.sql                                                                    - \\
-- - per-script flag for the GRACEFUL env-logger leak gate (P0.2). true = this script's woven blob was - \\
-- - built with the SECURE local-__uw delivery (LUA_AEGIS_WEAVE_LOCAL_UW=1) → the loader must NOT       - \\
-- - publish getgenv().__uw for it (the __uw decoder leak is closed for this script). false = legacy    - \\
-- - getgenv-bridge blob → the loader keeps publishing so the woven body still resolves __uw (no break) - \\
-- - until the owner re-uploads it.                                                                      - \\
-- -                                                                                                      - \\
-- - DEFAULT false is the SAFE default: every existing blob keeps the publish (zero behavior change). a   - \\
-- - script flips to true only when obfuscate_and_store re-weaves it with the flag on (new uploads), so   - \\
-- - the leak closes per-script over time WITHOUT forcing any re-upload. additive + non-destructive.      - \\
-- -                                                                                                       - \\
-- - BACKUP REMINDER: run `npm run db:backup` before applying (project DB-safety policy). this migration  - \\
-- - is additive (ADD COLUMN ... DEFAULT) so it does not touch existing data, but back up anyway.          - \\

ALTER TABLE scripts ADD COLUMN IF NOT EXISTS weave_local_uw BOOLEAN NOT NULL DEFAULT false;
