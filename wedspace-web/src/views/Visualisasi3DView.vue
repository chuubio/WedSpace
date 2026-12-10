<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { createCompatibleGLTFLoader } from '../utils/workspace3d/GltfCompatibility'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { useAuthStore } from '../stores/auth'
import TopToolbar3D from '../components/workspace3d/TopToolbar3D.vue'
import LeftPanel3D from '../components/workspace3d/LeftPanel3D.vue'
import RightPanel3D from '../components/workspace3d/RightPanel3D.vue'
import NotesPanel from '../components/editor/NotesPanel.vue'
import SavedRecommendationPanel from '../components/editor/SavedRecommendationPanel.vue'
import BulkArrangementPanel from '../components/editor/BulkArrangementPanel.vue'
import UnsavedLeaveModal from '../components/UnsavedLeaveModal.vue'
import { computeGroupPivot, computeGroupMove, computeGroupRotation, computeGroupDuplicate } from '../utils/groupTransform'
import { computeGhostInstanceTransforms } from '../utils/bulkArrangement'
import { isEditableTarget } from '../utils/marqueeSelection'
import { generateProceduralAsset, createNotePin3D } from '../utils/proceduralAssets'
import {
  buildWallGroup,
  buildCeilingGroup,
  buildPrimitiveGroup,
  buildStandardMaterial,
  evictUnusedPbrTextures,
  DEFAULT_WALL_THICKNESS,
  clampWallPointToVenue,
  clampWallGeometryToVenue,
  validateWallOpenings,
} from '../utils/workspace3d/WallGeometry'
import {
  markAsCachedModel,
  safeDisposeMaterial,
  disposeObject3D,
  disposeGltfCache,
} from '../utils/workspace3d/ResourceManager'
import {
  isSupportedModelFormat,
  resolveItemModelSource,
  classifyModelLoadError,
  createModelLoadTracker,
} from '../utils/workspace3d/ModelLoadFeedback'
import { normalizeLoadedModel } from '../utils/workspace3d/ModelNormalize'
import {
  clampPosisiItem,
  normalisasiRotasi,
  reclampItemsUntukVenue,
  hitungFootprintItem,
} from '../utils/layoutBounds'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
import { API_URL as API, API_BASE } from '../config/api'

// Data State
const memuat = ref(true)
const menyimpan = ref(false)
const updatingVenue = ref(false)
const isDirty = ref(false)
const error = ref('')
const errorSimpan = ref('')
const pesanSukses = ref('')
const modelLoadWarnings = ref([])
const modelWarningBanner = ref('')
const modelWarningDismissed = ref(false)
const modelStatusMap = ref({})
let lastModelWarningSignature = ''

const dataRancangan = ref(null)
const items = ref([])
const elements = ref([]) // Design3DElements: walls, doors, windows, ceiling, primitives
const notes = ref([])

const THEME_PREF_KEY = 'wedspace_3d_theme'
const THEME_BG_LIGHT = '#BABAB5'
const THEME_BG_DARK = '#3E3E4A'
const savedLocalTheme = typeof window !== 'undefined' ? localStorage.getItem(THEME_PREF_KEY) : null
const themeMode = ref(savedLocalTheme === 'dark' ? 'dark' : 'light')
const isDarkMode = computed(() => themeMode.value === 'dark')

const sceneSettings = ref({
  themeMode: themeMode.value,
  backgroundColor: themeMode.value === 'dark' ? THEME_BG_DARK : THEME_BG_LIGHT,
  floor: { color: '#EDE4D8', roughness: 0.45, texturePreset: 'marble', textureScale: 1.5, textureRotation: 0 },
  lighting: { preset: 'day', ambientIntensity: 0.75, directionalIntensity: 1.3, shadowsEnabled: true },
  quality: 'high',
})

// UI & Tools State
const canvasContainer = ref(null)
const activeTool = ref('select') // 'select'|'hand'|'translate'|'rotate'|'scale'|'wall'|'door'|'window'
const activeViewPreset = ref('perspective')
const showGrid = ref(true)
const selectedRef = ref(null) // { kind: 'item'|'element', id } (objek fokus utama)
const selectedRefs = ref([]) // Array<{ kind: 'item'|'element', id }> untuk multi-seleksi Shift+Klik
const selectedNote = ref(null)
const isDesktopInit = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
const leftPanelOpen = ref(isDesktopInit)
const rightPanelOpen = ref(isDesktopInit)
const activeRightDrawer = ref(null) // null | 'notes' | 'recommendations' | 'bulk'
const bulkPlacementActive = ref(false)
const bulkCursorPos = ref(null)
const bulkCursorOnFloor = ref(false)
const bulkPanelRef = ref(null)

function toggleLeftPanel() {
  leftPanelOpen.value = !leftPanelOpen.value
  if (leftPanelOpen.value && typeof window !== 'undefined' && window.innerWidth < 1024) {
    rightPanelOpen.value = false
    activeRightDrawer.value = null
  }
}

function toggleRightPanel() {
  rightPanelOpen.value = !rightPanelOpen.value
  if (rightPanelOpen.value && typeof window !== 'undefined' && window.innerWidth < 1024) {
    leftPanelOpen.value = false
  }
}

function toggleRightDrawer(drawer) {
  activeRightDrawer.value = activeRightDrawer.value === drawer ? null : drawer
  if (activeRightDrawer.value) {
    rightPanelOpen.value = true
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      leftPanelOpen.value = false
    }
  }
}

// Wall Drawing Live Preview State
const wallChainPoints = ref([]) // [{ x, z }] in meters
const wallHoverPoint = ref(null) // { x, z } in meters

// Undo / Redo History
const historyPast = ref([])
const historyFuture = ref([])
const MAX_HISTORY = 40

const rancangan = computed(() => dataRancangan.value || {})
const proyek = computed(() => dataRancangan.value?.proyek || dataRancangan.value?.Project || {})
const venueW = computed(() => Math.max(2, Number(proyek.value?.panjang_venue || 15)))
const venueD = computed(() => Math.max(2, Number(proyek.value?.lebar_venue || 10)))
const hasCeiling = computed(() => elements.value.some((e) => e.element_type === 'ceiling'))
const canUndo = computed(() => historyPast.value.length > 0)
const canRedo = computed(() => historyFuture.value.length > 0)

const wallDraftLengthM = computed(() => {
  if (!wallChainPoints.value.length || !wallHoverPoint.value) return '0.00'
  const last = wallChainPoints.value[wallChainPoints.value.length - 1]
  return Math.hypot(wallHoverPoint.value.x - last.x, wallHoverPoint.value.z - last.z).toFixed(2)
})

// Three.js internals (non-reactive for performance)
let renderer = null
let scene = null
let camera = null
let controls = null
let transformControls = null
let animationFrameId = null
let ambientLight = null
let dirLight = null
let envRenderTarget = null
let floorMesh = null
let borderLine = null
let gridHelper = null
let dynamicGroup = null
let bulkPreviewGroup = null
let bulkPreviewMeshSig = ''
let bulkPreviewBuildingSig = ''
let bulkPreviewLayoutSig = ''
let bulkPreviewInstancedMeshes = []
let bulkPreviewGhostMats = []
let bulkPreviewLastValid = null
let bulkPreviewVersion = 0
let latestBulkPreviewData = null
let bulkMoveRafId = null
let pendingBulkPointerCoords = null
let wallPreviewLine = null
let highlightHelpers = []
let groupGizmoProxy = null
let groupGizmoStartState = null
let raycaster = null
let resizeObserver = null
let lastCanvasWidth = 0
let lastCanvasHeight = 0
let rebuildVersion = 0
let pointerDownPos = { x: 0, y: 0 }
let gizmoWasDragging = false
const interactiveMeshes = []
const objectGroupMap = new Map() // "item:<id>" or "element:<id>" -> THREE.Object3D
const gltfCache = new Map()
const gltfInflightCache = new Map()
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)

function snapshotState() {
  return {
    items: JSON.parse(JSON.stringify(items.value)),
    elements: JSON.parse(JSON.stringify(elements.value)),
    sceneSettings: JSON.parse(JSON.stringify(sceneSettings.value)),
  }
}

function pushHistory() {
  historyPast.value.push(snapshotState())
  if (historyPast.value.length > MAX_HISTORY) historyPast.value.shift()
  historyFuture.value = []
}

async function undo() {
  if (!canUndo.value) return
  historyFuture.value.push(snapshotState())
  const prev = historyPast.value.pop()
  items.value = prev.items
  elements.value = prev.elements
  sceneSettings.value = prev.sceneSettings
  selectedRef.value = null
  selectedRefs.value = []
  isDirty.value = true
  applySceneSettings()
  await rebuildDynamicObjects()
}

async function redo() {
  if (!canRedo.value) return
  historyPast.value.push(snapshotState())
  const next = historyFuture.value.pop()
  items.value = next.items
  elements.value = next.elements
  sceneSettings.value = next.sceneSettings
  selectedRef.value = null
  selectedRefs.value = []
  isDirty.value = true
  applySceneSettings()
  await rebuildDynamicObjects()
}

// Load scene from backend
async function muatScene3D() {
  memuat.value = true
  error.value = ''
  try {
    const res = await fetch(`${API}/rancangan/${route.params.id}/scene3d`, {
      headers: auth.authHeader(),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(body.pesan || 'Gagal memuat Workspace 3D.')
    }
    const d = body.data
    dataRancangan.value = d
    items.value = (d.DesignItems || []).map((di) => ({
      id: di.id,
      decoration_id: di.decoration_id,
      posisi_x: Number(di.posisi_x || 0),
      posisi_y: Number(di.posisi_y || 0),
      rotasi: Number(di.rotasi || 0),
      jumlah: Math.max(1, Number(di.jumlah || 1)),
      transform_3d: di.transform_3d || { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1, isVisible: true, isLocked: false },
      Decoration: di.Decoration || {},
    }))
    elements.value = (d.Design3DElements || []).map((el) => ({ ...el }))
    notes.value = d.DesignNotes || []

    if (d.scene_3d_settings) {
      const resolvedTheme =
        d.scene_3d_settings.themeMode === 'dark' || d.scene_3d_settings.themeMode === 'light'
          ? d.scene_3d_settings.themeMode
          : themeMode.value
      themeMode.value = resolvedTheme
      sceneSettings.value = {
        themeMode: resolvedTheme,
        backgroundColor: resolvedTheme === 'dark' ? THEME_BG_DARK : THEME_BG_LIGHT,
        floor: { ...sceneSettings.value.floor, ...(d.scene_3d_settings.floor || {}) },
        lighting: { ...sceneSettings.value.lighting, ...(d.scene_3d_settings.lighting || {}) },
        quality: d.scene_3d_settings.quality || 'high',
      }
    }

    isDirty.value = false
    historyPast.value = []
    historyFuture.value = []

    await nextTick()
    initThreeScene()
    await rebuildDynamicObjects()
  } catch (err) {
    error.value = err.message || 'Terjadi kesalahan saat memuat Workspace 3D.'
  } finally {
    memuat.value = false
  }
}

function initThreeScene() {
  if (!canvasContainer.value) return
  cleanupThreeScene()

  const container = canvasContainer.value
  const w = container.clientWidth || 800
  const h = container.clientHeight || 500
  lastCanvasWidth = w
  lastCanvasHeight = h

  scene = new THREE.Scene()
  scene.background = new THREE.Color(isDarkMode.value ? THEME_BG_DARK : THEME_BG_LIGHT)

  camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 300)
  camera.up.set(0, 1, 0)
  renderer = new THREE.WebGLRenderer({ antialias: sceneSettings.value.quality !== 'low', powerPreference: 'high-performance' })
  renderer.setSize(w, h)
  renderer.setPixelRatio(sceneSettings.value.quality === 'high' ? Math.min(window.devicePixelRatio, 2) : 1)
  renderer.shadowMap.enabled = Boolean(sceneSettings.value.lighting.shadowsEnabled)
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  container.appendChild(renderer.domElement)

  // Environment IBL (RoomEnvironment) agar pantulan PBR pada lantai marmer, kayu, kaca & emas realistis
  const pmrem = new THREE.PMREMGenerator(renderer)
  const roomEnv = new RoomEnvironment()
  envRenderTarget = pmrem.fromScene(roomEnv, 0.04)
  scene.environment = envRenderTarget.texture
  roomEnv.dispose()
  pmrem.dispose()

  // Fill light lembut dari sisi berlawanan agar bayangan lebih natural
  const fillLight = new THREE.DirectionalLight(0xf6eef5, 0.35)
  fillLight.position.set(-18, 16, -14)
  scene.add(fillLight)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.18 // Responsif langsung mengikuti mouse tanpa delay karet
  controls.rotateSpeed = 0.45   // Orbit stabil dan terkendali, tidak terlalu sensitif
  controls.panSpeed = 1.6       // Pan cepat dan responsif mengikuti kursor
  controls.zoomSpeed = 2.2      // Scroll zoom responsif namun tetap terkontrol
  controls.zoomToCursor = true  // Zoom mengarah ke titik kursor
  controls.screenSpacePanning = false // Pan sejajar bidang lantai venue
  controls.minPolarAngle = 0.05 // Cegah kamera terbalik di puncak vertikal
  controls.maxPolarAngle = Math.PI / 2 - 0.04 // Cegah kamera menembus lantai
  controls.minDistance = 2.0
  controls.maxDistance = Math.max(45, Math.max(venueW.value, venueD.value) * 3.5)
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.PAN,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.ROTATE,
  }
  controls.enabled = true
  controls.enablePan = true
  controls.enableRotate = true
  controls.enableZoom = true

  // TransformControls Gizmo (Move / Rotate / Scale)
  transformControls = new TransformControls(camera, renderer.domElement)
  transformControls.addEventListener('dragging-changed', (event) => {
    if (controls) controls.enabled = !event.value
    if (event.value) {
      gizmoWasDragging = true
      pushHistory()
    } else {
      syncGizmoBackToState()
      setTimeout(() => { gizmoWasDragging = false }, 0)
    }
  })
  scene.add(transformControls.getHelper ? transformControls.getHelper() : transformControls)

  // Lighting
  ambientLight = new THREE.AmbientLight(0xfffaf3, sceneSettings.value.lighting.ambientIntensity)
  scene.add(ambientLight)

  const hemi = new THREE.HemisphereLight(0xffffff, 0xc8c0b8, 0.45)
  hemi.position.set(0, 40, 0)
  scene.add(hemi)

  dirLight = new THREE.DirectionalLight(0xfffaf0, sceneSettings.value.lighting.directionalIntensity)
  dirLight.position.set(18, 32, 16)
  dirLight.castShadow = true
  dirLight.shadow.mapSize.set(2048, 2048)
  dirLight.shadow.camera.left = -28
  dirLight.shadow.camera.right = 28
  dirLight.shadow.camera.top = 28
  dirLight.shadow.camera.bottom = -28
  dirLight.shadow.bias = -0.0005
  scene.add(dirLight)

  // Lantai Venue — ukuran persis sesuai dimensi venue yang ditentukan (tanpa lantai ekstra di luar venue)
  const floorThickness = 0.08
  floorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(venueW.value, floorThickness, venueD.value),
    buildStandardMaterial(sceneSettings.value.floor, venueW.value / 2, venueD.value / 2)
  )
  floorMesh.position.y = -floorThickness / 2
  floorMesh.receiveShadow = true
  scene.add(floorMesh)

  // Perimeter subtle line (Merah WedSpace)
  const borderBoxGeo = new THREE.BoxGeometry(venueW.value, 0.02, venueD.value)
  const borderEdges = new THREE.EdgesGeometry(borderBoxGeo)
  borderBoxGeo.dispose()
  borderLine = new THREE.LineSegments(borderEdges, new THREE.LineBasicMaterial({ color: 0xcf2c2f }))
  borderLine.position.y = 0.01
  scene.add(borderLine)

  // Grid Persegi Panjang — ukuran persis sesuai lantai venue (venueW × venueD, jarak 1 meter)
  gridHelper = createRectangularGrid(venueW.value, venueD.value, 1, 0xcf2c2f, 0xcbd5e1)
  gridHelper.position.y = 0.005
  gridHelper.visible = showGrid.value
  scene.add(gridHelper)

  applySceneSettings()
  resetCameraPosition()

  raycaster = new THREE.Raycaster()
  renderer.domElement.addEventListener('pointerdown', onViewportPointerDown)
  renderer.domElement.addEventListener('pointermove', onViewportPointerMove)
  renderer.domElement.addEventListener('pointerup', onViewportPointerUp)
  renderer.domElement.addEventListener('pointerleave', onViewportPointerLeave)
  renderer.domElement.addEventListener('wheel', onViewportWheel, { passive: false, capture: true })
  renderer.domElement.addEventListener('dblclick', onViewportDblClick)

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(onWindowResize)
    resizeObserver.observe(container)
  }
  window.addEventListener('resize', onWindowResize)

  if (import.meta.env.DEV || import.meta.env.VITE_E2E_DIAGNOSTICS === 'true') {
    window.__WEDSPACE_3D_DIAG__ = Object.freeze({
      getState: () => {
        const gl = renderer?.getContext?.() || null
        const mem = renderer?.info?.memory || null
        return {
          hasRenderer: Boolean(renderer),
          hasScene: Boolean(scene),
          hasCamera: Boolean(camera),
          isWebGLActive: Boolean(gl && !gl.isContextLost()),
          contextLost: Boolean(gl && gl.isContextLost()),
          memory: mem ? { geometries: mem.geometries, textures: mem.textures } : null,
          renderCalls: renderer?.info?.render?.calls ?? 0,
          counts: {
            items: items.value.length,
            elements: elements.value.length,
            walls: elements.value.filter((e) => e.element_type === 'wall').length,
            doors: elements.value.filter((e) => e.element_type === 'door').length,
            windows: elements.value.filter((e) => e.element_type === 'window').length,
            interactiveMeshes: interactiveMeshes.length,
          },
          cameraPosition: camera
            ? { x: Number(camera.position.x.toFixed(3)), y: Number(camera.position.y.toFixed(3)), z: Number(camera.position.z.toFixed(3)) }
            : null,
          selectedRef: selectedRef.value ? { ...selectedRef.value } : null,
          hasHighlight: highlightHelpers.length > 0,
          modelStatusMap: { ...modelStatusMap.value },
          modelLoadWarnings: [...modelLoadWarnings.value],
          rebuildVersion,
        }
      },
    })
  }

  animate()
}

