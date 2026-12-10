import { useFrame } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  AdditiveBlending,
  Color,
  DodecahedronGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  RingGeometry,
  ShaderMaterial,
  Vector3,
} from 'three'
import type {
  ArtificialObjectVisual,
  AsteroidBeltVisual,
  InnerRockClusterVisual,
  MoonVisual,
  PlanetOrbitalVisual,
  PlanetaryRingVisual,
  RockVisual,
  ShootingStarEventVisual,
} from '../../domain/orbital-generation'
import type { PlanetDescriptor } from '../../domain/github-system'
import type { VisualQuality } from '../../domain/visual-generation'
import { colorFromHsl } from './visual-utils'

function orbitalPosition(
  visual: Pick<MoonVisual, 'ascendingNode' | 'inclination' | 'initialPhase' | 'orbitRadius' | 'orbitSpeed'>,
  elapsedSeconds: number,
  target: Vector3,
): Vector3 {
  const phase = visual.initialPhase + elapsedSeconds * visual.orbitSpeed
  const planarX = Math.cos(phase) * visual.orbitRadius
  const planarZ = Math.sin(phase) * visual.orbitRadius
  const tiltedY = -planarZ * Math.sin(visual.inclination)
  const tiltedZ = planarZ * Math.cos(visual.inclination)
  target.set(
    planarX * Math.cos(visual.ascendingNode) + tiltedZ * Math.sin(visual.ascendingNode),
    tiltedY,
    -planarX * Math.sin(visual.ascendingNode) + tiltedZ * Math.cos(visual.ascendingNode),
  )
  return target
}

function MoonInstances({
  moons,
  detail,
  quality,
}: {
  moons: MoonVisual[]
  detail: 0 | 1
  quality: VisualQuality
}) {
  const visuals = useMemo(() => moons.filter((moon) => moon.detail === detail), [detail, moons])
  const mesh = useRef<InstancedMesh>(null)
  const position = useRef(new Vector3())
  const helper = useRef(new Object3D())

  useLayoutEffect(() => {
    if (!mesh.current) return
    const instanceColor = new Color()
    visuals.forEach((moon, index) => {
      instanceColor.copy(colorFromHsl(moon.hue, moon.saturation / 100, moon.lightness / 100))
      mesh.current!.setColorAt(index, instanceColor)
    })
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true
  }, [visuals])

  useFrame(({ clock }) => {
    if (!mesh.current) return
    visuals.forEach((moon, index) => {
      orbitalPosition(moon, clock.elapsedTime, position.current)
      helper.current.position.copy(position.current)
      helper.current.rotation.set(
        moon.inclination,
        moon.initialPhase + clock.elapsedTime * moon.rotationSpeed,
        moon.ascendingNode,
      )
      helper.current.scale.setScalar(moon.radius)
      helper.current.updateMatrix()
      mesh.current!.setMatrixAt(index, helper.current.matrix)
    })
    mesh.current.instanceMatrix.needsUpdate = true
  })

  if (visuals.length === 0) return null
  return (
    // Instance matrices move beyond the unit geometry bounds on every frame.
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, visuals.length]}
      castShadow
      receiveShadow
      frustumCulled={false}
    >
      <icosahedronGeometry args={[1, quality === 'normal' ? (detail === 0 ? 3 : 5) : detail + 1]} />
      <meshStandardMaterial
        color="white"
        roughness={0.95}
        metalness={0}
        vertexColors
      />
    </instancedMesh>
  )
}

const MAX_RING_BANDS = 8

