import { API_BASE } from '../config/api'

/**
 * Menyelesaikan URL gambar dekorasi secara aman TANPA menaruh raw session JWT pada query string (?token=).
 * - Aset privat menggunakan short-lived resource-scoped signed URL (`gambar_signed_url`, ?mt=...) dari backend.
 * - Aset publik menggunakan path relatif terhadap API_BASE.
 * - URL eksternal (http/https) tidak pernah ditempeli token apa pun.
 */
export function resolveDecorationImageUrl(decoration) {
  if (!decoration) return ''
  if (decoration.visibility === 'private' && decoration.gambar_signed_url) {
    const signed = String(decoration.gambar_signed_url)
    return signed.startsWith('http') ? signed : `${API_BASE}${signed}`
  }
  const raw = decoration.gambar
  if (!raw) return ''
  const s = String(raw)
  return s.startsWith('http') ? s : `${API_BASE}${s}`
}

/**
 * Menyelesaikan URL model 3D dekorasi secara aman TANPA menaruh raw session JWT pada query string (?token=).
 */
export function resolveDecorationModelUrl(decoration, apiBase = API_BASE) {
  if (!decoration) return ''
  if (decoration.visibility === 'private' && decoration.model_3d_signed_url) {
    const signed = String(decoration.model_3d_signed_url)
    return signed.startsWith('http') ? signed : `${apiBase}${signed}`
  }
  const raw = decoration.model_3d
  if (!raw) return ''
  const s = String(raw)
  return s.startsWith('http') ? s : `${apiBase}${s}`
}
