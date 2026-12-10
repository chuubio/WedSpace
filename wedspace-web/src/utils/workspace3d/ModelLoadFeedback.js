/**
 * Utilitas klasifikasi, pelacakan status, dan deduplikasi feedback kegagalan pemuatan model 3D.
 *
 * Membedakan secara tegas:
 * - 'procedural': dekorasi memang sejak awal menggunakan placeholder prosedural (normal, bukan error).
 * - 'loading'   : model library/upload sedang dimuat.
 * - 'loaded'    : model library/upload berhasil dimuat.
 * - 'fallback_error': model library/upload gagal dimuat dan dialihkan ke bentuk pengganti prosedural.
 */

export const SUPPORTED_3D_EXTENSIONS = ['.glb', '.gltf', '.obj', '.dae']

/**
 * Hapus query string (termasuk ?token=...) agar URL aman untuk ditampilkan di log console.
 */
export function sanitizeModelUrl(url) {
  if (!url || typeof url !== 'string') return ''
  return url.split('?')[0]
}

/**
 * Periksa apakah URL model 3D memiliki ekstensi format yang didukung loader Workspace 3D.
 */
export function isSupportedModelFormat(url) {
  const clean = sanitizeModelUrl(url).toLowerCase().trim()
  if (!clean) return false
  return SUPPORTED_3D_EXTENSIONS.some((ext) => clean.endsWith(ext))
}

/**
 * Tentukan sumber model 3D suatu dekorasi (library, upload, atau procedural yang disengaja).
 */
export function resolveItemModelSource(decoration = {}, apiBase = '', authToken = '') {
  const dek = decoration || {}
  const assetName = dek.nama_dekorasi || dek.Model3DLibrary?.nama_model || 'Dekorasi'

  if (dek.model_3d_source === 'library' && (dek.Model3DLibrary?.file_path || dek.model_3d)) {
    const raw = String(dek.Model3DLibrary?.file_path || dek.model_3d)
    const fullUrl = raw.startsWith('http') ? raw : `${apiBase}${raw}`
    const cleanUrl = sanitizeModelUrl(fullUrl)
    return {
      kind: 'library',
      url: fullUrl,
      cleanUrl,
      assetName,
      assetKey: `library:${dek.Model3DLibrary?.id || dek.id || cleanUrl}:${cleanUrl}`,
    }
  }

  if (dek.model_3d_source === 'upload' && dek.model_3d) {
    const raw =
      dek.visibility === 'private' && dek.model_3d_signed_url
        ? String(dek.model_3d_signed_url)
        : String(dek.model_3d)
    const fullUrl = raw.startsWith('http') ? raw : `${apiBase}${raw}`
    const cleanUrl = sanitizeModelUrl(fullUrl)
    return {
      kind: 'upload',
      url: fullUrl,
      cleanUrl,
      assetName,
      assetKey: `upload:${dek.id || cleanUrl}:${cleanUrl}`,
    }
  }

  return {
    kind: 'procedural',
    url: null,
    cleanUrl: '',
    assetName,
    assetKey: `procedural:${dek.id || assetName}`,
  }
}

/**
 * Klasifikasikan error pemuatan model 3D menjadi pesan yang ramah pengguna (tanpa stack trace / token).
 */
export function classifyModelLoadError(err, { source = 'library', url = '', assetName = 'Dekorasi' } = {}) {
  const rawMessage = String(err?.message || err || '').trim()
  const status = Number(err?.status || err?.target?.status || err?.response?.status || 0)
  const lower = rawMessage.toLowerCase()
  const safeUrl = sanitizeModelUrl(url)

  let reasonCode = 'load_failed'
  let userMessage = `Model 3D "${assetName}" gagal dimuat. Tampilan sementara menggunakan bentuk pengganti.`

  if (err?.code === 'UNSUPPORTED_FORMAT' || lower.includes('unsupported format') || lower.includes('format tidak didukung')) {
    reasonCode = 'unsupported_format'
    userMessage = `Format file model 3D "${assetName}" tidak didukung. Bentuk pengganti ditampilkan sementara.`
  } else if (status === 404 || lower.includes('404') || lower.includes('not found')) {
    reasonCode = 'not_found'
    userMessage = `File model 3D "${assetName}" tidak ditemukan. Bentuk pengganti ditampilkan agar rancangan tetap dapat digunakan.`
  } else if (status === 401 || status === 403 || lower.includes('401') || lower.includes('403') || lower.includes('forbidden') || lower.includes('unauthorized')) {
    reasonCode = 'access_denied'
    userMessage = `File model 3D "${assetName}" tidak dapat diakses. Bentuk pengganti ditampilkan sementara.`
  } else if (
    err?.name === 'AbortError' ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network error') ||
    lower.includes('err_network') ||
    lower.includes('econnrefused')
  ) {
    reasonCode = 'network_error'
    userMessage = `Model 3D "${assetName}" gagal dimuat karena gangguan jaringan. Bentuk pengganti ditampilkan sementara.`
  } else if (
    lower.includes('texture') ||
    lower.includes('.bin') ||
    lower.includes('buffer') ||
    lower.includes('resource')
  ) {
    reasonCode = 'missing_resource'
    userMessage = `Sebagian resource atau tekstur model 3D "${assetName}" gagal dimuat. Bentuk pengganti ditampilkan sementara.`
  } else if (
    lower.includes('json') ||
    lower.includes('unexpected token') ||
    lower.includes('invalid') ||
    lower.includes('magic') ||
    lower.includes('model 3d kosong') ||
    lower.includes('parse') ||
    lower.includes('corrupt') ||
    lower.includes('gltf')
  ) {
    reasonCode = 'parse_error'
    userMessage = `Model 3D "${assetName}" tidak dapat diproses (file rusak atau tidak valid). Bentuk pengganti ditampilkan agar rancangan tetap dapat digunakan.`
  }

  return {
    reasonCode,
    userMessage,
    source,
    assetName,
    cleanUrl: safeUrl,
    technicalDetail: rawMessage || 'Unknown 3D model load error',
  }
}

