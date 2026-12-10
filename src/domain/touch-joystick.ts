const JOYSTICK_DEADZONE = 0.14

// Converts a finger offset from the joystick centre into knob position (x, y)
// and flight axes: pushing left turns left, pushing up climbs.
export function joystickAxes(offsetX: number, offsetY: number, radius: number) {
  const distance = Math.hypot(offsetX, offsetY)
  const limited = distance > radius ? radius / distance : 1
  const x = (offsetX * limited) / radius
  const y = (offsetY * limited) / radius
  const magnitude = Math.hypot(x, y)
  if (magnitude < JOYSTICK_DEADZONE) return { x, y, turn: 0, altitude: 0 }
  // Rescale past the dead zone so small motions still steer gently.
  const scale = (magnitude - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE) / magnitude
  return { x, y, turn: -x * scale, altitude: -y * scale }
}