function createRectangularGrid(width, depth, step = 1, centerColorHex = 0xcf2c2f, lineColorHex = 0xcbd5e1) {
  const halfW = width / 2
  const halfD = depth / 2
  const vertices = []
  const colors = []
  const centerColor = new THREE.Color(centerColorHex)
  const lineColor = new THREE.Color(lineColorHex)

  const pushLine = (x1, z1, x2, z2, isCenter) => {
    vertices.push(x1, 0, z1, x2, 0, z2)
    const c = isCenter ? centerColor : lineColor
    colors.push(c.r, c.g, c.b, c.r, c.g, c.b)
  }

  // Garis vertikal (sejajar sumbu Z) dari -halfW sampai +halfW tiap `step` meter
  const countX = Math.floor(width / step)
  for (let i = 0; i <= countX; i++) {
    const x = -halfW + i * step
    if (x > halfW + 1e-4) break
    pushLine(x, -halfD, x, halfD, Math.abs(x) < 1e-3)
  }
  if (Math.abs(-halfW + countX * step - halfW) > 1e-3) {
    pushLine(halfW, -halfD, halfW, halfD, false)
  }

  // Garis horizontal (sejajar sumbu X) dari -halfD sampai +halfD tiap `step` meter
  const countZ = Math.floor(depth / step)
  for (let j = 0; j <= countZ; j++) {
    const z = -halfD + j * step
    if (z > halfD + 1e-4) break
    pushLine(-halfW, z, halfW, z, Math.abs(z) < 1e-3)
  }
  if (Math.abs(-halfD + countZ * step - halfD) > 1e-3) {
    pushLine(-halfW, halfD, halfW, halfD, false)
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const mat = new THREE.LineBasicMaterial({ vertexColors: true })
  return new THREE.LineSegments(geo, mat)
}

function animate() {
  animationFrameId = requestAnimationFrame(animate)
  controls?.update()
  if (renderer && scene && camera) {
    renderer.render(scene, camera)
  }
}

function applySceneSettings() {
  if (!scene || !renderer) return

  // Warna latar belakang area kerja 3D mengikuti tema (Terang: #BABAB5, Gelap: #3E3E4A)
  scene.background = new THREE.Color(isDarkMode.value ? THEME_BG_DARK : THEME_BG_LIGHT)

  const f = sceneSettings.value.floor
  if (floorMesh) {
    const prevFloorMat = floorMesh.material
    floorMesh.material = buildStandardMaterial(f, venueW.value / 2, venueD.value / 2)
    safeDisposeMaterial(prevFloorMat)
  }

  const l = sceneSettings.value.lighting
  if (ambientLight) ambientLight.intensity = Number(l.ambientIntensity ?? 0.75)
  if (dirLight) {
    dirLight.intensity = Number(l.directionalIntensity ?? 1.3)
    dirLight.castShadow = Boolean(l.shadowsEnabled)
    if (l.preset === 'morning') {
      dirLight.position.set(-22, 22, 16)
      dirLight.color.setHex(0xfff1d6)
    } else if (l.preset === 'evening') {
      dirLight.position.set(24, 14, -18)
      dirLight.color.setHex(0xffd2a6)
    } else {
      dirLight.position.set(18, 32, 16)
      dirLight.color.setHex(0xfffaf0)
    }
  }

  renderer.shadowMap.enabled = Boolean(l.shadowsEnabled)
  renderer.setPixelRatio(sceneSettings.value.quality === 'high' ? Math.min(window.devicePixelRatio, 2) : 1)
}

async function rebuildDynamicObjects() {
  if (!scene) return
  const currentVersion = ++rebuildVersion
  detachGizmo()

  const nextGroup = new THREE.Group()
  const nextInteractiveMeshes = []
  const nextObjectGroupMap = new Map()

  // 1. Build Walls (with hosted Door & Window openings!)
  const wallEls = elements.value.filter((e) => e.element_type === 'wall')
  for (const w of wallEls) {
    const hosted = elements.value.filter(
      (e) => ['door', 'window'].includes(e.element_type) && String(e.parent_id) === String(w.id)
    )
    const wallGroup = buildWallGroup(w, hosted)
    nextGroup.add(wallGroup)
    nextObjectGroupMap.set(`element:${w.id}`, wallGroup)
    if (wallGroup.userData?.openingGroups instanceof Map) {
      for (const [opId, opGroup] of wallGroup.userData.openingGroups.entries()) {
        nextObjectGroupMap.set(`element:${opId}`, opGroup)
      }
    }
    if (w.is_visible !== false) {
      wallGroup.traverse((c) => {
        if (c.isMesh) {
          const isOpening = c.userData?.elementType === 'door' || c.userData?.elementType === 'window'
          const opGroup = isOpening ? nextObjectGroupMap.get(`element:${c.userData.elementId}`) : null
          c.userData.rootGroup = opGroup || wallGroup
          c.userData.kind = 'element'
          nextInteractiveMeshes.push(c)
        }
      })
    }
  }

  // 2. Build Ceiling & Basic Shapes
  for (const el of elements.value.filter((e) => ['ceiling', 'primitive'].includes(e.element_type))) {
    const g = el.element_type === 'ceiling' ? buildCeilingGroup(el) : buildPrimitiveGroup(el)
    nextGroup.add(g)
    nextObjectGroupMap.set(`element:${el.id}`, g)
    if (el.is_visible !== false) {
      g.traverse((c) => {
        if (c.isMesh) {
          c.userData.rootGroup = g
          c.userData.kind = 'element'
          c.userData.elementId = el.id
          nextInteractiveMeshes.push(c)
        }
      })
    }
  }

  // 3. Build Note Pins 3D
  for (const note of notes.value) {
    if (note.posisi_x === null || note.posisi_x === undefined || note.posisi_y === null || note.posisi_y === undefined) continue
    const pin = createNotePin3D(note.warna)
    pin.position.set(-venueW.value / 2 + Number(note.posisi_x) / 100, 0, -venueD.value / 2 + Number(note.posisi_y) / 100)
    nextGroup.add(pin)
    pin.traverse((c) => {
      if (c.isMesh) {
        c.userData = { noteData: note, rootGroup: pin }
        nextInteractiveMeshes.push(c)
      }
    })
  }

  // 4. Build Decorations (shared DesignItems with 2D!)
  const gltfLoader = createCompatibleGLTFLoader()
  const loadTracker = createModelLoadTracker()
  for (const item of items.value) {
    const t3 = item.transform_3d || {}
    if (t3.isVisible === false) continue

    const dek = item.Decoration || {}
    const dimW = Math.max(0.1, Number(dek.panjang || 100) / 100)
    const dimD = Math.max(0.1, Number(dek.lebar || 100) / 100)
    const dimH = Math.max(0.03, Number(dek.tinggi || 100) / 100)

    const posX = -venueW.value / 2 + Number(item.posisi_x || 0) / 100 + dimW / 2
    const posZ = -venueD.value / 2 + Number(item.posisi_y || 0) / 100 + dimD / 2
    const posY = Number(t3.elevationY || 0)
    const rotY = -(Number(item.rotasi || 0) * Math.PI) / 180

    const sourceInfo = resolveItemModelSource(dek, API_BASE, auth.token)
    let assetGroup = null
    let itemModelStatus = 'procedural'

    if (sourceInfo.kind === 'library' || sourceInfo.kind === 'upload') {
      loadTracker.markLoading(item.id, sourceInfo)
      try {
        assetGroup = await load3DModel(gltfLoader, sourceInfo.url, dimW, dimH, dimD)
        loadTracker.markLoaded(item.id, sourceInfo)
        itemModelStatus = 'loaded'
      } catch (err) {
        const classified = classifyModelLoadError(err, {
          source: sourceInfo.kind,
          url: sourceInfo.url,
          assetName: sourceInfo.assetName,
        })
        console.warn(
          `[WedSpace 3D] Gagal memuat model ${sourceInfo.kind} "${classified.assetName}" (${classified.cleanUrl}):`,
          classified.technicalDetail
        )
        loadTracker.markFailed(item.id, sourceInfo, classified)
        itemModelStatus = 'fallback_error'
      }
    } else {
      loadTracker.markProcedural(item.id, sourceInfo)
    }

    // Jika rebuild yang lebih baru sudah dimulai atau scene sudah dibersihkan saat await berlangsung,
    // bersihkan nextGroup agar tidak bocor lalu hentikan rebuild usang ini.
    if (!scene || currentVersion !== rebuildVersion) {
      disposeObject3D(nextGroup)
      return
    }

    if (!assetGroup) {
      assetGroup = generateProceduralAsset(dek.kategori, dek.panjang, dek.lebar, dek.tinggi)
    }

    const sx = Number(t3.scaleX || 1) * (t3.mirrorX ? -1 : 1)
    const sy = Number(t3.scaleY || 1)
    const sz = Number(t3.scaleZ || 1) * (t3.mirrorZ ? -1 : 1)

    assetGroup.position.set(posX, posY, posZ)
    assetGroup.rotation.set((Number(t3.rotX || 0) * Math.PI) / 180, rotY, (Number(t3.rotZ || 0) * Math.PI) / 180)
    assetGroup.scale.set(sx, sy, sz)
    assetGroup.userData = { kind: 'item', itemId: item.id, modelStatus: itemModelStatus }

    nextGroup.add(assetGroup)
    nextObjectGroupMap.set(`item:${item.id}`, assetGroup)
    assetGroup.traverse((c) => {
      if (c.isMesh) {
        c.userData = { kind: 'item', itemId: item.id, rootGroup: assetGroup }
        nextInteractiveMeshes.push(c)
      }
    })
  }

  if (!scene || currentVersion !== rebuildVersion) {
    disposeObject3D(nextGroup)
    return
  }

  // Perbarui status & notifikasi kegagalan pemuatan model 3D (terdeduplikasi)
  const loadSummary = loadTracker.finalize()
  modelStatusMap.value = loadSummary.statuses
  modelLoadWarnings.value = loadSummary.failedAssets
  modelWarningBanner.value = loadSummary.bannerMessage
  if (!loadSummary.hasFailures) {
    lastModelWarningSignature = ''
    modelWarningDismissed.value = false
  } else if (loadSummary.signature !== lastModelWarningSignature) {
    lastModelWarningSignature = loadSummary.signature
    modelWarningDismissed.value = false
  }

  // Pasang group baru terlebih dahulu agar PBR texture bersama tetap ter-retain sebelum group lama di-dispose
  const previousGroup = dynamicGroup
  scene.add(nextGroup)
  dynamicGroup = nextGroup

  clearSelectionHighlights()

  interactiveMeshes.length = 0
  interactiveMeshes.push(...nextInteractiveMeshes)
  objectGroupMap.clear()
  for (const [k, v] of nextObjectGroupMap.entries()) {
    objectGroupMap.set(k, v)
  }

  if (previousGroup) {
    scene.remove(previousGroup)
    disposeObject3D(previousGroup)
  }

  evictUnusedPbrTextures()

  // Re-attach highlight & gizmo if selection exists
  if (selectedRefs.value.length > 0) {
    applySelectionVisual(selectedRefs.value)
  } else if (selectedRef.value) {
    applySelectionVisual(selectedRef.value)
  }
}

function load3DModel(gltfLoader, url, targetW, targetH, targetD) {
  return new Promise((resolve, reject) => {
    if (!isSupportedModelFormat(url)) {
      const err = new Error('Format file model 3D tidak didukung')
      err.code = 'UNSUPPORTED_FORMAT'
      return reject(err)
    }

    const cacheKey = `${url}|${targetW}|${targetH}|${targetD}`
    if (gltfCache.has(cacheKey)) return resolve(gltfCache.get(cacheKey).clone(true))
    if (gltfInflightCache.has(cacheKey)) {
      return gltfInflightCache.get(cacheKey).then((cached) => resolve(cached.clone(true)), reject)
    }

    const cleanUrl = url.split('?')[0].toLowerCase()
    const loadPromise = new Promise((resInner, rejInner) => {
      const onSuccess = (root) => {
        if (!root) return rejInner(new Error('Model 3D kosong'))
        const wrapper = markAsCachedModel(normalizeLoadedModel(root, targetW, targetH, targetD))
        gltfCache.set(cacheKey, wrapper)
        resInner(wrapper)
      }

      if (cleanUrl.endsWith('.obj')) {
        const objLoader = new OBJLoader()
        objLoader.load(url, (obj) => onSuccess(obj), undefined, rejInner)
      } else if (cleanUrl.endsWith('.dae')) {
        const daeLoader = new ColladaLoader()
        daeLoader.load(url, (collada) => onSuccess(collada.scene), undefined, rejInner)
      } else {
        gltfLoader.load(url, (gltf) => onSuccess(gltf.scene || gltf.scenes[0]), undefined, rejInner)
      }
    }).finally(() => {
      gltfInflightCache.delete(cacheKey)
    })

    gltfInflightCache.set(cacheKey, loadPromise)
    loadPromise.then((wrapper) => resolve(wrapper.clone(true)), reject)
  })
}

function detachGizmo() {
  if (transformControls) transformControls.detach()
}

function clearSelectionHighlights() {
  if (!scene) {
    highlightHelpers = []
    return
  }
  for (const helper of highlightHelpers) {
    scene.remove(helper)
    helper.dispose?.()
  }
  highlightHelpers = []
}

function setSelection(refs = []) {
  const unique = []
  const seen = new Set()
  for (const r of refs || []) {
    if (!r || !r.kind || r.id === undefined || r.id === null) continue
    const key = `${r.kind}:${r.id}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push({ kind: r.kind, id: r.id })
  }
  selectedRefs.value = unique
  selectedRef.value = unique.length > 0 ? unique[unique.length - 1] : null
  applySelectionVisual(unique)
}

function toggleSelectionRef(refObj) {
  if (!refObj || !refObj.kind || refObj.id === undefined || refObj.id === null) return
  const key = `${refObj.kind}:${refObj.id}`
  const exists = selectedRefs.value.some((r) => `${r.kind}:${r.id}` === key)
  if (exists) {
    setSelection(selectedRefs.value.filter((r) => `${r.kind}:${r.id}` !== key))
  } else {
    setSelection([...selectedRefs.value, { kind: refObj.kind, id: refObj.id }])
  }
}

function clearSelection() {
  selectedRefs.value = []
  selectedRef.value = null
  applySelectionVisual([])
}

function onSelectFromPanel(payload) {
  if (!payload) {
    clearSelection()
    return
  }
  if (payload.multi) {
    toggleSelectionRef({ kind: payload.kind, id: payload.id })
  } else {
    setSelection([{ kind: payload.kind, id: payload.id }])
  }
}

function applySelectionVisual(selOrList) {
  if (!scene) return
  clearSelectionHighlights()
  detachGizmo()

  const list = Array.isArray(selOrList)
    ? selOrList
    : selOrList
      ? [selOrList]
      : []
  if (list.length === 0) return

  for (const sel of list) {
    const obj = objectGroupMap.get(`${sel.kind}:${sel.id}`)
    if (!obj) continue
    obj.updateWorldMatrix(true, true)
    const helper = new THREE.BoxHelper(obj, 0xcf2c2f)
    scene.add(helper)
    highlightHelpers.push(helper)
  }

  // Attach TransformControls gizmo: tunggal atau proxy pivot grup (mode translate)
  const isTransformMode = ['translate', 'rotate', 'scale'].includes(activeTool.value)
  if (!isTransformMode) return

  if (list.length > 1 && activeTool.value === 'translate') {
    const selectedItems = getSelectedUnlockedItems3D()
    if (selectedItems.length > 1) {
      const pivot = computeGroupPivot(selectedItems)
      if (pivot) {
        if (!groupGizmoProxy) {
          groupGizmoProxy = new THREE.Object3D()
          groupGizmoProxy.name = 'group_gizmo_proxy'
        }
        if (!groupGizmoProxy.parent) scene.add(groupGizmoProxy)
        const pxM = -venueW.value / 2 + pivot.x / 100
        const pzM = -venueD.value / 2 + pivot.y / 100
        groupGizmoProxy.position.set(pxM, 0, pzM)
        groupGizmoProxy.rotation.set(0, 0, 0)
        groupGizmoProxy.scale.set(1, 1, 1)
        groupGizmoStartState = {
          startX: pxM,
          startZ: pzM,
          items: selectedItems.map((it) => JSON.parse(JSON.stringify(it))),
        }
        transformControls.setMode('translate')
        transformControls.attach(groupGizmoProxy)
      }
    }
    return
  }

  if (list.length !== 1) return
  const sel = list[0]
  const obj = objectGroupMap.get(`${sel.kind}:${sel.id}`)
  if (!obj) return

  if (sel.kind === 'item') {
    const it = items.value.find((i) => String(i.id) === String(sel.id))
    if (it && !it.transform_3d?.isLocked) {
      transformControls.setMode(activeTool.value)
      transformControls.attach(obj)
    }
  } else if (sel.kind === 'element') {
    const el = elements.value.find((e) => String(e.id) === String(sel.id))
    if (el && el.element_type === 'primitive' && !el.is_locked) {
      transformControls.setMode(activeTool.value)
      transformControls.attach(obj)
    }
  }
}

function clampPrimitivePosition(el, rawPos, rawRot, rawScale) {
  const g = el.geometry_data || {}
  const shape = g.shape || 'box'
  const w = Math.max(0.1, Number(g.width || 1))
  const h = Math.max(0.05, Number(g.height || 1))
  const d = Math.max(0.1, Number(g.depth || 1))
  const sX = Math.max(0.1, Math.min(10, Math.abs(Number(rawScale?.x ?? 1)) || 1))
  const sY = Math.max(0.1, Math.min(10, Math.abs(Number(rawScale?.y ?? 1)) || 1))
  const sZ = Math.max(0.1, Math.min(10, Math.abs(Number(rawScale?.z ?? 1)) || 1))
  const baseW = (shape === 'sphere' ? Math.max(w, h, d) : w) * sX
  const baseD = (shape === 'sphere' ? Math.max(w, h, d) : d) * sZ
  const theta = (normalisasiRotasi(rawRot?.y ?? 0) * Math.PI) / 180
  const rotW = baseW * Math.abs(Math.cos(theta)) + baseD * Math.abs(Math.sin(theta))
  const rotD = baseW * Math.abs(Math.sin(theta)) + baseD * Math.abs(Math.cos(theta))
  const maxX = Math.max(0, venueW.value / 2 - rotW / 2)
  const maxZ = Math.max(0, venueD.value / 2 - rotD / 2)
  return {
    position_data: {
      x: Number(Math.max(-maxX, Math.min(maxX, Number(rawPos?.x || 0))).toFixed(2)),
      y: Number(Math.max(-2, Math.min(50, Number(rawPos?.y || 0))).toFixed(2)),
      z: Number(Math.max(-maxZ, Math.min(maxZ, Number(rawPos?.z || 0))).toFixed(2)),
    },
    scale_data: {
      x: Number(sX.toFixed(2)),
      y: Number(sY.toFixed(2)),
      z: Number(sZ.toFixed(2)),
    },
  }
}

function getSelectedUnlockedItems3D() {
  const itemIds = new Set(
    selectedRefs.value.filter((r) => r.kind === 'item').map((r) => String(r.id))
  )
  return items.value.filter((it) => itemIds.has(String(it.id)) && !it.transform_3d?.isLocked)
}

function syncGizmoBackToState() {
  // Multi-selection group translate via proxy
  if (selectedRefs.value.length > 1 && groupGizmoProxy && groupGizmoStartState && transformControls?.object === groupGizmoProxy) {
    const dxCm = Math.round((groupGizmoProxy.position.x - groupGizmoStartState.startX) * 100)
    const dyCm = Math.round((groupGizmoProxy.position.z - groupGizmoStartState.startZ) * 100)
    const moveRes = computeGroupMove(groupGizmoStartState.items, dxCm, dyCm, venueW.value * 100, venueD.value * 100)
    if (moveRes.ok) {
      const updateMap = new Map(moveRes.updates.map((u) => [String(u.id), u]))
      items.value = items.value.map((it) => {
        const u = updateMap.get(String(it.id))
        if (!u) return it
        const obj = objectGroupMap.get(`item:${it.id}`)
        if (obj) {
          const dimW = Math.max(10, Number(it.Decoration?.panjang || 100)) / 100
          const dimD = Math.max(10, Number(it.Decoration?.lebar || 100)) / 100
          obj.position.x = -venueW.value / 2 + u.posisi_x / 100 + dimW / 2
          obj.position.z = -venueD.value / 2 + u.posisi_y / 100 + dimD / 2
        }
        return { ...it, posisi_x: u.posisi_x, posisi_y: u.posisi_y }
      })
      groupGizmoProxy.position.set(
        groupGizmoStartState.startX + moveRes.dx / 100,
        0,
        groupGizmoStartState.startZ + moveRes.dy / 100
      )
      for (const h of highlightHelpers) h.update()
      isDirty.value = true
    }
    return
  }

  if (!selectedRef.value) return
  const obj = objectGroupMap.get(`${selectedRef.value.kind}:${selectedRef.value.id}`)
  if (!obj) return

  if (selectedRef.value.kind === 'item') {
    const idx = items.value.findIndex((i) => String(i.id) === String(selectedRef.value.id))
    if (idx === -1) return
    const item = items.value[idx]
    const prevT3 = item.transform_3d || {}
    const dimWCm = Math.max(10, Number(item.Decoration?.panjang || 100))
    const dimDCm = Math.max(10, Number(item.Decoration?.lebar || 100))
    const dimW = dimWCm / 100
    const dimD = dimDCm / 100

    const rawPosX = Math.round((obj.position.x + venueW.value / 2 - dimW / 2) * 100)
    const rawPosY = Math.round((obj.position.z + venueD.value / 2 - dimD / 2) * 100)
    const newRot = normalisasiRotasi(-Math.round((obj.rotation.y * 180) / Math.PI))
    const newRotX = normalisasiRotasi(Math.round((obj.rotation.x * 180) / Math.PI))
    const newRotZ = normalisasiRotasi(Math.round((obj.rotation.z * 180) / Math.PI))
    const newElevY = Number(Math.max(-2, Math.min(50, obj.position.y)).toFixed(2))
    const newScaleX = Number(Math.max(0.1, Math.min(10, Math.abs(obj.scale.x) || 1)).toFixed(2))
    const newScaleY = Number(Math.max(0.1, Math.min(10, Math.abs(obj.scale.y) || 1)).toFixed(2))
    const newScaleZ = Number(Math.max(0.1, Math.min(10, Math.abs(obj.scale.z) || 1)).toFixed(2))

    const clamped = clampPosisiItem(
      rawPosX,
      rawPosY,
      dimWCm,
      dimDCm,
      newRot,
      venueW.value * 100,
      venueD.value * 100,
      { scaleX: newScaleX, scaleZ: newScaleZ }
    )

    // Sinkronkan kembali objek 3D bila posisi/skala/elevasi di-clamp ke batas venue
    const clampedWorldX = -venueW.value / 2 + clamped.posisi_x / 100 + dimW / 2
    const clampedWorldZ = -venueD.value / 2 + clamped.posisi_y / 100 + dimD / 2
    obj.position.set(clampedWorldX, newElevY, clampedWorldZ)
    obj.scale.set(
      newScaleX * (prevT3.mirrorX ? -1 : 1),
      newScaleY,
      newScaleZ * (prevT3.mirrorZ ? -1 : 1)
    )

    items.value[idx] = {
      ...item,
      posisi_x: clamped.posisi_x,
      posisi_y: clamped.posisi_y,
      rotasi: newRot,
      transform_3d: {
        ...prevT3,
        elevationY: newElevY,
        rotX: newRotX,
        rotZ: newRotZ,
        scaleX: newScaleX,
        scaleY: newScaleY,
        scaleZ: newScaleZ,
      },
    }
    isDirty.value = true
  } else if (selectedRef.value.kind === 'element') {
    const idx = elements.value.findIndex((e) => String(e.id) === String(selectedRef.value.id))
    if (idx === -1) return
    const el = elements.value[idx]
    const rotData = {
      x: Math.round((obj.rotation.x * 180) / Math.PI),
      y: Math.round((obj.rotation.y * 180) / Math.PI),
      z: Math.round((obj.rotation.z * 180) / Math.PI),
    }
    const clampedPrim = clampPrimitivePosition(el, obj.position, rotData, obj.scale)
    obj.position.set(clampedPrim.position_data.x, clampedPrim.position_data.y, clampedPrim.position_data.z)
    obj.scale.set(clampedPrim.scale_data.x, clampedPrim.scale_data.y, clampedPrim.scale_data.z)
    elements.value[idx] = {
      ...el,
      position_data: clampedPrim.position_data,
      rotation_data: rotData,
      scale_data: clampedPrim.scale_data,
    }
    isDirty.value = true
  }

  obj.updateWorldMatrix(true, true)
  for (const helper of highlightHelpers) {
    helper.update()
  }
}

// Raycast helper ke lantai y = 0 (meter, snapped ke 0.25m) untuk gambar tembok
function raycastFloor(e) {
  if (!renderer || !camera) return null
  const rect = renderer.domElement.getBoundingClientRect()
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  )
  raycaster.setFromCamera(ndc, camera)
  const hit = new THREE.Vector3()
  if (raycaster.ray.intersectPlane(floorPlane, hit)) {
    const snapM = (v) => Math.round(v * 4) / 4 // 25cm snap
    return {
      x: Math.max(-venueW.value / 2, Math.min(venueW.value / 2, snapM(hit.x))),
      z: Math.max(-venueD.value / 2, Math.min(venueD.value / 2, snapM(hit.z))),
    }
  }
  return null
}

// Raycast ketat ke area lantai venue (mengembalikan null jika kursor di luar lantai venue)
// Melakukan snap ke grid 10 cm saat grid aktif, atau halus 1 cm saat grid nonaktif
function raycastVenueFloor(e) {
  if (!renderer || !camera || !raycaster) return null
  const rect = renderer.domElement.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
    return null
  }
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  )
  raycaster.setFromCamera(ndc, camera)
  const hit = new THREE.Vector3()
  if (!raycaster.ray.intersectPlane(floorPlane, hit)) return null
  if (Math.abs(hit.x) > venueW.value / 2 || Math.abs(hit.z) > venueD.value / 2) {
    return null
  }
  const snapVal = showGrid.value
    ? (v) => Math.round(v * 10) / 10   // 10 cm grid snap saat grid aktif
    : (v) => Math.round(v * 100) / 100 // 1 cm halus saat grid nonaktif
  return {
    x: snapVal(hit.x),
    z: snapVal(hit.z),
  }
}

function updateWallPreviewLine() {
  if (!scene) return
  if (wallPreviewLine) {
    scene.remove(wallPreviewLine)
    disposeObject3D(wallPreviewLine)
    wallPreviewLine = null
  }
  if (!wallChainPoints.value.length || !wallHoverPoint.value) return
  const last = wallChainPoints.value[wallChainPoints.value.length - 1]
  const pts = [new THREE.Vector3(last.x, 0.08, last.z), new THREE.Vector3(wallHoverPoint.value.x, 0.08, wallHoverPoint.value.z)]
  const geo = new THREE.BufferGeometry().setFromPoints(pts)
  wallPreviewLine = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xcf2c2f, linewidth: 2 }))
  scene.add(wallPreviewLine)
}

function finishWallChain() {
  wallChainPoints.value = []
  wallHoverPoint.value = null
  updateWallPreviewLine()
}

/**
 * Trackpad Two-Finger Pan & Pinch-to-Zoom without orbiting the camera.
 * Standard mouse wheel falls through to OrbitControls native zoom.
 */
function onViewportWheel(e) {
  if (!camera || !controls) return

  // Pinch-to-zoom (ctrlKey === true on trackpads) -> pure dolly along camera-target vector
  if (e.ctrlKey) {
    e.preventDefault()
    e.stopImmediatePropagation()
    const offset = camera.position.clone().sub(controls.target)
    const curDist = offset.length()
    const scale = Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.008)
    const nextDist = Math.max(controls.minDistance || 2, Math.min(controls.maxDistance || 80, curDist * scale))
    offset.setLength(nextDist)
    camera.position.copy(controls.target).add(offset)
    return
  }

  // Two-finger touchpad pan (horizontal/diagonal, atau geser vertikal halus tanpa notch mouse)
  const isTrackpadPan =
    Math.abs(e.deltaX) > 0 ||
    (e.deltaMode === 0 && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaY) < 40)
  if (!isTrackpadPan) {
    // Mouse wheel vertikal biasa -> biarkan OrbitControls menangani zoom native
    return
  }

  e.preventDefault()
  e.stopImmediatePropagation()

  const dist = camera.position.distanceTo(controls.target)
  const panScale = Math.max(0.003, dist * 0.0014)

  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion)
  right.y = 0
  if (right.lengthSq() > 1e-6) right.normalize()

  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
  forward.y = 0
  if (forward.lengthSq() > 1e-6) forward.normalize()
  else forward.set(0, 0, -1)

  const delta = new THREE.Vector3()
    .addScaledVector(right, e.deltaX * panScale)
    .addScaledVector(forward, -e.deltaY * panScale)

  camera.position.add(delta)
  controls.target.add(delta)
}

function setTool(tool) {
  activeTool.value = tool
  finishWallChain()
  if (tool === 'hand' || tool === 'wall') {
    detachGizmo()
  } else if (['translate', 'rotate', 'scale'].includes(tool) && (selectedRefs.value.length > 0 || selectedRef.value)) {
    applySelectionVisual(selectedRefs.value.length > 0 ? selectedRefs.value : selectedRef.value)
  } else {
    detachGizmo()
  }
}

function onViewportPointerDown(e) {
  if (e.button !== 0) return
  pointerDownPos = { x: e.clientX, y: e.clientY }
}

function onViewportPointerLeave() {
  if (bulkMoveRafId) {
    cancelAnimationFrame(bulkMoveRafId)
    bulkMoveRafId = null
  }
  pendingBulkPointerCoords = null
  bulkCursorOnFloor.value = false
  if (bulkPreviewGroup) {
    bulkPreviewGroup.visible = false
  }
}

function flushBulkCursorMove() {
  bulkMoveRafId = null
  if (!bulkPlacementActive.value || !pendingBulkPointerCoords) return
  const pt = raycastVenueFloor(pendingBulkPointerCoords)
  if (!pt) {
    bulkCursorOnFloor.value = false
    if (bulkPreviewGroup) bulkPreviewGroup.visible = false
    return
  }
  bulkCursorOnFloor.value = true
  if (bulkPreviewGroup) bulkPreviewGroup.visible = true
  const nextX = Math.round((pt.x + venueW.value / 2) * 100)
  const nextY = Math.round((pt.z + venueD.value / 2) * 100)
  if (!bulkCursorPos.value || bulkCursorPos.value.x !== nextX || bulkCursorPos.value.y !== nextY) {
    bulkCursorPos.value = { x: nextX, y: nextY }
  }
}

function onViewportPointerMove(e) {
  if (bulkPlacementActive.value) {
    pendingBulkPointerCoords = { clientX: e.clientX, clientY: e.clientY }
    if (!bulkMoveRafId) {
      bulkMoveRafId = requestAnimationFrame(flushBulkCursorMove)
    }
    return
  }
  if (activeTool.value === 'wall' && wallChainPoints.value.length > 0) {
    wallHoverPoint.value = clampWallPointToVenue(raycastFloor(e), venueW.value, venueD.value, DEFAULT_WALL_THICKNESS)
    updateWallPreviewLine()
  }
}

async function onViewportPointerUp(e) {
  if (e.button !== 0) return
  if (gizmoWasDragging || transformControls?.dragging || transformControls?.axis) return
  if (Math.abs(e.clientX - pointerDownPos.x) > 5 || Math.abs(e.clientY - pointerDownPos.y) > 5) return
  if (bulkPlacementActive.value) {
    const pt = raycastVenueFloor(e)
    if (!pt) return
    bulkCursorOnFloor.value = true
    bulkCursorPos.value = {
      x: Math.round((pt.x + venueW.value / 2) * 100),
      y: Math.round((pt.z + venueD.value / 2) * 100),
    }
    await nextTick()
    const ok = await bulkPanelRef.value?.confirmPlacement?.()
    if (!ok) {
      const reason = bulkPanelRef.value?.getLastError?.() || 'Posisi susunan tidak valid. Geser ke area lantai yang kosong.'
      errorSimpan.value = reason
      setTimeout(() => {
        if (errorSimpan.value === reason) errorSimpan.value = ''
      }, 3500)
    }
    return
  }
  if (activeTool.value === 'hand') return

  // 1. Wall Drawing Mode: klik titik A -> B -> C (clamp khusus tembok dengan inset thickness / 2)
  if (activeTool.value === 'wall') {
    const pt = clampWallPointToVenue(raycastFloor(e), venueW.value, venueD.value, DEFAULT_WALL_THICKNESS)
    if (!pt) return
    if (wallChainPoints.value.length === 0) {
      wallChainPoints.value = [pt]
      wallHoverPoint.value = pt
      updateWallPreviewLine()
    } else {
      const prev = wallChainPoints.value[wallChainPoints.value.length - 1]
      const len = Math.hypot(pt.x - prev.x, pt.z - prev.z)
      if (len >= 0.3) {
        pushHistory()
        const wallCount = elements.value.filter((el) => el.element_type === 'wall').length + 1
        const newWall = {
          id: `temp_wall_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          temp_id: `temp_wall_${Date.now()}`,
          element_type: 'wall',
          name: `Tembok ${wallCount}`,
          geometry_data: clampWallGeometryToVenue(
            { startX: prev.x, startZ: prev.z, endX: pt.x, endZ: pt.z, length: Number(len.toFixed(2)), height: 3.0, thickness: DEFAULT_WALL_THICKNESS },
            venueW.value,
            venueD.value
          ),
          material_data: { color: '#F3EFEA', roughness: 0.72, texturePreset: 'plaster' },
          is_visible: true,
          is_locked: false,
        }
        elements.value.push(newWall)
        isDirty.value = true
        wallChainPoints.value.push(pt)
        selectedRef.value = { kind: 'element', id: newWall.id }
        await rebuildDynamicObjects()
      }
    }
    return
  }

  // 2. Raycast selection or Door/Window placement on Wall
  const rect = renderer.domElement.getBoundingClientRect()
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  )
  raycaster.setFromCamera(ndc, camera)
  const hits = raycaster.intersectObjects(interactiveMeshes, false)

  if (hits.length > 0) {
    const hit = hits[0]
    const ud = hit.object.userData || {}

    // Door / Window Tool: klik tembok untuk memotong bukaan nyata
    if (['door', 'window'].includes(activeTool.value) && ud.elementType === 'wall') {
      const hostWall = elements.value.find((el) => String(el.id) === String(ud.elementId))
      if (hostWall) {
        const g = hostWall.geometry_data || {}
        const dx = (g.endX ?? 0) - (g.startX ?? 0)
        const dz = (g.endZ ?? 0) - (g.startZ ?? 0)
        const lenSq = Math.max(0.01, dx * dx + dz * dz)
        const ratio = Math.max(0.15, Math.min(0.85, ((hit.point.x - g.startX) * dx + (hit.point.z - g.startZ) * dz) / lenSq))
        const isDoor = activeTool.value === 'door'
        const newOp = {
          id: `temp_${activeTool.value}_${Date.now()}`,
          parent_id: hostWall.id,
          element_type: activeTool.value,
          name: isDoor ? `Pintu ${elements.value.filter((x) => x.element_type === 'door').length + 1}` : `Jendela ${elements.value.filter((x) => x.element_type === 'window').length + 1}`,
          geometry_data: isDoor
            ? { width: 1.1, height: 2.15, offsetRatio: Number(ratio.toFixed(2)), openDirection: 'in' }
            : { width: 1.4, height: 1.2, sillHeight: 0.9, offsetRatio: Number(ratio.toFixed(2)) },
          material_data: { color: isDoor ? '#7F1125' : '#BFDBFE' },
          is_visible: true,
          is_locked: false,
        }
        const existingHosted = elements.value.filter(
          (el) => ['door', 'window'].includes(el.element_type) && String(el.parent_id) === String(hostWall.id)
        )
        const cekOverlap = validateWallOpenings(hostWall, [...existingHosted, newOp])
        if (!cekOverlap.ok) {
          errorSimpan.value = cekOverlap.pesan
          return
        }
        errorSimpan.value = ''
        pushHistory()
        elements.value.push(newOp)
        selectedRef.value = { kind: 'element', id: newOp.id }
        activeTool.value = 'select'
        isDirty.value = true
        await rebuildDynamicObjects()
      }
      return
    }

    if (ud.noteData) {
      selectedNote.value = ud.noteData
      clearSelection()
      return
    }

    if (ud.kind === 'item' && ud.itemId) {
      selectedNote.value = null
      if (e.shiftKey) {
        toggleSelectionRef({ kind: 'item', id: ud.itemId })
      } else {
        setSelection([{ kind: 'item', id: ud.itemId }])
      }
      return
    }

    if (ud.kind === 'element' && ud.elementId) {
      selectedNote.value = null
      if (e.shiftKey) {
        toggleSelectionRef({ kind: 'element', id: ud.elementId })
      } else {
        setSelection([{ kind: 'element', id: ud.elementId }])
      }
      return
    }
  }

  selectedNote.value = null
  if (!e.shiftKey) {
    clearSelection()
  }
}

