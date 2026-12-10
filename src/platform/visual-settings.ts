import { isMobileBrowser } from './browser-capabilities'
import {
  selectVisualQuality,
  type VisualQuality,
} from '../domain/visual-generation'

export interface VisualSettings {
  quality: VisualQuality
  reducedMotion: boolean
  dpr: [number, number]
  // Cinematic post-processing and the baked sky need a real GPU; software
  // renderers (CI, remote desktops) fall back to the lightweight pipeline.
  cinematicEffects: boolean
}

function usesSoftwareRenderer(): boolean {
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    if (!context) return true
    const rendererInfo = context.getExtension('WEBGL_debug_renderer_info')
    const renderer = rendererInfo
      ? String(context.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL))
      : String(context.getParameter(context.RENDERER))
    context.getExtension('WEBGL_lose_context')?.loseContext()
    return /swiftshader|llvmpipe|software/i.test(renderer)
  } catch {
    return true
  }
}

function forcedQuality(): VisualQuality | null {
  try {
    const requested = new URLSearchParams(window.location.search).get('quality')
      ?? window.localStorage.getItem('gg-force-quality')
    return requested === 'normal' || requested === 'reduced' ? requested : null
  } catch {
    return null
  }
}

export function readVisualSettings(): VisualSettings {
  const forced = forcedQuality()
  const mobile = isMobileBrowser()
  const softwareRenderer = forced ? false : usesSoftwareRenderer()
  const quality = forced ?? selectVisualQuality({
    hardwareConcurrency: navigator.hardwareConcurrency,
    devicePixelRatio: window.devicePixelRatio,
    softwareRenderer,
    mobile,
  })
  return {
    quality,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    // Phones have 3x screens but mobile GPUs: cap the render resolution so the
    // fill-rate heavy shaders and bloom stay smooth.
    dpr: mobile
      ? [1, Math.min(1.25, window.devicePixelRatio)]
      : quality === 'normal'
        ? [1, Math.min(2, window.devicePixelRatio)]
        : [1, Math.min(1.5, window.devicePixelRatio)],
    cinematicEffects: !softwareRenderer,
  }
}
