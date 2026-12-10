import { describe, expect, it } from 'vitest'
import { joystickAxes } from './touch-joystick'

describe('joystickAxes', () => {
  it('ignora pequeños movimientos dentro de la zona muerta', () => {
    expect(joystickAxes(4, -3, 60)).toMatchObject({ turn: 0, altitude: 0 })
  })

  it('gira a la izquierda y asciende al empujar arriba a la izquierda', () => {
    const axes = joystickAxes(-30, -30, 60)
    expect(axes.turn).toBeGreaterThan(0)
    expect(axes.altitude).toBeGreaterThan(0)
  })

  it('limita el recorrido al radio de la base', () => {
    const axes = joystickAxes(240, 0, 60)
    expect(axes.x).toBeCloseTo(1)
    expect(axes.turn).toBeCloseTo(-1)
  })
})