function onViewportDblClick() {
  if (activeTool.value === 'wall') {
    finishWallChain()
    activeTool.value = 'select'
  }
}

// Actions from Left & Right Panels
async function onAddDecoration(dek) {
  const dimWCm = Math.max(10, Number(dek.panjang || 100))
  const dimDCm = Math.max(10, Number(dek.lebar || 100))
  const clamped = clampPosisiItem(
    Math.round((venueW.value * 100 - dimWCm) / 2),
    Math.round((venueD.value * 100 - dimDCm) / 2),
    dimWCm,
    dimDCm,
    0,
    venueW.value * 100,
    venueD.value * 100
  )
  if (clamped.bounds.melebihiVenue) {
    errorSimpan.value = `Ukuran "${dek.nama_dekorasi || 'Dekorasi'}" (${(dimWCm / 100).toFixed(1)}m × ${(dimDCm / 100).toFixed(1)}m) melebihi dimensi venue (${venueW.value}m × ${venueD.value}m).`
    return
  }
  errorSimpan.value = ''
  pushHistory()
  const newItem = {
    id: `temp_item_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    decoration_id: dek.id,
    posisi_x: clamped.posisi_x,
    posisi_y: clamped.posisi_y,
    rotasi: 0,
    jumlah: 1,
    transform_3d: { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1, isVisible: true, isLocked: false },
    Decoration: { ...dek },
  }
  items.value.push(newItem)
  selectedRef.value = { kind: 'item', id: newItem.id }
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onAddPrimitive(b) {
  pushHistory()
  const el = {
    id: `temp_prim_${Date.now()}`,
    element_type: 'primitive',
    name: `${b.label} ${elements.value.filter((x) => x.element_type === 'primitive').length + 1}`,
    geometry_data: { shape: b.shape, width: b.w, height: b.h, depth: b.d },
    position_data: { x: 0, y: 0, z: 0 },
    rotation_data: { x: 0, y: 0, z: 0 },
    scale_data: { x: 1, y: 1, z: 1 },
    material_data: { color: '#E9D8C8', roughness: 0.6 },
    is_visible: true,
    is_locked: false,
  }
  elements.value.push(el)
  selectedRef.value = { kind: 'element', id: el.id }
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onToggleCeiling() {
  pushHistory()
  if (hasCeiling.value) {
    elements.value = elements.value.filter((e) => e.element_type !== 'ceiling')
  } else {
    elements.value.push({
      id: `temp_ceil_${Date.now()}`,
      element_type: 'ceiling',
      name: 'Plafon Venue',
      geometry_data: { width: venueW.value, depth: venueD.value, height: 3.2, thickness: 0.12 },
      position_data: { x: 0, y: 0, z: 0 },
      material_data: { color: '#FAF8F5', roughness: 0.85 },
      is_visible: true,
      is_locked: false,
    })
  }
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onUpdateItem(patch) {
  const target = items.value.find((i) => String(i.id) === String(patch.id))
  if (!target) return
  if (target.transform_3d?.isLocked) {
    errorSimpan.value = 'Objek sedang dikunci. Buka kunci pada panel Lapisan untuk mengubah propertinya.'
    return
  }

  const prevT3 = target.transform_3d || { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1, isVisible: true, isLocked: false }
  const mergedT3 = patch.transform_3d ? { ...prevT3, ...patch.transform_3d } : { ...prevT3 }
  const safeScaleX = Number(Math.max(0.1, Math.min(10, Number.isFinite(Number(mergedT3.scaleX)) && Number(mergedT3.scaleX) > 0 ? Math.abs(Number(mergedT3.scaleX)) : 1)).toFixed(2))
  const safeScaleY = Number(Math.max(0.1, Math.min(10, Number.isFinite(Number(mergedT3.scaleY)) && Number(mergedT3.scaleY) > 0 ? Math.abs(Number(mergedT3.scaleY)) : 1)).toFixed(2))
  const safeScaleZ = Number(Math.max(0.1, Math.min(10, Number.isFinite(Number(mergedT3.scaleZ)) && Number(mergedT3.scaleZ) > 0 ? Math.abs(Number(mergedT3.scaleZ)) : 1)).toFixed(2))
  const safeElevY = Number(Math.max(-2, Math.min(50, Number.isFinite(Number(mergedT3.elevationY)) ? Number(mergedT3.elevationY) : 0)).toFixed(2))

  const nextRot = patch.rotasi !== undefined ? normalisasiRotasi(patch.rotasi) : normalisasiRotasi(target.rotasi || 0)
  const rawX = patch.posisi_x !== undefined && Number.isFinite(Number(patch.posisi_x)) ? Number(patch.posisi_x) : Number(target.posisi_x || 0)
  const rawY = patch.posisi_y !== undefined && Number.isFinite(Number(patch.posisi_y)) ? Number(patch.posisi_y) : Number(target.posisi_y || 0)
  const nextJumlah = patch.jumlah !== undefined ? Math.max(1, parseInt(patch.jumlah, 10) || 1) : Math.max(1, Number(target.jumlah || 1))

  const dimWCm = Math.max(10, Number(target.Decoration?.panjang || 100))
  const dimDCm = Math.max(10, Number(target.Decoration?.lebar || 100))
  const clamped = clampPosisiItem(
    rawX,
    rawY,
    dimWCm,
    dimDCm,
    nextRot,
    venueW.value * 100,
    venueD.value * 100,
    { scaleX: safeScaleX, scaleZ: safeScaleZ }
  )
  if (clamped.bounds.melebihiVenue) {
    errorSimpan.value = `Ukuran "${target.Decoration?.nama_dekorasi || 'Dekorasi'}" pada skala & rotasi tersebut melebihi dimensi venue (${venueW.value}m × ${venueD.value}m).`
    return
  }

  errorSimpan.value = ''
  pushHistory()
  const sanitizedItem = {
    ...target,
    ...patch,
    posisi_x: clamped.posisi_x,
    posisi_y: clamped.posisi_y,
    rotasi: nextRot,
    jumlah: nextJumlah,
    transform_3d: {
      ...mergedT3,
      elevationY: safeElevY,
      scaleX: safeScaleX,
      scaleY: safeScaleY,
      scaleZ: safeScaleZ,
    },
  }
  items.value = items.value.map((i) => (String(i.id) === String(patch.id) ? sanitizedItem : i))
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onUpdateElement(patch) {
  const target = elements.value.find((e) => String(e.id) === String(patch.id))
  if (!target) return
  if (target.is_locked) {
    errorSimpan.value = `"${target.name || 'Elemen'}" sedang dikunci. Buka kunci pada panel Lapisan untuk mengubah propertinya.`
    return
  }

  const candidate = { ...target, ...patch }
  if (candidate.element_type === 'wall' && patch.geometry_data) {
    candidate.geometry_data = clampWallGeometryToVenue(candidate.geometry_data, venueW.value, venueD.value)
    // Pastikan perubahan dimensi tembok tidak membuat pintu/jendela yang menempel saling overlap atau keluar tembok
    const hosted = elements.value.filter(
      (el) => ['door', 'window'].includes(el.element_type) && String(el.parent_id) === String(candidate.id)
    )
    if (hosted.length > 0) {
      const cekWallOps = validateWallOpenings(candidate, hosted)
      if (!cekWallOps.ok) {
        errorSimpan.value = cekWallOps.pesan
        return
      }
    }
  } else if (['door', 'window'].includes(candidate.element_type) && patch.geometry_data) {
    const hostWall = elements.value.find((e) => e.element_type === 'wall' && String(e.id) === String(candidate.parent_id))
    if (hostWall) {
      const siblingOpenings = elements.value
        .filter((el) => ['door', 'window'].includes(el.element_type) && String(el.parent_id) === String(hostWall.id))
        .map((el) => (String(el.id) === String(candidate.id) ? candidate : el))
      const cekOps = validateWallOpenings(hostWall, siblingOpenings)
      if (!cekOps.ok) {
        errorSimpan.value = cekOps.pesan
        return
      }
    }
  } else if (candidate.element_type === 'primitive' && patch.geometry_data) {
    const clampedPrim = clampPrimitivePosition(candidate, candidate.position_data, candidate.rotation_data, candidate.scale_data)
    candidate.position_data = clampedPrim.position_data
    candidate.scale_data = clampedPrim.scale_data
  }

  errorSimpan.value = ''
  pushHistory()
  elements.value = elements.value.map((e) => (String(e.id) === String(patch.id) ? candidate : e))
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onApplyAllWalls(sourceWall) {
  const h = sourceWall.geometry_data?.height || 3
  const t = sourceWall.geometry_data?.thickness || DEFAULT_WALL_THICKNESS
  const mat = { ...(sourceWall.material_data || {}) }

  const nextElements = elements.value.map((e) =>
    e.element_type === 'wall'
      ? {
          ...e,
          geometry_data: clampWallGeometryToVenue(
            { ...(e.geometry_data || {}), height: h, thickness: t },
            venueW.value,
            venueD.value
          ),
          material_data: { ...mat },
        }
      : e
  )

  for (const w of nextElements.filter((e) => e.element_type === 'wall')) {
    const hosted = nextElements.filter(
      (el) => ['door', 'window'].includes(el.element_type) && String(el.parent_id) === String(w.id)
    )
    if (hosted.length > 0) {
      const cek = validateWallOpenings(w, hosted)
      if (!cek.ok) {
        errorSimpan.value = `Gagal menerapkan ke "${w.name}": ${cek.pesan}`
        return
      }
    }
  }

  errorSimpan.value = ''
  pushHistory()
  elements.value = nextElements
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onSnapFloor() {
  if (selectedRef.value?.kind !== 'item') return
  const it = items.value.find((i) => String(i.id) === String(selectedRef.value.id))
  if (!it) return
  await onUpdateItem({ id: it.id, transform_3d: { ...(it.transform_3d || {}), elevationY: 0 } })
}

async function onMirrorItem(axis) {
  if (selectedRef.value?.kind !== 'item') return
  const it = items.value.find((i) => String(i.id) === String(selectedRef.value.id))
  if (!it) return
  const cur = it.transform_3d || {}
  await onUpdateItem({
    id: it.id,
    transform_3d: { ...cur, [axis === 'x' ? 'mirrorX' : 'mirrorZ']: !cur[axis === 'x' ? 'mirrorX' : 'mirrorZ'] },
  })
}

async function onMoveSelectedGroup3D({ dx = 0, dy = 0 }) {
  const targets = getSelectedUnlockedItems3D()
  if (targets.length === 0) return
  const moveRes = computeGroupMove(targets, dx, dy, venueW.value * 100, venueD.value * 100)
  if (!moveRes.ok) {
    errorSimpan.value = moveRes.reason
    setTimeout(() => { errorSimpan.value = '' }, 3500)
    return
  }
  pushHistory()
  const updateMap = new Map(moveRes.updates.map((u) => [String(u.id), u]))
  items.value = items.value.map((it) => {
    const u = updateMap.get(String(it.id))
    return u ? { ...it, posisi_x: u.posisi_x, posisi_y: u.posisi_y } : it
  })
  errorSimpan.value = ''
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onRotateSelectedGroup3D(deltaDeg) {
  const targets = getSelectedUnlockedItems3D()
  if (targets.length === 0) return
  const rotRes = computeGroupRotation(targets, deltaDeg, venueW.value * 100, venueD.value * 100)
  if (!rotRes.ok) {
    errorSimpan.value = rotRes.reason
    setTimeout(() => { errorSimpan.value = '' }, 3500)
    return
  }
  pushHistory()
  const updateMap = new Map(rotRes.updates.map((u) => [String(u.id), u]))
  items.value = items.value.map((it) => {
    const u = updateMap.get(String(it.id))
    return u ? { ...it, posisi_x: u.posisi_x, posisi_y: u.posisi_y, rotasi: u.rotasi } : it
  })
  errorSimpan.value = ''
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onDuplicateSelected() {
  const targets = selectedRefs.value.length > 0
    ? selectedRefs.value
    : (selectedRef.value ? [selectedRef.value] : [])
  if (targets.length === 0) return

  const newSelections = []
  let didMutate = false

  // Duplicate all selected decorations as one cohesive group preserving relative positions
  const itemTargets = targets
    .filter((t) => t.kind === 'item')
    .map((t) => items.value.find((i) => String(i.id) === String(t.id)))
    .filter(Boolean)

  if (itemTargets.length > 0) {
    const dupRes = computeGroupDuplicate(itemTargets, venueW.value * 100, venueD.value * 100, 50)
    if (!dupRes.ok) {
      errorSimpan.value = dupRes.reason
      setTimeout(() => { errorSimpan.value = '' }, 3500)
      return
    }
    pushHistory()
    didMutate = true
    for (const clone of dupRes.clones) {
      items.value.push(clone)
      newSelections.push({ kind: 'item', id: clone.id })
    }
  }

  for (const target of targets.filter((t) => t.kind === 'element')) {
    const el = elements.value.find((e) => String(e.id) === String(target.id))
    if (!el || el.element_type !== 'primitive') continue
    const clampedPrim = clampPrimitivePosition(
      el,
      { x: Number(el.position_data?.x || 0) + 0.5, y: Number(el.position_data?.y || 0), z: Number(el.position_data?.z || 0) + 0.5 },
      el.rotation_data,
      el.scale_data
    )
    if (!didMutate) {
      pushHistory()
      didMutate = true
    }
    const clone = {
      ...JSON.parse(JSON.stringify(el)),
      id: `temp_prim_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${el.name} (Salinan)`,
      position_data: clampedPrim.position_data,
      is_locked: false,
    }
    elements.value.push(clone)
    newSelections.push({ kind: 'element', id: clone.id })
  }

  if (!didMutate) return
  selectedRefs.value = newSelections
  selectedRef.value = newSelections[newSelections.length - 1] || null
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onDeleteSelected() {
  const targets = selectedRefs.value.length > 0
    ? selectedRefs.value
    : (selectedRef.value ? [selectedRef.value] : [])
  if (targets.length === 0) return

  const delItemIds = new Set()
  const delElIds = new Set()
  let lockedSkipped = 0

  for (const target of targets) {
    if (target.kind === 'item') {
      const it = items.value.find((i) => String(i.id) === String(target.id))
      if (!it) continue
      if (it.transform_3d?.isLocked) {
        lockedSkipped += 1
        continue
      }
      delItemIds.add(String(it.id))
    } else {
      const el = elements.value.find((e) => String(e.id) === String(target.id))
      if (!el) continue
      if (el.is_locked) {
        lockedSkipped += 1
        continue
      }
      delElIds.add(String(el.id))
    }
  }

  if (delItemIds.size === 0 && delElIds.size === 0) {
    if (lockedSkipped > 0) {
      errorSimpan.value = 'Objek terpilih sedang dikunci. Buka kunci terlebih dahulu untuk menghapusnya.'
    }
    return
  }

  pushHistory()
  if (delItemIds.size > 0) {
    items.value = items.value.filter((i) => !delItemIds.has(String(i.id)))
  }
  if (delElIds.size > 0) {
    elements.value = elements.value.filter((e) => !delElIds.has(String(e.id)) && !delElIds.has(String(e.parent_id)))
  }

  errorSimpan.value = lockedSkipped > 0 ? `${lockedSkipped} objek terkunci dilewati saat menghapus.` : ''
  clearSelection()
  isDirty.value = true
  await rebuildDynamicObjects()
}

async function onToggleVisibility({ kind, id }) {
  pushHistory()
  if (kind === 'item') {
    items.value = items.value.map((i) =>
      String(i.id) === String(id) ? { ...i, transform_3d: { ...(i.transform_3d || {}), isVisible: i.transform_3d?.isVisible === false } } : i
    )
  } else {
    elements.value = elements.value.map((e) => (String(e.id) === String(id) ? { ...e, is_visible: e.is_visible === false } : e))
  }
  isDirty.value = true
  await rebuildDynamicObjects()
}

function onToggleLock({ kind, id }) {
  if (kind === 'item') {
    items.value = items.value.map((i) =>
      String(i.id) === String(id) ? { ...i, transform_3d: { ...(i.transform_3d || {}), isLocked: !i.transform_3d?.isLocked } } : i
    )
  } else {
    elements.value = elements.value.map((e) => (String(e.id) === String(id) ? { ...e, is_locked: !e.is_locked } : e))
  }
  isDirty.value = true
  if (selectedRef.value) applySelectionVisual(selectedRef.value)
}

function getSelectedNotePopoverStyle(note) {
  return {
    card: { backgroundColor: note?.warna || '#F7E3A8' },
    title: { color: '#2A111A' },
    body: { color: '#3F1D2B' },
  }
}

function toggleThemeMode() {
  themeMode.value = themeMode.value === 'dark' ? 'light' : 'dark'
  const bgHex = themeMode.value === 'dark' ? THEME_BG_DARK : THEME_BG_LIGHT
  sceneSettings.value.themeMode = themeMode.value
  sceneSettings.value.backgroundColor = bgHex
  try {
    localStorage.setItem(THEME_PREF_KEY, themeMode.value)
  } catch {}
  applySceneSettings()
}

function onUpdateFloor(patch) {
  sceneSettings.value.floor = { ...sceneSettings.value.floor, ...patch }
  isDirty.value = true
  applySceneSettings()
}

function onUpdateLighting(patch) {
  sceneSettings.value.lighting = { ...sceneSettings.value.lighting, ...patch }
  isDirty.value = true
  applySceneSettings()
}

function rebuildVenueFloorGeometry() {
  if (!scene) return
  const floorThickness = 0.08
  if (floorMesh) {
    const prevFloorMat = floorMesh.material
    floorMesh.geometry?.dispose?.()
    floorMesh.geometry = new THREE.BoxGeometry(venueW.value, floorThickness, venueD.value)
    floorMesh.material = buildStandardMaterial(sceneSettings.value.floor, venueW.value / 2, venueD.value / 2)
    safeDisposeMaterial(prevFloorMat)
    floorMesh.position.y = -floorThickness / 2
  }
  if (borderLine) {
    borderLine.geometry?.dispose?.()
    const borderBoxGeo = new THREE.BoxGeometry(venueW.value, 0.02, venueD.value)
    borderLine.geometry = new THREE.EdgesGeometry(borderBoxGeo)
    borderBoxGeo.dispose()
  }
  if (gridHelper) {
    scene.remove(gridHelper)
    gridHelper.geometry?.dispose?.()
    gridHelper.material?.dispose?.()
    gridHelper = createRectangularGrid(venueW.value, venueD.value, 1, 0xcf2c2f, 0xcbd5e1)
    gridHelper.position.y = 0.005
    gridHelper.visible = showGrid.value
    scene.add(gridHelper)
  }
  if (controls) {
    controls.maxDistance = Math.max(45, Math.max(venueW.value, venueD.value) * 3.5)
  }
}

async function onUpdateVenueSize({ panjang_venue, lebar_venue }) {
  const proyekId = proyek.value?.id
  if (!proyekId || updatingVenue.value) return
  const nextW = Number(panjang_venue)
  const nextD = Number(lebar_venue)
  if (!Number.isFinite(nextW) || !Number.isFinite(nextD) || nextW < 2 || nextD < 2) return

  // Validasi dan hitung re-clamp sebelum mengirim perubahan ukuran venue ke backend (konsisten dengan Workspace 2D F-08)
  const reclampResult = reclampItemsUntukVenue(items.value, nextW * 100, nextD * 100)
  if (reclampResult.oversizedItems.length > 0) {
    const daftarNama = reclampResult.oversizedItems
      .slice(0, 3)
      .map((o) => `"${o.nama}"`)
      .join(', ')
    errorSimpan.value = `Tidak dapat memperkecil venue menjadi ${nextW}m × ${nextD}m karena dekorasi ${daftarNama} melebihi ukuran venue baru.`
    return
  }

  updatingVenue.value = true
  errorSimpan.value = ''
  try {
    const res = await fetch(`${API}/proyek/${proyekId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify({ panjang_venue: nextW, lebar_venue: nextD }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal memperbarui ukuran venue.')

    const updated = body.data || { ...proyek.value, panjang_venue: nextW, lebar_venue: nextD }
    if (dataRancangan.value) {
      if (dataRancangan.value.proyek) dataRancangan.value.proyek = { ...dataRancangan.value.proyek, ...updated }
      if (dataRancangan.value.Project) dataRancangan.value.Project = { ...dataRancangan.value.Project, ...updated }
      if (!dataRancangan.value.proyek && !dataRancangan.value.Project) dataRancangan.value.proyek = updated
    }

    let adaPenyesuaian = false
    if (reclampResult.hasChanges) {
      items.value = reclampResult.items
      adaPenyesuaian = true
    }

    // Re-clamp elemen struktur (tembok, plafon, bentuk dasar) agar tetap di dalam batas venue baru
    if (elements.value.length > 0) {
      elements.value = elements.value.map((el) => {
        if (el.element_type === 'wall' && el.geometry_data) {
          const clampedGeo = clampWallGeometryToVenue(el.geometry_data, nextW, nextD)
          if (JSON.stringify(clampedGeo) !== JSON.stringify(el.geometry_data)) adaPenyesuaian = true
          return { ...el, geometry_data: clampedGeo }
        }
        if (el.element_type === 'ceiling' && el.geometry_data) {
          const nextGeo = {
            ...el.geometry_data,
            width: Math.min(Number(el.geometry_data.width || nextW), nextW),
            depth: Math.min(Number(el.geometry_data.depth || nextD), nextD),
          }
          if (nextGeo.width !== el.geometry_data.width || nextGeo.depth !== el.geometry_data.depth) adaPenyesuaian = true
          return { ...el, geometry_data: nextGeo }
        }
        if (el.element_type === 'primitive') {
          const clampedPrim = clampPrimitivePosition(el, el.position_data, el.rotation_data, el.scale_data)
          if (JSON.stringify(clampedPrim.position_data) !== JSON.stringify(el.position_data)) adaPenyesuaian = true
          return { ...el, position_data: clampedPrim.position_data, scale_data: clampedPrim.scale_data }
        }
        return el
      })
    }

    if (adaPenyesuaian) {
      isDirty.value = true
    }

    rebuildVenueFloorGeometry()
    await rebuildDynamicObjects()
    pesanSukses.value = adaPenyesuaian
      ? `Ukuran venue diperbarui menjadi ${nextW}m × ${nextD}m & posisi objek disesuaikan ke dalam batas baru. Klik Simpan untuk menyimpan.`
      : `Ukuran venue diperbarui menjadi ${nextW}m × ${nextD}m & tersinkron ke Proyek Saya!`
    setTimeout(() => { pesanSukses.value = '' }, 4000)
  } catch (err) {
    errorSimpan.value = err.message || 'Gagal memperbarui ukuran venue.'
  } finally {
    updatingVenue.value = false
  }
}

function onSetQuality(q) {
  sceneSettings.value.quality = q
  isDirty.value = true
  applySceneSettings()
}

// Save entire 3D Scene (atomic transaction + ID sync)
async function simpanScene3D() {
  if (!rancangan.value?.id || menyimpan.value) return
  menyimpan.value = true
  errorSimpan.value = ''
  pesanSukses.value = ''
  try {
    const payload = {
      scene_3d_settings: sceneSettings.value,
      items: items.value.map((i) => ({
        id: typeof i.id === 'number' ? i.id : undefined,
        decoration_id: i.decoration_id,
        posisi_x: Math.round(i.posisi_x),
        posisi_y: Math.round(i.posisi_y),
        rotasi: Math.round(i.rotasi || 0),
        jumlah: Math.max(1, parseInt(i.jumlah || 1, 10)),
        transform_3d: i.transform_3d || null,
      })),
      elements: elements.value.map((e, idx) => ({
        id: typeof e.id === 'number' ? e.id : undefined,
        temp_id: String(e.id),
        parent_id: e.parent_id !== undefined ? e.parent_id : null,
        element_type: e.element_type,
        name: e.name,
        geometry_data: e.geometry_data || null,
        position_data: e.position_data || null,
        rotation_data: e.rotation_data || null,
        scale_data: e.scale_data || null,
        material_data: e.material_data || null,
        is_visible: e.is_visible !== false,
        is_locked: Boolean(e.is_locked),
        sort_order: idx,
      })),
    }

    const res = await fetch(`${API}/rancangan/${rancangan.value.id}/scene3d`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...auth.authHeader() },
      body: JSON.stringify(payload),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(body.pesan || 'Gagal menyimpan scene 3D.')

    const d = body.data
    dataRancangan.value = d
    items.value = (d.DesignItems || []).map((di) => ({
      id: di.id,
      decoration_id: di.decoration_id,
      posisi_x: Number(di.posisi_x || 0),
      posisi_y: Number(di.posisi_y || 0),
      rotasi: Number(di.rotasi || 0),
      jumlah: Math.max(1, Number(di.jumlah || 1)),
      transform_3d: di.transform_3d || { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1, isVisible: true, isLocked: false },
      Decoration: di.Decoration || {},
    }))
    elements.value = (d.Design3DElements || []).map((el) => ({ ...el }))
    selectedRef.value = null
    isDirty.value = false
    await rebuildDynamicObjects()
    pesanSukses.value = 'Scene 3D berhasil disimpan & disinkronkan dengan Workspace 2D!'
    setTimeout(() => { pesanSukses.value = '' }, 3500)
  } catch (err) {
    errorSimpan.value = err.message || 'Gagal menyimpan scene 3D.'
  } finally {
    menyimpan.value = false
  }
}

async function onRecommendationApplied3D(appliedPayload) {
  const fresh = appliedPayload?.rancangan
  if (!fresh) return
  const addedIds = new Set((appliedPayload.added_items || []).map((a) => Number(a.design_item_id)))
  const mappedFresh = (fresh.DesignItems || []).map((di) => ({
    id: di.id,
    decoration_id: di.decoration_id,
    posisi_x: Number(di.posisi_x || 0),
    posisi_y: Number(di.posisi_y || 0),
    rotasi: Number(di.rotasi || 0),
    jumlah: Math.max(1, Number(di.jumlah || 1)),
    transform_3d: di.transform_3d || { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1, isVisible: true, isLocked: false },
    Decoration: di.Decoration || {},
  }))

  if (isDirty.value && addedIds.size > 0) {
    const existingIds = new Set(items.value.map((it) => Number(it.id)))
    const newlyAdded = mappedFresh.filter((di) => addedIds.has(Number(di.id)) && !existingIds.has(Number(di.id)))
    items.value = [...items.value, ...newlyAdded]
  } else {
    dataRancangan.value = fresh
    items.value = mappedFresh
    elements.value = (fresh.Design3DElements || []).map((el) => ({ ...el }))
    selectedRef.value = null
    isDirty.value = false
  }

  await rebuildDynamicObjects()
  const count = appliedPayload.added_items?.length || 0
  pesanSukses.value = count > 0
    ? `${count} dekorasi dari rekomendasi tersimpan ditambahkan ke Workspace 3D!`
    : 'Rekomendasi tersimpan berhasil disinkronkan!'
  setTimeout(() => { pesanSukses.value = '' }, 3500)
}

function clearBulkPreview3D() {
  bulkPreviewVersion += 1
  bulkPreviewMeshSig = ''
  bulkPreviewBuildingSig = ''
  bulkPreviewLayoutSig = ''
  bulkPreviewLastValid = null
  latestBulkPreviewData = null
  if (bulkMoveRafId) {
    cancelAnimationFrame(bulkMoveRafId)
    bulkMoveRafId = null
  }
  pendingBulkPointerCoords = null
  if (bulkPreviewGroup && scene) {
    scene.remove(bulkPreviewGroup)
  }
  for (const instMesh of bulkPreviewInstancedMeshes) {
    if (instMesh.userData?.ownsGeometry) {
      instMesh.geometry?.dispose?.()
    }
    instMesh.dispose?.()
  }
  bulkPreviewInstancedMeshes = []
  for (const mat of bulkPreviewGhostMats) {
    mat?.dispose?.()
  }
  bulkPreviewGhostMats = []
  bulkPreviewGroup = null
}

const GHOST_VALID_TINT = new THREE.Color(0xdbeafe)
const GHOST_VALID_EMISSIVE = new THREE.Color(0x3b82f6)
const GHOST_INVALID_TINT = new THREE.Color(0xef4444)
const GHOST_INVALID_EMISSIVE = new THREE.Color(0xdc2626)

function cloneGhostMaterial(srcMat) {
  const mat = srcMat && typeof srcMat.clone === 'function'
    ? srcMat.clone()
    : new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65, metalness: 0.05 })
  mat.transparent = true
  mat.opacity = 0.45
  mat.depthWrite = false
  const validColor = mat.color ? mat.color.clone().lerp(GHOST_VALID_TINT, 0.55) : GHOST_VALID_TINT.clone()
  mat.userData = {
    ...(mat.userData || {}),
    ghostValidColor: validColor,
  }
  if (mat.color) mat.color.copy(validColor)
  if (mat.emissive) {
    mat.emissive.copy(GHOST_VALID_EMISSIVE)
    mat.emissiveIntensity = 0.16
  }
  mat.needsUpdate = true
  return mat
}