const ringVertexShader = /* glsl */ `
  varying vec3 vLocal;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;
  varying vec3 vPlanetCenter;
  void main() {
    vLocal = position;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
    vPlanetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const ringFragmentShader = /* glsl */ `
  uniform float uBandRadius[${MAX_RING_BANDS}];
  uniform float uBandWidth[${MAX_RING_BANDS}];
  uniform float uBandOpacity[${MAX_RING_BANDS}];
  uniform vec3 uBandColor[${MAX_RING_BANDS}];
  uniform int uBandCount;
  uniform float uPlanetRadius;
  uniform float uSeed;
  varying vec3 vLocal;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;
  varying vec3 vPlanetCenter;

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }

  float noise1(float x) {
    float i = floor(x);
    float f = fract(x);
    return mix(hash11(i + uSeed), hash11(i + 1.0 + uSeed), f * f * (3.0 - 2.0 * f));
  }

  void main() {
    float radius = length(vLocal.xy);
    float density = 0.0;
    vec3 color = vec3(0.0);
    for (int i = 0; i < ${MAX_RING_BANDS}; i++) {
      if (i >= uBandCount) break;
      float d = abs(radius - uBandRadius[i]) / max(uBandWidth[i] * 0.5, 0.0001);
      float band = (1.0 - smoothstep(0.55, 1.0, d)) * uBandOpacity[i];
      density += band;
      color += uBandColor[i] * band;
    }
    color /= max(density, 0.0001);
    // Fine ringlets and gaps, independent of the camera distance.
    float aa = fwidth(radius) * 40.0;
    float ringlets = mix(noise1(radius * 40.0), 0.5, clamp(aa, 0.0, 1.0));
    float fine = mix(noise1(radius * 160.0 + 7.0), 0.5, clamp(aa * 4.0, 0.0, 1.0));
    density *= 0.55 + ringlets * 0.7;
    density *= 0.75 + fine * 0.5;
    density = clamp(density * 1.25, 0.0, 0.95);
    if (density < 0.003) discard;

    vec3 lightDirection = normalize(-vWorldPosition);
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    // Planet shadow: does the ray towards the star hit the planet sphere?
    vec3 toCenter = vPlanetCenter - vWorldPosition;
    float along = dot(toCenter, lightDirection);
    float closest = length(toCenter - lightDirection * along);
    float shadow = along > 0.0 ? smoothstep(uPlanetRadius * 0.92, uPlanetRadius * 1.04, closest) : 1.0;
    // Rings glow when back-lit (forward scattering) and stay lit edge-on.
    float forward = pow(max(dot(-viewDirection, lightDirection), 0.0), 6.0);
    float facing = abs(dot(normalize(vWorldNormal), lightDirection));
    float light = (0.25 + facing * 0.85 + forward * 1.6) * shadow;
    vec3 sunlight = vec3(1.0, 0.95, 0.88) * 1.5;
    vec3 shaded = color * sunlight * light + color * 0.02;
    gl_FragColor = vec4(shaded, density);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function PlanetaryRings({
  ring,
  planetRadius,
}: {
  ring: PlanetaryRingVisual | null
  planetRadius: number
}) {
  const material = useMemo(() => {
    if (!ring) return null
    const bands = ring.bands.slice(0, MAX_RING_BANDS)
    const pad = <T,>(values: T[], fill: T) =>
      [...values, ...Array.from({ length: MAX_RING_BANDS - values.length }, () => fill)]
    return new ShaderMaterial({
      vertexShader: ringVertexShader,
      fragmentShader: ringFragmentShader,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: {
        uBandRadius: { value: pad(bands.map((band) => band.radius), 0) },
        uBandWidth: { value: pad(bands.map((band) => band.width * 1.6), 1) },
        uBandOpacity: { value: pad(bands.map((band) => band.opacity), 0) },
        uBandColor: {
          value: pad(bands.map((band) => colorFromHsl(band.hue, 0.38, 0.66)), new Color()),
        },
        uBandCount: { value: bands.length },
        uPlanetRadius: { value: planetRadius },
        uSeed: { value: (ring.innerRadius * 1000) % 97 },
      },
    })
  }, [planetRadius, ring])
  const geometry = useMemo(
    () => ring ? new RingGeometry(ring.innerRadius * 0.92, ring.outerRadius * 1.08, 160, 1) : null,
    [ring],
  )
  useEffect(() => () => {
    material?.dispose()
    geometry?.dispose()
  }, [geometry, material])
  if (!ring || !material || !geometry) return null
  return (
    <group rotation={[ring.inclination, ring.ascendingNode, 0]}>
      <mesh rotation={[Math.PI / 2, 0, 0]} geometry={geometry} material={material} renderOrder={2} />
    </group>
  )
}

function ArtificialPartInstances({
  objects,
  part,
}: {
  objects: ArtificialObjectVisual[]
  part: 'body' | 'panel' | 'probe' | 'signal'
}) {
  const visuals = useMemo(
    () => part === 'body' || part === 'signal'
      ? objects
      : objects.filter((object) => object.kind === (part === 'panel' ? 'satellite' : 'probe')),
    [objects, part],
  )
  const mesh = useRef<InstancedMesh>(null)
  const position = useRef(new Vector3())
  const helper = useRef(new Object3D())

  useLayoutEffect(() => {
    if (!mesh.current) return
    const instanceColor = new Color()
    visuals.forEach((object, index) => {
      const hue = part === 'signal' ? object.signalHue : object.hue
      instanceColor.copy(colorFromHsl(hue, part === 'signal' ? 0.95 : 0.7, part === 'signal' ? 0.68 : 0.56))
      mesh.current!.setColorAt(index, instanceColor)
    })
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true
  }, [part, visuals])

  useFrame(({ clock }) => {
    if (!mesh.current) return
    visuals.forEach((object, index) => {
      orbitalPosition(object, clock.elapsedTime, position.current)
      helper.current.position.copy(position.current)
      helper.current.rotation.set(
        object.inclination,
        object.initialPhase + clock.elapsedTime * object.rotationSpeed,
        object.ascendingNode,
      )
      const scale = object.scale
      if (part === 'body') helper.current.scale.set(scale * 0.75, scale * 0.45, scale * 0.5)
      if (part === 'panel') helper.current.scale.set(scale * 2.6, scale * 0.09, scale * 0.72)
      if (part === 'probe') helper.current.scale.set(scale * 0.65, scale * 1.25, scale * 0.65)
      if (part === 'signal') {
        helper.current.position.y += scale * 0.9
        helper.current.scale.setScalar(scale * 0.2)
      }
      helper.current.updateMatrix()
      mesh.current!.setMatrixAt(index, helper.current.matrix)
    })
    mesh.current.instanceMatrix.needsUpdate = true
  })

  if (visuals.length === 0) return null
  return (
    // Orbiting instances leave the source geometry bounds after the first frame.
    <instancedMesh
      ref={mesh}
      args={[undefined, undefined, visuals.length]}
      frustumCulled={false}
    >
      {part === 'body' ? <boxGeometry args={[1, 1, 1]} /> : null}
      {part === 'panel' ? <boxGeometry args={[1, 1, 1]} /> : null}
      {part === 'probe' ? <coneGeometry args={[1, 1, 5]} /> : null}
      {part === 'signal' ? <octahedronGeometry args={[1, 0]} /> : null}
      <meshStandardMaterial
        color="white"
        vertexColors
        flatShading
        roughness={part === 'panel' ? 0.32 : 0.62}
        metalness={part === 'signal' ? 0 : 0.48}
        emissive={part === 'signal' ? '#63fff0' : '#101828'}
        emissiveIntensity={part === 'signal' ? 1.6 : 0.12}
      />
    </instancedMesh>
  )
}

export function PlanetaryCompanions({
  planet,
  visual,
  quality,
}: {
  planet: PlanetDescriptor
  visual: PlanetOrbitalVisual
  quality: VisualQuality
}) {
  return (
    <group name={`orbital-details-${planet.repository.id}`}>
      <PlanetaryRings ring={visual.ring} planetRadius={planet.radius} />
      <MoonInstances moons={visual.moons} detail={0} quality={quality} />
      <MoonInstances moons={visual.moons} detail={1} quality={quality} />
      {quality === 'normal' && visual.moons.length === 1 ? (
        <mesh
          rotation={[Math.PI / 2 + visual.moons[0].inclination, visual.moons[0].ascendingNode, 0]}
          renderOrder={-2}
        >
          <torusGeometry args={[visual.moons[0].orbitRadius, 0.006, 3, 64]} />
          <meshBasicMaterial color="#b8c1dc" transparent opacity={0.07} depthWrite={false} />
        </mesh>
      ) : null}
      <ArtificialPartInstances objects={visual.artificialObjects} part="body" />
      <ArtificialPartInstances objects={visual.artificialObjects} part="panel" />
      <ArtificialPartInstances objects={visual.artificialObjects} part="probe" />
      <ArtificialPartInstances objects={visual.artificialObjects} part="signal" />
    </group>
  )
}

// Lumpy asteroid mesh: an icosphere displaced by layered value noise, shared
// by every rock instance (one draw call for the whole belt).
let rockGeometry: IcosahedronGeometry | null = null
let liteGeometry: DodecahedronGeometry | null = null
function liteRockGeometry(): DodecahedronGeometry {
  liteGeometry ??= new DodecahedronGeometry(1, 0)
  return liteGeometry
}
function asteroidGeometry(): IcosahedronGeometry {
  if (rockGeometry) return rockGeometry
  const geometry = new IcosahedronGeometry(1, 2)
  const position = geometry.getAttribute('position')
  const vertex = new Vector3()
  const lattice = (x: number, y: number, z: number) => {
    const value = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
    return value - Math.floor(value)
  }
  const smooth = (x: number, y: number, z: number) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    const iz = Math.floor(z)
    const fx = x - ix
    const fy = y - iy
    const fz = z - iz
    const ux = fx * fx * (3 - 2 * fx)
    const uy = fy * fy * (3 - 2 * fy)
    const uz = fz * fz * (3 - 2 * fz)
    const mix = (a: number, b: number, t: number) => a + (b - a) * t
    return mix(
      mix(mix(lattice(ix, iy, iz), lattice(ix + 1, iy, iz), ux),
        mix(lattice(ix, iy + 1, iz), lattice(ix + 1, iy + 1, iz), ux), uy),
      mix(mix(lattice(ix, iy, iz + 1), lattice(ix + 1, iy, iz + 1), ux),
        mix(lattice(ix, iy + 1, iz + 1), lattice(ix + 1, iy + 1, iz + 1), ux), uy),
      uz,
    )
  }
  for (let index = 0; index < position.count; index += 1) {
    vertex.fromBufferAttribute(position, index).normalize()
    const n = smooth(vertex.x * 1.6 + 3, vertex.y * 1.6 + 7, vertex.z * 1.6 + 1) * 0.55
      + smooth(vertex.x * 4 + 11, vertex.y * 4 + 5, vertex.z * 4 + 9) * 0.3
      + smooth(vertex.x * 9 + 2, vertex.y * 9 + 13, vertex.z * 9 + 4) * 0.15
    vertex.multiplyScalar(0.72 + n * 0.5)
    position.setXYZ(index, vertex.x, vertex.y, vertex.z)
  }
  geometry.computeVertexNormals()
  rockGeometry = geometry
  return geometry
}

