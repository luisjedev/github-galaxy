import { Color } from 'three'

export const fresnelVertexShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDirection;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDirection = normalize(cameraPosition - worldPosition.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

export const fresnelFragmentShader = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDirection;
  uniform vec3 uColor;
  uniform float uOpacity;
  void main() {
    float rim = pow(1.0 - abs(dot(vNormal, vViewDirection)), 2.4);
    gl_FragColor = vec4(uColor, rim * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

export function hsl(hue: number, saturation: number, lightness: number): string {
  return `hsl(${hue}, ${saturation}%, ${lightness}%)`
}

export function colorFromHsl(
  hue: number,
  saturation = 0.8,
  lightness = 0.7,
): Color {
  return new Color().setHSL(((hue % 360) + 360) % 360 / 360, saturation, lightness)
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}
