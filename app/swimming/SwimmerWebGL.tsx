'use client'

import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import {
  MUSCLE_GROUPS_V5,
  POOL_LENGTH_M,
  STD_SEG_FALLBACK,
  evaluateFiberRecruitment,
  evaluateLiveCardiacState,
  type MuscleGroupIdV5,
  type SpotlightTargetIdV5,
  type Swm5Sample,
  muscleThermalRgba,
} from './sessionV5'

export interface SwimmerWebGLProps {
  /** Latest sampled SWM5 frame (used when paused/seeking and as fallback). */
  sample: Swm5Sample | null
  /** Optional zero-overhead live getter read inside WebGL rAF loop during playback. */
  getLiveSample?: () => Swm5Sample | null
  /** Whether continuous video is currently playing. */
  isPlaying: boolean
  /** Live Oura Ring 5 optical heart rate (bpm) driving 3D cardiac myocardium pulse & intensity. */
  currentBpm?: number | null
  /** Currently spotlighted skeletal muscle group or 'heart' (synced bidirectionally with MuscleStrip). */
  highlightedMuscle: SpotlightTargetIdV5 | null
  /** Callback when user hovers or clicks a 3D muscle or cardiac mesh. */
  onHighlightMuscle: (id: SpotlightTargetIdV5 | null, locked?: boolean) => void
}

const DEFAULT_ORBIT = {
  azimuth: 0.34,     // slight 3/4 oblique angle from near lane side (+Z_scene)
  elevation: 0.34,   // ~19.5 deg above waterline (matches pool deck perspective, free 360 orbit)
  distance: 2.82,
}

interface MuscleShaderUniforms {
  uTendonProx: { value: number }
  uTendonDist: { value: number }
  uTendonColor: { value: THREE.Color }
  uPennation: { value: number }
  uStriationFreq: { value: number }
  uIntersections: { value: number }
  uActivation: { value: number }
}

interface MuscleMeshEntry {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>
  uniforms: MuscleShaderUniforms
  groupId: MuscleGroupIdV5
  side: 'L' | 'R'
  pairIndex: number       // primary 0..19 channel in sample.muscles20 / sample.unc20
  secondaryIndex?: number // optional synergistic channel for forearm/shin stabilizers
  secondaryWeight?: number
  baseScaleY: number
  baseScaleZ: number
}

function detectDarkTheme(): boolean {
  if (typeof document === 'undefined') return true
  const root = document.documentElement
  return root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark'
}

/**
 * Build a watertight, smooth-shaded 3D parametric anatomical muscle geometry:
 * u in [0, 1] runs from proximal tendon origin to distal tendon insertion;
 * v in [0, 2*pi) wraps around the cross-section with multi-head anatomical lobes & fiber striations.
 */
function createSculptedBellyGeometry(opts: {
  uSteps?: number
  vSteps?: number
  spine: (u: number) => [number, number, number]
  radii: (u: number) => [number, number] // [rThicknessY, rWidthZ]
  lobeMod?: (u: number, theta: number) => number
}): THREE.BufferGeometry {
  const uSteps = opts.uSteps ?? 24
  const vSteps = opts.vSteps ?? 20
  const verts: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  // Finite-difference tangent frame along spine(u)
  const samplePoint = (u: number): [number, number, number] => opts.spine(Math.max(0, Math.min(1, u)))

  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps
    const [cx, cy, cz] = samplePoint(u)

    // Pinched tendon caps at u=0 and u=1 so mesh is strictly closed & watertight
    if (iu === 0 || iu === uSteps) {
      for (let iv = 0; iv <= vSteps; iv++) {
        verts.push(cx, -cy, cz)
        uvs.push(u, iv / vSteps)
      }
      continue
    }

    const eps = 0.02
    const pPrev = samplePoint(u - eps)
    const pNext = samplePoint(u + eps)
    let tx = pNext[0] - pPrev[0]
    let ty = pNext[1] - pPrev[1]
    let tz = pNext[2] - pPrev[2]
    const tLen = Math.hypot(tx, ty, tz) || 1
    tx /= tLen
    ty /= tLen
    tz /= tLen

    // Orthonormal cross-section basis (nY ~ local +Y, nZ ~ local +Z)
    let refY = 0
    let refX = 0
    const refZ = 0
    if (Math.abs(ty) < 0.92) {
      refY = 1
    } else {
      refX = 1
    }
    // bZ = T x ref
    let bzX = ty * refZ - tz * refY
    let bzY = tz * refX - tx * refZ
    let bzZ = tx * refY - ty * refX
    const bzLen = Math.hypot(bzX, bzY, bzZ) || 1
    bzX /= bzLen
    bzY /= bzLen
    bzZ /= bzLen

    // bY = bZ x T (aligns closely with +Y when T is along +-X)
    const byX = bzY * tz - bzZ * ty
    const byY = bzZ * tx - bzX * tz
    const byZ = bzX * ty - bzY * tx

    const [ry, rz] = opts.radii(u)
    // Smooth myotendinous taper envelope preserving slender distal/proximal tendon shafts
    const tendonEnv = Math.pow(Math.sin(Math.PI * u), 0.48)

    for (let iv = 0; iv <= vSteps; iv++) {
      const theta = (iv / vSteps) * Math.PI * 2
      const mod = opts.lobeMod ? opts.lobeMod(u, theta) : 1
      const dy = Math.cos(theta) * ry * tendonEnv * mod
      const dz = Math.sin(theta) * rz * tendonEnv * mod
      verts.push(
        cx + byX * dy + bzX * dz,
        -(cy + byY * dy + bzY * dz),
        cz + byZ * dy + bzZ * dz,
      )
      uvs.push(u, iv / vSteps)
    }
  }

  const ring = vSteps + 1
  for (let iu = 0; iu < uSteps; iu++) {
    for (let iv = 0; iv < vSteps; iv++) {
      const a = iu * ring + iv
      const b = (iu + 1) * ring + iv
      const c = (iu + 1) * ring + (iv + 1)
      const d = iu * ring + (iv + 1)
      indices.push(a, d, b)
      indices.push(b, d, c)
    }
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  return geom
}

/**
 * Build a broad 3D anatomical sheet/fan muscle (Latissimus dorsi, Pectoralis major, Gluteus maximus)
 * with genuine thickness (dorsal + ventral walls stitched seamlessly along perimeter).
 */
function createSculptedFanGeometry(opts: {
  uSteps?: number // 0 = broad origin line -> 1 = humeral/femoral tendon apex
  wSteps?: number // -1..+1 across fan breadth
  evalSurface: (u: number, w: number) => { pos: [number, number, number]; normal: [number, number, number]; halfThick: number }
}): THREE.BufferGeometry {
  const uSteps = opts.uSteps ?? 18
  const wSteps = opts.wSteps ?? 16
  const vRing = wSteps * 2 // closed cross-section loop around fan breadth (top surface + bottom surface)
  const verts: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps
    const endTaper = iu === 0 || iu === uSteps ? 0 : Math.pow(Math.sin(Math.PI * u), 0.42)

    for (let ir = 0; ir <= vRing; ir++) {
      const angle = (ir / vRing) * Math.PI * 2
      const w = Math.sin(angle) // -1..+1 across fan width
      const side = Math.cos(angle) // +1 outer surface, -1 inner surface, 0 at fan edges!
      const { pos, normal, halfThick } = opts.evalSurface(u, w)
      const h = halfThick * endTaper * side
      const edgeSquash = iu === 0 || iu === uSteps ? 0 : 1
      const base = opts.evalSurface(u, 0).pos
      const px = edgeSquash ? pos[0] + normal[0] * h : base[0]
      const py = edgeSquash ? pos[1] + normal[1] * h : base[1]
      const pz = edgeSquash ? pos[2] + normal[2] * h : base[2]
      verts.push(px, -py, pz)
      uvs.push(u, (w + 1) * 0.5)
    }
  }

  const stride = vRing + 1
  for (let iu = 0; iu < uSteps; iu++) {
    for (let ir = 0; ir < vRing; ir++) {
      const a = iu * stride + ir
      const b = (iu + 1) * stride + ir
      const c = (iu + 1) * stride + (ir + 1)
      const d = iu * stride + (ir + 1)
      indices.push(a, d, b)
      indices.push(b, d, c)
    }
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geom.setIndex(indices)
  geom.computeVertexNormals()
  return geom
}

/**
 * Procedural GLSL myofibrillar fascicle striation & collagenous aponeurosis/tendon material:
 * - Smoothly transitions origin/insertion ends into satin pearlescent collagen tendon
 * - Sculpts anisotropic parallel, pennate, or fan fascicle bundles along the muscle belly
 * - Zero texture fetches, zero extra draw calls, 100% compatible with PBR lights & depth fog.
 */
function createAnatomicalMuscleMaterial(opts: {
  tendonProx: number
  tendonDist: number
  pennation: number
  striationFreq: number
  intersections?: number
  isDark: boolean
}): { mat: THREE.MeshStandardMaterial; uniforms: MuscleShaderUniforms } {
  const uniforms: MuscleShaderUniforms = {
    uTendonProx: { value: opts.tendonProx },
    uTendonDist: { value: opts.tendonDist },
    uTendonColor: { value: new THREE.Color(opts.isDark ? 0x9aa4b2 : 0xdad5ca) },
    uPennation: { value: opts.pennation },
    uStriationFreq: { value: opts.striationFreq },
    uIntersections: { value: opts.intersections ?? 0 },
    uActivation: { value: 0 },
  }

  const mat = new THREE.MeshStandardMaterial({
    color: 0x586272,
    roughness: 0.44,
    metalness: 0.05,
    transparent: true,
    opacity: 0.95,
    depthWrite: true,
    depthTest: true,
  })

  mat.customProgramCacheKey = () => 'swim-v5-anatomical-muscle-v1'
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vMuscleUv;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vMuscleUv = uv;`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vMuscleUv;
        uniform float uTendonProx;
        uniform float uTendonDist;
        uniform vec3 uTendonColor;
        uniform float uPennation;
        uniform float uStriationFreq;
        uniform float uIntersections;
        uniform float uActivation;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float mU = clamp(vMuscleUv.x, 0.0, 1.0);
        float mV = vMuscleUv.y;
        float proxT = uTendonProx > 0.001 ? (1.0 - smoothstep(uTendonProx * 0.28, uTendonProx, mU)) : 0.0;
        float distT = uTendonDist > 0.001 ? smoothstep(1.0 - uTendonDist, 1.0 - uTendonDist * 0.25, mU) : 0.0;
        float tendonMask = clamp(max(proxT, distT), 0.0, 1.0);
        if (uIntersections > 0.5) {
          float rectusMedial = 1.0 - smoothstep(0.42, 0.58, mV);
          float lineaAlba = 1.0 - smoothstep(0.04, 0.13, mV);
          float insc = pow(max(0.0, cos((mU - 0.16) * 3.14159265 * 3.6)), 14.0) * step(0.16, mU) * step(mU, 0.86);
          tendonMask = clamp(max(tendonMask, max(lineaAlba * 0.72, insc * rectusMedial * 0.58)), 0.0, 1.0);
        }
        float fasciclePhase = mV * 6.2831853 * uStriationFreq + uPennation * abs(mV - 0.5) * mU * 20.0;
        float fascicleWave = 0.64 * sin(fasciclePhase) + 0.36 * sin(fasciclePhase * 2.0 + 0.85);
        float bellyShade = 1.0 + (0.135 + 0.085 * uActivation) * fascicleWave * (1.0 - 0.78 * tendonMask);
        vec3 bellyRgb = diffuseColor.rgb * bellyShade;
        vec3 collagenRgb = uTendonColor * (0.93 + 0.07 * sin(mV * 6.2831853 * 14.0));
        diffuseColor.rgb = mix(bellyRgb, collagenRgb, tendonMask * 0.88);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rProx = uTendonProx > 0.001 ? (1.0 - smoothstep(uTendonProx * 0.28, uTendonProx, vMuscleUv.x)) : 0.0;
        float rDist = uTendonDist > 0.001 ? smoothstep(1.0 - uTendonDist, 1.0 - uTendonDist * 0.25, vMuscleUv.x) : 0.0;
        float rTendon = clamp(max(rProx, rDist), 0.0, 1.0);
        roughnessFactor = clamp(mix(roughnessFactor - 0.09 * uActivation, 0.32, rTendon), 0.18, 0.85);`,
      )
  }

  return { mat, uniforms }
}