function RockInstances({ rocks, detailed }: { rocks: RockVisual[]; detailed: boolean }) {
  const mesh = useRef<InstancedMesh>(null)

  useLayoutEffect(() => {
    if (!mesh.current) return
    const helper = new Object3D()
    const instanceColor = new Color()
    rocks.forEach((rock, index) => {
      helper.position.set(...rock.position)
      helper.rotation.set(...rock.rotation)
      helper.scale.set(...rock.scale)
      helper.updateMatrix()
      mesh.current!.setMatrixAt(index, helper.matrix)
      instanceColor.copy(colorFromHsl(rock.hue, 0.24, 0.32 + (index % 5) * 0.025))
      mesh.current!.setColorAt(index, instanceColor)
    })
    mesh.current.instanceMatrix.needsUpdate = true
    if (mesh.current.instanceColor) mesh.current.instanceColor.needsUpdate = true
  }, [rocks])

  return (
    <instancedMesh ref={mesh} args={[detailed ? asteroidGeometry() : liteRockGeometry(), undefined, rocks.length]} receiveShadow>
      <meshStandardMaterial color="white" vertexColors flatShading roughness={0.9} metalness={0.08} />
    </instancedMesh>
  )
}

function InnerRockCluster({
  cluster,
  detailed,
}: {
  cluster: InnerRockClusterVisual
  detailed: boolean
}) {
  const group = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (group.current) group.current.rotation.y = clock.elapsedTime * cluster.driftSpeed
  })
  return (
    <group ref={group} position={cluster.center}>
      <RockInstances rocks={cluster.rocks} detailed={detailed} />
    </group>
  )
}

