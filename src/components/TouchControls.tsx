import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { idleFlightInput, type FlightInput } from '../domain/flight'
import { joystickAxes } from '../domain/touch-joystick'

type ThrottleButton = 'forward' | 'reverse' | 'turbo'

const throttleButtons: { key: ThrottleButton; label: string; icon: string }[] = [
  { key: 'turbo', label: 'Turbo', icon: '»' },
  { key: 'forward', label: 'Acelerar', icon: '▲' },
  { key: 'reverse', label: 'Frenar', icon: '▼' },
]

export function TouchControls({
  inputRef,
  hidden,
}: {
  inputRef: RefObject<FlightInput>
  hidden: boolean
}) {
  const baseRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLSpanElement>(null)
  const joystickPointer = useRef<number | null>(null)
  const pressedButtons = useRef(new Map<number, ThrottleButton>())

  const syncThrottle = () => {
    const pressed = new Set(pressedButtons.current.values())
    const input = inputRef.current
    input.turbo = pressed.has('turbo')
    // Turbo only works while thrusting, so the turbo button also accelerates.
    input.forward = pressed.has('forward') || input.turbo
    input.reverse = pressed.has('reverse')
  }

  const resetJoystick = () => {
    joystickPointer.current = null
    inputRef.current.turnAxis = undefined
    inputRef.current.altitudeAxis = undefined
    if (knobRef.current) knobRef.current.style.transform = ''
    baseRef.current?.removeAttribute('data-active')
  }

  useEffect(() => {
    if (!hidden) return
    pressedButtons.current.clear()
    joystickPointer.current = null
    Object.assign(inputRef.current, idleFlightInput, { turnAxis: undefined, altitudeAxis: undefined })
    if (knobRef.current) knobRef.current.style.transform = ''
  }, [hidden, inputRef])

  const moveJoystick = (event: ReactPointerEvent<HTMLDivElement>) => {
    const base = baseRef.current
    if (!base || joystickPointer.current !== event.pointerId) return
    const rect = base.getBoundingClientRect()
    const radius = rect.width / 2
    const axes = joystickAxes(
      event.clientX - (rect.left + radius),
      event.clientY - (rect.top + radius),
      radius,
    )
    inputRef.current.turnAxis = axes.turn
    inputRef.current.altitudeAxis = axes.altitude
    if (knobRef.current) {
      const travel = radius * 0.62
      knobRef.current.style.transform = `translate(${axes.x * travel}px, ${axes.y * travel}px)`
    }
  }

  return (
    <div className="touch-controls" hidden={hidden} data-testid="touch-controls">
      <div
        ref={baseRef}
        className="touch-joystick"
        role="group"
        aria-label="Joystick de dirección"
        data-testid="touch-joystick"
        onPointerDown={(event) => {
          if (joystickPointer.current !== null) return
          event.preventDefault()
          joystickPointer.current = event.pointerId
          event.currentTarget.setPointerCapture(event.pointerId)
          baseRef.current?.setAttribute('data-active', 'true')
          moveJoystick(event)
        }}
        onPointerMove={moveJoystick}
        onPointerUp={(event) => {
          if (joystickPointer.current === event.pointerId) resetJoystick()
        }}
        onPointerCancel={(event) => {
          if (joystickPointer.current === event.pointerId) resetJoystick()
        }}
        onLostPointerCapture={(event) => {
          if (joystickPointer.current === event.pointerId) resetJoystick()
        }}
      >
        <span className="touch-joystick__ring" aria-hidden="true" />
        <span ref={knobRef} className="touch-joystick__knob" aria-hidden="true" />
      </div>

      <div className="touch-throttle" role="group" aria-label="Controles de impulso">
        {throttleButtons.map(({ key, label, icon }) => {
          const release = (event: ReactPointerEvent<HTMLButtonElement>) => {
            if (!pressedButtons.current.delete(event.pointerId)) return
            event.currentTarget.removeAttribute('data-pressed')
            syncThrottle()
          }
          return (
            <button
              key={key}
              type="button"
              className={`touch-button touch-button--${key}`}
              data-testid={`touch-${key}`}
              aria-label={label}
              onContextMenu={(event) => event.preventDefault()}
              onPointerDown={(event) => {
                event.preventDefault()
                event.currentTarget.setPointerCapture(event.pointerId)
                event.currentTarget.setAttribute('data-pressed', 'true')
                pressedButtons.current.set(event.pointerId, key)
                syncThrottle()
              }}
              onPointerUp={release}
              onPointerCancel={release}
              onLostPointerCapture={release}
            >
              <span className="touch-button__icon" aria-hidden="true">{icon}</span>
              <span className="touch-button__label">{label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
