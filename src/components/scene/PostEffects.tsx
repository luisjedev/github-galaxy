import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import {
  HalfFloatType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { FlightState } from '../../domain/flight'
import {
  advanceTurboVisualIntensity,
  isTurboVisualActive,
} from '../../domain/turbo-visual'
import type { VisualQuality } from '../../domain/visual-generation'

// A single NaN/Inf pixel from any shader would be spread over the whole frame
// by the bloom mip chain and the radial blur, flashing the screen black. This
// pass scrubs invalid values (and clamps extreme HDR) before any blur runs.
const SanitizeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uProbe: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uProbe;
    varying vec2 vUv;
    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      // NaN fails every comparison; Inf and overflow fail the upper bound.
      bool valid = color.r >= 0.0 && color.r < 1e4 && color.g >= 0.0 && color.g < 1e4
        && color.b >= 0.0 && color.b < 1e4;
      bool negative = color.r < 0.0 || color.g < 0.0 || color.b < 0.0;
      if (!valid && !negative) {
        gl_FragColor = uProbe > 0.5 ? vec4(40.0, 0.0, 40.0, 1.0) : vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }
      color.rgb = max(color.rgb, 0.0);
      // Soft-compress extreme highlights so sub-pixel sparks (specular glints,
      // distant lava, stars) cannot flicker the bloom from frame to frame.
      float luminance = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
      color.rgb *= luminance > 4.0 ? (4.0 + log2(1.0 + luminance - 4.0)) / luminance : 1.0;
      gl_FragColor = vec4(color.rgb, 1.0);
    }
  `,
}

// Cinematic lens pass applied in linear HDR before tone mapping: radial
// chromatic aberration (stronger at turbo), vignette and fine film grain.
const LensShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAberration: { value: 0.0012 },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.035 },
    uTurbo: { value: 0 },
    uSun: { value: new Vector2(0.5, 0.5) },
    uSunOnScreen: { value: 0 },
    uAspect: { value: 1 },
    uRaySamples: { value: 24 },
    uSunColor: { value: new Vector3(1, 0.8, 0.55) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAberration;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTurbo;
    uniform vec2 uSun;
    uniform float uSunOnScreen;
    uniform float uAspect;
    uniform int uRaySamples;
    uniform vec3 uSunColor;
    varying vec2 vUv;

    vec3 brightPass(vec2 uv) {
      vec3 c = texture2D(tDiffuse, uv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      return c * smoothstep(0.9, 2.2, l);
    }

    float disc(vec2 uv, vec2 center, float radius, float softness) {
      vec2 d = (uv - center) * vec2(uAspect, 1.0);
      return 1.0 - smoothstep(radius * (1.0 - softness), radius, length(d));
    }

    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float radial = dot(centered, centered);
      vec2 offset = centered * radial * (uAberration + uTurbo * 0.018);
      vec3 color;
      color.r = texture2D(tDiffuse, vUv - offset).r;
      color.g = texture2D(tDiffuse, vUv).g;
      color.b = texture2D(tDiffuse, vUv + offset).b;

      // Radial zoom blur during turbo sells the acceleration.
      if (uTurbo > 0.01) {
        // Jittered samples hide the stepping of a short radial blur.
        float jitter = hash(vUv * vec2(811.3, 517.9) + fract(uTime * 3.1));
        vec3 streak = vec3(0.0);
        for (int i = 0; i < 10; i++) {
          float t = (float(i) + jitter) / 10.0;
          float scale = 1.0 - t * 0.075 * uTurbo * smoothstep(0.02, 0.2, radial);
          streak += texture2D(tDiffuse, 0.5 + centered * scale).rgb;
        }
        color = mix(color, streak / 10.0, 0.7 * uTurbo);
      }

      // Sun visibility: sample the scene at the star so planets occlude it.
      float visibility = 0.0;
      if (uSunOnScreen > 0.0) {
        vec2 px = vec2(0.004 / uAspect, 0.004);
        // Average a small disc so a passing moon dims the flare gradually.
        float lum = 0.0;
        for (int i = 0; i < 12; i++) {
          float a = float(i) * 0.5236;
          float r = i < 6 ? 1.0 : 2.2;
          lum += min(dot(texture2D(tDiffuse, uSun + vec2(cos(a), sin(a)) * px * r).rgb, vec3(0.333)), 2.0);
        }
        visibility = smoothstep(0.35, 1.0, lum / 12.0 / 1.2) * uSunOnScreen;
      }

      if (visibility > 0.001) {
        // Volumetric light shafts: radial march of the bright pass towards the sun.
        vec2 delta = (uSun - vUv) / float(uRaySamples) * 0.92;
        vec2 coord = vUv;
        float decay = 1.0;
        vec3 shafts = vec3(0.0);
        for (int i = 0; i < 48; i++) {
          if (i >= uRaySamples) break;
          coord += delta;
          shafts += brightPass(coord) * decay;
          decay *= 0.94;
        }
        color += shafts / float(uRaySamples) * 0.55 * visibility;

        // Lens flare: ghosts mirrored through the centre and an anamorphic streak.
        vec2 axis = vec2(0.5) - uSun;
        vec3 flare = vec3(0.0);
        flare += vec3(0.35, 0.6, 1.0) * disc(vUv, uSun + axis * 1.35, 0.06, 0.7) * 0.25;
        flare += vec3(1.0, 0.55, 0.3) * disc(vUv, uSun + axis * 1.75, 0.025, 0.4) * 0.35;
        flare += vec3(0.5, 1.0, 0.6) * disc(vUv, uSun + axis * 2.3, 0.11, 0.9) * 0.12;
        flare += vec3(0.8, 0.5, 1.0) * disc(vUv, uSun + axis * 0.6, 0.035, 0.6) * 0.2;
        // Ring halo around the sun.
        vec2 sunOffset = (vUv - uSun) * vec2(uAspect, 1.0);
        float ringDistance = (length(sunOffset) - 0.32) * 28.0;
        float ring = exp(-ringDistance * ringDistance);
        flare += vec3(0.4, 0.7, 1.0) * ring * 0.018;
        float streak = exp(-abs(sunOffset.y) * 320.0) * exp(-abs(sunOffset.x) * 7.0);
        flare += vec3(0.55, 0.75, 1.0) * streak * 0.6;
        color += flare * uSunColor * visibility;
      }

      float vignette = 1.0 - uVignette * smoothstep(0.08, 0.72, radial * (1.0 + uTurbo * 0.6));
      color *= vignette;

      float grain = hash(vUv * vec2(1931.7, 1213.3) + fract(uTime * 7.31) * 113.0) - 0.5;
      color += grain * uGrain * (0.25 + 0.75 * (1.0 - clamp(dot(color, vec3(0.333)), 0.0, 1.0)));
      gl_FragColor = vec4(max(color, 0.0), 1.0);
    }
  `,
}