function applyGhostValidationTint(isValid) {
  if (bulkPreviewLastValid === isValid) return
  bulkPreviewLastValid = isValid
  for (const mat of bulkPreviewGhostMats) {
    if (!mat) continue
    mat.opacity = isValid ? 0.45 : 0.52
    if (mat.color) {
      mat.color.copy(isValid ? (mat.userData?.ghostValidColor || GHOST_VALID_TINT) : GHOST_INVALID_TINT)
    }
    if (mat.emissive) {
      mat.emissive.copy(isValid ? GHOST_VALID_EMISSIVE : GHOST_INVALID_EMISSIVE)
      mat.emissiveIntensity = isValid ? 0.16 : 0.36
    }
  }
}

function updateBulkGhostInstanceMatrices(localItems) {
  const itemMatrix = new THREE.Matrix4()
  const finalMatrix = new THREE.Matrix4()
  const quat = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const scale = new THREE.Vector3(1, 1, 1)
  const yAxis = new THREE.Vector3(0, 1, 0)

  for (const instMesh of bulkPreviewInstancedMeshes) {
    const subMatrix = instMesh.userData?.subMatrix
    for (let i = 0; i < localItems.length; i += 1) {
      const it = localItems[i]
      pos.set(it.localX, 0, it.localZ)
      quat.setFromAxisAngle(yAxis, it.rotY)
      itemMatrix.compose(pos, quat, scale)
      if (subMatrix) {
        finalMatrix.multiplyMatrices(itemMatrix, subMatrix)
      } else {
        finalMatrix.copy(itemMatrix)
      }
      instMesh.setMatrixAt(i, finalMatrix)
    }
    instMesh.instanceMatrix.needsUpdate = true
  }
}

