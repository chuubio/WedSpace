/**
 * Loader dinamis Midtrans Snap.js Sandbox untuk WedSpace (Stage 13).
 *
 * Prinsip keamanan:
 * - Hanya mengizinkan URL resmi Midtrans Sandbox (`https://app.sandbox.midtrans.com/snap/snap.js`).
 * - Tidak pernah menggunakan Server Key (hanya public Client Key pada atribut `data-client-key`).
 * - Mencegah penyisipan tag `<script>` duplikat dan membersihkan event listener setelah selesai.
 * - Callback `onSuccess`/`onPending`/`onError`/`onClose` HANYA untuk umpan balik UI;
 *   tidak pernah boleh dipakai untuk mengaktifkan Premium atau menandai invoice lunas.
 */

export const ALLOWED_SANDBOX_SNAP_JS_URL = 'https://app.sandbox.midtrans.com/snap/snap.js'
export const DEFAULT_SNAP_EMBED_ID = 'wedspace-snap-container'
const SCRIPT_ELEMENT_ID = 'ws-midtrans-snap-js'

let inFlightPromise = null

export function loadMidtransSnapScript({ snapJsUrl, clientKey } = {}, env = globalThis) {
  const doc = env?.document
  const win = env?.window || env

  if (!doc || !win) {
    return Promise.reject(new Error('Lingkungan browser tidak tersedia untuk memuat Midtrans Snap.'))
  }

  const normalizedUrl = String(snapJsUrl || '').trim()
  const normalizedKey = String(clientKey || '').trim()

  if (normalizedUrl !== ALLOWED_SANDBOX_SNAP_JS_URL) {
    return Promise.reject(new Error('URL Midtrans Snap harus menggunakan endpoint Sandbox resmi.'))
  }
  if (!normalizedKey) {
    return Promise.reject(new Error('Client Key Midtrans Sandbox tidak tersedia.'))
  }

  if (win.snap && typeof win.snap.pay === 'function') {
    return Promise.resolve(win.snap)
  }

  if (inFlightPromise) {
    return inFlightPromise
  }

  inFlightPromise = new Promise((resolve, reject) => {
    let script = doc.getElementById(SCRIPT_ELEMENT_ID)
    const alreadyExists = Boolean(script)

    if (!script) {
      script = doc.createElement('script')
      script.id = SCRIPT_ELEMENT_ID
      script.src = normalizedUrl
      script.async = true
      script.setAttribute('data-client-key', normalizedKey)
    }

    const cleanup = () => {
      script.removeEventListener('load', onLoad)
      script.removeEventListener('error', onError)
      inFlightPromise = null
    }

    const onLoad = () => {
      cleanup()
      if (win.snap && typeof win.snap.pay === 'function') {
        resolve(win.snap)
      } else {
        reject(new Error('Script Midtrans Snap termuat, tetapi objek window.snap tidak tersedia.'))
      }
    }

    const onError = () => {
      cleanup()
      if (script.parentNode) {
        script.parentNode.removeChild(script)
      }
      reject(new Error('Gagal memuat script Midtrans Snap Sandbox. Periksa koneksi internet Anda.'))
    }

    script.addEventListener('load', onLoad)
    script.addEventListener('error', onError)

    if (!alreadyExists) {
      doc.head.appendChild(script)
    } else if (win.snap && typeof win.snap.pay === 'function') {
      onLoad()
    }
  })

  return inFlightPromise
}

export async function openMidtransSnapPay(
  { snapToken, snapJsUrl, clientKey, onSuccess, onPending, onError, onClose },
  env = globalThis
) {
  const token = String(snapToken || '').trim()
  if (!token) {
    throw new Error('Snap Token tidak tersedia untuk memulai pembayaran.')
  }

  const snap = await loadMidtransSnapScript({ snapJsUrl, clientKey }, env)
  if (!snap || typeof snap.pay !== 'function') {
    throw new Error('Antarmuka pembayaran Midtrans Snap belum siap.')
  }

  snap.pay(token, {
    onSuccess: (result) => {
      if (typeof onSuccess === 'function') onSuccess(result)
    },
    onPending: (result) => {
      if (typeof onPending === 'function') onPending(result)
    },
    onError: (result) => {
      if (typeof onError === 'function') onError(result)
    },
    onClose: () => {
      if (typeof onClose === 'function') onClose()
    },
  })
}

export function hideMidtransSnap(embedId = DEFAULT_SNAP_EMBED_ID, env = globalThis) {
  const win = env?.window || env
  const doc = env?.document
  try {
    if (win?.snap && typeof win.snap.hide === 'function') {
      win.snap.hide()
    }
  } catch {
    // Abaikan jika tidak ada sesi Snap yang sedang terpasang
  }
  const container = doc?.getElementById?.(embedId)
  if (container && 'innerHTML' in container) {
    container.innerHTML = ''
  }
}

export async function embedMidtransSnap(
  {
    snapToken,
    embedId = DEFAULT_SNAP_EMBED_ID,
    snapJsUrl,
    clientKey,
    language = 'id',
    onSuccess,
    onPending,
    onError,
    onClose,
  },
  env = globalThis
) {
  const token = String(snapToken || '').trim()
  if (!token) {
    throw new Error('Snap Token tidak tersedia untuk menampilkan pembayaran.')
  }

  const doc = env?.document
  const container = doc?.getElementById?.(embedId)
  if (!container) {
    throw new Error('Area pembayaran Midtrans Snap belum siap pada halaman.')
  }

  const snap = await loadMidtransSnapScript({ snapJsUrl, clientKey }, env)
  if (!snap || typeof snap.embed !== 'function') {
    throw new Error('Mode Midtrans Snap Embedded tidak tersedia pada antarmuka pembayaran.')
  }

  hideMidtransSnap(embedId, env)

  snap.embed(token, {
    embedId,
    language,
    onSuccess: (result) => {
      if (typeof onSuccess === 'function') onSuccess(result)
    },
    onPending: (result) => {
      if (typeof onPending === 'function') onPending(result)
    },
    onError: (result) => {
      if (typeof onError === 'function') onError(result)
    },
    onClose: () => {
      if (typeof onClose === 'function') onClose()
    },
  })
}

export function resetSnapLoaderForTests() {
  inFlightPromise = null
}
