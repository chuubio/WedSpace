import { defineComponent, h } from 'vue'
import { createRouter, createWebHistory, RouterLink } from 'vue-router'
import LandingView from '../views/LandingView.vue'
import LoginView from '../views/LoginView.vue'
import { useAuthStore } from '../stores/auth'

const RegisterView = () => import('../views/RegisterView.vue')
const VerifyEmailView = () => import('../views/VerifyEmailView.vue')
const ForgotPasswordView = () => import('../views/ForgotPasswordView.vue')
const ResetPasswordView = () => import('../views/ResetPasswordView.vue')
const LegalView = () => import('../views/LegalView.vue')
const DashboardView = () => import('../views/DashboardView.vue')
const ProyekView = () => import('../views/ProyekView.vue')
const ProyekFormView = () => import('../views/ProyekFormView.vue')
const ProyekDetailView = () => import('../views/ProyekDetailView.vue')
const EditorView = () => import('../views/EditorView.vue')
const Visualisasi3DView = () => import('../views/Visualisasi3DView.vue')
const EstimasiView = () => import('../views/EstimasiView.vue')
const AdminDekorasiView = () => import('../views/AdminDekorasiView.vue')
const AdminLanggananView = () => import('../views/AdminLanggananView.vue')
const AdminLanggananDetailView = () => import('../views/AdminLanggananDetailView.vue')
const PengaturanAkunView = () => import('../views/PengaturanAkunView.vue')
const LanggananView = () => import('../views/LanggananView.vue')
const KatalogSayaView = () => import('../views/KatalogSayaView.vue')
const KatalogKomunitasView = () => import('../views/KatalogKomunitasView.vue')

const publik = { layout: 'public' }
const app = { layout: 'app' }
const blank = { layout: 'blank' }

const NotFoundView = defineComponent({
  name: 'NotFoundView',
  setup() {
    const auth = useAuthStore()
    return () =>
      h('section', { class: 'flex min-h-[calc(100vh-140px)] items-center justify-center bg-burgundy px-6 py-16 text-ivory' }, [
        h('div', { class: 'ws-paper-card w-full max-w-lg p-8 text-center sm:p-10' }, [
          h('p', { class: 'ws-eyebrow !text-crimson' }, '404'),
          h('h1', { class: 'font-heading mt-2 text-3xl font-black tracking-tight text-burgundy' }, 'Halaman Tidak Ditemukan'),
          h(
            'p',
            { class: 'mt-3 text-sm leading-relaxed text-muted' },
            'Tautan yang Anda tuju tidak tersedia atau sudah dipindahkan. Silakan kembali ke halaman utama untuk melanjutkan.'
          ),
          h('div', { class: 'mt-6 flex flex-wrap items-center justify-center gap-3' }, [
            auth.sudahLogin
              ? h(
                  RouterLink,
                  { to: '/dashboard', class: 'ws-btn-cherry px-5 py-2.5 text-xs uppercase tracking-[0.08em]' },
                  () => 'Kembali ke Dashboard'
                )
              : h(
                  RouterLink,
                  { to: '/', class: 'ws-btn-cherry px-5 py-2.5 text-xs uppercase tracking-[0.08em]' },
                  () => 'Kembali ke Beranda'
                ),
            !auth.sudahLogin
              ? h(
                  RouterLink,
                  { to: '/login', class: 'ws-btn-paper px-5 py-2.5 text-xs uppercase tracking-[0.08em]' },
                  () => 'Masuk Akun'
                )
              : null,
          ]),
        ]),
      ])
  },
})

