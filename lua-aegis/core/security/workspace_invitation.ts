import { createHash, randomBytes } from 'node:crypto'

/**
 * @description generate a cryptographically random, URL-safe single-use invitation token.
 * @returns {string}
 */
export function create_workspace_invitation_token(): string {

  return randomBytes(32).toString('base64url')

}

/**
 * @description hash an invitation token before persistence or lookup.
 * @param {string} token
 * @returns {string}
 */
export function hash_workspace_invitation_token(token: string): string {

  return createHash('sha256').update(token, 'utf8').digest('hex')

}
