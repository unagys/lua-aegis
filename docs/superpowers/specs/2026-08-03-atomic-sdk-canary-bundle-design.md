# Atomic SDK canary bundle design

## Problem

The staged server canary swaps only the active `.next` directory. The SDK route currently reads `core/loader/sdk_library.lua` from the production working tree at request time. A canary can therefore run a new key-check controller while serving the old SDK source. That mixed generation breaks the LH2 handoff contract and can expose the short-lived handoff value to caller code.

## Decision

Bundle the exact SDK Lua source into the server build as a generated TypeScript artifact. The public SDK route imports the bundled source and its SHA-256 identity instead of reading the production working tree. The staged `.next` swap then activates the route, controller, and SDK source as one build generation.

The readable Lua file remains the source of truth. A deterministic generator writes the bundled module, and a fail-closed check rejects builds when the generated artifact does not match the readable source.

## Activation contract

- The canary overlay includes the SDK route, readable SDK source, generated SDK module, key-check controller, and every current handoff dependency.
- The candidate build must pass the SDK parity check before activation.
- The SDK response carries an ETag derived from the bundled source SHA-256.
- Canary activation verifies the loopback SDK ETag against the candidate readable source before reporting success.
- The workflow continues to prove that the live obfuscated loader digest and the dirty production source tree remain unchanged.
- Rollback remains a single `.next` directory swap. No production source file is copied, replaced, or deleted.

## Failure behavior

- A missing or stale generated SDK module fails the build.
- An SDK identity mismatch fails canary activation and triggers the existing `.next` rollback.
- A key-check response without a valid LH2 value fails closed inside the SDK.
- No key, handoff token, fixture credential, or raw executor output is written to logs or state files.

## Verification

- Unit test proves byte-for-byte equality and SHA-256 equality between the readable SDK and bundled artifact.
- Route contract test proves the route no longer reads the production working tree and exposes the bundled digest as its ETag.
- Workflow contract test proves the generated module is in the minimal overlay and the loopback SDK identity is checked.
- Existing SDK handoff, loader safety, full test, and TypeScript gates must pass before a canary run.
- Production acceptance still requires the corrected Potassium SDK to LH2 to obfuscated-loader path and queued rejoin evidence. This design does not authorize live loader promotion.
