import * as THREE from 'three'

/**
 * Normalisasi model 3D yang dimuat (GLB/GLTF/OBJ/DAE) agar:
 * 1. Berpusat pada X/Z = 0 dan menapak tepat pada lantai Y = 0 (box.min.y = 0).
 * 2. Diskalakan sesuai dimensi desain katalog (targetW × targetH × targetD meter)
 *    pada inner `normGroup`, sehingga outer `wrapper` tetap memiliki scale (1, 1, 1).
 *    Dengan demikian `assetGroup.scale.set(scaleX, scaleY, scaleZ)` dari transform_3d
 *    mengalikan dimensi ternormalisasi alih-alih menimpanya.
 * 3. Aman terhadap model dengan root offset non-nol maupun bounding box kosong.
 */
export function normalizeLoadedModel(root, targetW, targetH, targetD) {
  root.traverse((n) => {
    if (n.isMesh) {
      n.castShadow = true
      n.receiveShadow = true
      if (!n.material) {
        n.material = new THREE.MeshStandardMaterial({ color: 0xe9dfd5, roughness: 0.65 })
      }
    }
  })

  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const wrapper = new THREE.Group()
  const normGroup = new THREE.Group()

  if (!box.isEmpty()) {
    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    box.getSize(size)
    box.getCenter(center)

    // Kurangi offset relatif terhadap posisi root eksisting (bukan menimpa)
    root.position.x -= center.x
    root.position.y -= box.min.y
    root.position.z -= center.z

    const safeTargetW = Number.isFinite(Number(targetW)) && Number(targetW) > 0 ? Number(targetW) : 1
    const safeTargetH = Number.isFinite(Number(targetH)) && Number(targetH) > 0 ? Number(targetH) : 1
    const safeTargetD = Number.isFinite(Number(targetD)) && Number(targetD) > 0 ? Number(targetD) : 1

    normGroup.scale.set(
      size.x > 0.0001 ? safeTargetW / size.x : 1,
      size.y > 0.0001 ? safeTargetH / size.y : 1,
      size.z > 0.0001 ? safeTargetD / size.z : 1
    )
  }

  normGroup.add(root)
  wrapper.add(normGroup)
  return wrapper
}