async function onBulkPreview3D(previewData) {
  if (!scene || !previewData?.placements?.length || !previewData.decoration) {
    clearBulkPreview3D()
    return
  }

  latestBulkPreviewData = previewData
  const dek = previewData.decoration
  const transforms = computeGhostInstanceTransforms(previewData, venueW.value, venueD.value)
  const count = transforms.localItems.length
  const wM = Math.max(0.2, Number(dek.panjang || 50) / 100)
  const dM = Math.max(0.2, Number(dek.lebar || 50) / 100)
  const hM = Math.max(0.2, Number(dek.tinggi || 90) / 100)
  const meshSig = `${dek.id}|${count}`
  const lp = previewData.layoutParams || previewData.summary || {}
  const layoutSig = `${lp.pattern || ''}|${lp.columns || ''}|${lp.spacingX || ''}|${lp.spacingY || ''}|${lp.aisleWidth || ''}|${lp.rotation || 0}`

  // Fast path 1 & 2: Reuse existing InstancedMesh group without recreating geometry or materials
  if (bulkPreviewGroup && bulkPreviewMeshSig === meshSig && bulkPreviewInstancedMeshes.length > 0) {
    if (bulkPreviewLayoutSig !== layoutSig) {
      updateBulkGhostInstanceMatrices(transforms.localItems)
      bulkPreviewLayoutSig = layoutSig
    }
    bulkPreviewGroup.position.set(transforms.anchorWorldX, 0, transforms.anchorWorldZ)
    bulkPreviewGroup.visible = bulkCursorOnFloor.value
    applyGhostValidationTint(transforms.allValid)
    return
  }

  // Jangan batalkan pemuatan model yang sedang berjalan saat kursor bergerak!
  // Setelah pemuatan selesai, ghost akan otomatis memakai latestBulkPreviewData terbaru.
  if (bulkPreviewBuildingSig === meshSig) {
    return
  }

  clearBulkPreview3D()
  latestBulkPreviewData = previewData
  bulkPreviewBuildingSig = meshSig
  const myVersion = ++bulkPreviewVersion
  const group = new THREE.Group()
  group.name = 'bulk_preview_group'

  // Gunakan resolver model yang persis sama dengan objek 3D asli (library + upload + procedural)
  let cachedProto = null
  let protoOwnsGeometry = false
  const sourceInfo = resolveItemModelSource(dek, API_BASE, auth.token)
  if (sourceInfo.kind === 'library' || sourceInfo.kind === 'upload') {
    try {
      const loader = createCompatibleGLTFLoader()
      cachedProto = await load3DModel(loader, sourceInfo.url, wM, hM, dM)
    } catch {
      cachedProto = null
    }
  }
  if (myVersion !== bulkPreviewVersion || !scene) return

  if (!cachedProto) {
    try {
      cachedProto = generateProceduralAsset(dek, wM, hM, dM)
      protoOwnsGeometry = true
    } catch {
      cachedProto = null
    }
  }

  const instMeshes = []
  const ghostMats = []

  if (cachedProto) {
    cachedProto.updateMatrixWorld(true)
    const invRoot = cachedProto.matrixWorld.clone().invert()
    cachedProto.traverse((child) => {
      if (!child.isMesh || !child.geometry) return
      const subMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, child.matrixWorld)
      let clonedMat
      if (Array.isArray(child.material)) {
        clonedMat = child.material.map((m) => {
          const gm = cloneGhostMaterial(m)
          ghostMats.push(gm)
          return gm
        })
      } else {
        clonedMat = cloneGhostMaterial(child.material)
        ghostMats.push(clonedMat)
      }
      const instMesh = new THREE.InstancedMesh(child.geometry, clonedMat, count)
      instMesh.castShadow = false
      instMesh.receiveShadow = false
      instMesh.frustumCulled = false
      instMesh.raycast = () => {}
      instMesh.userData = { subMatrix, ownsGeometry: protoOwnsGeometry }
      group.add(instMesh)
      instMeshes.push(instMesh)
    })
  }

  if (instMeshes.length === 0) {
    const fallbackGeo = new THREE.BoxGeometry(wM, hM, dM)
    const fallbackMat = cloneGhostMaterial(null)
    ghostMats.push(fallbackMat)
    const instMesh = new THREE.InstancedMesh(fallbackGeo, fallbackMat, count)
    instMesh.castShadow = false
    instMesh.receiveShadow = false
    instMesh.frustumCulled = false
    instMesh.raycast = () => {}
    instMesh.userData = {
      subMatrix: new THREE.Matrix4().makeTranslation(0, hM / 2, 0),
      ownsGeometry: true,
    }
    group.add(instMesh)
    instMeshes.push(instMesh)
  }

  // Ambil data posisi & rotasi terbaru (karena kursor mungkin sudah bergerak saat model dimuat)
  const finalData = latestBulkPreviewData || previewData
  const finalTransforms = computeGhostInstanceTransforms(finalData, venueW.value, venueD.value)
  const finalLp = finalData.layoutParams || finalData.summary || {}
  const finalLayoutSig = `${finalLp.pattern || ''}|${finalLp.columns || ''}|${finalLp.spacingX || ''}|${finalLp.spacingY || ''}|${finalLp.aisleWidth || ''}|${finalLp.rotation || 0}`

  bulkPreviewGroup = group
  bulkPreviewInstancedMeshes = instMeshes
  bulkPreviewGhostMats = ghostMats
  bulkPreviewMeshSig = meshSig
  bulkPreviewBuildingSig = ''
  bulkPreviewLayoutSig = finalLayoutSig
  bulkPreviewLastValid = null

  updateBulkGhostInstanceMatrices(finalTransforms.localItems)
  group.position.set(finalTransforms.anchorWorldX, 0, finalTransforms.anchorWorldZ)
  group.visible = bulkCursorOnFloor.value
  applyGhostValidationTint(finalTransforms.allValid)
  scene.add(group)
}