export function PostEffects({
  quality,
  reducedMotion,
  flightRef,
  effectsEnabled,
}: {
  quality: VisualQuality
  reducedMotion: boolean
  flightRef: RefObject<FlightState>
  effectsEnabled: boolean
}) {
  const { gl, scene, camera, size } = useThree()
  const turbo = useRef(0)
  const sunProjection = useRef(new Vector3())
  const sunView = useRef(new Vector3())

  const pipeline = useMemo(() => {
    const target = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      samples: quality === 'normal' ? 4 : 0,
    })
    const effectComposer = new EffectComposer(gl, target)
    effectComposer.addPass(new RenderPass(scene, camera))
    const sanitizePass = new ShaderPass(SanitizeShader)
    // `?nanprobe` paints invalid pixels magenta to locate the offending shader.
    sanitizePass.uniforms.uProbe.value = new URLSearchParams(window.location.search).has('nanprobe') ? 1 : 0
    effectComposer.addPass(sanitizePass)
    const bloomPass = new UnrealBloomPass(
      new Vector2(256, 256),
      quality === 'normal' ? 0.5 : 0.42,
      0.4,
      1.15,
    )
    // Soft knee instead of a hard cut: highlights fade into the bloom instead
    // of popping in and out as they move across pixels.
    ;(bloomPass.highPassUniforms as { smoothWidth: { value: number } }).smoothWidth.value = 1.2
    effectComposer.addPass(bloomPass)
    const lensPass = new ShaderPass(LensShader)
    effectComposer.addPass(lensPass)
    effectComposer.addPass(new OutputPass())
    return { composer: effectComposer, bloom: bloomPass, lens: lensPass }
  }, [camera, gl, quality, scene])
  const pipelineRef = useRef(pipeline)
  const { composer, bloom } = pipeline

  useEffect(() => {
    const pixelRatio = gl.getPixelRatio()
    composer.setPixelRatio(pixelRatio)
    composer.setSize(size.width, size.height)
    // Bloom runs at reduced resolution: it is blurred anyway and this keeps it cheap.
    const bloomScale = quality === 'normal' ? 0.5 : 0.35
    bloom.setSize(
      Math.max(1, Math.round(size.width * pixelRatio * bloomScale)),
      Math.max(1, Math.round(size.height * pixelRatio * bloomScale)),
    )
  }, [bloom, composer, gl, quality, size])

  useEffect(() => {
    pipelineRef.current = pipeline
  }, [pipeline])

  useEffect(() => () => {
    composer.renderTarget1.dispose()
    composer.renderTarget2.dispose()
    bloom.dispose()
  }, [bloom, composer])

  useFrame(({ clock, camera: activeCamera, size: viewport }, delta) => {
    const flight = flightRef.current
    const target = isTurboVisualActive(flight, effectsEnabled) ? (reducedMotion ? 0.25 : 1) : 0
    turbo.current = advanceTurboVisualIntensity(turbo.current, target, delta)
    const { composer: activeComposer, lens } = pipelineRef.current
    lens.uniforms.uTime.value = reducedMotion ? 0 : clock.elapsedTime
    lens.uniforms.uTurbo.value = turbo.current
    // Project the star (world origin) to drive light shafts and lens flare.
    sunView.current.set(0, 0, 0).applyMatrix4(activeCamera.matrixWorldInverse)
    sunProjection.current.set(0, 0, 0).project(activeCamera)
    const sunX = sunProjection.current.x * 0.5 + 0.5
    const sunY = sunProjection.current.y * 0.5 + 0.5
    const inFront = sunView.current.z < 0
    const edge = Math.min(sunX, 1 - sunX, sunY, 1 - sunY)
    lens.uniforms.uSun.value.set(sunX, sunY)
    lens.uniforms.uSunOnScreen.value = inFront ? Math.min(1, Math.max(0, (edge + 0.02) / 0.12)) : 0
    lens.uniforms.uAspect.value = viewport.width / Math.max(1, viewport.height)
    lens.uniforms.uRaySamples.value = quality === 'normal' ? 32 : 16
    lens.uniforms.uGrain.value = quality === 'normal' ? 0.018 : 0.012
    activeComposer.render(delta)
  }, 1)

  return null
}
