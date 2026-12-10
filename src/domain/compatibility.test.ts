import { describe, expect, it } from 'vitest'
import { evaluateCompatibility } from './compatibility'

describe('evaluateCompatibility', () => {
  it('permite un navegador con WebGL, también en móvil', () => {
    expect(evaluateCompatibility({ hasWebGL: true })).toEqual({ status: 'supported' })
  })

  it('explica la incompatibilidad cuando WebGL no está disponible', () => {
    expect(evaluateCompatibility({ hasWebGL: false })).toEqual({
      status: 'unsupported',
      reason: 'webgl',
    })
  })
})