/**
 * Tracker status pemuatan & deduplikasi notifikasi kegagalan model 3D per proses rebuild.
 */
export function createModelLoadTracker() {
  const itemStatuses = new Map()
  const failuresByAssetKey = new Map()

  return {
    markLoading(itemId, meta = {}) {
      itemStatuses.set(itemId, {
        status: 'loading',
        assetKey: meta.assetKey || '',
        assetName: meta.assetName || '',
        source: meta.kind || 'library',
      })
    },
    markLoaded(itemId, meta = {}) {
      itemStatuses.set(itemId, {
        status: 'loaded',
        assetKey: meta.assetKey || '',
        assetName: meta.assetName || '',
        source: meta.kind || 'library',
      })
    },
    markProcedural(itemId, meta = {}) {
      itemStatuses.set(itemId, {
        status: 'procedural',
        assetKey: meta.assetKey || '',
        assetName: meta.assetName || '',
        source: 'procedural',
      })
    },
    markFailed(itemId, meta = {}, classifiedError = {}) {
      const assetKey = meta.assetKey || `item:${itemId}`
      itemStatuses.set(itemId, {
        status: 'fallback_error',
        assetKey,
        assetName: classifiedError.assetName || meta.assetName || 'Dekorasi',
        source: classifiedError.source || meta.kind || 'library',
        reasonCode: classifiedError.reasonCode || 'load_failed',
        userMessage: classifiedError.userMessage || 'Model 3D gagal dimuat. Tampilan sementara menggunakan bentuk pengganti.',
      })

      if (failuresByAssetKey.has(assetKey)) {
        const existing = failuresByAssetKey.get(assetKey)
        existing.count += 1
        existing.itemIds.push(itemId)
      } else {
        failuresByAssetKey.set(assetKey, {
          assetKey,
          assetName: classifiedError.assetName || meta.assetName || 'Dekorasi',
          source: classifiedError.source || meta.kind || 'library',
          reasonCode: classifiedError.reasonCode || 'load_failed',
          userMessage: classifiedError.userMessage || 'Model 3D gagal dimuat. Tampilan sementara menggunakan bentuk pengganti.',
          count: 1,
          itemIds: [itemId],
        })
      }
    },
    finalize() {
      const failedAssets = Array.from(failuresByAssetKey.values())
      const statuses = Object.fromEntries(itemStatuses.entries())

      let bannerMessage = ''
      if (failedAssets.length === 1) {
        const only = failedAssets[0]
        bannerMessage = only.count > 1
          ? `${only.userMessage} (${only.count} objek terdampak)`
          : only.userMessage
      } else if (failedAssets.length > 1) {
        const names = failedAssets.slice(0, 3).map((f) => `"${f.assetName}"`).join(', ')
        const extra = failedAssets.length > 3 ? ` dan ${failedAssets.length - 3} lainnya` : ''
        bannerMessage = `${failedAssets.length} model 3D (${names}${extra}) gagal dimuat. Bentuk pengganti ditampilkan agar rancangan tetap dapat digunakan.`
      }

      const signature = failedAssets.map((f) => `${f.assetKey}|${f.reasonCode}`).sort().join(';;')

      return {
        statuses,
        failedAssets,
        bannerMessage,
        hasFailures: failedAssets.length > 0,
        signature,
      }
    },
  }
}