export default function SwimmerWebGL({
  sample,
  getLiveSample,
  isPlaying,
  currentBpm,
  highlightedMuscle,
  onHighlightMuscle,
}: SwimmerWebGLProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const latestSampleRef = useRef<Swm5Sample | null>(sample)
  const getLiveSampleRef = useRef(getLiveSample)
  const currentBpmRef = useRef<number>(currentBpm ?? 155)
  const highlightedRef = useRef<SpotlightTargetIdV5 | null>(highlightedMuscle)
  const hoveredRef = useRef<SpotlightTargetIdV5 | null>(null)
  const lockedRef = useRef<boolean>(false)
  const onHighlightRef = useRef(onHighlightMuscle)
  const isPlayingRef = useRef(isPlaying)
  const needsRenderRef = useRef(true)

  const [hoveredMuscle, setHoveredMuscle] = useState<SpotlightTargetIdV5 | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  latestSampleRef.current = sample
  getLiveSampleRef.current = getLiveSample
  currentBpmRef.current = currentBpm ?? 155
  highlightedRef.current = highlightedMuscle
  onHighlightRef.current = onHighlightMuscle
  isPlayingRef.current = isPlaying
  needsRenderRef.current = true

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let isDark = detectDarkTheme()

    // 1. WebGL2 Renderer & Scene
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.06
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const bgDark = new THREE.Color('#141414')
    const bgLight = new THREE.Color('#F5F6F8')
    scene.background = isDark ? bgDark : bgLight

    const camera = new THREE.PerspectiveCamera(34, 1, 0.08, 25)
    camera.up.set(0, 1, 0)

    // Balanced studio + underwater rim lighting (clean PBR, zero muddy shadows)
    const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x283848, isDark ? 1.05 : 1.25)
    hemiLight.position.set(0, 4, 0)
    scene.add(hemiLight)

    const keyLight = new THREE.DirectionalLight(0xffffff, isDark ? 1.35 : 1.15)
    keyLight.position.set(1.6, 3.2, 2.8)
    scene.add(keyLight)

    const rimLight = new THREE.DirectionalLight(0x9ec5e8, isDark ? 0.65 : 0.45)
    rimLight.position.set(-2.2, -1.4, -2.4)
    scene.add(rimLight)

    const fillLight = new THREE.DirectionalLight(0xf3efe8, isDark ? 0.42 : 0.55)
    fillLight.position.set(-1.2, 1.5, 2.4)
    scene.add(fillLight)

    // 2. Waterline plane at y = 0 (Schlick Fresnel sheen + surface-breach meniscus/wake rings, clipped at x >= 0)
    const waterGroup = new THREE.Group()
    scene.add(waterGroup)

    const breachUniforms = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0))
    const waterBaseDark = new THREE.Color(0x1b2e3a)
    const waterBaseLight = new THREE.Color(0xc8dae6)
    const waterRimDark = new THREE.Color(0x527a96)
    const waterRimLight = new THREE.Color(0x7ba1bd)

    const waterGeom = new THREE.PlaneGeometry(5.6, 2.2)
    waterGeom.rotateX(-Math.PI / 2)
    const waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uBaseColor: { value: (isDark ? waterBaseDark : waterBaseLight).clone() },
        uRimColor: { value: (isDark ? waterRimDark : waterRimLight).clone() },
        uBaseOpacity: { value: isDark ? 0.22 : 0.28 },
        uCenterX: { value: 2.0 },
        uCenterZ: { value: 0.0 },
        uTime: { value: 0.0 },
        uBreach: { value: breachUniforms },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uBaseColor;
        uniform vec3 uRimColor;
        uniform float uBaseOpacity;
        uniform float uCenterX;
        uniform float uCenterZ;
        uniform float uTime;
        uniform vec4 uBreach[8];
        varying vec3 vWorldPos;
        void main() {
          if (vWorldPos.x < -0.002) discard;
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndotv = abs(V.y);
          float fresnel = 0.06 + 0.56 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 3.5);

          float ringSum = 0.0;
          for (int i = 0; i < 8; i++) {
            float w = uBreach[i].w;
            if (w > 0.005) {
              float d = length(vWorldPos.xz - uBreach[i].xz);
              float men = exp(-22.0 * d);
              float rip = exp(-7.2 * d) * pow(0.5 + 0.5 * cos(26.0 * d - 4.5 * uTime), 2.0);
              ringSum += w * (0.66 * men + 0.34 * rip);
            }
          }
          ringSum = clamp(ringSum, 0.0, 1.15);

          float zFade = 1.0 - smoothstep(0.80, 1.09, abs(vWorldPos.z - uCenterZ));
          float xRightFade = 1.0 - smoothstep(2.15, 2.78, vWorldPos.x - uCenterX);
          float xLeftSoft = 1.0 - smoothstep(2.15, 2.78, uCenterX - vWorldPos.x);
          float xLeftFade = mix(xLeftSoft, 1.0, smoothstep(3.1, 2.3, uCenterX));

          vec3 col = mix(uBaseColor, uRimColor, clamp(fresnel + 0.45 * ringSum, 0.0, 1.0));
          float alpha = (uBaseOpacity * (0.80 + 0.55 * fresnel) + 0.22 * ringSum) * zFade * xRightFade * xLeftFade;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.66));
        }
      `,
    })
    const waterMesh = new THREE.Mesh(waterGeom, waterMat)
    waterMesh.renderOrder = 5
    waterGroup.add(waterMesh)

    // World-anchored 0.5m lane tick hairlines on y = 0 (strictly clipped to x >= 0!)
    const N_GRID_TICKS = 12
    const gridArray = new Float32Array((N_GRID_TICKS + 2) * 2 * 3)
    const gridPosAttr = new THREE.BufferAttribute(gridArray, 3)
    gridPosAttr.setUsage(THREE.DynamicDrawUsage)
    const gridGeom = new THREE.BufferGeometry()
    gridGeom.setAttribute('position', gridPosAttr)
    const gridMat = new THREE.LineBasicMaterial({
      color: isDark ? 0x355063 : 0x8ea7b8,
      transparent: true,
      opacity: isDark ? 0.36 : 0.42,
      depthWrite: false,
    })
    const waterGrid = new THREE.LineSegments(gridGeom, gridMat)
    waterGrid.frustumCulled = false
    waterGrid.renderOrder = 5
    waterGroup.add(waterGrid)

    // 2a-ii. World-Anchored Segmented FINA Anti-Wave Lane Ropes at z = +-1.00 m (1 draw call, 96 instances, 0 allocs/frame)
    const N_FLOATS_PER_SIDE = 48 // 48 * 0.125m = 6.0m moving window indexed in world X
    const floatGeom = new THREE.CylinderGeometry(0.026, 0.026, 0.104, 10, 1)
    floatGeom.rotateZ(Math.PI / 2)
    const floatMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.04,
      transparent: true,
      opacity: isDark ? 0.78 : 0.84,
    })
    const laneRopes = new THREE.InstancedMesh(floatGeom, floatMat, N_FLOATS_PER_SIDE * 2)
    laneRopes.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    laneRopes.frustumCulled = false
    laneRopes.renderOrder = 5
    waterGroup.add(laneRopes)
    const tmpFloatMat4 = new THREE.Matrix4()
    const cRopeZone = new THREE.Color()
    const cRopeCollar = new THREE.Color()
    const cRopeAltA = new THREE.Color()
    const cRopeAltB = new THREE.Color()

    // 2b. World-Anchored 3D Pool Turn Bulkhead Wall at x = 0 (with FINA T-mark & overflow coping)
    const wallGroup = new THREE.Group()
    scene.add(wallGroup)

    const wallSlabGeom = new THREE.BoxGeometry(0.14, 1.72, 2.20)
    const wallSlabMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x1e242b : 0xdde4ec,
      roughness: 0.72,
      metalness: 0.04,
      transparent: true,
      opacity: isDark ? 0.88 : 0.92,
    })
    const wallSlabMesh = new THREE.Mesh(wallSlabGeom, wallSlabMat)
    wallSlabMesh.position.set(-0.072, -0.68, 0)
    wallSlabMesh.renderOrder = 1
    wallGroup.add(wallSlabMesh)

    const wallCopingGeom = new THREE.BoxGeometry(0.18, 0.042, 2.22)
    const wallCopingMesh = new THREE.Mesh(wallCopingGeom, wallSlabMat)
    wallCopingMesh.position.set(-0.082, 0.165, 0)
    wallCopingMesh.renderOrder = 1
    wallGroup.add(wallCopingMesh)

    // FINA Target Cross ("T"-mark) on submerged wall face x = 0.001
    const wallMarkMat = new THREE.MeshBasicMaterial({
      color: isDark ? 0x465c70 : 0x677e94,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const tCrossHorizGeom = new THREE.PlaneGeometry(0.50, 0.056)
    tCrossHorizGeom.rotateY(Math.PI / 2)
    const tCrossHorizMesh = new THREE.Mesh(tCrossHorizGeom, wallMarkMat)
    tCrossHorizMesh.position.set(0.001, -0.28, 0)
    tCrossHorizMesh.renderOrder = 2
    wallGroup.add(tCrossHorizMesh)

    const tCrossVertGeom = new THREE.PlaneGeometry(0.056, 0.72)
    tCrossVertGeom.rotateY(Math.PI / 2)
    const tCrossVertMesh = new THREE.Mesh(tCrossVertGeom, wallMarkMat)
    tCrossVertMesh.position.set(0.001, -0.64, 0)
    tCrossVertMesh.renderOrder = 2
    wallGroup.add(tCrossVertMesh)

    // Architectural tile & overflow gutter hairlines on x = 0.002
    const wallLineVerts: number[] = [
      0.002, 0.0, -1.10, 0.002, 0.0, 1.10,       // Waterline gutter lip
      0.002, 0.18, -1.10, 0.002, 0.18, 1.10,     // Deck coping top edge
      0.002, -1.52, -1.10, 0.002, 0.18, -1.10,   // Near/far vertical frame hairlines
      0.002, -1.52, 1.10, 0.002, 0.18, 1.10,
    ]
    for (let yTile = -0.25; yTile >= -1.26; yTile -= 0.25) {
      wallLineVerts.push(0.002, yTile, -1.08, 0.002, yTile, 1.08)
    }
    for (let zTile = -0.75; zTile <= 0.76; zTile += 0.50) {
      wallLineVerts.push(0.002, -1.50, zTile, 0.002, 0.16, zTile)
    }
    const wallLineGeom = new THREE.BufferGeometry()
    wallLineGeom.setAttribute('position', new THREE.Float32BufferAttribute(wallLineVerts, 3))
    const wallLineMat = new THREE.LineBasicMaterial({
      color: isDark ? 0x364958 : 0x95aab9,
      transparent: true,
      opacity: isDark ? 0.42 : 0.48,
      depthWrite: false,
    })
    const wallLines = new THREE.LineSegments(wallLineGeom, wallLineMat)
    wallLines.renderOrder = 3
    wallGroup.add(wallLines)

    // 2c. World-Anchored 3D Pool-Floor FINA Center Lane T-Line at y = -1.50 m (z = 0)
    const floorGroup = new THREE.Group()
    scene.add(floorGroup)

    const floorMarkMat = new THREE.MeshBasicMaterial({
      color: isDark ? 0x2f4354 : 0x8aa2b5,
      transparent: true,
      opacity: isDark ? 0.46 : 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    // 1.00 m x 0.24 m FINA floor T-crossbar at x = 2.00 m (world-fixed turn cue!)
    const floorTCrossGeom = new THREE.PlaneGeometry(0.24, 1.00)
    floorTCrossGeom.rotateX(-Math.PI / 2)
    const floorTCrossMesh = new THREE.Mesh(floorTCrossGeom, floorMarkMat)
    floorTCrossMesh.position.set(2.00, -1.50, 0)
    floorTCrossMesh.renderOrder = 1
    floorGroup.add(floorTCrossMesh)

    // 0.24 m wide longitudinal center stripe extending x >= 2.00 m under the swimmer
    const floorStripeGeom = new THREE.PlaneGeometry(1.0, 0.24)
    floorStripeGeom.rotateX(-Math.PI / 2)
    const floorStripeMesh = new THREE.Mesh(floorStripeGeom, floorMarkMat)
    floorStripeMesh.position.set(4.5, -1.50, 0)
    floorStripeMesh.renderOrder = 1
    floorGroup.add(floorStripeMesh)

    // 3. Swimmer Root in Right-Handed Three.js Scene Frame via exact M = diag(1, -1, 1) conjugation:
    //    (+X right/away from wall, +Y_scene = -Y_solver UP out of water, +Z_scene = +Z_solver TOWARD pool-deck camera!)
    //    Every bone rotation R_3 = M @ R_s @ M has det(R_3) = +1 (zero L/R mirroring, exact outward normals!).
    const swimmerWorld = new THREE.Group()
    scene.add(swimmerWorld)

    // Shared materials for skeleton & translucent subcutaneous envelope
    const boneMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x5c616b : 0xd5d2c9,
      roughness: 0.58,
      metalness: 0.06,
    })

    const shellMat = new THREE.MeshPhysicalMaterial({
      color: isDark ? 0x8a96a6 : 0x6b7685,
      transparent: true,
      opacity: isDark ? 0.11 : 0.12,
      roughness: 0.42,
      metalness: 0.0,
      clearcoat: 0.2,
      depthWrite: false,
      side: THREE.FrontSide,
    })

    // CapMat & GoggleLensMat for minimalist swim cap & goggles silhouette on head
    const capMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x2b3038 : 0x47505e,
      roughness: 0.45,
      metalness: 0.08,
    })
    const goggleLensMat = new THREE.MeshPhysicalMaterial({
      color: isDark ? 0x162430 : 0x2a3b4c,
      roughness: 0.18,
      metalness: 0.15,
      clearcoat: 0.65,
    })
    const depthTintDark = new THREE.Color(0x1b3344)
    const depthTintLight = new THREE.Color(0x88a8bf)

    const disposables: { dispose: () => void }[] = [
      waterGeom, waterMat, gridGeom, gridMat, floatGeom, floatMat, laneRopes,
      boneMat, shellMat, capMat, goggleLensMat,
      wallSlabGeom, wallCopingGeom, wallSlabMat, wallMarkMat,
      tCrossHorizGeom, tCrossVertGeom, wallLineGeom, wallLineMat,
      floorMarkMat, floorTCrossGeom, floorStripeGeom,
    ]
    const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
      disposables.push(g)
      return g
    }

    // 14 canonical articulated bone nodes
    const pelvisNode = new THREE.Group()
    const midSpineNode = new THREE.Group()
    const thoraxNode = new THREE.Group()
    const headNode = new THREE.Group()
    const uaLNode = new THREE.Group()
    const faLNode = new THREE.Group()
    const uaRNode = new THREE.Group()
    const faRNode = new THREE.Group()
    const thLNode = new THREE.Group()
    const shkLNode = new THREE.Group()
    const ftLNode = new THREE.Group()
    const thRNode = new THREE.Group()
    const shkRNode = new THREE.Group()
    const ftRNode = new THREE.Group()

    swimmerWorld.add(
      pelvisNode, midSpineNode, thoraxNode, headNode,
      uaLNode, faLNode, uaRNode, faRNode,
      thLNode, shkLNode, ftLNode, thRNode, shkRNode, ftRNode,
    )

    // Dynamic endpoint-locked bone shafts (unit Y cylinder oriented from joint A -> joint B)
    const unitCylGeom = trackGeom(new THREE.CylinderGeometry(1, 0.82, 1, 12, 1))
    const jointSphereGeom = trackGeom(new THREE.SphereGeometry(1, 12, 10))

    interface EndpointLimb {
      boneMesh: THREE.Mesh
      jA: number
      jB: number
      rBone: number
    }
    const endpointLimbs: EndpointLimb[] = []

    const addEndpointSegment = (jA: number, jB: number, rBone: number) => {
      const bMesh = new THREE.Mesh(unitCylGeom, boneMat)
      bMesh.renderOrder = 1
      swimmerWorld.add(bMesh)
      endpointLimbs.push({ boneMesh: bMesh, jA, jB, rBone })
    }

    // Bone-node-parented subcutaneous limb shells (eliminates setFromUnitVectors axial roll singularity!)
    const addBoneParentedShell = (
      parentNode: THREE.Group,
      dirSign: 1 | -1,
      segLen: number,
      rShellY: number,
      rShellZ: number,
    ) => {
      const sMesh = new THREE.Mesh(unitCylGeom, shellMat)
      sMesh.renderOrder = 4
      sMesh.position.set(dirSign * segLen * 0.5, 0, 0)
      sMesh.rotation.z = dirSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5
      sMesh.scale.set(rShellY, segLen * 0.94, rShellZ)
      parentNode.add(sMesh)
    }

    // Upper arms, forearms, thighs, shanks (bone shafts + bone-locked skin silhouettes)
    addEndpointSegment(5, 7, 0.015)   // Humerus L
    addEndpointSegment(6, 8, 0.015)   // Humerus R
    addEndpointSegment(7, 9, 0.013)   // Radius/Ulna L
    addEndpointSegment(8, 10, 0.013)  // Radius/Ulna R
    addEndpointSegment(11, 13, 0.019) // Femur L
    addEndpointSegment(12, 14, 0.019) // Femur R
    addEndpointSegment(13, 15, 0.016) // Tibia/Fibula L
    addEndpointSegment(14, 16, 0.016) // Tibia/Fibula R
    addEndpointSegment(5, 6, 0.012)   // Clavicular girdle bar
    addEndpointSegment(11, 12, 0.014) // Pelvic inter-acetabular bar

    addBoneParentedShell(uaLNode, +1, STD_SEG_FALLBACK.upper_arm, 0.044, 0.042)
    addBoneParentedShell(uaRNode, +1, STD_SEG_FALLBACK.upper_arm, 0.044, 0.042)
    addBoneParentedShell(faLNode, +1, STD_SEG_FALLBACK.forearm, 0.036, 0.033)
    addBoneParentedShell(faRNode, +1, STD_SEG_FALLBACK.forearm, 0.036, 0.033)
    addBoneParentedShell(thLNode, -1, STD_SEG_FALLBACK.thigh, 0.064, 0.060)
    addBoneParentedShell(thRNode, -1, STD_SEG_FALLBACK.thigh, 0.064, 0.060)
    addBoneParentedShell(shkLNode, -1, STD_SEG_FALLBACK.shank, 0.045, 0.042)
    addBoneParentedShell(shkRNode, -1, STD_SEG_FALLBACK.shank, 0.045, 0.042)

    // Sculpted Hands (9->17, 10->18) and Feet (15->19, 16->20)
    const handGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 12,
        vSteps: 14,
        spine: u => [u * STD_SEG_FALLBACK.hand, 0, 0],
        radii: u => [0.012 * (1 - 0.35 * u), 0.041 * Math.sin(Math.PI * (0.12 + 0.78 * u))],
      }),
    )
    const handBoneL = new THREE.Mesh(handGeom, boneMat)
    const handBoneR = new THREE.Mesh(handGeom, boneMat)
    const handShellL = new THREE.Mesh(handGeom, shellMat)
    const handShellR = new THREE.Mesh(handGeom, shellMat)
    handBoneL.position.set(STD_SEG_FALLBACK.forearm, 0, 0)
    handBoneR.position.set(STD_SEG_FALLBACK.forearm, 0, 0)
    handShellL.position.set(STD_SEG_FALLBACK.forearm, 0, 0)
    handShellR.position.set(STD_SEG_FALLBACK.forearm, 0, 0)
    handShellL.scale.set(1.02, 1.18, 1.08)
    handShellR.scale.set(1.02, 1.18, 1.08)
    handShellL.renderOrder = 4
    handShellR.renderOrder = 4
    faLNode.add(handBoneL, handShellL)
    faRNode.add(handBoneR, handShellR)

    const footGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 12,
        vSteps: 14,
        spine: u => [-u * STD_SEG_FALLBACK.foot, 0.008 * (1 - u), 0],
        radii: u => [0.022 * (1 - 0.55 * u), 0.044 * (0.65 + 0.35 * Math.sin(Math.PI * u))],
      }),
    )
    const footBoneL = new THREE.Mesh(footGeom, boneMat)
    const footBoneR = new THREE.Mesh(footGeom, boneMat)
    const footShellL = new THREE.Mesh(footGeom, shellMat)
    const footShellR = new THREE.Mesh(footGeom, shellMat)
    footShellL.scale.set(1.02, 1.15, 1.08)
    footShellR.scale.set(1.02, 1.15, 1.08)
    footShellL.renderOrder = 4
    footShellR.renderOrder = 4
    ftLNode.add(footBoneL, footShellL)
    ftRNode.add(footBoneR, footShellR)

    // Joint condyle spheres (shoulders, elbows, wrists, hips, knees, ankles)
    const condyleJoints: { idx: number; r: number }[] = [
      { idx: 5, r: 0.024 }, { idx: 6, r: 0.024 },
      { idx: 7, r: 0.020 }, { idx: 8, r: 0.020 },
      { idx: 9, r: 0.015 }, { idx: 10, r: 0.015 },
      { idx: 11, r: 0.026 }, { idx: 12, r: 0.026 },
      { idx: 13, r: 0.024 }, { idx: 14, r: 0.024 },
      { idx: 15, r: 0.018 }, { idx: 16, r: 0.018 },
    ]
    const condyleMeshes = condyleJoints.map(({ r }) => {
      const m = new THREE.Mesh(jointSphereGeom, boneMat)
      m.scale.setScalar(r)
      m.renderOrder = 1
      swimmerWorld.add(m)
      return m
    })

    // Anatomical Cranium + Swim Cap + Subtle Torso Ribcage & Pelvis Skeleton
    const skullGeom = trackGeom(new THREE.SphereGeometry(1, 20, 16))
    const skullMesh = new THREE.Mesh(skullGeom, boneMat)
    skullMesh.position.set(STD_SEG_FALLBACK.sh_to_head, -0.008, 0)
    skullMesh.scale.set(0.106, 0.092, 0.078)
    skullMesh.renderOrder = 1
    headNode.add(skullMesh)

    const capGeom = trackGeom(new THREE.SphereGeometry(1, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.56))
    const capMesh = new THREE.Mesh(capGeom, capMat)
    capMesh.position.set(STD_SEG_FALLBACK.sh_to_head + 0.006, 0.005, 0)
    capMesh.rotation.z = -Math.PI * 0.22
    capMesh.scale.set(0.109, 0.096, 0.081)
    capMesh.renderOrder = 2
    headNode.add(capMesh)

    // Minimalist low-profile racing goggles (makes 1-in-3 bilateral head-turn breaths crisp & legible!)
    const goggleLensL = new THREE.Mesh(skullGeom, goggleLensMat)
    goggleLensL.position.set(STD_SEG_FALLBACK.sh_to_head + 0.033, -0.056, -0.032)
    goggleLensL.scale.set(0.016, 0.014, 0.022)
    goggleLensL.renderOrder = 3
    const goggleLensR = new THREE.Mesh(skullGeom, goggleLensMat)
    goggleLensR.position.set(STD_SEG_FALLBACK.sh_to_head + 0.033, -0.056, 0.032)
    goggleLensR.scale.set(0.016, 0.014, 0.022)
    goggleLensR.renderOrder = 3
    const goggleBridge = new THREE.Mesh(unitCylGeom, capMat)
    goggleBridge.position.set(STD_SEG_FALLBACK.sh_to_head + 0.042, -0.056, 0)
    goggleBridge.rotation.x = Math.PI / 2
    goggleBridge.scale.set(0.004, 0.026, 0.004)
    goggleBridge.renderOrder = 3
    const strapGeom = trackGeom(new THREE.TorusGeometry(1, 0.032, 8, 24))
    const goggleStrap = new THREE.Mesh(strapGeom, capMat)
    goggleStrap.position.set(STD_SEG_FALLBACK.sh_to_head + 0.002, -0.018, 0)
    goggleStrap.rotation.x = Math.PI / 2
    goggleStrap.rotation.y = 0.34
    goggleStrap.scale.set(0.108, 0.082, 0.095)
    goggleStrap.renderOrder = 3
    headNode.add(goggleLensL, goggleLensR, goggleBridge, goggleStrap)

    const headShell = new THREE.Mesh(skullGeom, shellMat)
    headShell.position.set(STD_SEG_FALLBACK.sh_to_head, -0.012, 0)
    headShell.scale.set(0.114, 0.100, 0.084)
    headShell.renderOrder = 4
    headNode.add(headShell)

    // Cervical neck cylinder inside headNode (0 -> sh_to_head * 0.62)
    const neckBone = new THREE.Mesh(unitCylGeom, boneMat)
    neckBone.position.set(0.068, 0.006, 0)
    neckBone.rotation.z = -Math.PI / 2
    neckBone.scale.set(0.016, 0.135, 0.016)
    neckBone.renderOrder = 1
    headNode.add(neckBone)

    const neckShell = new THREE.Mesh(unitCylGeom, shellMat)
    neckShell.position.set(0.068, 0, 0)
    neckShell.rotation.z = Math.PI / 2
    neckShell.scale.set(0.046, 0.13, 0.048)
    neckShell.renderOrder = 4
    headNode.add(neckShell)

    // Thoracic ribcage basket + translucent torso shell on thoraxNode (origin = p_sh_mid, ribcage extends -X)
    const ribCageMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x5c616b : 0xd5d2c9,
      roughness: 0.58,
      metalness: 0.06,
      transparent: true,
      opacity: isDark ? 0.36 : 0.42,
      depthWrite: false,
    })
    disposables.push(ribCageMat)

    const ribBasketGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 16,
        vSteps: 20,
        spine: u => [-0.02 - u * 0.27, 0.004, 0],
        radii: u => [
          0.078 * (0.72 + 0.34 * Math.sin(Math.PI * Math.min(1, u * 1.15))),
          0.145 * (0.82 + 0.22 * Math.sin(Math.PI * Math.min(1, u * 1.1))),
        ],
      }),
    )
    const ribCoreBone = new THREE.Mesh(ribBasketGeom, ribCageMat)
    ribCoreBone.scale.set(0.94, 0.84, 0.88)
    ribCoreBone.renderOrder = 1
    thoraxNode.add(ribCoreBone)

    const thoraxShell = new THREE.Mesh(ribBasketGeom, shellMat)
    thoraxShell.scale.set(1.06, 1.12, 1.12)
    thoraxShell.renderOrder = 4
    thoraxNode.add(thoraxShell)

    // Segmented spine vertebrae (10 discs interpolated along pelvis -> mid -> sh_mid)
    const vertebraeMeshes = Array.from({ length: 10 }, () => {
      const v = new THREE.Mesh(jointSphereGeom, boneMat)
      v.scale.set(0.017, 0.020, 0.024)
      v.renderOrder = 1
      swimmerWorld.add(v)
      return v
    })

    // Pelvic iliac ring on pelvisNode
    const pelvisBoneGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 12,
        vSteps: 18,
        spine: u => [-0.05 + u * 0.13, -0.004, 0],
        radii: u => [0.062 * (0.8 + 0.2 * Math.sin(Math.PI * u)), 0.128 * (0.75 + 0.3 * u)],
      }),
    )
    const pelvisBoneMesh = new THREE.Mesh(pelvisBoneGeom, boneMat)
    pelvisBoneMesh.scale.set(0.92, 0.82, 0.88)
    pelvisBoneMesh.renderOrder = 1
    pelvisNode.add(pelvisBoneMesh)

    const pelvisShell = new THREE.Mesh(pelvisBoneGeom, shellMat)
    pelvisShell.scale.set(1.12, 1.15, 1.14)
    pelvisShell.renderOrder = 4
    pelvisNode.add(pelvisShell)

    // ========================================================================
    // 4. TWENTY (10 x L/R) SCULPTED 3D ANATOMICAL MUSCLE VOLUMES (1-to-1 SWM5)
    // ========================================================================
    const muscleMeshes: MuscleMeshEntry[] = []
    const raycastTargets: THREE.Mesh[] = []

    const registerMusclePair = (
      groupId: MuscleGroupIdV5,
      pairBaseIdx: number, // 0, 2, 4, ..., 18
      parentL: THREE.Object3D,
      parentR: THREE.Object3D,
      shaderCfg: {
        tendonProx: number
        tendonDist: number
        pennation: number
        striationFreq: number
        intersections?: number
        secondaryBaseIdx?: number
        secondaryWeight?: number
      },
      buildSideGeom: (sideSign: -1 | 1) => THREE.BufferGeometry,
    ) => {
      const sides: readonly [
        { side: 'L'; sign: -1; parent: THREE.Object3D; idx: number; secIdx?: number },
        { side: 'R'; sign: 1; parent: THREE.Object3D; idx: number; secIdx?: number },
      ] = [
        {
          side: 'L',
          sign: -1,
          parent: parentL,
          idx: pairBaseIdx,
          secIdx: shaderCfg.secondaryBaseIdx !== undefined ? shaderCfg.secondaryBaseIdx : undefined,
        },
        {
          side: 'R',
          sign: 1,
          parent: parentR,
          idx: pairBaseIdx + 1,
          secIdx: shaderCfg.secondaryBaseIdx !== undefined ? shaderCfg.secondaryBaseIdx + 1 : undefined,
        },
      ]
      for (const s of sides) {
        const geom = trackGeom(buildSideGeom(s.sign))
        const { mat, uniforms } = createAnatomicalMuscleMaterial({
          tendonProx: shaderCfg.tendonProx,
          tendonDist: shaderCfg.tendonDist,
          pennation: shaderCfg.pennation,
          striationFreq: shaderCfg.striationFreq,
          intersections: shaderCfg.intersections,
          isDark,
        })
        disposables.push(mat)
        const mesh = new THREE.Mesh(geom, mat)
        mesh.renderOrder = 2
        mesh.userData = { groupId, side: s.side, pairIndex: s.idx }
        s.parent.add(mesh)
        muscleMeshes.push({
          mesh,
          uniforms,
          groupId,
          side: s.side,
          pairIndex: s.idx,
          secondaryIndex: s.secIdx,
          secondaryWeight: shaderCfg.secondaryWeight,
          baseScaleY: 1,
          baseScaleZ: 1,
        })
        raycastTargets.push(mesh)
      }
    }

    // (1) Latissimus dorsi & Teres major — thoracolumbar fascia origin sweeping into thick axillary fold
    registerMusclePair(
      'lats',
      0,
      thoraxNode,
      thoraxNode,
      { tendonProx: 0.24, tendonDist: 0.14, pennation: 0.22, striationFreq: 18 },
      s =>
        createSculptedFanGeometry({
          uSteps: 20,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = -0.315 + u * 0.30 + w * 0.038 * (1 - u)
            const zSpan = (1 - 0.70 * u) * 0.072
            const zCenter = s * (0.044 + 0.132 * Math.pow(u, 0.80))
            const z = zCenter + s * w * zSpan
            const latWrap = Math.min(1, Math.abs(z) / 0.168)
            const y = -0.078 + 0.055 * Math.pow(latWrap, 1.65)
            const nx = -0.08
            const ny = -Math.cos(latWrap * 0.95)
            const nz = s * Math.sin(latWrap * 0.95)
            const nLen = Math.hypot(nx, ny, nz) || 1
            // Distinct superior teres-major ridge + radiating lat fascicles
            const teresRidge = 1 + 0.14 * Math.exp(-Math.pow((w - 0.58) / 0.28, 2)) * u
            const striation = (1 + 0.06 * Math.cos(w * Math.PI * 4)) * teresRidge
            const halfThick = (0.011 + 0.010 * Math.sin(Math.PI * Math.pow(u, 0.85))) * (1 - 0.52 * w * w) * striation
            return { pos: [x, y, z], normal: [nx / nLen, ny / nLen, nz / nLen], halfThick }
          },
        }),
    )

    // (2) Pectoralis major — distinct clavicular & sternocostal heads converging to humeral crest tendon
    registerMusclePair(
      'pecs',
      2,
      thoraxNode,
      thoraxNode,
      { tendonProx: 0.09, tendonDist: 0.17, pennation: 0.26, striationFreq: 16 },
      s =>
        createSculptedFanGeometry({
          uSteps: 18,
          wSteps: 16,
          evalSurface: (u, w) => {
            const xCenter = -0.106 + 0.084 * u
            const xBreadth = (1 - 0.68 * u) * 0.076
            const x = xCenter + w * xBreadth
            const z = s * (0.018 + u * 0.164)
            const latCurve = Math.min(1, Math.abs(z) / 0.178)
            const y = 0.076 - 0.035 * Math.pow(latCurve, 1.62)
            const ny = Math.cos(latCurve * 0.72)
            const nz = s * Math.sin(latCurve * 0.72)
            // Clavicular-sternocostal sulcus at w ~ +0.28
            const cleft = 1 - 0.14 * Math.exp(-Math.pow((w - 0.28) / 0.16, 2)) * (1 - 0.6 * u)
            const halfThick = (0.016 + 0.008 * Math.sin(Math.PI * (0.15 + 0.75 * u))) * (1 - 0.48 * w * w) * cleft
            return { pos: [x, y, z], normal: [0.05, ny, nz], halfThick }
          },
        }),
    )

    // (3) Deltoids — multipennate anterior, acromial & posterior 3-head shoulder cap
    registerMusclePair(
      'deltoids',
      4,
      uaLNode,
      uaRNode,
      { tendonProx: 0.10, tendonDist: 0.18, pennation: 0.42, striationFreq: 15 },
      s =>
        createSculptedFanGeometry({
          uSteps: 18,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = -0.030 + u * 0.174
            const wrapAngle = w * 1.22 * (1 - 0.40 * u)
            const rCap = 0.050 * (1 - 0.44 * u * u)
            const y = Math.sin(wrapAngle) * rCap
            const z = s * (0.012 + Math.cos(wrapAngle) * rCap)
            const threeHeads = 1 + 0.15 * Math.cos(w * Math.PI * 2)
            const halfThick = 0.016 * Math.sin(Math.PI * (0.12 + 0.82 * u)) * (1 - 0.42 * w * w) * threeHeads
            return {
              pos: [x, y, z],
              normal: [-0.08 * u, Math.sin(wrapAngle), s * Math.cos(wrapAngle)],
              halfThick,
            }
          },
        }),
    )

    // (4) Biceps brachii — parallel fusiform long & short heads with longitudinal cleft + distal tendon
    registerMusclePair(
      'biceps',
      6,
      uaLNode,
      uaRNode,
      { tendonProx: 0.14, tendonDist: 0.20, pennation: 0.04, striationFreq: 20 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 24,
          vSteps: 20,
          spine: u => [0.038 + u * 0.252, 0.025 + 0.009 * Math.sin(Math.PI * u), s * 0.003],
          radii: u => {
            const belly = Math.exp(-Math.pow((u - 0.53) / 0.31, 2))
            return [0.012 + 0.017 * belly, 0.015 + 0.019 * belly]
          },
          lobeMod: (u, th) => {
            const twoHeadSulcus = 1 - 0.12 * Math.exp(-Math.pow(Math.sin(th), 2) / 0.14) * Math.sin(Math.PI * u)
            return twoHeadSulcus
          },
        }),
    )

    // (4b) Synergistic Forearm Flexors & Brachioradialis (EVF catch wrist/paddle anchor, linked to biceps + pecs)
    registerMusclePair(
      'biceps',
      6,
      faLNode,
      faRNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.34,
        pennation: 0.18,
        striationFreq: 16,
        secondaryBaseIdx: 2,
        secondaryWeight: 0.30,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 16,
          spine: u => [0.012 + u * 0.236, 0.014 * (1 - 0.62 * u), -s * 0.004 * (1 - u)],
          radii: u => {
            const brBelly = Math.exp(-Math.pow((u - 0.28) / 0.26, 2))
            return [0.008 + 0.015 * brBelly, 0.010 + 0.017 * brBelly]
          },
          lobeMod: (u, th) => (u < 0.62 ? 1 + 0.07 * Math.cos(2 * th) : 1),
        }),
    )

    // (5) Triceps brachii — 3-head lateral/long/medial horseshoe framing flat olecranon tendon sheet
    registerMusclePair(
      'triceps',
      8,
      uaLNode,
      uaRNode,
      { tendonProx: 0.11, tendonDist: 0.28, pennation: 0.30, striationFreq: 18 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 24,
          vSteps: 20,
          spine: u => [0.030 + u * 0.264, -0.025 - 0.008 * Math.sin(Math.PI * u * 0.82), -s * 0.002],
          radii: u => {
            const horseshoe = Math.exp(-Math.pow((u - 0.40) / 0.28, 2))
            return [0.011 + 0.018 * horseshoe, 0.017 + 0.020 * horseshoe]
          },
          lobeMod: (u, th) => (u < 0.66 ? 1 + 0.13 * Math.cos(2 * th) : 1 - 0.15 * Math.abs(Math.cos(th))),
        }),
    )

    // (5b) Synergistic Forearm Extensors (wrist stabilization during recovery & entry, linked to triceps + deltoids)
    registerMusclePair(
      'triceps',
      8,
      faLNode,
      faRNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.36,
        pennation: 0.16,
        striationFreq: 16,
        secondaryBaseIdx: 4,
        secondaryWeight: 0.35,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 16,
          spine: u => [0.014 + u * 0.232, -0.013 * (1 - 0.60 * u), s * 0.005 * (1 - u)],
          radii: u => {
            const extBelly = Math.exp(-Math.pow((u - 0.30) / 0.25, 2))
            return [0.007 + 0.012 * extBelly, 0.009 + 0.014 * extBelly]
          },
        }),
    )

    // (6) Core & obliques — metameric Rectus abdominis (with tendinous intersections) + diagonal External obliques
    registerMusclePair(
      'core',
      10,
      midSpineNode,
      midSpineNode,
      { tendonProx: 0.08, tendonDist: 0.08, pennation: 0.34, striationFreq: 14, intersections: 3 },
      s =>
        createSculptedFanGeometry({
          uSteps: 24,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = -0.168 + u * 0.336
            const tLat = (w + 1) * 0.5
            const z = s * (0.010 + tLat * 0.122)
            const wrap = Math.min(1, tLat * 0.95)
            const y = 0.068 * Math.cos(wrap * 1.12)
            const rectusSeg = (1 - tLat) * 0.19 * Math.cos(u * Math.PI * 6)
            const halfThick = (0.014 - 0.003 * tLat) * (1 + rectusSeg) * (1 - 0.36 * w * w)
            return {
              pos: [x, y, z],
              normal: [0, Math.cos(wrap * 1.12), s * Math.sin(wrap * 1.12)],
              halfThick,
            }
          },
        }),
    )

    // (7) Gluteus maximus & medius — coarse-fascicle pelvic extensor sweeping into iliotibial aponeurosis
    registerMusclePair(
      'glutes',
      12,
      pelvisNode,
      pelvisNode,
      { tendonProx: 0.12, tendonDist: 0.20, pennation: 0.18, striationFreq: 14 },
      s =>
        createSculptedFanGeometry({
          uSteps: 18,
          wSteps: 16,
          evalSurface: (u, w) => {
            const x = 0.068 - u * 0.182 + w * 0.026 * (1 - u)
            const z = s * (0.022 + u * 0.090 + w * 0.050 * (1 - 0.35 * u))
            const lat = Math.min(1, Math.abs(z) / 0.138)
            const dome = Math.sin(Math.PI * u) * (1 - 0.32 * w * w)
            const y = -0.058 - 0.026 * dome + 0.030 * Math.pow(lat, 1.55)
            const halfThick = (0.019 + 0.013 * dome) * (1 - 0.42 * w * w)
            return {
              pos: [x, y, z],
              normal: [-0.14, -Math.cos(lat * 0.8), s * Math.sin(lat * 0.8)],
              halfThick,
            }
          },
        }),
    )

    // (8) Quadriceps — bipennate Rectus femoris + sweeping Vastus lateralis + distal medial VMO teardrop
    registerMusclePair(
      'quads',
      14,
      thLNode,
      thRNode,
      { tendonProx: 0.10, tendonDist: 0.17, pennation: 0.38, striationFreq: 20 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 26,
          vSteps: 20,
          spine: u => [-0.024 - u * 0.376, 0.033 + 0.011 * Math.sin(Math.PI * u), s * 0.004],
          radii: u => {
            const rfBelly = Math.exp(-Math.pow((u - 0.44) / 0.34, 2))
            const vmoDistal = 0.32 * Math.exp(-Math.pow((u - 0.74) / 0.15, 2))
            return [0.017 + 0.024 * (rfBelly + vmoDistal), 0.026 + 0.027 * (rfBelly + vmoDistal)]
          },
          lobeMod: (u, th) => 1 + 0.12 * Math.cos(3 * th) * Math.sin(Math.PI * u),
        }),
    )

    // (9) Hamstrings — divided lateral Biceps femoris & medial Semitendinosus bellies
    registerMusclePair(
      'hamstrings',
      16,
      thLNode,
      thRNode,
      { tendonProx: 0.14, tendonDist: 0.20, pennation: 0.20, striationFreq: 18 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 24,
          vSteps: 18,
          spine: u => [-0.044 - u * 0.354, -0.031 - 0.009 * Math.sin(Math.PI * u), -s * 0.002],
          radii: u => {
            const belly = Math.exp(-Math.pow((u - 0.48) / 0.32, 2))
            return [0.014 + 0.020 * belly, 0.021 + 0.023 * belly]
          },
          lobeMod: (u, th) => 1 + 0.11 * Math.cos(2 * th) * Math.sin(Math.PI * u),
        }),
    )

    // (10) Calves — asymmetrical Medial & Lateral Gastrocnemius twin heads + Soleus + long Achilles tendon
    registerMusclePair(
      'calves',
      18,
      shkLNode,
      shkRNode,
      { tendonProx: 0.08, tendonDist: 0.36, pennation: 0.36, striationFreq: 18 },
      s =>
        createSculptedBellyGeometry({
          uSteps: 26,
          vSteps: 20,
          spine: u => [-0.020 - u * 0.372, -0.021 - 0.014 * Math.exp(-Math.pow((u - 0.31) / 0.22, 2)), 0],
          radii: u => {
            const gastroc = Math.exp(-Math.pow((u - 0.29) / 0.21, 2))
            const soleus = 0.46 * Math.exp(-Math.pow((u - 0.50) / 0.22, 2))
            return [0.008 + 0.023 * (gastroc + soleus), 0.009 + 0.028 * (gastroc + soleus)]
          },
          lobeMod: (u, th) =>
            u < 0.58 ? 1 + 0.14 * Math.cos(2 * th - s * 0.18) : 1 - 0.12 * Math.cos(2 * th),
        }),
    )

    // (10b) Synergistic Tibialis Anterior (anterolateral shin stabilizer during kick & wall plant)
    registerMusclePair(
      'calves',
      18,
      shkLNode,
      shkRNode,
      {
        tendonProx: 0.08,
        tendonDist: 0.32,
        pennation: 0.22,
        striationFreq: 14,
        secondaryBaseIdx: 14,
        secondaryWeight: 0.42,
      },
      s =>
        createSculptedBellyGeometry({
          uSteps: 20,
          vSteps: 14,
          spine: u => [-0.028 - u * 0.338, 0.016 * (1 - 0.55 * u), s * 0.009 * (1 - 0.4 * u)],
          radii: u => {
            const tibBelly = Math.exp(-Math.pow((u - 0.34) / 0.27, 2))
            return [0.007 + 0.011 * tibBelly, 0.008 + 0.012 * tibBelly]
          },
        }),
    )

    // (11) 3D Anatomical Heart (Cardiac Myocardium) inside translucent ribcage (left mediastinum -> apex cordis)
    const heartGeom = trackGeom(
      createSculptedBellyGeometry({
        uSteps: 24,
        vSteps: 22,
        spine: u => [-0.068 - u * 0.104, 0.016 + u * 0.028, -0.006 - u * 0.032],
        radii: u => {
          const ventFullness = Math.exp(-Math.pow((u - 0.38) / 0.34, 2))
          const atrialBase = 0.35 * Math.exp(-Math.pow((u - 0.14) / 0.14, 2))
          return [
            0.012 + 0.025 * (ventFullness + atrialBase) * (1 - 0.32 * u),
            0.014 + 0.029 * (ventFullness + atrialBase) * (1 - 0.28 * u),
          ]
        },
        lobeMod: (u, th) => {
          // Anterior/posterior interventricular sulcus dividing left and right ventricles
          const ivSulcus = 1 - 0.11 * Math.exp(-Math.pow(Math.sin(th - 0.35), 2) / 0.12) * Math.sin(Math.PI * u)
          return ivSulcus
        },
      }),
    )
    const { mat: heartMat, uniforms: heartUniforms } = createAnatomicalMuscleMaterial({
      tendonProx: 0.15, // fibrous valve ring & aortic/pulmonary root
      tendonDist: 0.02, // muscular left-ventricular apex
      pennation: 0.58,  // helical myocardial fiber sheets
      striationFreq: 18,
      isDark,
    })
    disposables.push(heartMat)
    const heartMesh = new THREE.Mesh(heartGeom, heartMat)
    heartMesh.renderOrder = 3
    heartMesh.userData = { groupId: 'heart' as SpotlightTargetIdV5 }
    thoraxNode.add(heartMesh)
    raycastTargets.push(heartMesh)

    // ========================================================================
    // 5. ORBIT, ZOOM, RESET & RAYCAST INTERACTION (PointerEvents + Wheel)
    // ========================================================================
    let azimuth = DEFAULT_ORBIT.azimuth
    let elevation = DEFAULT_ORBIT.elevation
    let distance = DEFAULT_ORBIT.distance
    const camTarget = new THREE.Vector3(0, 0, 0)
    let smoothedPelvisX = 0
    let smoothedPelvisZ = 0
    let initializedTarget = false

    const activePointers = new Map<number, { x: number; y: number }>()
    let pointerDownPos: { x: number; y: number } | null = null
    let lastPinchDist: number | null = null

    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()

    const pickMuscleAtClient = (clientX: number, clientY: number): SpotlightTargetIdV5 | null => {
      const rect = renderer.domElement.getBoundingClientRect()
      if (rect.width < 4 || rect.height < 4) return null
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(ndc, camera)
      const hits = raycaster.intersectObjects(raycastTargets, false)
      if (!hits.length) return null
      return (hits[0].object.userData?.groupId as SpotlightTargetIdV5 | undefined) ?? null
    }

    const dom = renderer.domElement

    const onPointerDown = (e: PointerEvent) => {
      dom.setPointerCapture(e.pointerId)
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (activePointers.size === 1) {
        pointerDownPos = { x: e.clientX, y: e.clientY }
        setIsDragging(true)
      } else if (activePointers.size === 2) {
        const pts = Array.from(activePointers.values())
        lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      }
      needsRenderRef.current = true
    }

    const onPointerMove = (e: PointerEvent) => {
      const prev = activePointers.get(e.pointerId)
      if (prev) {
        const dx = e.clientX - prev.x
        const dy = e.clientY - prev.y
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })

        if (activePointers.size === 1) {
          azimuth -= dx * 0.0075
          elevation = Math.max(-1.28, Math.min(1.38, elevation + dy * 0.0065))
          needsRenderRef.current = true
        } else if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values())
          const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
          if (lastPinchDist && lastPinchDist > 8) {
            distance = Math.max(1.15, Math.min(4.2, distance * (lastPinchDist / Math.max(8, d))))
            needsRenderRef.current = true
          }
          lastPinchDist = d
        }
        return
      }

      // Hover raycast when not dragging (skip while swimmer is absent!)
      const hit = swimmerWorld.visible ? pickMuscleAtClient(e.clientX, e.clientY) : null
      dom.style.cursor = hit ? 'pointer' : 'grab'
      if (hoveredRef.current !== hit) {
        hoveredRef.current = hit
        setHoveredMuscle(hit)
        if (!lockedRef.current) {
          onHighlightRef.current(hit, false)
        }
        needsRenderRef.current = true
      }
    }

    const finishPointer = (e: PointerEvent) => {
      if (dom.hasPointerCapture(e.pointerId)) {
        dom.releasePointerCapture(e.pointerId)
      }
      activePointers.delete(e.pointerId)
      if (activePointers.size < 2) lastPinchDist = null
      if (activePointers.size === 0) {
        setIsDragging(false)
        if (pointerDownPos && Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) < 5) {
          const hit = swimmerWorld.visible ? pickMuscleAtClient(e.clientX, e.clientY) : null
          if (hit && lockedRef.current && highlightedRef.current === hit) {
            lockedRef.current = false
            onHighlightRef.current(null, false)
          } else if (hit) {
            lockedRef.current = true
            onHighlightRef.current(hit, true)
          } else {
            lockedRef.current = false
            onHighlightRef.current(null, false)
          }
          needsRenderRef.current = true
        }
        pointerDownPos = null
      }
    }

    const onPointerLeave = () => {
      if (activePointers.size === 0 && hoveredRef.current !== null) {
        hoveredRef.current = null
        setHoveredMuscle(null)
        if (!lockedRef.current) {
          onHighlightRef.current(null, false)
        }
        needsRenderRef.current = true
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const factor = Math.exp(e.deltaY * 0.0011)
      distance = Math.max(1.15, Math.min(4.2, distance * factor))
      needsRenderRef.current = true
    }

    const onDoubleClick = () => {
      azimuth = DEFAULT_ORBIT.azimuth
      elevation = DEFAULT_ORBIT.elevation
      distance = DEFAULT_ORBIT.distance
      lockedRef.current = false
      onHighlightRef.current(null, false)
      needsRenderRef.current = true
    }

    dom.addEventListener('pointerdown', onPointerDown)
    dom.addEventListener('pointermove', onPointerMove)
    dom.addEventListener('pointerup', finishPointer)
    dom.addEventListener('pointercancel', finishPointer)
    dom.addEventListener('pointerleave', onPointerLeave)
    dom.addEventListener('wheel', onWheel, { passive: false })
    dom.addEventListener('dblclick', onDoubleClick)

    // 6. Responsive ResizeObserver & Live Theme MutationObserver
    const updateSize = () => {
      const w = Math.max(1, container.clientWidth)
      const h = Math.max(1, container.clientHeight)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      needsRenderRef.current = true
    }
    updateSize()
    const resizeObs = new ResizeObserver(updateSize)
    resizeObs.observe(container)

    const syncTheme = () => {
      const nextDark = detectDarkTheme()
      if (nextDark === isDark) return
      isDark = nextDark
      scene.background = isDark ? bgDark : bgLight
      hemiLight.intensity = isDark ? 1.05 : 1.25
      keyLight.intensity = isDark ? 1.35 : 1.15
      waterMat.uniforms.uBaseColor.value.copy(isDark ? waterBaseDark : waterBaseLight)
      waterMat.uniforms.uRimColor.value.copy(isDark ? waterRimDark : waterRimLight)
      waterMat.uniforms.uBaseOpacity.value = isDark ? 0.22 : 0.28
      gridMat.color.setHex(isDark ? 0x355063 : 0x8ea7b8)
      wallSlabMat.color.setHex(isDark ? 0x1e242b : 0xdde4ec)
      wallMarkMat.color.setHex(isDark ? 0x465c70 : 0x677e94)
      wallLineMat.color.setHex(isDark ? 0x364958 : 0x95aab9)
      floorMarkMat.color.setHex(isDark ? 0x2f4354 : 0x8aa2b5)
      floorMarkMat.opacity = isDark ? 0.46 : 0.42
      boneMat.color.setHex(isDark ? 0x5c616b : 0xd5d2c9)
      ribCageMat.color.setHex(isDark ? 0x5c616b : 0xd5d2c9)
      shellMat.color.setHex(isDark ? 0x8a96a6 : 0x6b7685)
      shellMat.opacity = isDark ? 0.11 : 0.12
      capMat.color.setHex(isDark ? 0x2b3038 : 0x47505e)
      goggleLensMat.color.setHex(isDark ? 0x162430 : 0x2a3b4c)
      heartUniforms.uTendonColor.value.setHex(isDark ? 0x9aa4b2 : 0xdad5ca)
      for (let i = 0; i < muscleMeshes.length; i++) {
        muscleMeshes[i].uniforms.uTendonColor.value.setHex(isDark ? 0x9aa4b2 : 0xdad5ca)
      }
      needsRenderRef.current = true
    }
    const themeObs = new MutationObserver(syncTheme)
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })

    // Reusable math scratch objects (zero per-frame allocations!)
    const tmpVecA = new THREE.Vector3()
    const tmpVecB = new THREE.Vector3()
    const tmpMid = new THREE.Vector3()
    const tmpDir = new THREE.Vector3()
    const upY = new THREE.Vector3(0, 1, 0)
    const qPelvis = new THREE.Quaternion()
    const qThorax = new THREE.Quaternion()
    const qMid = new THREE.Quaternion()
    const qTmp = new THREE.Quaternion()
    const tmpColor = new THREE.Color()

    let lastSegmentId = -1

    const applySampleToRig = (
      s: Swm5Sample,
      activeSpotlight: SpotlightTargetIdV5 | null,
      dtSec: number,
      fadeAlpha: number,
      wallClockSec: number,
    ) => {
      const p = s.points3d
      const q = s.quatsXyzw

      // Exact M = diag(1, -1, 1) world & SO(3) conjugation:
      //   p_scene = (x_s, -y_s, +z_s),  q_scene = (-qx, +qy, -qz, +qw) (det = +1, zero L/R mirroring!)
      const pelX = 0.5 * (p[33] + p[36])
      const pelY = -0.5 * (p[34] + p[37])
      const pelZ = 0.5 * (p[35] + p[38])

      const shX = 0.5 * (p[15] + p[18])
      const shY = -0.5 * (p[16] + p[19])
      const shZ = 0.5 * (p[17] + p[20])

      qPelvis.set(-q[0], q[1], -q[2], q[3])
      qThorax.set(-q[4], q[5], -q[6], q[7])
      qMid.slerpQuaternions(qPelvis, qThorax, 0.5)

      pelvisNode.position.set(pelX, pelY, pelZ)
      pelvisNode.quaternion.copy(qPelvis)

      thoraxNode.position.set(shX, shY, shZ)
      thoraxNode.quaternion.copy(qThorax)

      // Mid-spine node + dynamic core length scaling along spine arc
      const spineDx = shX - pelX
      const spineDy = shY - pelY
      const spineDz = shZ - pelZ
      const spineDist = Math.hypot(spineDx, spineDy, spineDz) || 0.52
      midSpineNode.position.set(0.5 * (pelX + shX), 0.5 * (pelY + shY), 0.5 * (pelZ + shZ))
      midSpineNode.quaternion.copy(qMid)
      midSpineNode.scale.set(spineDist / 0.52, 1, 1)

      // Head node at shoulder midpoint
      headNode.position.set(shX, shY, shZ)
      headNode.quaternion.set(-q[8], q[9], -q[10], q[11])

      // Limb bone nodes (exact M @ R @ M quaternions!)
      uaLNode.position.set(p[15], -p[16], p[17])
      uaLNode.quaternion.set(-q[12], q[13], -q[14], q[15])

      faLNode.position.set(p[21], -p[22], p[23])
      faLNode.quaternion.set(-q[16], q[17], -q[18], q[19])

      uaRNode.position.set(p[18], -p[19], p[20])
      uaRNode.quaternion.set(-q[20], q[21], -q[22], q[23])

      faRNode.position.set(p[24], -p[25], p[26])
      faRNode.quaternion.set(-q[24], q[25], -q[26], q[27])

      thLNode.position.set(p[33], -p[34], p[35])
      thLNode.quaternion.set(-q[28], q[29], -q[30], q[31])

      shkLNode.position.set(p[39], -p[40], p[41])
      shkLNode.quaternion.set(-q[32], q[33], -q[34], q[35])

      ftLNode.position.set(p[45], -p[46], p[47])
      ftLNode.quaternion.set(-q[36], q[37], -q[38], q[39])

      thRNode.position.set(p[36], -p[37], p[38])
      thRNode.quaternion.set(-q[40], q[41], -q[42], q[43])

      shkRNode.position.set(p[42], -p[43], p[44])
      shkRNode.quaternion.set(-q[44], q[45], -q[46], q[47])

      ftRNode.position.set(p[48], -p[49], p[50])
      ftRNode.quaternion.set(-q[48], q[49], -q[50], q[51])

      // Endpoint-locked bone shafts
      for (const seg of endpointLimbs) {
        const a3 = seg.jA * 3
        const b3 = seg.jB * 3
        tmpVecA.set(p[a3], -p[a3 + 1], p[a3 + 2])
        tmpVecB.set(p[b3], -p[b3 + 1], p[b3 + 2])
        tmpMid.addVectors(tmpVecA, tmpVecB).multiplyScalar(0.5)
        tmpDir.subVectors(tmpVecB, tmpVecA)
        const len = Math.max(1e-4, tmpDir.length())
        tmpDir.divideScalar(len)
        qTmp.setFromUnitVectors(upY, tmpDir)

        seg.boneMesh.position.copy(tmpMid)
        seg.boneMesh.quaternion.copy(qTmp)
        seg.boneMesh.scale.set(seg.rBone, len, seg.rBone)
      }

      // Condyle spheres
      for (let i = 0; i < condyleJoints.length; i++) {
        const j3 = condyleJoints[i].idx * 3
        condyleMeshes[i].position.set(p[j3], -p[j3 + 1], p[j3 + 2])
      }

      // Vertebral discs along curved spine (+0.022 dorsal arch in +Y_scene)
      for (let i = 0; i < vertebraeMeshes.length; i++) {
        const t = (i + 0.5) / vertebraeMeshes.length
        vertebraeMeshes[i].position.set(
          pelX + spineDx * t,
          pelY + spineDy * t + 0.022 * Math.sin(Math.PI * t),
          pelZ + spineDz * t,
        )
        vertebraeMeshes[i].quaternion.slerpQuaternions(qPelvis, qThorax, t)
      }

      // Update muscle materials: striated belly + collagenous tendons + uncertainty desaturation + spotlight
      const occMult = s.occluded ? 0.84 : 1.0
      for (let i = 0; i < muscleMeshes.length; i++) {
        const entry = muscleMeshes[i]
        const primAct = s.muscles20[entry.pairIndex] ?? 0
        const secAct =
          entry.secondaryIndex !== undefined ? (s.muscles20[entry.secondaryIndex] ?? 0) : primAct
        const wSec = entry.secondaryWeight ?? 0
        const act = (1 - wSec) * primAct + wSec * secAct
        const unc = s.unc20[entry.pairIndex] ?? 0
        entry.uniforms.uActivation.value = act
        const { r, g, b, alpha } = muscleThermalRgba(act, unc, isDark)
        const mat = entry.mesh.material

        const isSpot = activeSpotlight !== null
        const isMine = activeSpotlight === entry.groupId

        if (isSpot && !isMine) {
          mat.color.setRGB(isDark ? 0.24 : 0.62, isDark ? 0.27 : 0.65, isDark ? 0.31 : 0.70)
          mat.emissive.setRGB(0, 0, 0)
          mat.opacity = 0.22 * fadeAlpha * occMult
          mat.depthWrite = false
          entry.mesh.renderOrder = 2
        } else {
          tmpColor.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
          // Subtle physical underwater depth absorption on submerged parent nodes (leaves aerial recovery crisp!)
          const parentY = entry.mesh.parent ? entry.mesh.parent.position.y : 0
          const subDepth = Math.max(0, -parentY - 0.04)
          if (subDepth > 0) {
            const fogW = Math.min(0.18, 1 - Math.exp(-0.55 * subDepth))
            tmpColor.lerp(isDark ? depthTintDark : depthTintLight, fogW)
          }
          mat.color.copy(tmpColor)
          const glow = isMine ? 0.26 : Math.max(0, (act - 0.40) * 0.26 * (1 - 0.7 * unc))
          mat.emissive.copy(tmpColor).multiplyScalar(glow * fadeAlpha)
          mat.opacity = (isMine ? 0.99 : alpha) * fadeAlpha * occMult
          mat.depthWrite = true
          entry.mesh.renderOrder = isMine ? 3 : 2
        }

        // Physiological isometric/concentric belly radial expansion on activation
        const bulge = 1 + 0.14 * act
        entry.mesh.scale.set(1, entry.baseScaleY * bulge, entry.baseScaleZ * bulge)
      }

      // Update 3D Anatomical Heart (pulsing at live Oura BPM & shaded by %HRR intensity)
      const cardiac = evaluateLiveCardiacState(currentBpmRef.current)
      const isSpotAny = activeSpotlight !== null
      const isHeartSpot = activeSpotlight === 'heart'
      ribCageMat.opacity = (isHeartSpot ? 0.14 : isDark ? 0.36 : 0.42) * fadeAlpha
      const beatClock = isPlayingRef.current ? s.mediaTime : wallClockSec
      const beatPhase = (((beatClock * cardiac.bpm) / 60) % 1 + 1) % 1
      const systole =
        Math.exp(-Math.pow((beatPhase - 0.16) / 0.10, 2)) +
        0.30 * Math.exp(-Math.pow((beatPhase - 0.42) / 0.12, 2))
      const heartAct = Math.max(0.32, Math.min(1, 0.28 + 0.72 * cardiac.hrrFrac))
      heartUniforms.uActivation.value = heartAct
      if (isSpotAny && !isHeartSpot) {
        heartMat.color.setRGB(isDark ? 0.26 : 0.60, isDark ? 0.25 : 0.60, isDark ? 0.28 : 0.64)
        heartMat.emissive.setRGB(0, 0, 0)
        heartMat.opacity = 0.20 * fadeAlpha * occMult
        heartMat.depthWrite = false
        heartMesh.renderOrder = 2
      } else {
        const hCol = muscleThermalRgba(Math.min(1, heartAct + 0.10 * systole), 0, isDark)
        tmpColor.setRGB(hCol.r / 255, hCol.g / 255, hCol.b / 255, THREE.SRGBColorSpace)
        heartMat.color.copy(tmpColor)
        const heartGlow = (isHeartSpot ? 0.34 : 0.16) + 0.14 * systole
        heartMat.emissive.copy(tmpColor).multiplyScalar(heartGlow * fadeAlpha)
        heartMat.opacity = (isHeartSpot ? 0.99 : 0.88) * fadeAlpha * occMult
        heartMat.depthWrite = true
        heartMesh.renderOrder = isHeartSpot ? 4 : 3
      }
      const beatScale = 1 + 0.068 * systole
      heartMesh.scale.set(1 - 0.025 * systole, beatScale, beatScale)

      // Frame-rate-invariant camera follow EMA (tau = 0.12s), resetting cleanly on chapter cuts
      const scenePelvisX = pelX
      const scenePelvisZ = pelZ
      const segCut = lastSegmentId !== -1 && s.segmentId !== lastSegmentId
      lastSegmentId = s.segmentId
      if (!initializedTarget || segCut || Math.abs(scenePelvisX - smoothedPelvisX) > 1.2) {
        smoothedPelvisX = scenePelvisX
        smoothedPelvisZ = scenePelvisZ
        initializedTarget = true
      } else {
        const camAlpha = 1 - Math.exp(-Math.min(0.1, Math.max(0.001, dtSec)) / 0.12)
        smoothedPelvisX += (scenePelvisX - smoothedPelvisX) * camAlpha
        smoothedPelvisZ += (scenePelvisZ - smoothedPelvisZ) * camAlpha
      }

      camTarget.set(smoothedPelvisX, -0.04, smoothedPelvisZ)

      // Clip water plane & world-anchored 0.5m grid ticks cleanly at the x = 0 pool bulkhead wall!
      const waterLeft = Math.max(0, smoothedPelvisX - 2.8)
      const waterRight = smoothedPelvisX + 2.8
      const waterSpan = Math.max(0.4, waterRight - waterLeft)
      waterMesh.position.set(0.5 * (waterLeft + waterRight), 0, 0)
      waterMesh.scale.set(waterSpan / 5.6, 1, 1)
      waterMat.uniforms.uCenterX.value = smoothedPelvisX
      waterMat.uniforms.uCenterZ.value = smoothedPelvisZ
      waterMat.uniforms.uTime.value = s.mediaTime

      // Surface-breach meniscus & wake rings (8 anatomical breach probes, zero per-frame allocations)
      const breachJoints = [0, 7, 8, 9, 10, 17, 18, 19]
      for (let b = 0; b < 8; b++) {
        const j3 = breachJoints[b] * 3
        const bx = Math.max(0.02, p[j3])
        const by = -p[j3 + 1]
        const bz = p[j3 + 2]
        const distSurf = Math.abs(by)
        const bw = distSurf < 0.135 ? fadeAlpha * (1 - distSurf / 0.135) * (1 - distSurf / 0.135) : 0
        breachUniforms[b].set(bx, 0, bz, bw)
      }

      const baseTickX = Math.floor((smoothedPelvisX - 2.5) * 2) * 0.5
      const zMin = -1.0
      const zMax = 1.0
      for (let i = 0; i < N_GRID_TICKS; i++) {
        const tx = baseTickX + i * 0.5
        const o = i * 6
        if (tx >= -0.001 && tx <= waterRight) {
          const cx = Math.max(0.003, tx)
          gridArray[o] = cx; gridArray[o + 1] = 0.001; gridArray[o + 2] = zMin
          gridArray[o + 3] = cx; gridArray[o + 4] = 0.001; gridArray[o + 5] = zMax
        } else {
          gridArray[o] = 0; gridArray[o + 1] = 0; gridArray[o + 2] = 0
          gridArray[o + 3] = 0; gridArray[o + 4] = 0; gridArray[o + 5] = 0
        }
      }
      const laneOff = N_GRID_TICKS * 6
      gridArray[laneOff] = waterLeft; gridArray[laneOff + 1] = 0.001; gridArray[laneOff + 2] = zMin
      gridArray[laneOff + 3] = waterRight; gridArray[laneOff + 4] = 0.001; gridArray[laneOff + 5] = zMin
      gridArray[laneOff + 6] = waterLeft; gridArray[laneOff + 7] = 0.001; gridArray[laneOff + 8] = zMax
      gridArray[laneOff + 9] = waterRight; gridArray[laneOff + 10] = 0.001; gridArray[laneOff + 11] = zMax
      gridPosAttr.needsUpdate = true

      // Update 96 world-indexed FINA anti-wave lane floats for 18.0 m pool ([0..5m] & [13..18m] turn zones, 5m/13m collars)
      const farZoneStartM = POOL_LENGTH_M - 5.0 // 13.0 m in an 18.0 m pool
      const farCollarIdx = Math.round(farZoneStartM / 0.125) - 1 // kIdx = 103
      const clampedPoolRight = Math.min(POOL_LENGTH_M, waterRight)
      floatMat.opacity = (isDark ? 0.76 : 0.82) * fadeAlpha
      cRopeZone.setHex(isDark ? 0x9e6b14 : 0xb37400)
      cRopeCollar.setHex(isDark ? 0xf4f4f5 : 0x111318)
      cRopeAltA.setHex(isDark ? 0x26282e : 0xdce0e6)
      cRopeAltB.setHex(isDark ? 0x4b5563 : 0x8892a2)
      const kFloatStart = Math.max(0, Math.floor((smoothedPelvisX - 2.9) / 0.125))
      let floatInst = 0
      for (const zRope of [-1.0, 1.0]) {
        for (let i = 0; i < N_FLOATS_PER_SIDE; i++) {
          const kIdx = kFloatStart + i
          const fx = (kIdx + 0.5) * 0.125
          const endFade = Math.min(
            1,
            (fx - (smoothedPelvisX - 2.9)) / 0.45,
            (smoothedPelvisX + 2.9 - fx) / 0.45,
          )
          const sc = fx <= clampedPoolRight && endFade > 0.02 ? endFade : 0
          tmpFloatMat4.makeScale(sc > 0 ? 1 : 0, sc, sc)
          tmpFloatMat4.setPosition(fx, 0.002, zRope)
          laneRopes.setMatrixAt(floatInst, tmpFloatMat4)
          const isCollar = kIdx === 39 || kIdx === farCollarIdx
          const inTurnZone = fx < 5.0 || fx > farZoneStartM
          const rCol = isCollar
            ? cRopeCollar
            : inTurnZone
              ? cRopeZone
              : Math.floor(fx * 2) % 2 === 0
                ? cRopeAltA
                : cRopeAltB
          laneRopes.setColorAt(floatInst, rCol)
          floatInst++
        }
      }
      laneRopes.instanceMatrix.needsUpdate = true
      if (laneRopes.instanceColor) laneRopes.instanceColor.needsUpdate = true

      // Smooth architectural distance fade for x = 0 turn bulkhead & world-fixed FINA floor T-line (z = 0)
      const wallAlpha = Math.max(0, Math.min(1, (3.8 - smoothedPelvisX) / 1.35))
      wallGroup.visible = wallAlpha > 0.005
      if (wallGroup.visible) {
        wallGroup.position.z = 0
        wallSlabMat.opacity = (isDark ? 0.88 : 0.92) * wallAlpha
        wallMarkMat.opacity = 0.72 * wallAlpha
        wallLineMat.opacity = (isDark ? 0.42 : 0.48) * wallAlpha
      }
      const stripeLeft = Math.max(2.00, smoothedPelvisX - 2.6)
      const stripeRight = Math.max(stripeLeft + 0.05, smoothedPelvisX + 2.6)
      floorStripeMesh.visible = smoothedPelvisX + 2.6 > 2.02
      if (floorStripeMesh.visible) {
        const sLen = stripeRight - stripeLeft
        floorStripeMesh.position.set(0.5 * (stripeLeft + stripeRight), -1.50, 0)
        floorStripeMesh.scale.set(sLen, 1, 1)
      }
      floorTCrossMesh.visible = Math.abs(smoothedPelvisX - 2.0) < 3.2
    }

    // 7. Render Loop (60-120Hz when playing/fading/interacting, 0% idle GPU when paused & still)
    let rafId = 0
    let lastRenderedMediaTime = -1
    let lastRenderedPresent: boolean | null = null
    let lastSpotlight: SpotlightTargetIdV5 | null = null
    let lastTickPerf = performance.now()
    let presenceFade = 0 // linear 0..1 ramped over 130ms in / 200ms out

    const tick = (nowPerf: number) => {
      rafId = window.requestAnimationFrame(tick)
      const dtSec = Math.min(0.08, Math.max(0.001, (nowPerf - lastTickPerf) / 1000))
      lastTickPerf = nowPerf

      const liveSample = getLiveSampleRef.current ? getLiveSampleRef.current() : latestSampleRef.current
      const curSample = liveSample ?? latestSampleRef.current
      const isPresent = Boolean(curSample?.present)
      const activeSpot = isPresent ? (highlightedRef.current ?? hoveredRef.current ?? null) : null
      const heartPulseActive = isPresent && activeSpot === 'heart'

      // Smooth C^2 presence fade (130ms fade-in, 200ms fade-out; snap immediately when paused!)
      const targetFade = isPresent ? 1 : 0
      const prevFade = presenceFade
      if (!isPlayingRef.current) {
        presenceFade = targetFade
      } else if (presenceFade < targetFade) {
        presenceFade = Math.min(1, presenceFade + dtSec / 0.13)
      } else if (presenceFade > targetFade) {
        presenceFade = Math.max(0, presenceFade - dtSec / 0.20)
      }
      const isFading = Math.abs(presenceFade - prevFade) > 1e-4

      if (curSample && curSample.mediaTime !== lastRenderedMediaTime) {
        needsRenderRef.current = true
        lastRenderedMediaTime = curSample.mediaTime
      }
      if (isPresent !== lastRenderedPresent) {
        needsRenderRef.current = true
        lastRenderedPresent = isPresent
        if (!isPresent && hoveredRef.current !== null) {
          hoveredRef.current = null
          setHoveredMuscle(null)
        }
      }
      if (activeSpot !== lastSpotlight || isFading || heartPulseActive) {
        needsRenderRef.current = true
        lastSpotlight = activeSpot
      }

      if (!needsRenderRef.current && !isPlayingRef.current && activePointers.size === 0) {
        return
      }
      needsRenderRef.current = false

      // Quintic/cubic C^2 fade curve on swimmer materials; empty pool waterline stays calm & visible!
      const fadeAlpha = presenceFade * presenceFade * (3 - 2 * presenceFade)
      const showSwimmer = fadeAlpha > 0.005
      swimmerWorld.visible = showSwimmer
      const baseShellOp = isDark ? 0.11 : 0.12
      shellMat.opacity = baseShellOp * fadeAlpha
      boneMat.transparent = fadeAlpha < 0.995
      boneMat.opacity = fadeAlpha
      capMat.transparent = fadeAlpha < 0.995
      capMat.opacity = fadeAlpha
      goggleLensMat.transparent = fadeAlpha < 0.995
      goggleLensMat.opacity = fadeAlpha

      if (showSwimmer && curSample && isPresent) {
        applySampleToRig(curSample, activeSpot, dtSec, fadeAlpha, nowPerf * 0.001)
      } else {
        for (let b = 0; b < 8; b++) breachUniforms[b].w = 0
        if (showSwimmer) {
          // Fading out: smoothly attenuate existing muscle opacities without moving pose or camera
          heartMat.opacity = Math.min(heartMat.opacity, fadeAlpha)
          for (let i = 0; i < muscleMeshes.length; i++) {
            const mat = muscleMeshes[i].mesh.material
            mat.opacity = Math.min(mat.opacity, fadeAlpha)
          }
        }
      }

      const cosEl = Math.cos(elevation)
      camera.position.set(
        camTarget.x + distance * cosEl * Math.sin(azimuth),
        camTarget.y + distance * Math.sin(elevation),
        camTarget.z + distance * cosEl * Math.cos(azimuth),
      )
      camera.lookAt(camTarget)
      renderer.render(scene, camera)
    }
    rafId = window.requestAnimationFrame(tick)

    return () => {
      window.cancelAnimationFrame(rafId)
      resizeObs.disconnect()
      themeObs.disconnect()
      dom.removeEventListener('pointerdown', onPointerDown)
      dom.removeEventListener('pointermove', onPointerMove)
      dom.removeEventListener('pointerup', finishPointer)
      dom.removeEventListener('pointercancel', finishPointer)
      dom.removeEventListener('pointerleave', onPointerLeave)
      dom.removeEventListener('wheel', onWheel)
      dom.removeEventListener('dblclick', onDoubleClick)
      for (const d of disposables) d.dispose()
      renderer.dispose()
      if (dom.parentNode === container) {
        container.removeChild(dom)
      }
    }
  }, [])

  const isPresent = Boolean(sample?.present)
  const activeSpotId = isPresent ? (highlightedMuscle ?? hoveredMuscle) : null
  const isHeartHud = activeSpotId === 'heart'
  const liveCardiacHud = isHeartHud ? evaluateLiveCardiacState(currentBpm) : null
  const spotMeta =
    activeSpotId && activeSpotId !== 'heart' ? MUSCLE_GROUPS_V5.find(m => m.id === activeSpotId) : undefined
  const spotIdx =
    activeSpotId && activeSpotId !== 'heart' ? MUSCLE_GROUPS_V5.findIndex(m => m.id === activeSpotId) : -1
  const spotL = spotIdx >= 0 && sample ? Math.round((sample.muscles20[spotIdx * 2] ?? 0) * 100) : 0
  const spotR = spotIdx >= 0 && sample ? Math.round((sample.muscles20[spotIdx * 2 + 1] ?? 0) * 100) : 0
  const spotUnc =
    spotIdx >= 0 && sample
      ? Math.round(0.5 * ((sample.unc20[spotIdx * 2] ?? 0) + (sample.unc20[spotIdx * 2 + 1] ?? 0)) * 100)
      : 0
  const spotFiber =
    spotMeta && sample
      ? evaluateFiberRecruitment(
          spotMeta,
          sample.muscles20[spotIdx * 2] ?? 0,
          sample.muscles20[spotIdx * 2 + 1] ?? 0,
          sample.phase,
        )
      : null

  return (
    <div
      ref={containerRef}
      className={`swim-v5-webgl${isDragging ? ' is-dragging' : ''}`}
      role="img"
      aria-label="Interactive 3D anatomical WebGL2 model in 18 m pool (drag to orbit, scroll to zoom, double-click to reset)"
    >
      {!isPresent && sample && (
        <div className="swim-v5-webgl-hud is-absent">
          <span>Off-screen · 5.5–18 m pool (Oura HR est.)</span>
        </div>
      )}
      {isPresent && isHeartHud && liveCardiacHud && (
        <div className="swim-v5-webgl-hud">
          <span>Heart · Cardiac myocardium</span>
          <b>
            {liveCardiacHud.bpm} bpm · {liveCardiacHud.hrrPct}% HRR
          </b>
          <i className={`swim-v5-hud-fiber is-${liveCardiacHud.zoneClass}`}>{liveCardiacHud.zoneShort}</i>
        </div>
      )}
      {isPresent && spotMeta && sample && (
        <div className="swim-v5-webgl-hud">
          <span>{spotMeta.label}</span>
          <b>
            L {spotL}% · R {spotR}%
          </b>
          {spotUnc > 0 && <em>±{spotUnc}%</em>}
          {spotFiber && <i className={`swim-v5-hud-fiber is-${spotFiber.dominant}`}>{spotFiber.shortBadge}</i>}
        </div>
      )}
      {isPresent && (
        <div className="swim-v5-webgl-scale" aria-hidden="true">
          <span>0%</span>
          <i />
          <span>100%</span>
        </div>
      )}
    </div>
  )
}
