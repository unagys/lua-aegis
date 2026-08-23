import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
}                            from 'node:crypto'

export interface a7mc_sealed {
  ciphertext: Buffer
  iv        : Buffer
  tag       : Buffer
}

/**
 * @description seal one 32-byte A7MC secret under the process root KEK.
 * @param {Buffer} root_kek 32-byte root key
 * @param {Buffer} secret 32-byte secret
 * @param {string} context stable record binding
 * @returns {a7mc_sealed} split AES-GCM fields
 */
export function a7mc_seal(root_kek: Buffer, secret: Buffer, context: string): a7mc_sealed {

  if (root_kek.length !== 32 || secret.length !== 32 || !context) throw new Error('invalid A7MC seal input')
  const __iv     = randomBytes(12)
  const __cipher = createCipheriv('aes-256-gcm', root_kek, __iv, { authTagLength: 16 })
  __cipher.setAAD(Buffer.from(context, 'utf8'), { plaintextLength: secret.length })
  const __ciphertext = Buffer.concat([__cipher.update(secret), __cipher.final()])
  return { ciphertext: __ciphertext, iv: __iv, tag: __cipher.getAuthTag() }

}

/**
 * @description open one database-sealed A7MC secret under its exact record binding.
 * @param {Buffer} root_kek 32-byte root key
 * @param {a7mc_sealed} sealed split AES-GCM fields
 * @param {string} context stable record binding
 * @returns {Buffer} raw 32-byte secret
 */
export function a7mc_open(root_kek: Buffer, sealed: a7mc_sealed, context: string): Buffer {

  if (root_kek.length !== 32 || sealed.ciphertext.length !== 32 || sealed.iv.length !== 12
      || sealed.tag.length !== 16 || !context) throw new Error('invalid A7MC open input')
  const __decipher = createDecipheriv('aes-256-gcm', root_kek, sealed.iv, { authTagLength: 16 })
  __decipher.setAAD(Buffer.from(context, 'utf8'), { plaintextLength: sealed.ciphertext.length })
  __decipher.setAuthTag(sealed.tag)
  const __secret = Buffer.concat([__decipher.update(sealed.ciphertext), __decipher.final()])
  if (__secret.length !== 32) throw new Error('invalid A7MC secret length')
  return __secret

}