function AsteroidBelt({ belt, detailed }: { belt: AsteroidBeltVisual; detailed: boolean }) {
  const group = useRef<Group>(null)
  useFrame(({ clock }) => {
    if (group.current) group.current.rotation.y = clock.elapsedTime * belt.rotationSpeed
  })
  return (
    <group ref={group}>
      <RockInstances rocks={belt.rocks} detailed={detailed} />
    </group>
  )
}

const beltDustVertexShader = /* glsl */ `
  varying vec3 vLocal;
  varying vec3 vWorldPosition;
  void main() {
    vLocal = position;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const beltDustFragmentShader = /* glsl */ `
  uniform float uInner;
  uniform float uOuter;
  uniform float uTime;
  varying vec3 vLocal;
  varying vec3 vWorldPosition;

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

  void main() {
    float radius = length(vLocal.xy);
    float angle = atan(vLocal.y, vLocal.x);
    float width = uOuter - uInner;
    float across = (radius - uInner) / width;
    float profile = smoothstep(-0.25, 0.35, across) * (1.0 - smoothstep(0.65, 1.25, across));
    // Noise sampled on a circle so it wraps seamlessly around the belt.
    vec2 circle = vec2(cos(angle), sin(angle)) * 9.0;
    float clumps = noise(circle + across * 2.0 + uTime * 0.01) * 0.6 + noise(circle * 3.1 - across * 5.0) * 0.4;
    float density = profile * (0.25 + clumps * 0.75) * 0.11;
    // Dust brightens when it scatters light back towards the camera.
    vec3 lightDirection = normalize(-vWorldPosition);
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    float forward = pow(max(dot(-viewDirection, lightDirection), 0.0), 4.0);
    vec3 color = vec3(0.75, 0.62, 0.5) * density * (0.6 + forward * 2.5);
    // Fade when the camera is inside the dust to avoid a flat veil.
    float cameraDistance = length(cameraPosition - vWorldPosition);
    color *= smoothstep(1.5, 8.0, cameraDistance);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

function BeltDust({ belt }: { belt: AsteroidBeltVisual }) {
  const inner = belt.innerRadius - 2.5
  const outer = belt.outerRadius + 2.5
  const material = useMemo(() => new ShaderMaterial({
    vertexShader: beltDustVertexShader,
    fragmentShader: beltDustFragmentShader,
    uniforms: {
      uInner: { value: belt.innerRadius },
      uOuter: { value: belt.outerRadius },
      uTime: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
  }), [belt.innerRadius, belt.outerRadius])
  const geometry = useMemo(() => new RingGeometry(inner, outer, 256, 4), [inner, outer])
  useEffect(() => () => {
    material.dispose()
    geometry.dispose()
  }, [geometry, material])
  return (
    <group>
      {/* Two slightly tilted sheets read as a shallow volume rather than a plane. */}
      <mesh rotation={[Math.PI / 2, 0, 0]} geometry={geometry} material={material} renderOrder={-3} />
      <mesh
        rotation={[Math.PI / 2 + 0.012, 0, 0.4]}
        position={[0, 0.35, 0]}
        geometry={geometry}
        material={material}
        renderOrder={-3}
      />
    </group>
  )
}

export function OrbitalRockEnvironment({
  clusters,
  belt,
  cinematic,
}: {
  cinematic: boolean
  clusters: InnerRockClusterVisual[]
  belt: AsteroidBeltVisual
}) {
  return (
    <group>
      {clusters.map((cluster, index) => (
        <InnerRockCluster key={`${cluster.center.join(':')}:${index}`} cluster={cluster} detailed={cinematic} />
      ))}
      <AsteroidBelt belt={belt} detailed={cinematic} />
      {cinematic ? <BeltDust belt={belt} /> : null}
    </group>
  )
}

export function ShootingStars({
  events,
  cycleSeconds,
}: {
  events: ShootingStarEventVisual[]
  cycleSeconds: number
}) {
  const group = useRef<Group>(null)
  const pointMaterial = useRef<MeshBasicMaterial>(null)
  const trailMaterial = useRef<MeshBasicMaterial>(null)
  const start = useRef(new Vector3())
  const end = useRef(new Vector3())
  const direction = useRef(new Vector3())
  const up = useMemo(() => new Vector3(0, 1, 0), [])
  const quaternion = useRef(new Quaternion())
  const activeEvent = useRef(-1)

  useFrame(({ clock }) => {
    if (!group.current || events.length === 0) return
    const cycleTime = clock.elapsedTime % cycleSeconds
    const index = events.findIndex(
      (event) => cycleTime >= event.startsAt && cycleTime <= event.startsAt + event.duration,
    )
    group.current.visible = index >= 0
    if (index < 0) return
    const event = events[index]
    const progress = (cycleTime - event.startsAt) / event.duration
    start.current.set(...event.start)
    end.current.set(...event.end)
    direction.current.subVectors(end.current, start.current).normalize()
    group.current.position.lerpVectors(start.current, end.current, progress)
    quaternion.current.setFromUnitVectors(up, direction.current)
    group.current.quaternion.copy(quaternion.current)
    const fade = Math.sin(progress * Math.PI) * event.opacity
    if (pointMaterial.current) pointMaterial.current.opacity = fade
    if (trailMaterial.current) trailMaterial.current.opacity = fade * 0.62
    if (activeEvent.current !== index) {
      pointMaterial.current?.color.copy(colorFromHsl(event.hue, 0.9, 0.76))
      trailMaterial.current?.color.copy(colorFromHsl(event.hue, 0.82, 0.62))
      activeEvent.current = index
    }
  })

  if (events.length === 0) return null
  return (
    <group ref={group} visible={false} renderOrder={-10}>
      <mesh>
        <octahedronGeometry args={[0.2, 0]} />
        <meshBasicMaterial ref={pointMaterial} transparent depthWrite={false} blending={AdditiveBlending} />
      </mesh>
      <mesh position={[0, -2.6, 0]}>
        <coneGeometry args={[0.12, 5.2, 4]} />
        <meshBasicMaterial ref={trailMaterial} transparent depthWrite={false} blending={AdditiveBlending} />
      </mesh>
    </group>
  )
}