async function onBulkApplied3D(responseBody) {
  bulkPlacementActive.value = false
  bulkCursorOnFloor.value = false
  bulkCursorPos.value = null
  clearBulkPreview3D()
  const fresh = responseBody?.data
  if (!fresh) return
  // Rekam 1 langkah undo untuk seluruh batch Susun Massal
  pushHistory()
  const addedIds = new Set((responseBody.created_item_ids || []).map(Number))
  const mappedFresh = (fresh.DesignItems || []).map((di) => ({
    id: di.id,
    decoration_id: di.decoration_id,
    posisi_x: Number(di.posisi_x || 0),
    posisi_y: Number(di.posisi_y || 0),
    rotasi: Number(di.rotasi || 0),
    jumlah: Math.max(1, Number(di.jumlah || 1)),
    transform_3d: di.transform_3d || { elevationY: 0, rotX: 0, rotZ: 0, scaleX: 1, scaleY: 1, scaleZ: 1, isVisible: true, isLocked: false },
    Decoration: di.Decoration || {},
  }))

  if (isDirty.value && addedIds.size > 0) {
    const existingIds = new Set(items.value.map((it) => Number(it.id)))
    const newlyAdded = mappedFresh.filter((di) => addedIds.has(Number(di.id)) && !existingIds.has(Number(di.id)))
    items.value = [...items.value, ...newlyAdded]
  } else {
    dataRancangan.value = fresh
    items.value = mappedFresh
    elements.value = (fresh.Design3DElements || []).map((el) => ({ ...el }))
    isDirty.value = false
  }

  await rebuildDynamicObjects()

  if (Array.isArray(responseBody.created_item_ids) && responseBody.created_item_ids.length > 0) {
    setSelection(responseBody.created_item_ids.map((id) => ({ kind: 'item', id: Number(id) })))
  }

  const count = responseBody.created_count || 0
  pesanSukses.value = responseBody.already_applied
    ? 'Susun Massal ini sudah diterapkan sebelumnya (tanpa duplikasi).'
    : `Susun Massal berhasil: ${count} objek ditambahkan ke Workspace 3D!`
  setTimeout(() => { pesanSukses.value = '' }, 4000)
}

// Camera Presets
function resetCameraPosition() {
  if (!controls || !camera) return
  activeViewPreset.value = 'perspective'
  const maxDim = Math.max(venueW.value, venueD.value)
  controls.target.set(0, 0, 0)
  camera.up.set(0, 1, 0)
  camera.position.set(0, maxDim * 1.05, maxDim * 1.25)
  controls.update()
}
function setPresetPerspektif() { resetCameraPosition() }
function setPresetTampakAtas() {
  if (!controls || !camera) return
  activeViewPreset.value = 'top'
  const maxDim = Math.max(venueW.value, venueD.value)
  controls.target.set(0, 0, 0)
  camera.up.set(0, 1, 0) // Pertahankan orientasi Y-up agar orbit tidak pernah miring/roll
  camera.position.set(0, maxDim * 1.45, 0.35)
  controls.update()
}
function toggleTopView() {
  if (activeViewPreset.value === 'top') {
    resetCameraPosition()
  } else {
    setPresetTampakAtas()
  }
}
function toggleGrid() {
  showGrid.value = !showGrid.value
  if (gridHelper) gridHelper.visible = showGrid.value
}
function onWindowResize() {
  if (!canvasContainer.value || !camera || !renderer) return
  const w = canvasContainer.value.clientWidth
  const h = canvasContainer.value.clientHeight
  if (w <= 0 || h <= 0) return
  if (w === lastCanvasWidth && h === lastCanvasHeight) return
  lastCanvasWidth = w
  lastCanvasHeight = h
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setSize(w, h)
  // Render sinkron segera setelah setSize agar WebGL drawing buffer tidak pernah kosong (cegah flicker)
  if (scene) {
    renderer.render(scene, camera)
  }
}

