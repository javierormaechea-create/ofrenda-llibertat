import { describe, expect, it } from 'vitest'
import { describeError } from '../src/lib/backend'

describe('mensajes de error', () => {
  it('no confunde el límite de intentos con el de correos', () => {
    expect(describeError({ message: 'Request rate limit reached', code: '429' })).toContain(
      'Demasiados intentos',
    )
    expect(describeError({ message: 'over_email_send_rate_limit' })).toContain('correos')
  })
})
