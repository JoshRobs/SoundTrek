import { nextTick } from "vue";
import {
  type Router,
  type RouteRecordRaw,
  type RouteLocationNormalized,
  type RouteLocationNormalizedLoaded,
} from "vue-router";
import { supabase } from "@/lib/supabase";
import LandingView from "@/views/LandingView.vue";
import ComposerView from "@/views/ComposerView.vue";
import StudioView from "@/views/StudioView.vue";
import TopView from "@/views/TopView.vue";
import TopComposersView from "@/views/TopComposersView.vue";
import StudiosView from "@/views/StudiosView.vue";
import ExploreView from "@/views/ExploreView.vue";
import CategoryView from "@/views/CategoryView.vue";
import SoundtrackView from "@/views/SoundtrackView.vue";
import CatalogView from "@/views/CatalogView.vue";
import SubmitView from "@/views/SubmitView.vue";
import ContactView from "@/views/ContactView.vue";
import CollectionsView from "@/views/CollectionsView.vue";
import BrowseCollectionsView from "@/views/BrowseCollectionsView.vue";
import CollectionView from "@/views/CollectionView.vue";
import PrivacyView from "@/views/PrivacyView.vue";
import TermsView from "@/views/TermsView.vue";
import AboutView from "@/views/AboutView.vue";
import SearchView from "@/views/SearchView.vue";
import GamesView from "@/views/GamesView.vue";
import GameView from "@/views/GameView.vue";
import GameArchiveView from "@/views/GameArchiveView.vue";
import LoginView from "@/views/LoginView.vue";
import LikedView from "@/views/LikedView.vue";
import AccountView from "@/views/AccountView.vue";
import ResetPasswordView from "@/views/ResetPasswordView.vue";
import AdminLayout from "@/views/admin/AdminLayout.vue";
import AdminDashboard from "@/views/admin/AdminDashboard.vue";
import AdminAddSoundtrack from "@/views/admin/AdminAddSoundtrack.vue";
import AdminEditSoundtrack from "@/views/admin/AdminEditSoundtrack.vue";
import AdminComposers from "@/views/admin/AdminComposers.vue";
import AdminLinks from "@/views/admin/AdminLinks.vue";
import AdminComposerBios from "@/views/admin/AdminComposerBios.vue";
import AdminBuyLinks from "@/views/admin/AdminBuyLinks.vue";
import AdminStudios from "@/views/admin/AdminStudios.vue";
import AdminGames from "@/views/admin/AdminGames.vue";
import NotFoundView from "@/views/NotFoundView.vue";

export const routes: RouteRecordRaw[] = [
  { path: "/", component: LandingView },
  // The one-at-a-time discover page is retired: randomize buttons now open a
  // soundtrack's own page. Old links and bookmarks land on the catalog.
  { path: "/discover", redirect: "/catalog" },
  { path: "/soundtrack/:slug", component: SoundtrackView },
  { path: "/composer/:slug", component: ComposerView },
  { path: "/studio/:slug", component: StudioView },
  { path: "/top", component: TopView },
  { path: "/top-composers", component: TopComposersView },
  { path: "/studios", component: StudiosView },
  { path: "/explore", component: ExploreView },
  { path: "/category/:type/:slug", component: CategoryView },
  { path: "/catalog", component: CatalogView, meta: { queryState: true } },
  { path: "/submit", component: SubmitView },
  { path: "/contact", component: ContactView },
  { path: "/collections", component: CollectionsView, meta: { requiresAuth: true } },
  { path: "/browse-collections", component: BrowseCollectionsView },
  { path: "/collection/:id", component: CollectionView },
  { path: "/about", component: AboutView },
  { path: "/privacy-policy", component: PrivacyView },
  { path: "/terms-of-service", component: TermsView },
  { path: "/search", component: SearchView },
  { path: "/games", component: GamesView },
  { path: "/games/:gameId", component: GameView },
  // Past days are for signed-in players. GameView gates ?date= itself (it
  // shares a URL with today's free puzzle); the archive list is auth-only.
  { path: "/games/:gameId/archive", component: GameArchiveView, meta: { requiresAuth: true } },
  { path: "/login", component: LoginView },
  { path: "/liked", component: LikedView },
  { path: "/saved", redirect: "/liked" },
  { path: "/account", component: AccountView },
  { path: "/reset-password", component: ResetPasswordView },
  {
    path: "/admin",
    component: AdminLayout,
    meta: { requiresAdmin: true },
    children: [
      { path: "", component: AdminDashboard },
      { path: "add-soundtrack",  component: AdminAddSoundtrack },
      { path: "edit-soundtrack", component: AdminEditSoundtrack },
      { path: "composers",       component: AdminComposers },
      { path: "links",           component: AdminLinks },
      { path: "composer-bios",   component: AdminComposerBios },
      { path: "studios",         component: AdminStudios },
      { path: "buy-links",       component: AdminBuyLinks },
      { path: "games",           component: AdminGames },
      { path: "amazon",          redirect: "/admin/buy-links" },
    ],
  },
  { path: "/:pathMatch(.*)*", component: NotFoundView },
];

const scrollPositions = new Map<string, number>();
let shouldRestore = false;

export function scrollBehavior(
  _to: RouteLocationNormalized,
  _from: RouteLocationNormalizedLoaded,
  savedPosition: { left: number; top: number } | null,
): false {
  shouldRestore = !!savedPosition;
  return false;
}

export function setupScrollGuards(router: Router) {
  router.beforeEach(async (to, from) => {
    const el = document.getElementById("app-main");
    if (el) scrollPositions.set(from.fullPath, el.scrollTop);

    if (to.meta.requiresAuth || to.meta.requiresAdmin) {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        return { path: "/login", query: { redirect: to.fullPath } };
      }
      if (to.meta.requiresAdmin && session.user.app_metadata?.role !== "admin") {
        return { path: "/" };
      }
    }
  });
  router.afterEach((to) => {
    nextTick(() => {
      const el = document.getElementById("app-main");
      if (!el) return;
      el.scrollTop = shouldRestore
        ? (scrollPositions.get(to.fullPath) ?? 0)
        : 0;
    });
  });
}
