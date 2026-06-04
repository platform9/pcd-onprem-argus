import { describe, it, expect } from 'vitest'
import { encrypt, decrypt } from '../crypto'

describe('crypto', () => {
  it('encrypts and decrypts a string', () => {
    const secret = 'test-secret-32-chars-long-enough!'
    const plaintext = 'my-private-ssh-key-content'
    const encrypted = encrypt(plaintext, secret)
    expect(encrypted).not.toBe(plaintext)
    expect(decrypt(encrypted, secret)).toBe(plaintext)
  })

  it('produces different ciphertext each time (random IV)', () => {
    const secret = 'test-secret-32-chars-long-enough!'
    const plaintext = 'same-content'
    expect(encrypt(plaintext, secret)).not.toBe(encrypt(plaintext, secret))
  })

  it('throws on wrong secret', () => {
    const encrypted = encrypt('data', 'correct-secret-32-chars-longgggg')
    expect(() => decrypt(encrypted, 'wrong-secret-32-chars-longggggg!')).toThrow()
  })
})
