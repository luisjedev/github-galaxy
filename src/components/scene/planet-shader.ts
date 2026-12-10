import { Color, ShaderMaterial, Vector3 } from 'three'
import type { PlanetDescriptor } from '../../domain/github-system'
import type { PlanetaryRingVisual } from '../../domain/orbital-generation'
import type { PlanetVisual, VisualQuality } from '../../domain/visual-generation'
import { colorFromHsl } from './visual-utils'

// Biome ids shared with the GLSL below.
const BIOME_ID: Record<PlanetDescriptor['appearance']['biome'], number> = {
  oceanic: 0,
  verdant: 1,
  desert: 2,
  volcanic: 3,
  crystalline: 4,
  aurora: 5,
  rocky: 6,
  dead: 7,
}

const planetVertexShader = /* glsl */ `
  varying vec3 vObjectDirection;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
  varying vec3 vPlanetCenter;

  void main() {
    vObjectDirection = normalize(position);
    vPlanetCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`

const planetFragmentShader = /* glsl */ `
  uniform int uBiome;
  uniform int uOctaves;
  uniform vec3 uSeedOffset;
  uniform vec3 uBaseColor;
  uniform vec3 uAccentColor;
  uniform vec3 uDeepColor;
  uniform vec3 uEmissiveColor;
  uniform vec3 uAtmosphereColor;
  uniform vec3 uLightColor;
  uniform float uEmissiveStrength;
  uniform float uCloudOpacity;
  uniform float uCloudRotation;
  uniform float uTime;
  uniform float uDesaturate;
  uniform float uBumpScale;
  uniform vec3 uRingNormal;
  uniform float uRingInner;
  uniform float uRingOuter;
  uniform float uRingOpacity;
  varying vec3 vPlanetCenter;

  varying vec3 vObjectDirection;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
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

  // Band-limited fbm: octaves finer than a pixel fade to their mean value so
  // distant planets do not shimmer while the camera moves.
  float fbm(vec3 p) {
    float value = 0.0;
    float amplitude = 0.5;
    float footprint = length(fwidth(p));
    for (int i = 0; i < 7; i++) {
      if (i >= uOctaves) break;
      float keep = 1.0 - smoothstep(0.3, 0.7, footprint);
      value += mix(0.5, noise(p), keep) * amplitude;
      p = p * 2.03 + vec3(1.7, 9.2, 5.3);
      footprint *= 2.03;
      amplitude *= 0.5;
    }
    return value;
  }

  float ridged(vec3 p) {
    float value = 0.0;
    float amplitude = 0.55;
    float footprint = length(fwidth(p));
    for (int i = 0; i < 6; i++) {
      if (i >= uOctaves) break;
      float n = 1.0 - abs(noise(p) * 2.0 - 1.0);
      float keep = 1.0 - smoothstep(0.3, 0.7, footprint);
      value += mix(0.33, n * n, keep) * amplitude;
      p = p * 2.11 + vec3(3.1, 1.3, 7.7);
      footprint *= 2.11;
      amplitude *= 0.5;
    }
    return value;
  }

  // Cellular distance (F1, F2) for crystal facets and craters.
  vec2 cells(vec3 p) {
    vec3 cell = floor(p);
    vec3 local = fract(p);
    float f1 = 8.0;
    float f2 = 8.0;
    for (int x = -1; x <= 1; x++)
    for (int y = -1; y <= 1; y++)
    for (int z = -1; z <= 1; z++) {
      vec3 offset = vec3(float(x), float(y), float(z));
      vec3 h = vec3(
        hash13(cell + offset),
        hash13(cell + offset + 17.0),
        hash13(cell + offset + 41.0)
      );
      float d = length(offset + h - local);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
    }
    return vec2(f1, f2);
  }

  vec3 desaturate(vec3 color, float amount) {
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    return mix(color, vec3(luma), amount);
  }

  void main() {
    vec3 p = normalize(vObjectDirection);
    vec3 sp = p + uSeedOffset;
    vec3 normal = normalize(vWorldNormal);
    vec3 lightDirection = normalize(-vWorldPosition);
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    // How much of the unit sphere one pixel covers: drives detail fading.
    float pixelFootprint = length(fwidth(p));
    float closeDetail = 1.0 - smoothstep(0.01, 0.05, pixelFootprint);

    vec3 albedo;
    float height = 0.0;
    float specular = 0.0;
    float roughness = 0.8;
    vec3 emission = vec3(0.0);
    float cloudAmount = 0.0;

    vec3 warp = vec3(fbm(sp * 1.6), fbm(sp * 1.6 + 7.3), fbm(sp * 1.6 + 13.1));

    if (uBiome == 0 || uBiome == 1) {
      // Ocean worlds with continents (verdant: more land, lush greens).
      float continents = fbm(sp * 2.1 + warp * 1.4);
      float seaLevel = uBiome == 0 ? 0.56 : 0.44;
      float land = smoothstep(seaLevel - 0.01, seaLevel + 0.012, continents);
      float depth = smoothstep(seaLevel, seaLevel - 0.22, continents);
      vec3 ocean = mix(uBaseColor * 0.55, uDeepColor * 0.25, depth);
      float shore = smoothstep(seaLevel + 0.05, seaLevel, continents) * land;
      float mountain = ridged(sp * 5.0 + warp);
      vec3 ground = mix(uAccentColor, uAccentColor * vec3(0.7, 0.62, 0.5), smoothstep(0.3, 0.7, mountain));
      ground = mix(ground, vec3(0.86, 0.8, 0.62), shore * 0.6);
      float lat = abs(p.y);
      float ice = smoothstep(0.78, 0.86, lat + (fbm(sp * 6.0) - 0.5) * 0.18);
      albedo = mix(ocean, ground, land);
      albedo = mix(albedo, vec3(0.92, 0.95, 1.0), ice);
      height = land * (0.4 + mountain * 0.6) + ice * 0.1;
      specular = (1.0 - land) * (1.0 - ice);
      roughness = mix(0.25, 0.9, land);
      cloudAmount = 1.0;
    } else if (uBiome == 2) {
      // Desert: wind-carved dunes, canyons and mesas.
      float regions = fbm(sp * 2.4 + warp);
      float dunes = sin(dot(sp, vec3(19.0, 7.0, 11.0)) + warp.x * 18.0) * 0.5 + 0.5;
      float canyon = (1.0 - smoothstep(0.0, 0.09, abs(fbm(sp * 3.2 + warp * 2.0) - 0.5))) * smoothstep(0.3, 0.6, regions);
      albedo = mix(uBaseColor, uAccentColor, smoothstep(0.35, 0.7, regions));
      albedo *= 0.85 + dunes * 0.2;
      albedo = mix(albedo, uDeepColor * 0.6, canyon * 0.55);
      albedo *= 0.8;
      height = regions * 0.5 + dunes * 0.15 - canyon * 0.5;
      roughness = 0.92;
      cloudAmount = 0.35;
    } else if (uBiome == 3) {
      // Volcanic: basalt crust split by glowing lava rivers.
      float crust = fbm(sp * 3.0 + warp * 1.2);
      float cracks = ridged(sp * 4.0 + warp * 2.2);
      float lava = smoothstep(0.8, 0.95, cracks) * smoothstep(0.42, 0.62, crust);
      float pulse = 0.85 + 0.15 * sin(uTime * 1.3 + crust * 20.0);
      albedo = mix(vec3(0.035, 0.03, 0.03), desaturate(uDeepColor, 0.6) * 0.3, smoothstep(0.3, 0.75, crust));
      albedo = mix(albedo, vec3(0.02), lava);
      emission = mix(uEmissiveColor, vec3(1.0, 0.85, 0.5), lava * lava) * lava * (1.2 + uEmissiveStrength * 2.5) * pulse;
      height = crust * 0.6 + (1.0 - lava) * 0.4;
      roughness = 0.75;
      cloudAmount = 0.5;
    } else if (uBiome == 4) {
      // Crystalline: faceted mineral plates with luminous seams.
      vec2 c = cells(sp * 6.0 + warp * 0.8);
      float facet = hash13(floor((sp * 6.0 + warp * 0.8) * 1.0));
      float seam = (1.0 - smoothstep(0.0, max(0.06, fwidth(c.y - c.x) * 1.5), c.y - c.x)) * mix(0.35, 1.0, closeDetail);
      albedo = mix(uBaseColor, uAccentColor, facet * 0.7 + fbm(sp * 4.0) * 0.3);
      emission = uEmissiveColor * seam * (0.8 + uEmissiveStrength * 3.0);
      height = c.x * 0.6 + facet * 0.4;
      specular = 0.7;
      roughness = 0.2;
    } else if (uBiome == 5) {
      // Gas giant / aurora world: turbulent latitudinal bands and storms.
      float latitude = p.y + (fbm(sp * 3.0 + warp * 2.0) - 0.5) * 0.35;
      float bands = sin(latitude * 18.0 + fbm(sp * 1.5) * 4.0) * 0.5 + 0.5;
      float fineBands = sin(latitude * 55.0 + warp.y * 6.0) * 0.5 + 0.5;
      albedo = mix(uBaseColor, uAccentColor, bands);
      albedo = mix(albedo, albedo * 1.25, fineBands * 0.25);
      vec3 stormCenter = normalize(vec3(0.6, -0.25, 0.75));
      float storm = smoothstep(0.24, 0.0, distance(p, stormCenter) + (fbm(sp * 8.0) - 0.5) * 0.1);
      albedo = mix(albedo, uDeepColor * 1.2, storm * 0.7);
      height = bands * 0.3;
      roughness = 0.6;
    } else {
      // Rocky or dead: cratered regolith.
      vec2 crater = cells(sp * 5.0);
      float rim = smoothstep(0.25, 0.38, crater.x) * (1.0 - smoothstep(0.38, 0.5, crater.x));
      float bowl = 1.0 - smoothstep(0.0, 0.32, crater.x);
      float terrain = fbm(sp * 4.0 + warp);
      albedo = mix(uDeepColor * 0.6, uBaseColor, terrain);
      albedo *= 0.85 + rim * 0.35 - bowl * 0.25;
      height = terrain * 0.5 + rim * 0.4 - bowl * 0.4;
      roughness = 0.95;
    }

    // Screen-space bump mapping from the procedural height field.
    vec3 dpdx = dFdx(vWorldPosition);
    vec3 dpdy = dFdy(vWorldPosition);
    float bump = uBiome == 5 ? 0.0 : uBumpScale * closeDetail;
    float dhdx = dFdx(height) * bump;
    float dhdy = dFdy(height) * bump;
    vec3 r1 = cross(dpdy, normal);
    vec3 r2 = cross(normal, dpdx);
    float det = dot(dpdx, r1);
    vec3 gradient = sign(det) * (dhdx * r1 + dhdy * r2);
    vec3 bumpedRaw = abs(det) * normal - gradient;
    // Guard degenerate derivatives (NaNs would spread through the bloom).
    vec3 bumped = dot(bumpedRaw, bumpedRaw) > 1e-20 ? normalize(bumpedRaw) : normal;
    vec3 shadingNormal = bumped;

    float rawLight = dot(normal, lightDirection);
    float diffuse = max(dot(shadingNormal, lightDirection), 0.0);
    // Soft terminator with a warm scattering band.
    float terminator = smoothstep(-0.12, 0.25, rawLight);
    vec3 halfVector = normalize(lightDirection + viewDirection);
    float shininess = mix(220.0, 12.0, roughness);
    // Wider, dimmer glints when the planet is small on screen (no sparkling).
    shininess = mix(min(shininess, 24.0), shininess, closeDetail);
    float spec = pow(max(dot(shadingNormal, halfVector), 0.0), shininess) * specular * terminator * mix(0.45, 1.0, closeDetail);

    // Clouds rotate independently and cast soft shadows.
    vec3 cloudPosition = p;
    float ca = uCloudRotation;
    cloudPosition.xz = mat2(cos(ca), -sin(ca), sin(ca), cos(ca)) * cloudPosition.xz;
    float clouds = 0.0;
    if (uCloudOpacity > 0.0 && cloudAmount > 0.0) {
      vec3 cloudWarp = vec3(fbm(cloudPosition * 2.0 + uSeedOffset.zxy), 0.0, 0.0);
      clouds = smoothstep(0.5, 0.78, fbm(cloudPosition * vec3(3.0, 6.0, 3.0) + cloudWarp.x * 2.5 + uSeedOffset.yzx));
      clouds *= uCloudOpacity * cloudAmount;
    }

    // Ring shadow: intersect the ray towards the star with the ring plane.
    float ringShadow = 0.0;
    if (uRingOpacity > 0.0) {
      float denominator = dot(lightDirection, uRingNormal);
      if (abs(denominator) > 0.0001) {
        float t = dot(vPlanetCenter - vWorldPosition, uRingNormal) / denominator;
        if (t > 0.0) {
          float ringRadius = length(vWorldPosition + lightDirection * t - vPlanetCenter);
          float band = smoothstep(uRingInner, uRingInner * 1.04, ringRadius) * (1.0 - smoothstep(uRingOuter * 0.97, uRingOuter, ringRadius));
          float ringlets = 0.7 + 0.3 * sin(ringRadius * 60.0);
          ringShadow = band * ringlets * uRingOpacity;
        }
      }
    }
    diffuse *= 1.0 - ringShadow;
    terminator *= 1.0 - ringShadow * 0.8;

    vec3 color = albedo * uLightColor * (diffuse * 0.95 + 0.05 * terminator) * (1.0 - clouds * 0.4);
    color += spec * uLightColor * mix(vec3(1.0), uAtmosphereColor, 0.3) * 1.6;
    color = mix(color, vec3(0.95) * uLightColor * (diffuse * 0.9 + 0.04), clouds);

    // Ambient starlight so the night side is dark but readable.
    color += albedo * 0.012;

    // Atmospheric in-scattering near the limb on the day side.
    float fresnel = pow(1.0 - max(dot(normal, viewDirection), 0.0), 3.0);
    float scatterLight = smoothstep(-0.25, 0.5, rawLight);
    color += uAtmosphereColor * fresnel * scatterLight * 0.9;
    // Warm sunset tint along the terminator.
    color += uAtmosphereColor * vec3(1.2, 0.6, 0.35) * exp(-abs(rawLight) * 12.0) * 0.08;

    // Emission (lava, crystal seams) reads strongest on the night side.
    float nightBoost = 1.0 + (1.0 - terminator) * 0.8;
    color += emission * nightBoost * (1.0 - clouds * 0.7);
    // City-like lights on inhabited worlds when active.
    if (uBiome <= 1 && uEmissiveStrength > 0.05) {
      float lights = mix(0.08, smoothstep(0.82, 0.95, noise(sp * 120.0)), closeDetail) * smoothstep(0.4, 0.8, fbm(sp * 9.0));
      color += uEmissiveColor * lights * (1.0 - terminator) * uEmissiveStrength * 6.0 * (1.0 - clouds);
    }

    color = desaturate(color, uDesaturate);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

export function createPlanetSurfaceMaterial(
  planet: PlanetDescriptor,
  visual: PlanetVisual,
  quality: VisualQuality,
  lightColor: Color,
  ring: PlanetaryRingVisual | null,
): ShaderMaterial {
  const { appearance } = planet
  const seed = appearance.surfaceSeed
  const saturation = Math.min(1, appearance.saturation / 100)
  const lightness = Math.min(0.75, appearance.lightness / 100)
  const atmosphereHue = visual.atmosphere?.hue ?? appearance.accentHue
  return new ShaderMaterial({
    vertexShader: planetVertexShader,
    fragmentShader: planetFragmentShader,
    uniforms: {
      uBiome: { value: BIOME_ID[appearance.biome] },
      uOctaves: { value: quality === 'normal' ? 6 : 4 },
      uSeedOffset: {
        value: new Vector3((seed % 997) * 0.37, (seed % 631) * 0.53, (seed % 419) * 0.71),
      },
      uBaseColor: { value: colorFromHsl(appearance.baseHue, saturation, lightness) },
      uAccentColor: {
        value: colorFromHsl(appearance.accentHue, saturation * 0.9, Math.min(0.7, lightness + 0.06)),
      },
      uDeepColor: { value: colorFromHsl(appearance.baseHue + 12, saturation, lightness * 0.45) },
      uEmissiveColor: { value: colorFromHsl(visual.emissive.hue, 1, 0.55) },
      uAtmosphereColor: {
        value: visual.atmosphere
          ? colorFromHsl(atmosphereHue, 0.85, 0.6).multiplyScalar(0.35 + visual.atmosphere.opacity)
          : new Color(0, 0, 0),
      },
      uLightColor: { value: lightColor },
      uEmissiveStrength: { value: visual.emissiveStrength },
      uCloudOpacity: { value: visual.dynamicLayer?.kind === 'clouds' ? 0.85 : 0 },
      uCloudRotation: { value: 0 },
      uTime: { value: 0 },
      uDesaturate: { value: appearance.state === 'archived' ? 0.65 : 0 },
      uBumpScale: { value: planet.radius * 0.05 },
      uRingNormal: { value: new Vector3(0, 1, 0) },
      uRingInner: { value: ring ? ring.innerRadius : 0 },
      uRingOuter: { value: ring ? ring.outerRadius : 0 },
      uRingOpacity: { value: ring ? 0.55 : 0 },
    },
  })
}