const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to) {
    if (to.hash) return { el: to.hash, behavior: 'smooth' }
    return { top: 0 }
  },
  routes: [
    { path: '/', name: 'beranda', component: LandingView, meta: publik },
    { path: '/login', name: 'login', component: LoginView, meta: publik },
    { path: '/daftar', name: 'daftar', component: RegisterView, meta: publik },
    { path: '/verifikasi-email', name: 'verifikasi-email', component: VerifyEmailView, meta: publik },
    { path: '/lupa-password', name: 'lupa-password', component: ForgotPasswordView, meta: publik },
    { path: '/reset-password', name: 'reset-password', component: ResetPasswordView, meta: publik },
    { path: '/kebijakan-privasi', name: 'kebijakan-privasi', component: LegalView, meta: { ...publik, legalSection: 'privacy' } },
    { path: '/syarat-ketentuan', name: 'syarat-ketentuan', component: LegalView, meta: { ...publik, legalSection: 'terms' } },
    { path: '/pengungkapan-ai', name: 'pengungkapan-ai', component: LegalView, meta: { ...publik, legalSection: 'ai' } },
    { path: '/penghapusan-data', name: 'penghapusan-data', component: LegalView, meta: { ...publik, legalSection: 'deletion' } },
    { path: '/kontak-dukungan', name: 'kontak-dukungan', component: LegalView, meta: { ...publik, legalSection: 'support' } },
    { path: '/dashboard', name: 'dashboard', component: DashboardView, meta: { ...app, butuhLogin: true } },
    { path: '/akun', name: 'pengaturan-akun', component: PengaturanAkunView, meta: { ...app, butuhLogin: true } },
    { path: '/langganan', name: 'langganan', component: LanggananView, meta: { ...app, butuhLogin: true } },
    { path: '/proyek', name: 'proyek', component: ProyekView, meta: { ...app, butuhLogin: true, hanyaWO: true } },
    { path: '/proyek/baru', name: 'proyek-baru', component: ProyekFormView, meta: { ...app, butuhLogin: true, hanyaWO: true } },
    { path: '/proyek/:id', name: 'proyek-detail', component: ProyekDetailView, meta: { ...app, butuhLogin: true, hanyaWO: true } },
    { path: '/proyek/:id/edit', name: 'proyek-edit', component: ProyekFormView, meta: { ...app, butuhLogin: true, hanyaWO: true } },
    { path: '/katalog/saya', name: 'katalog-saya', component: KatalogSayaView, meta: { ...app, butuhLogin: true, hanyaWO: true } },
    { path: '/katalog/komunitas', name: 'katalog-komunitas', component: KatalogKomunitasView, meta: { ...app, butuhLogin: true, hanyaWO: true } },
    { path: '/katalog', redirect: '/katalog/komunitas' },
    { path: '/rancangan/:id/editor', name: 'editor', component: EditorView, meta: { ...blank, butuhLogin: true, hanyaWO: true } },
    { path: '/rancangan/:id/estimasi', name: 'estimasi', component: EstimasiView, meta: { ...app, butuhLogin: true, hanyaWO: true } },
    { path: '/rancangan/:id/3d', name: 'visualisasi-3d', component: Visualisasi3DView, meta: { ...blank, butuhLogin: true, hanyaWO: true } },
    { path: '/admin/dekorasi', name: 'admin-dekorasi', component: AdminDekorasiView, meta: { ...app, butuhLogin: true, adminSaja: true } },
    { path: '/admin/langganan', name: 'admin-langganan', component: AdminLanggananView, meta: { ...app, butuhLogin: true, adminSaja: true } },
    { path: '/admin/langganan/:userId', name: 'admin-langganan-detail', component: AdminLanggananDetailView, meta: { ...app, butuhLogin: true, adminSaja: true } },
    { path: '/:pathMatch(.*)*', name: 'tidak-ditemukan', component: NotFoundView, meta: publik },
  ],
})

router.beforeEach((to) => {
  const auth = useAuthStore()
  if (to.meta.butuhLogin && !auth.sudahLogin) {
    return { path: '/login', query: { dari: to.fullPath } }
  }
  if (to.meta.adminSaja && !auth.adalahAdmin) {
    return { path: '/dashboard' }
  }
  if (to.meta.hanyaWO && auth.adalahAdmin) {
    return { path: '/dashboard' }
  }
  if ((to.path === '/login' || to.path === '/daftar') && auth.sudahLogin) {
    return { path: '/dashboard' }
  }
  return true
})

export default router
