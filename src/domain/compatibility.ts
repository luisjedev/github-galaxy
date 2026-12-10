export type Compatibility =
  | { status: 'supported' }
  | { status: 'unsupported'; reason: 'webgl' }

export interface CompatibilityCapabilities {
  hasWebGL: boolean
}

export function evaluateCompatibility({ hasWebGL }: CompatibilityCapabilities): Compatibility {
  if (!hasWebGL) {
    return { status: 'unsupported', reason: 'webgl' }
  }

  return { status: 'supported' }
}