// Keyboard Shortcuts
function onKeyDown(e) {
  const isTyping = isEditableTarget(e.target)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    simpanScene3D()
    return
  }
  if (isTyping) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); onDuplicateSelected(); return }
  if (e.key === 'Enter' && activeTool.value === 'wall') { finishWallChain(); setTool('select'); return }
  if (e.key === 'Escape') {
    if (bulkPlacementActive.value) {
      bulkPlacementActive.value = false
      bulkCursorOnFloor.value = false
      bulkCursorPos.value = null
      clearBulkPreview3D()
      return
    }
    finishWallChain()
    setTool('select')
    clearSelection()
    return
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { if (selectedRefs.value.length > 0 || selectedRef.value) { e.preventDefault(); onDeleteSelected() } return }
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const k = String(e.key || '').toLowerCase()
    if (k === 'w') setTool('translate')
    if (k === 'e') setTool('rotate')
    if (k === 'r') setTool('scale')
    if (k === 's') onSnapFloor()
  }
}

function handleKembali() {
  router.push(`/proyek/${proyek.value?.id || ''}`)
}

// Modal Peringatan Keluar Workspace (bertema WedSpace, menggantikan window.confirm)
const modalKeluar = ref(false)
const pesanModalKeluar = ref('')
const sedangSimpanKeluar = ref(false)
let resolveLeaveGuard = null

onBeforeRouteLeave((to) => {
  if (!isDirty.value) return true
  const menujuEstimasi = to.path.endsWith('/estimasi')
  pesanModalKeluar.value = menujuEstimasi
    ? 'Ada perubahan Workspace 3D yang belum disimpan. Estimasi biaya hanya menghitung rancangan yang sudah tersimpan.'
    : 'Ada perubahan pada rancangan Workspace 3D yang belum disimpan. Jika keluar sekarang, perubahan tersebut akan hilang.'
  modalKeluar.value = true
  return new Promise((resolve) => {
    resolveLeaveGuard = resolve
  })
})

function batalKeluar() {
  modalKeluar.value = false
  if (resolveLeaveGuard) {
    resolveLeaveGuard(false)
    resolveLeaveGuard = null
  }
}

function konfirmasiKeluarTanpaSimpan() {
  modalKeluar.value = false
  isDirty.value = false
  if (resolveLeaveGuard) {
    resolveLeaveGuard(true)
    resolveLeaveGuard = null
  }
}

async function simpanDanKeluar() {
  sedangSimpanKeluar.value = true
  try {
    await simpanScene3D()
    if (!isDirty.value) {
      modalKeluar.value = false
      if (resolveLeaveGuard) {
        resolveLeaveGuard(true)
        resolveLeaveGuard = null
      }
    }
  } finally {
    sedangSimpanKeluar.value = false
  }
}

function onBeforeUnload(e) {
  if (isDirty.value) { e.preventDefault(); e.returnValue = '' }
}

function cleanupThreeScene() {
  rebuildVersion += 1
  clearBulkPreview3D()
  gltfInflightCache.clear()
  if (animationFrameId) { cancelAnimationFrame(animationFrameId); animationFrameId = null }
  if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null }
  window.removeEventListener('resize', onWindowResize)
  if (renderer?.domElement) {
    renderer.domElement.removeEventListener('pointerdown', onViewportPointerDown)
    renderer.domElement.removeEventListener('pointermove', onViewportPointerMove)
    renderer.domElement.removeEventListener('pointerup', onViewportPointerUp)
    renderer.domElement.removeEventListener('pointerleave', onViewportPointerLeave)
    renderer.domElement.removeEventListener('wheel', onViewportWheel, { capture: true })
    renderer.domElement.removeEventListener('dblclick', onViewportDblClick)
  }
  transformControls?.dispose?.()
  controls?.dispose?.()
  if (envRenderTarget) {
    envRenderTarget.dispose()
    envRenderTarget = null
  }
  clearSelectionHighlights()
  if (scene) {
    disposeObject3D(scene)
    scene = null
  }
  dynamicGroup = null
  floorMesh = null
  gridHelper = null
  borderLine = null
  wallPreviewLine = null
  disposeGltfCache(gltfCache)
  evictUnusedPbrTextures(0)
  if (renderer) {
    renderer.dispose()
    renderer.forceContextLoss()
    renderer.domElement?.parentElement?.removeChild(renderer.domElement)
    renderer = null
  }
  interactiveMeshes.length = 0
  objectGroupMap.clear()
  if (import.meta.env.DEV || import.meta.env.VITE_E2E_DIAGNOSTICS === 'true') {
    if (typeof window !== 'undefined' && window.__WEDSPACE_3D_DIAG__) {
      delete window.__WEDSPACE_3D_DIAG__
    }
  }
}

onMounted(() => {
  muatScene3D()
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('beforeunload', onBeforeUnload)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('beforeunload', onBeforeUnload)
  cleanupThreeScene()
})
</script>

<template>
  <section
    class="ws3d-root relative h-screen w-screen overflow-hidden transition-colors duration-200"
    :class="isDarkMode ? 'ws3d-dark bg-[#3E3E4A] text-slate-100' : 'bg-[#BABAB5] text-slate-800'"
  >
    <!-- Error Loading -->
    <div v-if="error" class="flex h-full w-full items-center justify-center p-6 text-center">
      <div class="ws3d-hud-card max-w-md rounded-[4px] bg-ivory/95 p-8 shadow-[0_8px_24px_rgba(44,2,6,0.14)] backdrop-blur-md">
        <i class="fa-solid fa-circle-exclamation text-3xl text-[#7E131D]"></i>
        <h2 class="font-heading mt-3 text-lg font-bold text-burgundy">Gagal Memuat Workspace 3D</h2>
        <p class="mt-1 text-xs text-muted">{{ error }}</p>
        <button type="button" class="ws-btn-cherry mt-5 px-4 py-2 text-xs" @click="muatScene3D">Coba Lagi</button>
      </div>
    </div>

    <!-- Full-Viewport 3D WebGL Canvas (stabil, tidak berubah ukuran saat panel dibuka/ditutup) -->
    <main
      v-else
      class="absolute inset-0 z-0 h-full w-full overflow-hidden"
      :class="isDarkMode ? 'bg-[#3E3E4A]' : 'bg-[#BABAB5]'"
    >
      <div ref="canvasContainer" class="h-full w-full" :class="activeTool === 'wall' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'"></div>

      <!-- Loading Overlay -->
      <div
        v-if="memuat"
        class="absolute inset-0 z-40 flex flex-col items-center justify-center backdrop-blur-xs"
        :class="isDarkMode ? 'bg-[#23242E]/90' : 'bg-ivory/85'"
      >
        <i class="fa-solid fa-circle-notch fa-spin text-3xl text-[#7E131D]"></i>
        <p class="mt-3 text-sm font-semibold" :class="isDarkMode ? 'text-ivory' : 'text-burgundy'">Menyiapkan Workspace 3D…</p>
      </div>
    </main>

    <!-- Floating Top Studio Toolbar + Floating Banners & Drawing HUD -->
    <div class="pointer-events-none absolute inset-x-3.5 top-3.5 z-30 flex flex-col items-center gap-2">
      <TopToolbar3D
        :proyek="proyek"
        :rancangan="rancangan"
        :active-tool="activeTool"
        :can-undo="canUndo"
        :can-redo="canRedo"
        :is-dirty="isDirty"
        :is-saving="menyimpan"
        :show-grid="showGrid"
        :active-view-preset="activeViewPreset"
        :note-count="notes.length"
        :active-right-drawer="activeRightDrawer"
        :left-open="leftPanelOpen"
        :theme-mode="themeMode"
        @kembali="handleKembali"
        @simpan="simpanScene3D"
        @undo="undo"
        @redo="redo"
        @set-tool="setTool"
        @toggle-top-view="toggleTopView"
        @reset-camera="resetCameraPosition"
        @toggle-grid="toggleGrid"
        @toggle-left="toggleLeftPanel"
        @toggle-right="toggleRightPanel"
        @toggle-drawer="toggleRightDrawer"
        @toggle-theme="toggleThemeMode"
      />

      <!-- Floating Status Banners -->
      <div
        v-if="pesanSukses"
        class="pointer-events-auto flex items-center gap-2 rounded-[3px] bg-burgundy-deep px-4 py-1.5 text-xs font-medium text-ivory shadow-[0_6px_18px_rgba(44,2,6,0.22)]"
      >
        <i class="fa-solid fa-circle-check text-ivory/80"></i><span>{{ pesanSukses }}</span>
      </div>
      <div
        v-if="errorSimpan"
        class="pointer-events-auto flex items-center gap-2 rounded-[3px] bg-crimson px-4 py-1.5 text-xs font-medium text-ivory shadow-[0_6px_18px_rgba(44,2,6,0.22)]"
      >
        <i class="fa-solid fa-circle-exclamation"></i><span>{{ errorSimpan }}</span>
        <button type="button" class="ml-1 rounded-[2px] bg-burgundy-deep/60 px-2 py-0.5 text-[0.6875rem] hover:bg-burgundy-deep transition" @click="errorSimpan = ''">Tutup</button>
      </div>
      <div
        v-if="modelWarningBanner && !modelWarningDismissed"
        role="status"
        class="pointer-events-auto flex max-w-2xl items-center gap-2 rounded-[3px] border border-amber-300/60 bg-amber-900/95 px-4 py-1.5 text-xs font-medium text-amber-50 shadow-[0_6px_18px_rgba(44,2,6,0.22)]"
      >
        <i class="fa-solid fa-triangle-exclamation text-amber-300"></i>
        <span>{{ modelWarningBanner }}</span>
        <button
          type="button"
          class="ml-1 flex-shrink-0 rounded-[2px] bg-amber-950/60 px-2 py-0.5 text-[0.6875rem] hover:bg-amber-950 transition"
          @click="modelWarningDismissed = true"
        >
          Tutup
        </button>
      </div>

      <!-- Active Wall Drawing HUD -->
      <div
        v-if="!error && activeTool === 'wall'"
        class="ws3d-hud-card pointer-events-none flex items-center gap-2 rounded-[3px] bg-ivory/95 px-4 py-1.5 text-xs font-semibold text-burgundy shadow-[0_6px_18px_rgba(44,2,6,0.14)] backdrop-blur-md"
      >
        <i class="fa-solid fa-pen-ruler text-[#7E131D]"></i>
        <span v-if="wallChainPoints.length === 0">Klik titik awal pada lantai untuk mulai menggambar tembok</span>
        <span v-else>Panjang ruas: <strong class="font-mono">{{ wallDraftLengthM }} m</strong> · Klik lanjut · Enter / Klik Ganda selesai</span>
      </div>

      <!-- Active Door / Window HUD -->
      <div
        v-else-if="!error && (activeTool === 'door' || activeTool === 'window')"
        class="ws3d-hud-card pointer-events-none flex items-center gap-2 rounded-[3px] bg-ivory/95 px-4 py-1.5 text-xs font-semibold text-burgundy shadow-[0_6px_18px_rgba(44,2,6,0.14)] backdrop-blur-md"
      >
        <i :class="['fa-solid text-[#7E131D]', activeTool === 'door' ? 'fa-door-open' : 'fa-window-maximize']"></i>
        <span>Klik pada salah satu tembok 3D untuk memasang {{ activeTool === 'door' ? 'pintu' : 'jendela' }}</span>
      </div>
    </div>

    <!-- Floating Toggle Button: Buka Panel Kiri -->
    <button
      v-if="!error"
      v-show="!leftPanelOpen"
      type="button"
      class="absolute left-3.5 top-[4.625rem] z-20 flex h-10 w-10 items-center justify-center rounded-[4px] bg-ivory/95 text-burgundy shadow-[0_6px_18px_rgba(44,2,6,0.14)] backdrop-blur-md hover:bg-ivory hover:text-[#7E131D] transition"
      title="Buka Panel Kiri (Struktur, Aset & Tampilan)"
      aria-label="Buka Panel Kiri"
      @click="toggleLeftPanel"
    >
      <i class="fa-solid fa-chevron-right text-xs"></i>
    </button>

    <!-- Floating Left Panel: Struktur, Aset & Tampilan -->
    <div
      v-if="!error"
      class="absolute top-[4.625rem] bottom-[3.25rem] left-3.5 z-20 w-[16.5rem] max-w-[calc(100vw-1.75rem)] xl:w-[17.5rem] transition-[transform,opacity] duration-200 ease-out will-change-transform"
      :class="leftPanelOpen ? 'translate-x-0 opacity-100 pointer-events-auto' : '-translate-x-[calc(100%+1.5rem)] opacity-0 pointer-events-none'"
    >
      <LeftPanel3D
        :active-tool="activeTool"
        :scene-settings="sceneSettings"
        :has-ceiling="hasCeiling"
        @add-decoration="onAddDecoration"
        @set-tool="setTool"
        @add-primitive="onAddPrimitive"
        @toggle-ceiling="onToggleCeiling"
        @update-floor="onUpdateFloor"
        @update-lighting="onUpdateLighting"
        @set-quality="onSetQuality"
        @tutup="leftPanelOpen = false"
      />
    </div>

    <!-- Floating Toggle Button: Buka Panel Kanan -->
    <button
      v-if="!error"
      v-show="!rightPanelOpen && !activeRightDrawer"
      type="button"
      class="absolute right-3.5 top-[4.625rem] z-20 flex h-10 w-10 items-center justify-center rounded-[4px] bg-ivory/95 text-burgundy shadow-[0_6px_18px_rgba(44,2,6,0.14)] backdrop-blur-md hover:bg-ivory hover:text-[#7E131D] transition"
      title="Buka Panel Kanan (Properti & Lapisan)"
      aria-label="Buka Panel Kanan"
      @click="toggleRightPanel"
    >
      <i class="fa-solid fa-chevron-left text-xs"></i>
    </button>

    <!-- Floating Right Panel: Daftar Objek & Properti OR Catatan / Rekomendasi Tersimpan -->
    <div
      v-if="!error"
      class="absolute top-[4.625rem] bottom-[3.25rem] right-3.5 z-20 w-[16.5rem] max-w-[calc(100vw-1.75rem)] xl:w-[17.5rem] transition-[transform,opacity] duration-200 ease-out will-change-transform"
      :class="(rightPanelOpen || activeRightDrawer) ? 'translate-x-0 opacity-100 pointer-events-auto' : 'translate-x-[calc(100%+1.5rem)] opacity-0 pointer-events-none'"
    >
      <div
        v-if="activeRightDrawer === 'notes' && rancangan?.id"
        class="ws3d-drawer-themed h-full overflow-hidden rounded-[4px] bg-ivory/95 shadow-[0_8px_24px_rgba(44,2,6,0.14)] backdrop-blur-md"
      >
        <NotesPanel
          :design-id="rancangan.id"
          :notes="notes"
          :panjang-venue="venueW"
          :lebar-venue="venueD"
          :dark-mode="isDarkMode"
          @updated="notes = $event; rebuildDynamicObjects()"
          @tutup="activeRightDrawer = null"
        />
      </div>
      <div
        v-else-if="activeRightDrawer === 'recommendations' && rancangan?.id && proyek?.id"
        class="ws3d-drawer-themed h-full overflow-hidden rounded-[4px] bg-ivory/95 shadow-[0_8px_24px_rgba(44,2,6,0.14)] backdrop-blur-md"
      >
        <SavedRecommendationPanel
          :project-id="proyek.id"
          :design-id="rancangan.id"
          mode="3d"
          :dark-mode="isDarkMode"
          @applied="onRecommendationApplied3D"
          @tutup="activeRightDrawer = null"
        />
      </div>
      <div
        v-else-if="activeRightDrawer === 'bulk' && rancangan?.id && proyek"
        class="h-full overflow-hidden rounded-[16px] shadow-[0_12px_32px_rgba(20,5,10,0.42)]"
      >
        <BulkArrangementPanel
          ref="bulkPanelRef"
          :design-id="rancangan.id"
          :proyek="proyek"
          :existing-items="items"
          :existing-elements-3-d="elements"
          :existing-structures-2-d="dataRancangan?.DesignStructures || []"
          :placement-active="bulkPlacementActive"
          :cursor-pos="bulkCursorPos"
          mode="3d"
          :dark-mode="isDarkMode"
          @update:placement-active="bulkPlacementActive = $event"
          @preview="onBulkPreview3D"
          @applied="onBulkApplied3D"
          @tutup="activeRightDrawer = null; bulkPlacementActive = false; bulkCursorOnFloor = false; bulkCursorPos = null; clearBulkPreview3D()"
        />
      </div>
      <RightPanel3D
        v-else
        :items="items"
        :elements="elements"
        :selected-ref="selectedRef"
        :selected-refs="selectedRefs"
        :proyek="proyek"
        :venue-w="venueW"
        :venue-d="venueD"
        :updating-venue="updatingVenue"
        @select="onSelectFromPanel"
        @update-item="onUpdateItem"
        @update-element="onUpdateElement"
        @update-venue-size="onUpdateVenueSize"
        @apply-all-walls="onApplyAllWalls"
        @snap-floor="onSnapFloor"
        @mirror-item="onMirrorItem"
        @duplicate-selected="onDuplicateSelected"
        @delete-selected="onDeleteSelected"
        @move-group="onMoveSelectedGroup3D"
        @rotate-group="onRotateSelectedGroup3D"
        @toggle-visibility="onToggleVisibility"
        @toggle-lock="onToggleLock"
        @tutup="rightPanelOpen = false"
      />
    </div>

    <!-- Selected Note Popover (Floating di atas status bar) -->
    <div
      v-if="!error && selectedNote"
      class="absolute bottom-14 left-1/2 -translate-x-1/2 z-20 w-72 max-w-[calc(100vw-2rem)] rounded-[4px] p-3.5 shadow-[0_8px_24px_rgba(44,2,6,0.16)] backdrop-blur-md text-xs"
      :style="getSelectedNotePopoverStyle(selectedNote).card"
    >
      <div class="flex items-center justify-between gap-2">
        <strong class="text-burgundy" :style="getSelectedNotePopoverStyle(selectedNote).title">{{ selectedNote.judul }}</strong>
        <button
          type="button"
          class="text-[#4A192C] hover:text-[#2A111A] transition"
          title="Tutup"
          @click="selectedNote = null"
        >
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
      <p class="mt-1 text-xs text-ink" :style="getSelectedNotePopoverStyle(selectedNote).body">{{ selectedNote.isi }}</p>
    </div>

    <!-- Floating Bottom Status Bar -->
    <footer v-if="!error" class="pointer-events-none absolute inset-x-3.5 bottom-3 z-20 flex justify-center">
      <div class="pointer-events-auto flex max-w-full select-none items-center gap-2.5 sm:gap-3 rounded-[3px] bg-ivory/95 px-3.5 py-1.5 text-[0.6875rem] text-muted shadow-[0_4px_16px_rgba(44,2,6,0.12)] backdrop-blur-md">
        <span class="whitespace-nowrap font-semibold text-burgundy">Venue {{ venueW }}m × {{ venueD }}m</span>
        <span class="hidden text-burgundy/25 sm:inline">|</span>
        <span class="hidden whitespace-nowrap sm:inline">{{ elements.filter((e) => e.element_type === 'wall').length }} tembok, {{ items.length }} dekorasi</span>
        <span class="hidden text-burgundy/25 lg:inline">|</span>
        <span class="hidden whitespace-nowrap text-muted lg:inline">
          Pan: Klik Kiri · Orbit: Klik Kanan · Zoom: Scroll · Gizmo: W/E/R
        </span>
        <span class="hidden text-burgundy/25 sm:inline">|</span>
        <span class="hidden whitespace-nowrap font-semibold text-burgundy sm:inline">
          {{ sceneSettings.quality === 'high' ? 'Tinggi' : sceneSettings.quality === 'medium' ? 'Sedang' : 'Rendah' }}
        </span>
      </div>
    </footer>

    <!-- Modal Peringatan Keluar Workspace (Tema WedSpace: Stripe Pink + Scallop Border) -->
    <UnsavedLeaveModal
      :tampil="modalKeluar"
      judul="Simpan Perubahan Dulu?"
      :pesan="pesanModalKeluar"
      label-workspace="Workspace 3D"
      :menyimpan="sedangSimpanKeluar || menyimpan"
      @batal="batalKeluar"
      @keluar="konfirmasiKeluarTanpaSimpan"
      @simpan-keluar="simpanDanKeluar"
    />
  </section>
