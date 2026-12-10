import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PointLight,
  ShaderMaterial,
} from 'three'
import { NORMAL_FLIGHT_SPEED, type FlightState } from '../../domain/flight'
import {
  advanceTurboVisualIntensity,
  isTurboVisualActive,
  turboVisualProfile,
  type TurboVisualProfile,
} from '../../domain/turbo-visual'
import { deterministicUnit, type VisualQuality } from '../../domain/visual-generation'
import { colorFromHsl, hsl } from './visual-utils'

export const SHIP_WORLD_SCALE = 0.03

function createWingGeometry(): BufferGeometry {
  const outline = [
    [0.42, 0.92],
    [1.18, 0.58],
    [3.28, -1.2],
    [2.72, -2.12],
    [0.58, -1.48],
  ] as const
  const thickness = 0.11
  const positions = outline.flatMap(([x, z]) => [x, thickness, z])
  positions.push(...outline.flatMap(([x, z]) => [x, -thickness, z]))

  const indices: number[] = []
  for (let index = 1; index < outline.length - 1; index += 1) {
    indices.push(0, index, index + 1)
    indices.push(5, 5 + index + 1, 5 + index)
  }
  for (let index = 0; index < outline.length; index += 1) {
    const next = (index + 1) % outline.length
    indices.push(index, next, 5 + next, index, 5 + next, 5 + index)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

function SweptWing({
  side,
  primaryHue,
  accentHue,
}: {
  side: number
  primaryHue: number
  accentHue: number
}) {
  const geometry = useMemo(() => createWingGeometry(), [])

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <group scale={[side, 1, 1]}>
      <mesh geometry={geometry} castShadow receiveShadow>
        <meshStandardMaterial
          color={hsl(primaryHue, 8, 36)}
          emissive={hsl(primaryHue, 62, 18)}
          emissiveIntensity={0.03}
          metalness={0.62}
          roughness={0.34}
          flatShading
        />
      </mesh>

      {/* Raised wing armour makes the silhouette read from the chase camera. */}
      <mesh position={[1.72, 0.14, -0.62]} rotation={[0, 0.72, 0]} castShadow>
        <boxGeometry args={[2.45, 0.14, 0.52, 3, 1, 1]} />
        <meshStandardMaterial
          color={hsl(primaryHue, 55, 40)}
          emissive={hsl(primaryHue, 64, 25)}
          emissiveIntensity={0.03}
          metalness={0.62}
          roughness={0.34}
          flatShading
        />
      </mesh>
      <mesh position={[1.81, 0.235, -0.5]} rotation={[0, 0.707, 0]}>
        <boxGeometry args={[2.58, 0.035, 0.075]} />
        <meshBasicMaterial
          color={hsl(accentHue, 100, 55)}
          toneMapped={false}
        />
      </mesh>
      <mesh position={[2.68, 0.13, -1.47]} rotation={[0, 0.42, 0]}>
        <boxGeometry args={[0.76, 0.08, 0.28]} />
        <meshStandardMaterial
          color={hsl(accentHue, 74, 38)}
          emissive={hsl(accentHue, 100, 48)}
          emissiveIntensity={0.35}
          metalness={0.5}
          roughness={0.34}
        />
      </mesh>

      {/* Navigation beacon. */}
      <mesh position={[3.08, 0.04, -1.35]}>
        <sphereGeometry args={[0.105, 12, 8]} />
        <meshBasicMaterial
          color={side < 0 ? '#ff3f72' : '#59f7ff'}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}

function TurboSpeedLines({
  hue,
  profile,
  intensityRef,
  enabled,
}: {
  hue: number
  profile: TurboVisualProfile
  intensityRef: RefObject<number>
  enabled: boolean
}) {
  const lines = useRef<LineSegments>(null)
  const material = useRef<LineBasicMaterial>(null)
  const geometry = useMemo(() => {
    const positions = new Float32Array(profile.speedLineCount * 6)
    for (let index = 0; index < profile.speedLineCount; index += 1) {
      const angle = deterministicUnit(hue, index, 10) * Math.PI * 2
      // Fill the chase-camera frustum instead of clustering the streaks around the ship.
      const radius = 3.2 + deterministicUnit(hue, index, 11) * 20.8
      const x = Math.cos(angle) * radius
      const y = Math.sin(angle) * radius * 0.88
      const z = -13 + deterministicUnit(hue, index, 12) * 22
      const length = 0.9 + deterministicUnit(hue, index, 13) * 3.4
      positions.set([x, y, z, x, y, z - length], index * 6)
    }
    const result = new BufferGeometry()
    result.setAttribute('position', new BufferAttribute(positions, 3))
    return result
  }, [hue, profile.speedLineCount])

  useEffect(() => () => geometry.dispose(), [geometry])
  useFrame((_, elapsedSeconds) => {
    const intensity = intensityRef.current
    const position = geometry.getAttribute('position') as BufferAttribute
    const movement = elapsedSeconds * (16 + intensity * 42) * profile.motionScale
    for (let index = 0; index < position.count; index += 2) {
      const length = position.getZ(index) - position.getZ(index + 1)
      let z = position.getZ(index) - movement
      if (z < -14) z += 23
      position.setZ(index, z)
      position.setZ(index + 1, z - length)
    }
    position.needsUpdate = true
    if (material.current) material.current.opacity = intensity * 0.5
    if (lines.current) lines.current.visible = enabled && intensity > 0.01
  })

  return (
    <lineSegments
      ref={lines}
      geometry={geometry}
      visible={enabled}
      frustumCulled={false}
      renderOrder={4}
    >
      <lineBasicMaterial
        ref={material}
        color="#ffffff"
        transparent
        opacity={0}
        depthWrite={false}
        blending={AdditiveBlending}
        toneMapped={false}
      />
    </lineSegments>
  )
}

function EngineParticles({
  hue,
  flightRef,
  profile,
  intensityRef,
}: {
  hue: number
  flightRef: RefObject<FlightState>
  profile: TurboVisualProfile
  intensityRef: RefObject<number>
}) {
  const geometry = useMemo(() => {
    const count = profile.particleCount
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const hotColor = colorFromHsl(hue, 0.98, 0.78)
    const coolColor = colorFromHsl((hue + 38) % 360, 0.9, 0.58)
    for (let index = 0; index < count; index += 1) {
      const engineSide = index % 2 === 0 ? -1 : 1
      positions.set(
        [
          engineSide * 1.18 + (deterministicUnit(hue, index, 1) - 0.5) * 0.46,
          -0.08 + (deterministicUnit(hue, index, 2) - 0.5) * 0.38,
          -2.52 - deterministicUnit(hue, index, 3) * 6.5,
        ],
        index * 3,
      )
      const mix = deterministicUnit(hue, index, 4)
      colors.set(
        [
          hotColor.r + (coolColor.r - hotColor.r) * mix,
          hotColor.g + (coolColor.g - hotColor.g) * mix,
          hotColor.b + (coolColor.b - hotColor.b) * mix,
        ],
        index * 3,
      )
    }
    const result = new BufferGeometry()
    result.setAttribute('position', new BufferAttribute(positions, 3))
    result.setAttribute('color', new BufferAttribute(colors, 3))
    return result
  }, [hue, profile.particleCount])
  const material = useRef<ShaderMaterial>(null)
  const uniforms = useMemo(
    () => ({
      uOpacity: { value: 0.5 },
      uSize: { value: 1.35 },
    }),
    [],
  )

  useEffect(() => () => geometry.dispose(), [geometry])
  useFrame((_, elapsedSeconds) => {
    const flight = flightRef.current
    const flightIntensity = Math.min(1, Math.abs(flight.speed) / NORMAL_FLIGHT_SPEED)
    const turboIntensity = intensityRef.current
    const position = geometry.getAttribute('position') as BufferAttribute
    const speed = (3.5 + flightIntensity * 5 + turboIntensity * 5) * elapsedSeconds
    const limit = -7 - turboIntensity * 5
    for (let index = 0; index < position.count; index += 1) {
      let z = position.getZ(index) - speed
      if (z < limit) z = -2.52
      position.setZ(index, z)
    }
    position.needsUpdate = true
    if (material.current) {
      material.current.uniforms.uSize.value = 1.1 + flightIntensity * 0.7 + turboIntensity * 0.8
      material.current.uniforms.uOpacity.value = 0.4 + flightIntensity * 0.32 + turboIntensity * 0.18
    }
  })

  return (
    <points geometry={geometry}>
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={`
          attribute vec3 color;
          varying vec3 vColor;
          uniform float uSize;

          void main() {
            vColor = color;
            vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = clamp(uSize / max(0.12, -viewPosition.z), 1.0, 8.0);
            gl_Position = projectionMatrix * viewPosition;
          }
        `}
        fragmentShader={`
          varying vec3 vColor;
          uniform float uOpacity;

          void main() {
            float distanceToCenter = length(gl_PointCoord - vec2(0.5));
            float softDisc = 1.0 - smoothstep(0.16, 0.5, distanceToCenter);
            if (softDisc < 0.01) discard;
            gl_FragColor = vec4(vColor, softDisc * uOpacity);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `}
        transparent
        depthWrite={false}
        blending={AdditiveBlending}
        toneMapped={false}
      />
    </points>
  )
}

const exhaustVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vAxis;
  void main() {
    vUv = uv;
    vAxis = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`

const exhaustFragmentShader = /* glsl */ `
  uniform vec3 uHot;
  uniform vec3 uCool;
  uniform float uIntensity;
  uniform float uTime;
  uniform float uDiamonds;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vView;
  varying vec3 vAxis;
  void main() {
    float along = vUv.y;
    float core = pow(abs(dot(normalize(vNormal), normalize(vView))), 1.6);
    float fade = pow(1.0 - along, 1.8);
    float flicker = 0.85 + 0.15 * sin(uTime * 47.0 + along * 13.0) * sin(uTime * 31.0);
    // Mach diamonds close to the nozzle.
    float diamonds = 1.0 + uDiamonds * smoothstep(0.6, 1.0, sin(along * 42.0 - uTime * 18.0)) * (1.0 - along);
    vec3 color = mix(uHot, uCool, smoothstep(0.0, 0.55, along));
    // Seen end-on the plume is handled by the nozzle flare, so the cone
    // fades out when its axis points at the camera.
    float sideOn = 1.0 - abs(dot(normalize(vAxis), normalize(vView)));
    float energy = core * fade * flicker * diamonds * uIntensity * smoothstep(0.05, 0.5, sideOn);
    gl_FragColor = vec4(color * energy * 1.8, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function useExhaustMaterial(hot: string, cool: string, diamonds: number): ShaderMaterial {
  const material = useMemo(() => new ShaderMaterial({
    vertexShader: exhaustVertexShader,
    fragmentShader: exhaustFragmentShader,
    uniforms: {
      uHot: { value: new Color(hot) },
      uCool: { value: new Color(cool) },
      uIntensity: { value: 0.1 },
      uTime: { value: 0 },
      uDiamonds: { value: diamonds },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  }), [cool, diamonds, hot])
  useEffect(() => () => material.dispose(), [material])
  return material
}

function EngineExhaust({
  side,
  accentHue,
  flightRef,
  intensityRef,
}: {
  side: number
  accentHue: number
  flightRef: RefObject<FlightState>
  intensityRef: RefObject<number>
}) {
  const outer = useRef<Mesh>(null)
  const core = useRef<Mesh>(null)
  const outerMaterial = useExhaustMaterial(
    hsl(accentHue, 100, 66),
    hsl((accentHue + 30) % 360, 100, 40),
    0,
  )
  const coreMaterial = useExhaustMaterial(
    hsl((accentHue + 28) % 360, 60, 92),
    hsl(accentHue, 100, 62),
    0.3,
  )
  const materials = useRef({ outer: outerMaterial, core: coreMaterial })
  useEffect(() => {
    materials.current = { outer: outerMaterial, core: coreMaterial }
  }, [coreMaterial, outerMaterial])

  useFrame(({ clock }) => {
    const flight = flightRef.current
    const flightIntensity = Math.min(1, Math.abs(flight.speed) / NORMAL_FLIGHT_SPEED)
    const turboIntensity = intensityRef.current
    const pulse = 0.94 + Math.sin(clock.elapsedTime * 22 + side) * 0.06
    const trailLength = 0.7 + flightIntensity * 3.5 + turboIntensity * 5.3
    const coreLength = trailLength * (0.62 + turboIntensity * 0.16)
    const outerWidth = 0.2 + flightIntensity * 0.1 + turboIntensity * 0.08
    outer.current?.position.set(side * 1.18, -0.08, -2.56 - trailLength / 2)
    outer.current?.scale.set(outerWidth * pulse, trailLength, outerWidth * pulse)
    core.current?.position.set(side * 1.18, -0.08, -2.54 - coreLength / 2)
    core.current?.scale.set(0.09 * pulse, coreLength, 0.09 * pulse)
    const { outer: outerShader, core: coreShader } = materials.current
    outerShader.uniforms.uTime.value = clock.elapsedTime
    coreShader.uniforms.uTime.value = clock.elapsedTime
    outerShader.uniforms.uIntensity.value = 0.12 + flightIntensity * 0.3 + turboIntensity * 0.5
    coreShader.uniforms.uIntensity.value = 0.25 + flightIntensity * 0.45 + turboIntensity * 0.6
  })

  return (
    <>
      <mesh ref={outer} rotation={[-Math.PI / 2, 0, 0]} material={outerMaterial}>
        <coneGeometry args={[0.72, 1, 16, 1, true]} />
      </mesh>
      <mesh ref={core} rotation={[-Math.PI / 2, 0, 0]} material={coreMaterial}>
        <coneGeometry args={[0.34, 1, 12, 1, true]} />
      </mesh>
    </>
  )
}

const nozzleVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float scale = length(modelMatrix[0].xyz);
    center.xy += position.xy * scale;
    gl_Position = projectionMatrix * center;
  }
`

const nozzleFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    float r = length(vUv);
    float core = exp(-r * r * 30.0);
    float halo = exp(-r * 4.5) * 0.35;
    float streak = exp(-abs(vUv.y) * 40.0) * exp(-abs(vUv.x) * 3.0) * 0.5;
    vec3 color = mix(uColor, vec3(1.0), core * 0.7);
    gl_FragColor = vec4(color * (core * 4.0 + halo + streak) * uIntensity, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function NozzleFlare({
  side,
  accentHue,
  flightRef,
  intensityRef,
}: {
  side: number
  accentHue: number
  flightRef: RefObject<FlightState>
  intensityRef: RefObject<number>
}) {
  const material = useMemo(() => new ShaderMaterial({
    vertexShader: nozzleVertexShader,
    fragmentShader: nozzleFragmentShader,
    uniforms: {
      uColor: { value: colorFromHsl(accentHue, 1, 0.62) },
      uIntensity: { value: 0.5 },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  }), [accentHue])
  const materialRef = useRef(material)
  useEffect(() => {
    materialRef.current = material
    return () => material.dispose()
  }, [material])
  useFrame(({ clock }) => {
    const flight = flightRef.current
    const throttle = Math.min(1, Math.abs(flight.speed) / NORMAL_FLIGHT_SPEED)
    const flicker = 0.92 + Math.sin(clock.elapsedTime * 37 + side * 3) * 0.08
    materialRef.current.uniforms.uIntensity.value =
      (0.35 + throttle * 0.55 + intensityRef.current * 0.9) * flicker
  })
  return (
    <mesh position={[side * 1.18, -0.08, -2.62]} scale={1.1} material={material} renderOrder={3}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  )
}

function EngineNacelle({
  side,
  primaryHue,
  accentHue,
  flightRef,
  intensityRef,
}: {
  side: number
  primaryHue: number
  accentHue: number
  flightRef: RefObject<FlightState>
  intensityRef: RefObject<number>
}) {
  const glow = useRef<MeshBasicMaterial>(null)

  useFrame(({ clock }) => {
    if (glow.current) glow.current.opacity = 0.72 + Math.sin(clock.elapsedTime * 14 + side) * 0.16
  })

  return (
    <group>
      <mesh position={[side * 1.18, -0.08, -1.22]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.42, 0.58, 2.55, 16, 3]} />
        <meshStandardMaterial
          color={hsl(primaryHue, 8, 32)}
          emissive={hsl(primaryHue, 66, 20)}
          emissiveIntensity={0.03}
          metalness={0.62}
          roughness={0.34}
          flatShading
        />
      </mesh>
      <mesh position={[side * 1.18, 0.01, -0.67]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.45, 0.055, 8, 20]} />
        <meshStandardMaterial
          color={hsl(accentHue, 64, 45)}
          emissive={hsl(accentHue, 100, 54)}
          emissiveIntensity={0.3}
          metalness={0.62}
          roughness={0.2}
        />
      </mesh>
      <mesh position={[side * 1.18, -0.08, -2.51]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.47, 0.105, 12, 24]} />
        <meshStandardMaterial
          color={hsl(primaryHue, 6, 26)}
          emissive={hsl(accentHue, 82, 28)}
          emissiveIntensity={0.12}
          metalness={0.62}
          roughness={0.2}
        />
      </mesh>
      {/* Nozzle throat facing backwards (towards the chase camera). */}
      <mesh position={[side * 1.18, -0.08, -2.535]} rotation={[0, Math.PI, 0]}>
        <circleGeometry args={[0.4, 24]} />
        <meshBasicMaterial
          ref={glow}
          color={hsl(accentHue, 100, 76)}
          transparent
          opacity={0.48}
          toneMapped={false}
        />
      </mesh>
      <NozzleFlare
        side={side}
        accentHue={accentHue}
        flightRef={flightRef}
        intensityRef={intensityRef}
      />
      <EngineExhaust
        side={side}
        accentHue={accentHue}
        flightRef={flightRef}
        intensityRef={intensityRef}
      />
    </group>
  )
}

function PulsingShipLights({ accentHue }: { accentHue: number }) {
  const core = useRef<MeshBasicMaterial>(null)
  const light = useRef<PointLight>(null)

  useFrame(({ clock }) => {
    const pulse = 0.82 + Math.sin(clock.elapsedTime * 3.4) * 0.18
    if (core.current) core.current.opacity = pulse * 0.5
    // The ship is tiny in world units: keep this a subtle local engine bounce.
    if (light.current) light.current.intensity = 0.0012 + pulse * 0.0006
  })

  return (
    <>
      <mesh position={[0, 0.36, -1.92]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.34, 0.065, 10, 28]} />
        <meshBasicMaterial
          ref={core}
          color={hsl(accentHue, 100, 72)}
          transparent
          opacity={0.45}
          blending={AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <pointLight
        ref={light}
        position={[0, 0.12, -2.2]}
        color={hsl(accentHue, 100, 70)}
        intensity={0.0015}
        distance={0.15}
        decay={2}
      />
    </>
  )
}

export function ProceduralShip({
  flightRef,
  primaryHue,
  accentHue,
  quality,
  reducedMotion,
  effectsEnabled,
  visible = true,
}: {
  flightRef: RefObject<FlightState>
  primaryHue: number
  accentHue: number
  quality: VisualQuality
  reducedMotion: boolean
  effectsEnabled: boolean
  visible?: boolean
}) {
  const ship = useRef<Group>(null)
  const attitude = useRef<Group>(null)
  const turboIntensity = useRef(0)
  const turboProfile = useMemo(
    () => turboVisualProfile(quality, reducedMotion),
    [quality, reducedMotion],
  )

  useFrame((_, elapsedSeconds) => {
    const flight = flightRef.current
    ship.current?.position.set(flight.x, flight.altitude, flight.z)
    if (ship.current) ship.current.rotation.y = flight.heading
    attitude.current?.rotation.set(flight.pitch, 0, flight.bank)

    const target = isTurboVisualActive(flight, effectsEnabled)
      ? turboProfile.maximumIntensity
      : 0
    turboIntensity.current = advanceTurboVisualIntensity(
      turboIntensity.current,
      target,
      elapsedSeconds,
    )
  }, -50)

  return (
    <group ref={ship} scale={SHIP_WORLD_SCALE} visible={visible}>
      <group ref={attitude}>
        {/* Long faceted fuselage and reinforced reactor section. */}
        <mesh
          position={[0, 0, 0.22]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[1, 1, 0.72]}
          castShadow
          receiveShadow
        >
          <coneGeometry args={[0.93, 5.25, 12, 4]} />
          <meshStandardMaterial
            color={hsl(primaryHue, 10, 51)}
            emissive={hsl(primaryHue, 72, 25)}
            emissiveIntensity={0.03}
            metalness={0.62}
            roughness={0.34}
            flatShading
          />
        </mesh>
        <mesh position={[0, -0.04, -1.38]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.72, 0.92, 1.8, 12, 2]} />
          <meshStandardMaterial
            color={hsl(primaryHue, 7, 29)}
            emissive={hsl(primaryHue, 62, 17)}
            emissiveIntensity={0.03}
            metalness={0.62}
            roughness={0.34}
            flatShading
          />
        </mesh>

        {/* Recessed rear bulkhead with a heat-sink ring, so the chase view
            reads as machinery instead of a flat cylinder cap. */}
        <mesh position={[0, 0, -2.42]} rotation={[0, Math.PI, 0]}>
          <circleGeometry args={[0.9, 12]} />
          <meshStandardMaterial color="#14161c" metalness={0.8} roughness={0.45} />
        </mesh>
        <mesh position={[0, 0, -2.43]}>
          <torusGeometry args={[0.6, 0.06, 8, 24]} />
          <meshStandardMaterial
            color="#2a2e38"
            emissive={hsl(accentHue, 100, 50)}
            emissiveIntensity={0.5}
            metalness={0.7}
            roughness={0.3}
          />
        </mesh>
        <mesh position={[0, 0, -2.44]} rotation={[0, Math.PI, 0]}>
          <circleGeometry args={[0.22, 16]} />
          <meshBasicMaterial color={hsl(accentHue, 100, 70)} toneMapped={false} />
        </mesh>

        <SweptWing side={-1} primaryHue={primaryHue} accentHue={accentHue} />
        <SweptWing side={1} primaryHue={primaryHue} accentHue={accentHue} />

        {/* Crystal canopy over a dark recessed cockpit. */}
        <mesh position={[0, 0.34, 0.69]} scale={[0.65, 0.42, 1.18]}>
          <sphereGeometry args={[0.79, 24, 14]} />
          <meshStandardMaterial
            color={hsl((accentHue + 8) % 360, 40, 10)}
            emissive={hsl(accentHue, 94, 31)}
            emissiveIntensity={0.18}
            metalness={0.9}
            roughness={0.06}
            transparent
            opacity={0.92}
          />
        </mesh>
        <mesh position={[0, 0.54, 0.78]} scale={[0.5, 0.08, 0.94]}>
          <sphereGeometry args={[0.8, 20, 10]} />
          <meshBasicMaterial
            color={hsl(accentHue, 100, 68)}
            transparent
            opacity={0.07}
            blending={AdditiveBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        <mesh position={[0, 0.49, -0.18]} rotation={[0.12, 0, 0]}>
          <boxGeometry args={[0.82, 0.07, 0.09]} />
          <meshBasicMaterial color={hsl(accentHue, 100, 72)} toneMapped={false} />
        </mesh>

        {/* Segmented luminous dorsal energy spine. */}
        {[-1.33, -1.02, -0.71, -0.4].map((z, index) => (
          <mesh key={z} position={[0, 0.64 - index * 0.035, z]} rotation={[0.12, 0, 0]}>
            <boxGeometry args={[0.17, 0.075, 0.22]} />
            <meshBasicMaterial
              color={hsl((accentHue + index * 5) % 360, 100, 68 + index * 2)}
              toneMapped={false}
            />
          </mesh>
        ))}

        {/* Ventral blade and layered nose armour. */}
        <mesh position={[0, -0.39, -0.82]} rotation={[0.2, 0, 0]} castShadow>
          <boxGeometry args={[0.16, 0.72, 1.5]} />
          <meshStandardMaterial
            color={hsl(primaryHue, 7, 27)}
            metalness={0.62}
            roughness={0.34}
            flatShading
          />
        </mesh>
        <mesh position={[0, -0.18, 2.2]} rotation={[Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.3, 1.12, 8, 2]} />
          <meshStandardMaterial
            color={hsl(primaryHue, 55, 44)}
            emissive={hsl(primaryHue, 64, 28)}
            emissiveIntensity={0.03}
            metalness={0.62}
            roughness={0.34}
            flatShading
          />
        </mesh>

        <EngineNacelle
          side={-1}
          primaryHue={primaryHue}
          accentHue={accentHue}
          flightRef={flightRef}
          intensityRef={turboIntensity}
        />
        <EngineNacelle
          side={1}
          primaryHue={primaryHue}
          accentHue={accentHue}
          flightRef={flightRef}
          intensityRef={turboIntensity}
        />
        <PulsingShipLights accentHue={accentHue} />
        <EngineParticles
          hue={accentHue}
          flightRef={flightRef}
          profile={turboProfile}
          intensityRef={turboIntensity}
        />
        <TurboSpeedLines
          hue={accentHue}
          profile={turboProfile}
          intensityRef={turboIntensity}
          enabled={effectsEnabled}
        />
      </group>
    </group>
  )
}
