import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  IcosahedronGeometry,
  Mesh,
  ShaderMaterial,
} from 'three'
import { STAR_RADIUS } from '../../domain/celestial-interaction'
import type { StarAppearance } from '../../domain/github-system'
import type { VisualQuality } from '../../domain/visual-generation'
import { colorFromHsl } from './visual-utils'

const solarVertexShader = /* glsl */ `
  varying vec3 vPosition;
  varying vec3 vNormal;
  varying vec3 vViewDirection;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vPosition = normalize(position);
    vNormal = normalize(normalMatrix * normal);
    vViewDirection = normalize(cameraPosition - worldPosition.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const solarFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform vec3 uDeepColor;
  uniform vec3 uSurfaceColor;
  uniform vec3 uHotColor;
  uniform float uGranulation;
  varying vec3 vPosition;
  varying vec3 vNormal;
  varying vec3 vViewDirection;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
          mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
          mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 4; i++) {
      value += noise(p) * amplitude;
      p = p * 2.03 + vec3(7.1, 3.7, 5.9);
      amplitude *= 0.5;
    }
    return value;
  }

  // Cellular convection: bright granule centres separated by dark lanes.
  float granulation(vec3 p) {
    vec3 cell = floor(p);
    vec3 local = fract(p);
    float f1 = 8.0;
    float f2 = 8.0;
    for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
    for (int z = -1; z <= 1; z++) {
      vec3 offset = vec3(float(x), float(y), float(z));
      vec3 jitter = vec3(hash(cell + offset), hash(cell + offset + 19.0), hash(cell + offset + 37.0));
      jitter = 0.5 + 0.4 * sin(uTime * 0.35 + 6.2831 * jitter);
      float d = length(offset + jitter - local);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
    }
    return smoothstep(0.0, 0.35, f2 - f1);
  }

  void main() {
    vec3 flow = vec3(uTime * 0.025, -uTime * 0.014, uTime * 0.009);
    vec3 seededPosition = vPosition + vec3(uSeed * 0.000013);

    float convection = fbm(seededPosition * 3.2 + flow);
    float filaments = fbm(seededPosition * 8.0 + flow * 1.8);
    float cells = 0.7;
    if (uGranulation > 0.5) {
      float cellsLarge = granulation(seededPosition * 20.0 + flow * 3.0);
      float cellsFine = granulation(seededPosition * 34.0 - flow * 2.0);
      float detailFade = 1.0 - smoothstep(0.08, 0.35, fwidth(seededPosition.x * 34.0));
      cells = mix(0.7, cellsLarge * 0.65 + cellsFine * 0.35, detailFade);
    }
    float heat = clamp(convection * 0.6 + filaments * 0.22 + cells * 0.28, 0.0, 1.0);

    float magneticField = fbm(seededPosition * 1.65 + vec3(uSeed * 0.0007));
    float spotDetail = fbm(seededPosition * 8.0 - flow * 0.3);
    float sunspot = smoothstep(0.69, 0.79, magneticField) * smoothstep(0.42, 0.7, spotDetail);
    float penumbra = smoothstep(0.62, 0.72, magneticField) * (1.0 - sunspot);
    // Bright faculae around active regions.
    float faculae = smoothstep(0.58, 0.66, magneticField) * (1.0 - smoothstep(0.66, 0.74, magneticField));

    vec3 color = mix(uDeepColor, uSurfaceColor, smoothstep(0.25, 0.7, heat));
    color = mix(color, uHotColor, smoothstep(0.62, 0.95, heat));
    color *= 1.0 - sunspot * 0.85 - penumbra * 0.3;
    color += uHotColor * faculae * 0.35;

    float facing = max(dot(normalize(vNormal), normalize(vViewDirection)), 0.0);
    float limbDarkening = 0.42 + 0.58 * pow(facing, 0.55);
    // Thin red chromosphere at the very limb.
    float chromosphere = pow(1.0 - facing, 6.0);
    color = color * limbDarkening + uDeepColor * vec3(1.4, 0.5, 0.3) * chromosphere * 1.5;

    gl_FragColor = vec4(color * 1.05, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const coronaVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    // Camera-facing billboard centred on the star.
    vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 scale = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
    center.xy += position.xy * scale;
    gl_Position = projectionMatrix * center;
  }
`

const coronaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uInner;
  uniform vec3 uColor;
  uniform vec3 uHotColor;
  uniform float uFlareScale;
  varying vec2 vUv;

  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += noise(p) * a;
      p = p * 2.07 + 3.1;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float angle = atan(vUv.y, vUv.x);
    float height = max(r - uInner, 0.0) / (1.0 - uInner);
    // Streamers: angular noise stretched radially and drifting outward.
    vec2 polar = vec2(angle * 3.0 + uSeed, height * 2.0 - uTime * 0.05);
    float streamers = fbm(vec2(cos(angle), sin(angle)) * 4.0 + vec2(uSeed, -uTime * 0.04) + height * 1.5);
    float rays = pow(fbm(polar * vec2(2.4, 0.5)) * 1.3, 4.0);
    float falloff = exp(-height * (5.5 / uFlareScale));
    float glow = exp(-height * 14.0);
    float corona = falloff * (0.15 + pow(streamers, 2.0) * 1.2 + rays * 2.2) + glow * 1.6;
    corona *= smoothstep(uInner - 0.02, uInner + 0.01, r);
    vec3 color = mix(uColor, uHotColor, glow);
    gl_FragColor = vec4(color * corona * 0.42, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const CORONA_SIZE = 4.2

export function ProceduralStar({
  appearance,
  quality,
  reducedMotion,
  cinematic,
}: {
  cinematic: boolean
  appearance: StarAppearance
  quality: VisualQuality
  reducedMotion: boolean
}) {
  const core = useRef<Mesh>(null)
  const surfaceMaterial = useRef<ShaderMaterial>(null)
  const coronaMaterial = useRef<ShaderMaterial>(null)
  const geometry = useMemo(
    () => new IcosahedronGeometry(STAR_RADIUS, quality === 'normal' ? 28 : 8),
    [quality],
  )

  const surfaceUniforms = useMemo(() => ({
    uTime: { value: 0 },
    uSeed: { value: appearance.facetSeed % 100_000 },
    uDeepColor: { value: colorFromHsl(appearance.accentHue - 6, 1, 0.36) },
    uSurfaceColor: { value: colorFromHsl(appearance.primaryHue, 1, 0.52) },
    uHotColor: { value: colorFromHsl(appearance.coronaHue + 7, 1, 0.74) },
    uGranulation: { value: cinematic ? 1 : 0 },
  }), [appearance, cinematic])
  const coronaUniforms = useMemo(() => ({
    uTime: { value: 0 },
    uSeed: { value: (appearance.facetSeed % 1000) * 0.1 },
    uInner: { value: 1 / (cinematic ? CORONA_SIZE : 2) },
    uColor: { value: colorFromHsl(appearance.accentHue, 1, 0.5) },
    uHotColor: { value: colorFromHsl(appearance.coronaHue + 10, 1, 0.8) },
    uFlareScale: { value: appearance.flareScale },
  }), [appearance, cinematic])
  useEffect(() => () => geometry.dispose(), [geometry])

  useFrame(({ clock }, elapsedSeconds) => {
    const time = reducedMotion ? 0 : clock.elapsedTime
    if (surfaceMaterial.current) surfaceMaterial.current.uniforms.uTime.value = time
    if (core.current) {
      core.current.rotation.y += elapsedSeconds * (reducedMotion ? 0.006 : 0.022)
      core.current.rotation.x = Math.sin(time * 0.045) * 0.025
      const pulse = reducedMotion ? 1 : 1 + Math.sin(time * 0.7) * 0.004
      core.current.scale.setScalar(pulse)
    }
    if (coronaMaterial.current) coronaMaterial.current.uniforms.uTime.value = time
  })

  return (
    <group>
      <mesh
        scale={STAR_RADIUS * (cinematic ? CORONA_SIZE : 2)}
        renderOrder={-1}
        frustumCulled={false}
      >
        <planeGeometry args={[2, 2]} />
        <shaderMaterial
          ref={coronaMaterial}
          uniforms={coronaUniforms}
          vertexShader={coronaVertexShader}
          fragmentShader={coronaFragmentShader}
          transparent
          depthWrite={false}
          blending={AdditiveBlending}
        />
      </mesh>

      <mesh ref={core} geometry={geometry}>
        <shaderMaterial
          ref={surfaceMaterial}
          uniforms={surfaceUniforms}
          vertexShader={solarVertexShader}
          fragmentShader={solarFragmentShader}
          toneMapped={false}
        />
      </mesh>

    </group>
  )
}