</template>

<style>
/* Dark Mode menyeluruh untuk seluruh halaman Workspace 3D */
.ws3d-dark header > button,
.ws3d-dark header > div,
.ws3d-dark aside,
.ws3d-dark footer > div,
.ws3d-dark .ws3d-hud-card,
.ws3d-dark button[aria-label="Buka Panel Kiri"],
.ws3d-dark button[aria-label="Buka Panel Kanan"] {
  background-color: rgba(34, 35, 45, 0.94) !important;
  border-color: rgba(82, 85, 108, 0.7) !important;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.36) !important;
  --tw-ring-color: rgba(82, 85, 108, 0.65) !important;
}

.ws3d-dark .bg-white,
.ws3d-dark .bg-white\/95,
.ws3d-dark .bg-white\/90 {
  background-color: #2B2D3A !important;
}

.ws3d-dark .bg-slate-50,
.ws3d-dark .bg-slate-50\/80,
.ws3d-dark .bg-slate-50\/40,
.ws3d-dark .bg-slate-100 {
  background-color: #232531 !important;
}

.ws3d-dark .bg-slate-200\/60 {
  background-color: #1B1C25 !important;
}

.ws3d-dark .bg-slate-300\/80 {
  background-color: rgba(100, 104, 130, 0.55) !important;
}

.ws3d-dark .bg-red-50,
.ws3d-dark .bg-red-50\/60 {
  background-color: rgba(207, 44, 47, 0.18) !important;
}

.ws3d-dark .border-slate-200,
.ws3d-dark .border-slate-200\/80,
.ws3d-dark .border-slate-100,
.ws3d-dark .border-white\/80 {
  border-color: rgba(82, 85, 108, 0.6) !important;
}

.ws3d-dark .border-red-200 {
  border-color: rgba(207, 44, 47, 0.5) !important;
}

.ws3d-dark .text-slate-900,
.ws3d-dark .text-slate-800 {
  color: #F1F5F9 !important;
}

.ws3d-dark .text-slate-700,
.ws3d-dark .text-slate-600 {
  color: #CBD5E1 !important;
}

.ws3d-dark .text-slate-500,
.ws3d-dark .text-slate-400 {
  color: #94A3B8 !important;
}

.ws3d-dark .text-slate-300 {
  color: #64748B !important;
}

.ws3d-dark .text-\[\#7F1125\],
.ws3d-dark .text-\[\#7E131D\] {
  color: #FDA4AF !important;
}

.ws3d-dark .text-muted {
  color: #CBD5E1 !important;
}

.ws3d-dark .text-emerald-700 {
  color: #6EE7B7 !important;
}

.ws3d-dark header button:not(.bg-\[\#7E131D\]):not(.ws3d-theme-switch):hover,
.ws3d-dark header a:not(.bg-\[\#7E131D\]):hover {
  background-color: #343647 !important;
  color: #FFF5E1 !important;
}

.ws3d-dark aside button:not(.bg-\[\#7E131D\]):hover {
  background-color: #343647 !important;
}

.ws3d-dark input[type="text"],
.ws3d-dark input[type="number"],
.ws3d-dark input[type="search"],
.ws3d-dark textarea {
  background-color: #1B1C25 !important;
  border-color: rgba(92, 96, 122, 0.7) !important;
  color: #FFF5E1 !important;
}

.ws3d-dark input::placeholder,
.ws3d-dark textarea::placeholder {
  color: #64748B !important;
}

/* Pertahankan knob krem pada switch tema & tombol crimson utama WedSpace */
.ws3d-dark .ws3d-theme-switch .bg-white {
  background-color: #FFF5E1 !important;
}

.ws3d-dark .bg-\[\#7E131D\] {
  background-color: #7E131D !important;
  color: #FFF5E1 !important;
}

.ws3d-dark .text-burgundy {
  color: #FFF5E1 !important;
}

.ws3d-dark .bg-champagne,
.ws3d-dark .bg-champagne\/55,
.ws3d-dark .bg-champagne\/60,
.ws3d-dark .bg-champagne\/50,
.ws3d-dark .bg-champagne\/40 {
  background-color: #2B1218 !important;
}

/* Tema Dark Mode Khusus Catatan WO & Asisten AI Workspace (mengikuti referensi dark wine-plum WedSpace) */
.ws3d-dark .ws3d-drawer-themed {
  background-color: #170D11 !important;
  border-color: #7F1125 !important;
  --tw-ring-color: rgba(127, 17, 37, 0.7) !important;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5) !important;
}

.ws3d-dark .ws3d-drawer-themed aside {
  background-color: #170D11 !important;
  border: none !important;
  border-radius: 0 !important;
  box-shadow: none !important;
}

.ws3d-dark .ws3d-drawer-themed .bg-stripes-violet,
.ws3d-dark .ws3d-drawer-themed .bg-stripes-pink {
  background: repeating-linear-gradient(
    90deg,
    #170D11 0px,
    #170D11 20px,
    #1D1226 20px,
    #1D1226 40px
  ) !important;
  border-bottom: 1.5px solid rgba(127, 17, 37, 0.75) !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-eyebrow {
  color: #FFFFFF !important;
}

.ws3d-dark .ws3d-drawer-themed .bg-stripes-violet button,
.ws3d-dark .ws3d-drawer-themed .bg-stripes-pink button {
  background-color: #1D1226 !important;
  border-color: rgba(127, 17, 37, 0.85) !important;
  color: #F8FAFC !important;
}

.ws3d-dark .ws3d-drawer-themed .bg-stripes-violet button:hover,
.ws3d-dark .ws3d-drawer-themed .bg-stripes-pink button:hover {
  background-color: #2C1835 !important;
}

.ws3d-dark .ws3d-drawer-themed form.bg-marshmallow,
.ws3d-dark .ws3d-drawer-themed .bg-violet\/20,
.ws3d-dark .ws3d-drawer-themed div.bg-marshmallow {
  background-color: #20121A !important;
  border: 1.5px solid #7F1125 !important;
  box-shadow: 0 4px 0 rgba(0, 0, 0, 0.45) !important;
  color: #E8D5DC !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-input,
.ws3d-dark .ws3d-drawer-themed input[type="text"],
.ws3d-dark .ws3d-drawer-themed input[type="number"],
.ws3d-dark .ws3d-drawer-themed textarea {
  background-color: #2A1821 !important;
  border: 1.5px solid #592033 !important;
  color: #F8FAFC !important;
  box-shadow: none !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-input:focus,
.ws3d-dark .ws3d-drawer-themed textarea:focus {
  background-color: #321C27 !important;
  border-color: #E03B4B !important;
  box-shadow: 0 0 0 2px rgba(224, 59, 75, 0.25) !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-input::placeholder,
.ws3d-dark .ws3d-drawer-themed textarea::placeholder {
  color: #9A7885 !important;
}

.ws3d-dark .ws3d-drawer-themed :not(.ws-note-card) > .text-licorice,
.ws3d-dark .ws3d-drawer-themed form .text-licorice,
.ws3d-dark .ws3d-drawer-themed > aside > div > .text-licorice {
  color: #F8FAFC !important;
}

.ws3d-dark .ws3d-drawer-themed .text-muted {
  color: #F47280 !important;
}

.ws3d-dark .ws3d-drawer-themed .text-crimson {
  color: #FDA4AF !important;
}

.ws3d-dark .ws3d-drawer-themed :not(.ws-note-card) > .text-cherry,
.ws3d-dark .ws3d-drawer-themed form .text-cherry {
  color: #F04B5A !important;
}

.ws3d-dark .ws3d-drawer-themed .border-dashed {
  background-color: #1C0F15 !important;
  border-color: rgba(127, 17, 37, 0.65) !important;
  color: #C7B0B9 !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-btn-cherry {
  background-color: #E03B4B !important;
  border-color: #9E1F32 !important;
  color: #FFFFFF !important;
  box-shadow: 0 3px 0 #8A182A !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-btn-cherry:hover:not(:disabled) {
  background-color: #EB4959 !important;
}

.ws3d-dark .ws3d-drawer-themed button.bg-marshmallow {
  background-color: #2A1821 !important;
  border-color: rgba(127, 17, 37, 0.75) !important;
  color: #F1DCE4 !important;
}

.ws3d-dark .ws3d-drawer-themed button.bg-marshmallow:hover:not(:disabled) {
  background-color: #381F2C !important;
  border-color: #E03B4B !important;
}

/* Pastikan teks pada kartu catatan pastel selalu gelap & kontras tinggi di dark mode */
.ws3d-dark .ws3d-drawer-themed .ws-note-card .ws-note-title {
  color: #2A111A !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-note-card .ws-note-body {
  color: #3F1D2B !important;
}

.ws3d-dark .ws3d-drawer-themed .ws-note-card .ws-note-pin,
.ws3d-dark .ws3d-drawer-themed .ws-note-card .ws-note-delete,
.ws3d-dark .ws3d-drawer-themed .ws-note-card .ws-note-delete:hover {
  color: #9F1239 !important;
  background-color: transparent !important;
}

.ws3d-dark .ws3d-drawer-themed .bg-paper {
  background-color: #2A1821 !important;
  border-color: rgba(127, 17, 37, 0.6) !important;
}

/* Custom slim pill-only scrollbar (tanpa panah atas/bawah/kiri/kanan) untuk panel kiri, kanan, & bar atas */
.ws3d-root *::-webkit-scrollbar {
  width: 5px;
  height: 4px;
}

.ws3d-root header *::-webkit-scrollbar {
  height: 3px;
}

.ws3d-root *::-webkit-scrollbar-button,
.ws3d-root *::-webkit-scrollbar-button:single-button,
.ws3d-root *::-webkit-scrollbar-button:start:decrement,
.ws3d-root *::-webkit-scrollbar-button:end:increment {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}

.ws3d-root *::-webkit-scrollbar-track {
  background: transparent;
  margin: 6px 0;
}

.ws3d-root header *::-webkit-scrollbar-track {
  margin: 0 14px;
}

.ws3d-root *::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.45);
  border-radius: 9999px;
}

.ws3d-root *::-webkit-scrollbar-thumb:hover {
  background: rgba(100, 116, 139, 0.72);
}

.ws3d-root *::-webkit-scrollbar-corner {
  background: transparent;
}

.ws3d-dark *::-webkit-scrollbar-thumb {
  background: rgba(148, 163, 184, 0.30);
}

.ws3d-dark *::-webkit-scrollbar-thumb:hover {
  background: rgba(203, 213, 225, 0.56);
}

.ws3d-dark .ws3d-drawer-themed *::-webkit-scrollbar-thumb {
  background: rgba(244, 114, 128, 0.35);
}

.ws3d-dark .ws3d-drawer-themed *::-webkit-scrollbar-thumb:hover {
  background: rgba(244, 114, 128, 0.62);
}

@supports not selector(::-webkit-scrollbar) {
  .ws3d-root * {
    scrollbar-width: thin;
    scrollbar-color: rgba(148, 163, 184, 0.45) transparent;
  }
  .ws3d-dark * {
    scrollbar-color: rgba(148, 163, 184, 0.30) transparent;
  }
}
</style>
