import { useThree } from '@react-three/fiber'
import { useEffect } from 'react'
import {
  BackSide,
  CubeCamera,
  HalfFloatType,
  LinearMipmapLinearFilter,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  WebGLCubeRenderTarget,
} from 'three'
import type { VisualQuality } from '../../domain/visual-generation'
import { colorFromHsl, mulberry32 } from './visual-utils'

// A procedural deep-space panorama (galactic band, dust lanes, emission
// nebulae and a dense micro star field) baked once into a cube map. Runtime
// cost is a single cube texture lookup; the same map lights PBR materials.
const skyVertexShader = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const skyFragmentShader = /* glsl */ `
  precision highp float;
  varying vec3 vDirection;
  uniform vec3 uBandNormal;
  uniform vec3 uNebulaA;
  uniform vec3 uNebulaB;
  uniform vec3 uNebulaC;
  uniform vec3 uBandTint;
  uniform vec3 uOffset;
  uniform float uDetail;

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
  }

  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x),
          mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x),
          mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y),
      f.z
    );
  }

  float fbm(vec3 p, int octaves) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 8; i++) {
      if (i >= octaves) break;
      value += noise(p) * amplitude;
      p = p * 2.02 + vec3(13.1, 7.7, 3.3);
      amplitude *= 0.5;
    }
    return value;
  }

  // Sparse point stars from a jittered 3D grid; width in grid units.
  vec3 starLayer(vec3 dir, float scale, float density, float width) {
    vec3 p = dir * scale;
    vec3 cell = floor(p);
    vec3 local = fract(p);
    vec3 rnd = hash33(cell + uOffset);
    if (rnd.x > density) return vec3(0.0);
    vec3 center = 0.2 + 0.6 * hash33(cell * 1.7 + 11.0);
    float d = length(local - center);
    float brightness = pow(rnd.y, 6.0) * 3.5 + 0.15;
    float core = exp(-d * d / (width * width));
    // Stellar temperature from deep red to blue-white.
    vec3 tint = mix(vec3(1.0, 0.72, 0.5), vec3(0.72, 0.84, 1.0), rnd.z);
    tint = mix(tint, vec3(1.0), 0.45);
    return tint * core * brightness;
  }

  void main() {
    vec3 dir = normalize(vDirection);
    int octaves = int(uDetail);

    // Galactic band.
    float bandDistance = dot(dir, uBandNormal);
    float band = exp(-bandDistance * bandDistance * 9.0);
    float bandCore = exp(-bandDistance * bandDistance * 40.0);
    float clouds = fbm(dir * 3.5 + uOffset, octaves);
    float fine = fbm(dir * 11.0 - uOffset, octaves);
    float lanes = smoothstep(0.42, 0.72, fbm(dir * 6.0 + uOffset * 1.3, octaves));
    float bandLight = band * (0.25 + 0.75 * clouds) + bandCore * fine * 0.9;
    bandLight *= 1.0 - lanes * bandCore * 0.85;
    vec3 color = uBandTint * bandLight * 0.05;

    // Domain-warped emission nebulae.
    vec3 warp = vec3(
      fbm(dir * 2.2 + uOffset.yzx, octaves),
      fbm(dir * 2.2 + uOffset.zxy + 5.2, octaves),
      fbm(dir * 2.2 + uOffset + 9.1, octaves)
    );
    float nebula = fbm(dir * 2.6 + warp * 2.4, octaves);
    float nebulaMask = smoothstep(0.52, 0.9, nebula);
    float filaments = pow(1.0 - abs(fbm(dir * 7.0 + warp * 3.0, octaves) * 2.0 - 1.0), 6.0);
    vec3 nebulaColor = mix(uNebulaA, uNebulaB, smoothstep(0.3, 0.7, warp.x));
    nebulaColor = mix(nebulaColor, uNebulaC, smoothstep(0.55, 0.8, warp.y) * 0.7);
    float emission = nebulaMask * (0.35 + filaments * 1.4) * (0.45 + band * 0.8);
    color += nebulaColor * emission * 0.075;

    // Dark dust occluding the glow.
    float dust = smoothstep(0.46, 0.72, fbm(dir * 4.5 + warp * 1.5 + 21.0, octaves));
    color *= 1.0 - dust * 0.85;

    // Micro star field, denser along the galactic band.
    vec3 stars = starLayer(dir, 180.0, 0.18 + band * 0.35, 0.09);
    stars += starLayer(dir, 90.0, 0.12 + band * 0.2, 0.08) * 0.9;
    stars += starLayer(dir, 40.0, 0.07, 0.06) * 1.2;
    color += stars * (1.0 - dust * 0.6);

    // Faint unresolved starlight floor.
    color += uBandTint * 0.0015;
    gl_FragColor = vec4(color, 1.0);
  }
`

export function SkyEnvironment({
  seed,
  quality,
}: {
  seed: number
  quality: VisualQuality
}) {
  const getState = useThree((state) => state.get)

  useEffect(() => {
    const { gl, scene } = getState()
    const random = mulberry32(seed ^ 0x5bd1e995)
    const resolution = quality === 'normal' ? 1024 : 512
    const baseHue = random() * 360
    const bandNormal = new Vector3(random() - 0.5, 1.6 + random(), random() - 0.5).normalize()
    const material = new ShaderMaterial({
      vertexShader: skyVertexShader,
      fragmentShader: skyFragmentShader,
      side: BackSide,
      depthWrite: false,
      uniforms: {
        uBandNormal: { value: bandNormal },
        uNebulaA: { value: colorFromHsl(baseHue, 0.85, 0.55) },
        uNebulaB: { value: colorFromHsl(baseHue + 70 + random() * 80, 0.8, 0.5) },
        uNebulaC: { value: colorFromHsl(baseHue + 180 + random() * 40, 0.7, 0.6) },
        uBandTint: { value: colorFromHsl(30 + random() * 25, 0.35, 0.82) },
        uOffset: { value: new Vector3(random() * 100, random() * 100, random() * 100) },
        uDetail: { value: quality === 'normal' ? 6 : 4 },
      },
    })
    const geometry = new SphereGeometry(10, 32, 16)
    const bakeScene = new Scene()
    bakeScene.add(new Mesh(geometry, material))
    const target = new WebGLCubeRenderTarget(resolution, {
      type: HalfFloatType,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    })
    const cubeCamera = new CubeCamera(0.1, 100, target)
    cubeCamera.update(gl, bakeScene)

    const pmrem = new PMREMGenerator(gl)
    const environment = pmrem.fromCubemap(target.texture)
    pmrem.dispose()

    const previousBackground = scene.background
    const previousEnvironment = scene.environment
    const previousIntensity = scene.environmentIntensity
    scene.background = target.texture
    scene.environment = environment.texture
    // Starlight is faint: reflections only, never fill light on the night side.
    scene.environmentIntensity = 0.55

    geometry.dispose()
    material.dispose()
    return () => {
      scene.background = previousBackground
      scene.environment = previousEnvironment
      scene.environmentIntensity = previousIntensity
      target.dispose()
      environment.dispose()
    }
  }, [getState, quality, seed])

  return null
}
