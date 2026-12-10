/**
 * Suite Pengujian Frontend Stage 13 — Midtrans Snap.js Loader & Keamanan Callback.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ALLOWED_SANDBOX_SNAP_JS_URL,
  DEFAULT_SNAP_EMBED_ID,
  loadMidtransSnapScript,
  openMidtransSnapPay,
  embedMidtransSnap,
  hideMidtransSnap,
  resetSnapLoaderForTests,
} from '../src/utils/midtransSnap.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcDir = path.resolve(__dirname, '../src')

let passed = 0
let failed = 0

async function check(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`[PASS] ${name}`)
  } catch (err) {
    failed += 1
    console.log(`[FAIL] ${name} -> ${err.message}`)
  }
}

function createFakeDom({ attachSnapOnLoad = true } = {}) {
  const scripts = new Map()
  const containers = new Map([[DEFAULT_SNAP_EMBED_ID, { id: DEFAULT_SNAP_EMBED_ID, innerHTML: '' }]])
  let appendCount = 0
  const env = {
    window: {},
    document: {
      head: {
        appendChild(el) {
          appendCount += 1
          scripts.set(el.id, el)
          el.parentNode = {
            removeChild(node) {
              scripts.delete(node.id)
            },
          }
          queueMicrotask(() => {
            if (attachSnapOnLoad) {
              env.window.snap = {
                payCalls: [],
                embedCalls: [],
                hideCount: 0,
                pay(token, cbs) {
                  this.payCalls.push({ token, cbs })
                },
                embed(token, opts) {
                  this.embedCalls.push({ token, opts })
                },
                hide() {
                  this.hideCount += 1
                },
              }
            }
            el.dispatch('load')
          })
        },
      },
      getElementById(id) {
        return scripts.get(id) || containers.get(id) || null
      },
      createElement() {
        const listeners = new Map()
        const attrs = new Map()
        return {
          id: '',
          src: '',
          async: false,
          setAttribute(k, v) {
            attrs.set(k, v)
          },
          getAttribute(k) {
            return attrs.get(k)
          },
          addEventListener(ev, fn) {
            listeners.set(ev, fn)
          },
          removeEventListener(ev) {
            listeners.delete(ev)
          },
          dispatch(ev) {
            const fn = listeners.get(ev)
            if (fn) fn()
          },
          listenerCount() {
            return listeners.size
          },
        }
      },
    },
  }
  return { env, getAppendCount: () => appendCount, getScript: (id) => scripts.get(id) }
}

await check('Tolak URL produksi Midtrans (https://app.midtrans.com/snap/snap.js) dan clientKey kosong', async () => {
  resetSnapLoaderForTests()
  const { env } = createFakeDom()
  await assert.rejects(
    () => loadMidtransSnapScript({ snapJsUrl: 'https://app.midtrans.com/snap/snap.js', clientKey: 'SB-test' }, env),
    /Sandbox/i
  )
  await assert.rejects(
    () => loadMidtransSnapScript({ snapJsUrl: ALLOWED_SANDBOX_SNAP_JS_URL, clientKey: '' }, env),
    /Client Key/i
  )
})

await check('Snap.js dimuat hanya sekali, menyetel data-client-key, & membersihkan listener', async () => {
  resetSnapLoaderForTests()
  const { env, getAppendCount, getScript } = createFakeDom({ attachSnapOnLoad: true })
  const snap1 = await loadMidtransSnapScript(
    { snapJsUrl: ALLOWED_SANDBOX_SNAP_JS_URL, clientKey: 'SB-Mid-client-TEST' },
    env
  )
  const snap2 = await loadMidtransSnapScript(
    { snapJsUrl: ALLOWED_SANDBOX_SNAP_JS_URL, clientKey: 'SB-Mid-client-TEST' },
    env
  )
  assert.equal(snap1, snap2)
  assert.equal(getAppendCount(), 1)
  const scriptEl = getScript('ws-midtrans-snap-js')
  assert.equal(scriptEl.getAttribute('data-client-key'), 'SB-Mid-client-TEST')
  assert.equal(scriptEl.listenerCount(), 0)
})

await check('Tangani kondisi window.snap tidak tersedia setelah script termuat', async () => {
  resetSnapLoaderForTests()
  const { env } = createFakeDom({ attachSnapOnLoad: false })
  await assert.rejects(
    () => loadMidtransSnapScript({ snapJsUrl: ALLOWED_SANDBOX_SNAP_JS_URL, clientKey: 'SB-Mid-client-TEST' }, env),
    /window\.snap/i
  )
})

await check('openMidtransSnapPay memanggil window.snap.pay(token, callbacks) dan meneruskan 4 callback UX', async () => {
  resetSnapLoaderForTests()
  const { env } = createFakeDom({ attachSnapOnLoad: true })
  const events = []
  await openMidtransSnapPay(
    {
      snapToken: 'tok-sandbox-123',
      snapJsUrl: ALLOWED_SANDBOX_SNAP_JS_URL,
      clientKey: 'SB-Mid-client-TEST',
      onSuccess: () => events.push('success'),
      onPending: () => events.push('pending'),
      onError: () => events.push('error'),
      onClose: () => events.push('close'),
    },
    env
  )
  assert.equal(env.window.snap.payCalls.length, 1)
  const call = env.window.snap.payCalls[0]
  assert.equal(call.token, 'tok-sandbox-123')
  call.cbs.onSuccess({})
  call.cbs.onPending({})
  call.cbs.onError({})
  call.cbs.onClose()
  assert.deepEqual(events, ['success', 'pending', 'error', 'close'])
})

await check('embedMidtransSnap memanggil window.snap.embed pada container resmi dengan language=id dan 4 callback UX', async () => {
  resetSnapLoaderForTests()
  const { env } = createFakeDom({ attachSnapOnLoad: true })
  const events = []
  await embedMidtransSnap(
    {
      snapToken: 'tok-embed-123',
      embedId: DEFAULT_SNAP_EMBED_ID,
      snapJsUrl: ALLOWED_SANDBOX_SNAP_JS_URL,
      clientKey: 'Mid-client-TEST',
      language: 'id',
      onSuccess: () => events.push('success'),
      onPending: () => events.push('pending'),
      onError: () => events.push('error'),
      onClose: () => events.push('close'),
    },
    env
  )
  assert.equal(env.window.snap.embedCalls.length, 1)
  const call = env.window.snap.embedCalls[0]
  assert.equal(call.token, 'tok-embed-123')
  assert.equal(call.opts.embedId, DEFAULT_SNAP_EMBED_ID)
  assert.equal(call.opts.language, 'id')
  call.opts.onSuccess({})
  call.opts.onPending({})
  call.opts.onError({})
  call.opts.onClose()
  assert.deepEqual(events, ['success', 'pending', 'error', 'close'])
  hideMidtransSnap(DEFAULT_SNAP_EMBED_ID, env)
  assert.ok(env.window.snap.hideCount >= 1)
})

await check('Audit statis: tidak ada MIDTRANS_SERVER_KEY maupun URL produksi Midtrans di seluruh source frontend', async () => {
  const walk = (dir) => {
    const out = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walk(full))
      else if (/\.(js|vue|ts|mjs)$/.test(entry.name)) out.push(full)
    }
    return out
  }
  const files = walk(srcDir)
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8')
    assert.equal(text.includes('MIDTRANS_SERVER_KEY'), false, `Server key ref found in ${f}`)
    assert.equal(text.includes('https://app.midtrans.com'), false, `Production Midtrans URL found in ${f}`)
  }
})

console.log(`\nStage 13 Frontend Snap Summary: ${passed}/${passed + failed} passed`)
if (failed > 0) process.exit(1)
