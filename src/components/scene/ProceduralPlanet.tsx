import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import {
  AdditiveBlending,
  BackSide,
  Color,
  Euler,
  Group,
  IcosahedronGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three'
import {
  planetOrbitPhase,
  type PlanetDescriptor,
} from '../../domain/github-system'
import type { PlanetOrbitalVisual } from '../../domain/orbital-generation'
import {
  generatePlanetVisual,
  type PlanetVisual,
  type VisualQuality,
} from '../../domain/visual-generation'
import { PlanetaryCompanions } from './OrbitalDetails'
import { createPlanetSurfaceMaterial } from './planet-shader'
import { colorFromHsl } from './visual-utils'

const atmosphereVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
  varying vec3 vCenter;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const atmosphereFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uInnerRatio;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
  varying vec3 vCenter;
  void main() {
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    vec3 normal = normalize(vWorldNormal);
    // Back faces of the shell: glow peaks just outside the planet limb.
    float facing = dot(-normal, viewDirection);
    float limb = smoothstep(0.0, 1.0 - uInnerRatio, facing) * (1.0 - smoothstep(1.0 - uInnerRatio, 1.0 - uInnerRatio * 0.5, facing));
    float halo = pow(clamp(facing, 0.0, 1.0), 1.5);
    vec3 lightDirection = normalize(-vCenter);
    float day = smoothstep(-0.35, 0.45, dot(-normal, lightDirection) * -1.0 + 0.1);
    float sunset = exp(-abs(dot(-normal, lightDirection)) * 5.0);
    vec3 color = uColor * (0.25 + day * 1.4) + vec3(1.0, 0.45, 0.2) * sunset * day * 0.5;
    float alpha = (halo * 0.6 + limb * 0.4) * uOpacity * (0.12 + day * 0.88);
    gl_FragColor = vec4(color * alpha, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function PlanetAtmosphere({ planet, visual }: { planet: PlanetDescriptor; visual: PlanetVisual }) {
  const atmosphere = visual.atmosphere
  const scale = atmosphere ? Math.max(1.045, Math.min(1.12, atmosphere.scale)) : 1
  const material = useMemo(() => {
    if (!atmosphere) return null
    return new ShaderMaterial({
      uniforms: {
        uColor: { value: colorFromHsl(atmosphere.hue, 0.85, 0.6) },
        uOpacity: { value: Math.min(1, 0.45 + atmosphere.opacity * 1.6) },
        uInnerRatio: { value: 1 / scale },
      },
      vertexShader: atmosphereVertexShader,
      fragmentShader: atmosphereFragmentShader,
      transparent: true,
      depthWrite: false,
      side: BackSide,
      blending: AdditiveBlending,
    })
  }, [atmosphere, scale])

  useEffect(() => () => material?.dispose(), [material])
  if (!atmosphere || !material) return null

  return (
    <mesh scale={planet.radius * scale} material={material} geometry={unitSphere('atmosphere')} />
  )
}

const sphereCache = new Map<string, IcosahedronGeometry>()
function unitSphere(kind: VisualQuality | 'atmosphere'): IcosahedronGeometry {
  let geometry = sphereCache.get(kind)
  if (!geometry) {
    geometry = new IcosahedronGeometry(1, kind === 'normal' ? 22 : kind === 'reduced' ? 6 : 8)
    sphereCache.set(kind, geometry)
  }
  return geometry
}

const SUNLIGHT = new Color(1.0, 0.95, 0.88).multiplyScalar(1.45)

export function OrbitingPlanet({
  planet,
  simulationElapsedSeconds,
  quality,
  orbitalVisual,
  reducedMotion,
}: {
  planet: PlanetDescriptor
  simulationElapsedSeconds: RefObject<number>
  quality: VisualQuality
  orbitalVisual: PlanetOrbitalVisual
  reducedMotion: boolean
}) {
  const orbit = useRef<Group>(null)
  const planetSurface = useRef<Group>(null)
  const visual = useMemo(() => generatePlanetVisual(planet, quality), [planet, quality])
  const surfaceMaterial = useMemo(
    () => createPlanetSurfaceMaterial(planet, visual, quality, SUNLIGHT, orbitalVisual.ring),
    [orbitalVisual.ring, planet, quality, visual],
  )

  const surfaceMaterialRef = useRef(surfaceMaterial)
  const ringEuler = useRef(new Euler())
  const ringQuaternion = useRef(new Quaternion())
  useEffect(() => {
    surfaceMaterialRef.current = surfaceMaterial
    return () => surfaceMaterial.dispose()
  }, [surfaceMaterial])
  useFrame(({ clock }) => {
    if (!orbit.current || !planetSurface.current) return
    const elapsedSeconds = simulationElapsedSeconds.current
    orbit.current.rotation.y = planetOrbitPhase(planet, elapsedSeconds)
    planetSurface.current.rotation.y = planet.initialRotation + elapsedSeconds * planet.rotationSpeed
    const uniforms = surfaceMaterialRef.current.uniforms
    const ring = orbitalVisual.ring
    const carrier = planetSurface.current.parent
    if (ring && carrier) {
      // Ring plane normal in world space (the ring does not spin with the surface).
      ringEuler.current.set(ring.inclination, ring.ascendingNode, 0)
      carrier.getWorldQuaternion(ringQuaternion.current)
      ;(uniforms.uRingNormal.value as Vector3)
        .set(0, 1, 0)
        .applyEuler(ringEuler.current)
        .applyQuaternion(ringQuaternion.current)
    }
    uniforms.uTime.value = reducedMotion ? 0 : clock.elapsedTime
    uniforms.uCloudRotation.value = reducedMotion || !visual.dynamicLayer
      ? 0
      : elapsedSeconds * (visual.dynamicLayer.rotationSpeed - planet.rotationSpeed)
  })

  return (
    <group rotation={[0, planet.orbitAscendingNode, 0]}>
      <group rotation={[planet.orbitInclination, 0, 0]}>
        <mesh rotation={[Math.PI / 2, 0, 0]} renderOrder={-1}>
          <torusGeometry args={[planet.orbitRadius, 0.008, 3, 128]} />
          <meshBasicMaterial color="#9aa6d6" transparent opacity={0.075} depthWrite={false} />
        </mesh>
        <group ref={orbit}>
          <group position={[planet.orbitRadius, 0, 0]}>
            <group ref={planetSurface}>
              <mesh
                geometry={unitSphere(quality)}
                material={surfaceMaterial}
                scale={planet.radius}
              />
            </group>
            <PlanetAtmosphere planet={planet} visual={visual} />
            <PlanetaryCompanions planet={planet} visual={orbitalVisual} quality={quality} />
          </group>
        </group>
      </group>
    </group>
  )
}
