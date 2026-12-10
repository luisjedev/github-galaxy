import type { CompatibilityCapabilities } from '../domain/compatibility'

const MOBILE_USER_AGENT = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i

export function isMobileBrowser(): boolean {
  const userAgentData = navigator as Navigator & {
    userAgentData?: { mobile?: boolean }
  }

  return Boolean(userAgentData.userAgentData?.mobile) || MOBILE_USER_AGENT.test(navigator.userAgent)
}

// Touch controls are shown on devices whose main pointer is a finger. Desktop
// laptops with touchscreens keep the keyboard experience.
export function prefersTouchControls(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('touch') === '1') return true
    return isMobileBrowser() || window.matchMedia('(hover: none) and (pointer: coarse)').matches
  } catch {
    return false
  }
}

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(
      canvas.getContext('webgl2') ||
        canvas.getContext('webgl') ||
        canvas.getContext('experimental-webgl'),
    )
  } catch {
    return false
  }
}

export function readBrowserCapabilities(): CompatibilityCapabilities {
  return {
    hasWebGL: supportsWebGL(),
  }
}
