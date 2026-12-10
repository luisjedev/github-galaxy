import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { HalfFloatType, Vector2, WebGLRenderTarget } from 'three'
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
    varying vec2 vUv;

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
        vec3 streak = vec3(0.0);
        for (int i = 1; i <= 6; i++) {
          float scale = 1.0 - float(i) * 0.012 * uTurbo * smoothstep(0.02, 0.2, radial);
          streak += texture2D(tDiffuse, 0.5 + centered * scale).rgb;
        }
        color = mix(color, streak / 6.0, 0.65 * uTurbo);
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

  const pipeline = useMemo(() => {
    const target = new WebGLRenderTarget(1, 1, {
      type: HalfFloatType,
      samples: quality === 'normal' ? 4 : 0,
    })
    const effectComposer = new EffectComposer(gl, target)
    effectComposer.addPass(new RenderPass(scene, camera))
    const bloomPass = new UnrealBloomPass(
      new Vector2(256, 256),
      quality === 'normal' ? 0.62 : 0.5,
      0.5,
      0.92,
    )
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

  useFrame(({ clock }, delta) => {
    const flight = flightRef.current
    const target = isTurboVisualActive(flight, effectsEnabled) ? (reducedMotion ? 0.25 : 1) : 0
    turbo.current = advanceTurboVisualIntensity(turbo.current, target, delta)
    const { composer: activeComposer, lens } = pipelineRef.current
    lens.uniforms.uTime.value = reducedMotion ? 0 : clock.elapsedTime
    lens.uniforms.uTurbo.value = turbo.current
    lens.uniforms.uGrain.value = quality === 'normal' ? 0.018 : 0.012
    activeComposer.render(delta)
  }, 1)

  return null
}
