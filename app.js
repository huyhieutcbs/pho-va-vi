import { AREAS, CATEGORIES, DEFAULT_JOURNAL, DEFAULT_TRIP, PLACES, TIME_SLOTS, TRIP_TEMPLATES } from './data.js?v=50';
import {
  AREA_LABELS_EN,
  CATEGORY_LABELS_EN,
  PLACE_EN,
  TEMPLATE_EN,
  TIME_SLOT_LABELS_EN,
  UI_STRINGS,
} from './i18n.js?v=45';
import {
  ADMIN_PIN,
  clearRuntimeSupabaseConfig,
  EDIT_TAG_PREFIX,
  EVENT_TAG,
  getActiveSupabaseConfig,
  isSupabaseConfigured,
  PENDING_TAG,
  saveRuntimeSupabaseConfig,
  sbApprovePlace,
  sbCreatePlace,
  sbCreateReview,
  sbDeletePlace,
  sbDeleteReview,
  sbListPlaces,
  sbListReviews,
  sbUpsertPlace,
  SUPABASE_SCHEMA_SQL,
  testSupabaseConnection,
} from './supabase-config.js?v=45';

const STORAGE_KEYS = {
  favorites: 'phovavi_favorites_v1',
  trip: 'phovavi_trip_v1',
  reviews: 'phovavi_reviews_v1',
  journal: 'phovavi_journal_v1',
  userPlaces: 'phovavi_user_places_v1',
  theme: 'phovavi_theme_v1',
  lang: 'phovavi_lang_v1',
  gmapsKey: 'phovavi_gmaps_key_v1',
  adminUnlocked: 'phovavi_admin_unlocked_v1',
  checkins: 'phovavi_checkins_v1',
  expenses: 'phovavi_expenses_v1',
  packing: 'phovavi_packing_v1',
};

const PAGE_SIZE = 12;
const SESSION_SHUFFLE_SEED = Math.floor(Math.random() * 1e9) + Date.now();

function sessionHashScore(idStr = '') {
  let h = SESSION_SHUFFLE_SEED ^ 0x9e3779b9;
  const s = String(idStr);
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 2654435761);
  }
  h = (h ^ (h >>> 16)) >>> 0;
  return (h % 10000) / 10000; // 0..1 stable during this visit, fresh on every new visit/reload
}

const DEFAULT_CATEGORY_IMAGES = {
  'dac-san': 'images/mi-quang.jpg',
  'hai-san': 'images/hai-san-danang.jpg',
  cafe: 'images/cafe-faifo.jpg',
  'tham-quan': 'images/hero-hoian.jpg',
  'bien-thien-nhien': 'images/my-khe-beach.jpg',
};

const state = {
  activeTab: 'explore',
  plannerSubtab: 'schedule',
  personalSubtab: 'favorites',
  search: '',
  area: 'all',
  category: 'all',
  timeSlot: 'all',
  minRating: 0,
  openNow: false,
  trendingOnly: false,
  budgetOnly: false,
  veganOnly: false,
  lateNightOnly: false,
  nearMe: false,
  userLocation: null,
  visibleCount: PAGE_SIZE,
  sort: 'featured',
  mapArea: 'all',
  mapCategory: 'all',
  mapRouteDay: null,
  selectedMapPlaceId: null,
  activeDayIndex: 0,
  favorites: loadJSON(STORAGE_KEYS.favorites, ['pho-co-hoi-an', 'mi-quang-ba-mua']),
  trip: loadJSON(STORAGE_KEYS.trip, structuredClone(DEFAULT_TRIP)),
  userReviews: loadJSON(STORAGE_KEYS.reviews, {}),
  journal: loadJSON(STORAGE_KEYS.journal, structuredClone(DEFAULT_JOURNAL)),
  checkins: loadJSON(STORAGE_KEYS.checkins, []),
  expenses: loadJSON(STORAGE_KEYS.expenses, { members: ['Bạn', 'Minh', 'Lan'], items: [] }),
  packing: loadJSON(STORAGE_KEYS.packing, null),
  userPlaces: loadJSON(STORAGE_KEYS.userPlaces, []),
  backendMode: 'local', // 'supabase' | 'sqlite' | 'local'
  isAdmin: localStorage.getItem(STORAGE_KEYS.adminUnlocked) === '1',
  lang: localStorage.getItem(STORAGE_KEYS.lang) === 'en' ? 'en' : 'vi',
  theme: localStorage.getItem(STORAGE_KEYS.theme) || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
};

let leafletMap = null;
let mapBaseLayers = null;
let activeMapStyle = 'voyager';
let markerLayer = null;
let routeLayer = null;
let osmLayer = null;
let markerMap = new Map();
let lastGmapsResults = [];

let pickerMap = null;
let pickerMarker = null;
let deferredInstallPrompt = null;
let pendingCompressedPhoto = null;
let pendingEditCompressedPhoto = null;

/* ==================== UTILITIES ==================== */
function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Gracefully ignore storage quota errors
  }
}

function normalizeText(str = '') {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function escapeHTML(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatVND(amount) {
  return new Intl.NumberFormat('vi-VN').format(Number(amount) || 0) + 'đ';
}

function formatDateVN(isoDate) {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return isoDate;
}

function calcDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getPlaceDistanceKm(place) {
  if (!state.userLocation || !place?.coords) return null;
  return calcDistanceKm(state.userLocation.lat, state.userLocation.lng, place.coords[0], place.coords[1]);
}

function getOpenStatus(openHoursStr) {
  const raw = String(openHoursStr || '').trim();
  const norm = normalizeText(raw);
  if (!raw || norm.includes('ca ngay') || norm.includes('24/7') || norm.includes('24/24')) {
    return { isOpen: true, statusClass: 'open', label: state.lang === 'en' ? 'Open 24/7' : 'Mở cả ngày' };
  }

  const m = raw.match(/(\d{1,2})[:h](\d{2})\s*[–\-~to]+\s*(\d{1,2})[:h](\d{2})/i);
  if (!m) {
    return { isOpen: true, statusClass: 'open', label: state.lang === 'en' ? 'Open' : 'Đang mở' };
  }

  const startMin = Number(m[1]) * 60 + Number(m[2]);
  const endMin = Number(m[3]) * 60 + Number(m[4]);
  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();

  let isOpen = false;
  let minsUntilClose = 0;

  if (endMin > startMin) {
    isOpen = curMin >= startMin && curMin < endMin;
    minsUntilClose = endMin - curMin;
  } else {
    // Overnight schedule (e.g., 16:00 – 02:00)
    isOpen = curMin >= startMin || curMin < endMin;
    minsUntilClose = curMin < endMin ? endMin - curMin : 1440 - curMin + endMin;
  }

  if (!isOpen) {
    return { isOpen: false, statusClass: 'closed', label: state.lang === 'en' ? 'Closed' : 'Đã đóng' };
  }
  if (minsUntilClose <= 45) {
    return { isOpen: true, statusClass: 'closing-soon', label: state.lang === 'en' ? 'Closing soon' : 'Sắp đóng' };
  }
  return { isOpen: true, statusClass: 'open', label: state.lang === 'en' ? 'Open now' : 'Đang mở' };
}

function isLateNightPlace(place) {
  const raw = String(place.openHours || '').trim();
  const norm = normalizeText(raw);
  if (norm.includes('24/7') || norm.includes('24/24') || norm.includes('ca ngay')) return true;
  const m = raw.match(/(\d{1,2})[:h](\d{2})\s*[–\-~to]+\s*(\d{1,2})[:h](\d{2})/i);
  if (m) {
    const startH = Number(m[1]);
    const endH = Number(m[3]);
    if (endH < startH || endH >= 22 || endH === 0) return true;
  }
  return false;
}

function isVeganPlace(place) {
  const text = normalizeText(
    [place.name, place.subtitle, place.description, ...(place.tags || [])].join(' ')
  );
  return /\b(chay|vegan|vegetarian)\b/.test(text);
}

function isTrendingPlace(place) {
  const text = normalizeText(
    [place.name, place.subtitle, ...(place.tags || [])].join(' ')
  );
  return /\b(hot mxh|michelin|tiktok|santorini|viral)\b/.test(text);
}

function checkRateLimit(actionKey, cooldownMs = 30000) {
  if (state.isAdmin) return true;
  const storageKey = `phovavi_rl_${actionKey}`;
  const now = Date.now();
  try {
    const last = Number(localStorage.getItem(storageKey) || '0');
    if (last && now - last < cooldownMs) {
      const waitSec = Math.max(1, Math.ceil((cooldownMs - (now - last)) / 1000));
      showToast(`Bạn thao tác hơi nhanh — vui lòng chờ ${waitSec} giây trước khi gửi tiếp nhé.`);
      return false;
    }
    localStorage.setItem(storageKey, String(now));
  } catch {}
  return true;
}

function compressImageFile(file, { maxWidth = 960, maxHeight = 960, quality = 0.78 } = {}) {
  return new Promise((resolve) => {
    const originalKB = Math.max(1, Math.round((file.size || 0) / 1024));
    const readFallback = () => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const compressedKB = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
        resolve({ dataUrl, width: 0, height: 0, originalKB, compressedKB });
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    };

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let { naturalWidth: w, naturalHeight: h } = img;
        const scale = Math.min(1, maxWidth / w, maxHeight / h);
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        // If still > ~200 KB, compress one step tighter
        if (dataUrl.length > 270000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.62);
        }
        URL.revokeObjectURL(objectUrl);
        const compressedKB = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
        resolve({ dataUrl, width: targetW, height: targetH, originalKB, compressedKB });
      } catch {
        URL.revokeObjectURL(objectUrl);
        readFallback();
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      readFallback();
    };
    img.src = objectUrl;
  });
}

function isEventRecord(place) {
  return Boolean(Array.isArray(place?.tags) && place.tags.includes(EVENT_TAG));
}

function getActiveCloudEvents() {
  const todayISO = new Date().toISOString().slice(0, 10);
  return state.userPlaces
    .filter((p) => isEventRecord(p))
    .map((p) => {
      const tags = Array.isArray(p.tags) ? p.tags : [];
      const badgeTag = tags.find((t) => String(t).startsWith('badge:'));
      const endTag = tags.find((t) => String(t).startsWith('end:'));
      const trafficTag = tags.find((t) => String(t).startsWith('traffic:'));
      const endDate = endTag ? String(endTag).slice(4) : '2099-12-31';
      return {
        id: p.id,
        badge: badgeTag ? String(badgeTag).slice(6) : '🎆 SỰ KIỆN NỔI BẬT',
        title: p.name,
        when: p.openHours || '',
        location: p.address || p.areaLabel || 'Đà Nẵng – Hội An',
        desc: p.description || p.subtitle || '',
        trafficNote: trafficTag ? String(trafficTag).slice(8) : '',
        endDate,
        isCloud: true,
        highlight: true,
        daysAway: 0,
        priority: 0,
      };
    })
    .filter((ev) => !ev.endDate || ev.endDate >= todayISO);
}

function isPlacePending(place) {
  return Boolean(!isEventRecord(place) && (place?.isPending || (Array.isArray(place?.tags) && place.tags.includes(PENDING_TAG))));
}

function getPendingPlaces() {
  return state.userPlaces.filter((p) => isPlacePending(p));
}

function getVisibleTags(tags) {
  return (tags || []).filter((tag) => tag !== PENDING_TAG && tag !== EVENT_TAG && !String(tag).startsWith(EDIT_TAG_PREFIX));
}

function getAllPlaces() {
  const curatedIds = new Set(PLACES.map((p) => p.id));
  const curatedOverrides = new Map();
  for (const p of state.userPlaces) {
    if (!isPlacePending(p) && !isEventRecord(p) && curatedIds.has(p.id)) {
      curatedOverrides.set(p.id, p);
    }
  }

  const mergedCurated = PLACES.map((base) => {
    const ov = curatedOverrides.get(base.id);
    if (!ov) return base;
    return {
      ...base,
      image: ov.image || base.image,
      subtitle: ov.subtitle || base.subtitle,
      priceRange: ov.priceRange || base.priceRange,
      openHours: ov.openHours || base.openHours,
      address: ov.address || base.address,
      localTip: ov.localTip || base.localTip,
      description: ov.description || base.description,
      contributor: ov.contributor || base.contributor,
    };
  });

  const personalContributed = state.userPlaces.filter(
    (p) => !p.isBulkCatalog && !isPlacePending(p) && !isEventRecord(p) && !curatedIds.has(p.id)
  );
  const googleTop = state.userPlaces
    .filter((p) => p.isGoogleTop && !isPlacePending(p) && !isEventRecord(p) && !curatedIds.has(p.id))
    .sort((a, b) => (b.rating || 0) - (a.rating || 0) || (b.reviewCount || 0) - (a.reviewCount || 0));
  const osmCatalog = state.userPlaces.filter(
    (p) => p.isBulkCatalog && !p.isGoogleTop && !isPlacePending(p) && !isEventRecord(p) && !curatedIds.has(p.id)
  );

  // Order: Fresh per-visit mix of iconic curated & Michelin flagship spots -> Google Maps 4.5+ -> Community -> OSM catalog
  const rankedCurated = [...mergedCurated].sort((a, b) => {
    const scoreOf = (p) => {
      const michelinBonus = isTrendingPlace(p) ? 35 : 0;
      const ratingScore = (Number(p.rating) || 4.5) * 18;
      const freshMix = sessionHashScore(p.id) * 180;
      return michelinBonus + ratingScore + freshMix;
    };
    return scoreOf(b) - scoreOf(a);
  });

  const mixedGoogleTop = [...googleTop].sort((a, b) => {
    const scoreOf = (p) => (Number(p.rating) || 4.5) * 20 + sessionHashScore(p.id) * 60;
    return scoreOf(b) - scoreOf(a);
  });

  const seen = new Set();
  const combined = [];
  for (const p of [...rankedCurated, ...mixedGoogleTop, ...personalContributed, ...osmCatalog]) {
    const key = normalizeText(p.name);
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(p);
  }
  return combined;
}

function getCategoryMeta(catId) {
  const base = CATEGORIES.find((c) => c.id === catId) || CATEGORIES[0];
  return {
    ...base,
    label: state.lang === 'en' ? CATEGORY_LABELS_EN[base.id] || base.label : base.label,
  };
}

function t(key, ...args) {
  const dict = UI_STRINGS[state.lang] || UI_STRINGS.vi;
  const val = dict[key] ?? UI_STRINGS.vi[key];
  return typeof val === 'function' ? val(...args) : val;
}

function getLocalizedPlace(place) {
  if (!place || state.lang !== 'en') return place;
  const en = PLACE_EN[place.id];
  if (!en) return place;
  return {
    ...place,
    subtitle: en.subtitle || place.subtitle,
    bestTime: en.bestTime || place.bestTime,
    localTip: en.localTip || place.localTip,
    description: en.description || place.description,
  };
}

function getAreaLabel(areaObj) {
  return state.lang === 'en' ? AREA_LABELS_EN[areaObj.id] || areaObj.label : areaObj.label;
}

function getTimeSlotLabel(slotObj) {
  return state.lang === 'en' ? TIME_SLOT_LABELS_EN[slotObj.id] || slotObj.label : slotObj.label;
}

function applyLanguageUI() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === state.lang);
  });

  const setText = (selector, text) => {
    const el = document.querySelector(selector);
    if (el && typeof text === 'string') el.textContent = text;
  };
  const setHtml = (selector, html) => {
    const el = document.querySelector(selector);
    if (el && typeof html === 'string') el.innerHTML = html;
  };

  setText('.brand-sub', t('brandSub'));
  setText('.nav-btn[data-tab="explore"] span', t('navExplore'));
  setText('.nav-btn[data-tab="map"] span', t('navMap'));
  setText('.nav-btn[data-tab="planner"] span', t('navPlanner'));
  setText('.nav-btn[data-tab="journal"] span', t('navJournal'));
  setText('.mobile-nav-btn[data-tab="explore"] span', t('navExplore'));
  setText('.mobile-nav-btn[data-tab="map"] span', t('navMap'));
  setText('.mobile-nav-btn[data-tab="planner"] span', t('navPlanner'));
  setText('.mobile-nav-btn[data-tab="journal"] span', t('navJournalShort'));
  setText('#topbar-contribute-label', t('btnContribute'));
  setText('#install-pwa-label', state.lang === 'en' ? 'Install' : 'Cài app');

  setText('.hero-eyebrow', t('heroEyebrow'));
  setHtml('.hero h1', t('heroTitleHtml'));
  setText('.hero-lead', t('heroLead'));
  setText('#hero-cta-planner', t('heroPlannerBtn'));
  setText('#hero-cta-contribute', t('heroContributeBtn'));

  const heroStatSpans = document.querySelectorAll('.hero-stat span');
  if (heroStatSpans[0]) heroStatSpans[0].textContent = t('statPlaces');
  if (heroStatSpans[1]) heroStatSpans[1].textContent = t('statReviews');
  if (heroStatSpans[2]) heroStatSpans[2].textContent = t('statTemplates');

  const searchInput = document.getElementById('search-input');
  if (searchInput) searchInput.placeholder = t('searchPlaceholder');

  const sortSelect = document.getElementById('sort-select');
  if (sortSelect && sortSelect.options.length >= 5) {
    sortSelect.options[0].textContent = t('sortFeatured');
    sortSelect.options[1].textContent = state.lang === 'en' ? 'Newest updates' : 'Mới cập nhật nhất';
    sortSelect.options[2].textContent = t('sortRating');
    sortSelect.options[3].textContent = t('sortPriceAsc');
    sortSelect.options[4].textContent = t('sortPriceDesc');
  }

  setText('.time-slot-bar .filter-row-label', t('timeSlotLabel'));
  setText('#reset-filters-btn', t('clearFilters'));
  setText('#inline-contribute-btn', t('addYourSpot'));

  // Map
  setText('#view-map .section-eyebrow', t('mapEyebrow'));
  setText('#view-map h2', t('mapHeading'));
  setText('#map-fit-all', t('mapFitAll'));
  const mapAreaSel = document.getElementById('map-area-select');
  if (mapAreaSel && mapAreaSel.options.length >= 3) {
    mapAreaSel.options[0].textContent = t('mapAllAreas');
    mapAreaSel.options[1].textContent = t('mapOnlyDanang');
    mapAreaSel.options[2].textContent = t('mapOnlyHoian');
  }

  // Planner
  setText('#view-planner .section-eyebrow', t('plannerEyebrow'));
  setText('#view-planner h2', t('plannerHeading'));
  setText('#planner-share-link-label', t('btnShareLink'));
  setText('#planner-print-label', t('btnPrintPdf'));
  setText('#planner-copy-btn', t('btnCopyText'));
  setText('#planner-export-json-btn', t('btnExportJson'));
  setText('#planner-import-label', t('btnImportJson'));

  setText('#smart-title', t('smartTitle'));
  setText('#smart-subtitle', t('smartSubtitle'));
  setText('#smart-days-label', state.lang === 'en' ? 'Duration (1–14 days)' : 'Thời lượng (tự nhập 1–14 ngày)');
  const budgetLabelEl = document.getElementById('smart-budget-label');
  if (budgetLabelEl) {
    const rawB = document.getElementById('smart-budget')?.value?.trim();
    const bVal = rawB === '' ? 0 : Math.max(0, Number(rawB) || 0);
    const previewTxt = bVal > 0 ? formatVND(bVal) : (state.lang === 'en' ? 'Unlimited' : 'Không giới hạn');
    budgetLabelEl.innerHTML = `${escapeHTML(t('smartBudgetLabel'))} (<span id="smart-budget-preview">${escapeHTML(previewTxt)}</span>)`;
  }
  setText('#smart-area-label', t('smartAreaLabel'));
  setText('#smart-pace-label', t('smartPaceLabel'));
  setText('#smart-vibe-label', t('smartVibeLabel'));
  setText('#smart-generate-btn', t('smartGenerateBtn'));
  setText('#vibe-food-label', t('vibeFood'));
  setText('#vibe-seafood-label', t('vibeSeafoodCafe'));
  setText('#vibe-heritage-label', t('vibeHeritage'));
  setText('#vibe-nature-label', t('vibeNature'));

  const smartPace = document.getElementById('smart-pace');
  if (smartPace?.options?.length >= 2) {
    smartPace.options[0].textContent = t('paceRelax');
    smartPace.options[1].textContent = t('paceActive');
  }
  const smartArea = document.getElementById('smart-area');
  if (smartArea?.options?.length >= 3) {
    smartArea.options[0].textContent = state.lang === 'en' ? 'Da Nang & Hoi An' : 'Đà Nẵng & Hội An';
    smartArea.options[1].textContent = state.lang === 'en' ? 'Da Nang only' : 'Chỉ Đà Nẵng';
    smartArea.options[2].textContent = state.lang === 'en' ? 'Hoi An only' : 'Chỉ Hội An';
  }

  setText('.template-strip-head strong', t('tplHead'));
  setText('.template-hint', t('tplHint'));

  const sumLabels = document.querySelectorAll('.summary-label');
  if (sumLabels[0]) sumLabels[0].textContent = t('sumDays');
  if (sumLabels[1]) sumLabels[1].textContent = t('sumStops');
  if (sumLabels[2]) sumLabels[2].textContent = t('sumDayCost');
  if (sumLabels[3]) sumLabels[3].textContent = t('sumTotalCost');

  setText('#add-day-btn', t('btnAddDay'));
  setText('#open-add-stop-btn', t('btnAddStop'));
  setText('#delete-day-btn', t('btnDeleteDay'));

  // Personal
  setText('#view-journal .section-eyebrow', t('personalEyebrow'));
  setText('#view-journal h2', t('personalHeading'));
  const favSubBtn = document.querySelector('[data-subtab="favorites"]');
  const diarySubBtn = document.querySelector('[data-subtab="diary"]');
  if (favSubBtn) favSubBtn.innerHTML = `${t('subtabFav')} (<span id="fav-count-inline">${state.favorites.length}</span>)`;
  if (diarySubBtn) diarySubBtn.innerHTML = `${t('subtabDiary')} (<span id="diary-count-inline">${state.journal.length}</span>)`;
  setText('#favorites-empty h3', t('favEmptyTitle'));
  setText('#favorites-empty p', t('favEmptyDesc'));
  setText('#favorites-empty button', t('favEmptyCta'));
  setText('#journal-form h3', t('diaryFormTitle'));
  setText('#journal-form .form-hint', t('diaryFormHint'));
  setText('#journal-form button[type="submit"]', t('diarySubmitBtn'));

  // Cloud modal
  setText('#cloud-eyebrow', t('cloudEyebrow'));
  setText('#cloud-modal-title', t('cloudTitle'));
  setText('#cloud-intro', t('cloudIntro'));
  setText('#cloud-save-btn', t('cloudSaveBtn'));
  setText('#cloud-disconnect-btn', t('cloudDisconnectBtn'));
  setText('#cloud-copy-sql-btn', t('cloudCopySqlBtn'));

  updateSyncBadge();
  renderPlannerTemplates();
  refreshAllViews();
}

function getPlaceById(id) {
  return getAllPlaces().find((p) => p.id === id);
}

function hasSpecificStreetAddress(address) {
  const s = String(address || '').trim();
  if (!s || s.length < 10) return false;
  const norm = normalizeText(s);
  return (
    /\d/.test(s) ||
    /\b(duong|pho|kiet|hem|lo|bai|ban dao|cho|cau|deo|lang|chua|bao tang|thon|khu|cong vien|ba na|ngu hanh son|son tra)\b/.test(
      norm
    )
  );
}

function getGoogleMapsUrl(place) {
  if (!place) return 'https://www.google.com/maps';
  const addr = String(place.address || '').trim();
  const name = String(place.name || '').trim();

  // Prefer Place Name + Street Address so Google Maps snaps to the exact official place pin
  // rather than a random neighboring shop at approximate decimal coordinates.
  if (addr && (!place.isBulkCatalog || hasSpecificStreetAddress(addr))) {
    const dest = [name, addr].filter(Boolean).join(', ');
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
  }

  if (Array.isArray(place.coords) && place.coords.length === 2) {
    const [lat, lng] = place.coords;
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`;
  }

  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(name || 'Đà Nẵng')}`;
}

function getGoogleMapsPlaceUrl(place) {
  const q = [place?.name, place?.address].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q || 'Đà Nẵng')}`;
}

function getMergedReviews(place) {
  const extra = state.userReviews[place.id] || [];
  return [...extra, ...(place.reviews || [])];
}

function getPlaceStats(place) {
  const extra = state.userReviews[place.id] || [];
  const baseCount = place.reviewCount || 0;
  const baseRating = place.rating || 5;
  if (extra.length === 0) {
    return { rating: baseRating, count: baseCount };
  }
  const baseSum = baseRating * baseCount;
  const extraSum = extra.reduce((acc, r) => acc + Number(r.rating), 0);
  const count = baseCount + extra.length;
  return {
    rating: Number(((baseSum + extraSum) / Math.max(1, count)).toFixed(1)),
    count,
  };
}

function showToast(message) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'all 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2700);
}

/* ==================== SHARED BACKEND SYNC (SUPABASE / SQLITE / LOCAL) ==================== */
function updateSyncBadge() {
  const pill = document.getElementById('sync-status-pill');
  const text = document.getElementById('sync-status-text');
  if (!pill || !text) return;

  if (state.backendMode === 'supabase') {
    pill.classList.add('is-online');
    text.textContent = t('syncSupabase');
  } else if (state.backendMode === 'sqlite') {
    pill.classList.add('is-online');
    text.textContent = t('syncSqlite');
  } else {
    pill.classList.remove('is-online');
    text.textContent = t('syncLocal');
  }
}

async function initSharedBackend() {
  if (isSupabaseConfigured()) {
    try {
      const [remotePlaces, remoteReviews] = await Promise.all([sbListPlaces(), sbListReviews()]);
      state.backendMode = 'supabase';
      state.userPlaces = remotePlaces;
      state.userReviews = remoteReviews;
      saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
      saveJSON(STORAGE_KEYS.reviews, state.userReviews);
      updateSyncBadge();
      refreshAllViews();
      return;
    } catch {
      // Fall through to SQLite or localStorage
    }
  }

  try {
    const health = await fetch('/api/health', { cache: 'no-store' });
    if (health.ok) {
      const info = await health.json();
      if (info?.ok) {
        state.backendMode = 'sqlite';
        const [placesRes, reviewsRes] = await Promise.all([
          fetch('/api/places', { cache: 'no-store' }),
          fetch('/api/reviews', { cache: 'no-store' }),
        ]);
        if (placesRes.ok) {
          const data = await placesRes.json();
          if (Array.isArray(data.places)) {
            state.userPlaces = data.places;
            saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
          }
        }
        if (reviewsRes.ok) {
          const rdata = await reviewsRes.json();
          if (rdata.reviews && typeof rdata.reviews === 'object') {
            state.userReviews = rdata.reviews;
            saveJSON(STORAGE_KEYS.reviews, state.userReviews);
          }
        }
        updateSyncBadge();
        refreshAllViews();
        return;
      }
    }
  } catch {
    // Running statically without Python API server
  }

  state.backendMode = 'local';
  updateSyncBadge();
}

async function persistNewPlace(placePayload) {
  if (state.backendMode === 'supabase') {
    return await sbCreatePlace(placePayload);
  }
  if (state.backendMode === 'sqlite') {
    const res = await fetch('/api/places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(placePayload),
    });
    if (!res.ok) throw new Error('Failed to save to SQLite');
    const data = await res.json();
    return data.place;
  }
  return placePayload;
}

async function persistDeletePlace(placeId) {
  if (state.backendMode === 'supabase') {
    await sbDeletePlace(placeId);
    return;
  }
  if (state.backendMode === 'sqlite') {
    await fetch(`/api/places/${encodeURIComponent(placeId)}`, { method: 'DELETE' });
  }
}

async function persistApprovePlace(place) {
  const cleanTags = getVisibleTags(place.tags);
  const approvedPlace = { ...place, tags: cleanTags, isPending: false };

  if (state.backendMode === 'supabase') {
    return await sbApprovePlace(place);
  }
  if (state.backendMode === 'sqlite') {
    await fetch(`/api/places/${encodeURIComponent(place.id)}`, { method: 'DELETE' });
    const res = await fetch('/api/places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(approvedPlace),
    });
    if (res.ok) {
      const data = await res.json();
      return data.place || approvedPlace;
    }
  }
  return approvedPlace;
}

async function persistUpsertPlace(place) {
  const cleanPlace = { ...place, tags: getVisibleTags(place.tags), isPending: false, editTargetId: null };
  if (state.backendMode === 'supabase') {
    return await sbUpsertPlace(cleanPlace);
  }
  if (state.backendMode === 'sqlite') {
    try {
      await fetch(`/api/places/${encodeURIComponent(place.id)}`, { method: 'DELETE' });
    } catch {}
    const res = await fetch('/api/places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cleanPlace),
    });
    if (res.ok) {
      const data = await res.json();
      return data.place || cleanPlace;
    }
  }
  return cleanPlace;
}

async function persistNewReview(placeId, reviewObj) {
  if (state.backendMode === 'supabase') {
    return await sbCreateReview({ ...reviewObj, placeId });
  }
  if (state.backendMode === 'sqlite') {
    const res = await fetch('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...reviewObj, placeId }),
    });
    if (res.ok) {
      const data = await res.json();
      return data.review;
    }
  }
  return reviewObj;
}

async function persistDeleteReview(reviewId) {
  if (state.backendMode === 'supabase') {
    await sbDeleteReview(reviewId);
    return;
  }
  if (state.backendMode === 'sqlite') {
    await fetch(`/api/reviews/${encodeURIComponent(reviewId)}`, { method: 'DELETE' });
  }
}

/* ==================== THEME (DARK MODE) ==================== */
function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.body.classList.toggle('dark-theme', state.theme === 'dark');
  const moonIcon = document.querySelector('.icon-moon');
  const sunIcon = document.querySelector('.icon-sun');
  if (moonIcon && sunIcon) {
    moonIcon.classList.toggle('hidden', state.theme === 'dark');
    sunIcon.classList.toggle('hidden', state.theme !== 'dark');
  }
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute('content', state.theme === 'dark' ? '#151210' : '#FAF6F0');
  }
  // Sync native iOS/Android StatusBar ink contrast (Capacitor: LIGHT = dark text, DARK = white text)
  const capStatusBar = window.Capacitor?.Plugins?.StatusBar;
  if (capStatusBar?.setStyle) {
    capStatusBar.setStyle({ style: state.theme === 'dark' ? 'DARK' : 'LIGHT' }).catch(() => {});
  }
  if (capStatusBar?.setBackgroundColor) {
    capStatusBar.setBackgroundColor({ color: state.theme === 'dark' ? '#151210' : '#FAF6F0' }).catch(() => {});
  }
  try {
    localStorage.setItem(STORAGE_KEYS.theme, state.theme);
  } catch {}
}

/* ==================== NAVIGATION ==================== */
function switchTab(tabName) {
  state.activeTab = tabName;

  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${tabName}`);
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  window.scrollTo({ top: 0, behavior: 'instant' });

  if (tabName === 'map') {
    initMapIfNeeded();
    renderMapRouteSelector();
    renderMapContent();
    setTimeout(() => {
      if (leafletMap) leafletMap.invalidateSize();
    }, 120);
  } else if (tabName === 'planner') {
    renderPlanner();
  } else if (tabName === 'journal') {
    renderPersonalSection();
  }
}

function updateGlobalBadges() {
  const allPlaces = getAllPlaces();
  const totalStops = state.trip.reduce((sum, d) => sum + d.items.length, 0);
  document.getElementById('badge-planner').textContent = totalStops;
  document.getElementById('badge-favorites').textContent = state.favorites.length;

  const totalReviews = allPlaces.reduce((sum, p) => sum + getPlaceStats(p).count, 0);
  const statPlacesEl = document.getElementById('stat-places');
  if (statPlacesEl) statPlacesEl.textContent = allPlaces.length;
  const statReviewsEl = document.getElementById('stat-reviews');
  if (statReviewsEl) statReviewsEl.textContent = totalReviews.toLocaleString('vi-VN') + '+';
  const heroExploreBtn = document.getElementById('hero-cta-explore');
  if (heroExploreBtn) heroExploreBtn.textContent = t('heroExploreBtn', allPlaces.length);
}

/* ==================== EXPLORE VIEW (V46 AIRBNB x MICHELIN) ==================== */
const CATEGORY_ICONS = {
  all: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  'dac-san': '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11h16a8 8 0 0 1-16 0Z"/><path d="M8 19h8"/><path d="M12 3v4"/><path d="M8.5 5v2"/><path d="M15.5 5v2"/></svg>',
  'hai-san': '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 12c.94-3.46 4.94-6 8.5-6 3.56 0 6.06 2.54 7 6-.94 3.47-3.44 6-7 6s-7.56-2.53-8.5-6Z"/><path d="M18 12v.5"/><path d="M16 17.93a9.77 9.77 0 0 1 0-11.86"/><path d="M7 10.67C5.67 9.67 3.67 9 2 9c1.33 1.33 1.33 4.67 0 6 1.67 0 3.67-.67 5-1.67"/></svg>',
  cafe: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>',
  'tham-quan': '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V9l7-5 7 5v12"/><path d="M9 21v-6h6v6"/></svg>',
  'bien-thien-nhien': '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 16c1.5-1.5 3.5-1.5 5 0s3.5 1.5 5 0 3.5-1.5 5 0 3.5 1.5 5 0"/><path d="M2 20c1.5-1.5 3.5-1.5 5 0s3.5 1.5 5 0 3.5-1.5 5 0 3.5 1.5 5 0"/><circle cx="12" cy="8" r="3.5"/></svg>',
};

const CATEGORY_SHORT_LABELS = {
  all: { vi: 'Tất cả', en: 'All' },
  'dac-san': { vi: 'Đặc sản', en: 'Local Food' },
  'hai-san': { vi: 'Hải sản', en: 'Seafood' },
  cafe: { vi: 'Cà phê', en: 'Café' },
  'tham-quan': { vi: 'Di sản', en: 'Heritage' },
  'bien-thien-nhien': { vi: 'Biển & Thiên nhiên', en: 'Beach & Nature' },
};

function getActiveDrawerFilterCount() {
  let count = 0;
  if (state.timeSlot !== 'all') count++;
  if (state.trendingOnly) count++;
  if (state.openNow) count++;
  if (state.minRating >= 4.7) count++;
  if (state.budgetOnly) count++;
  if (state.veganOnly) count++;
  if (state.lateNightOnly) count++;
  if (state.nearMe) count++;
  if (state.sort && state.sort !== 'featured') count++;
  return count;
}

function renderExploreFilters() {
  const areaWrap = document.getElementById('area-filter');
  areaWrap.innerHTML = AREAS.map(
    (a) =>
      `<button class="area-btn ${state.area === a.id ? 'active' : ''}" data-area="${a.id}">${a.id === 'all' ? (state.lang === 'en' ? 'All' : 'Tất cả') : getAreaLabel(a)}</button>`
  ).join('');

  const catWrap = document.getElementById('category-filter');
  catWrap.innerHTML = CATEGORIES.map((c) => {
    const shortObj = CATEGORY_SHORT_LABELS[c.id];
    const label = shortObj ? shortObj[state.lang === 'en' ? 'en' : 'vi'] : c.label;
    const iconSvg = CATEGORY_ICONS[c.id] || CATEGORY_ICONS.all;
    return `
      <button type="button" class="cat-rail-item ${state.category === c.id ? 'active' : ''}" data-cat="${c.id}">
        <span class="cat-rail-icon" aria-hidden="true">${iconSvg}</span>
        <span class="cat-rail-label">${label}</span>
      </button>
    `;
  }).join('');

  const timeWrap = document.getElementById('time-filter');
  timeWrap.innerHTML = TIME_SLOTS.map(
    (slot) =>
      `<button class="time-pill ${state.timeSlot === slot.id ? 'active' : ''}" data-slot="${slot.id}">${getTimeSlotLabel(slot)}</button>`
  ).join('');

  areaWrap.querySelectorAll('.area-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.area = btn.dataset.area;
      state.visibleCount = PAGE_SIZE;
      renderExploreFilters();
      renderPlacesGrid();
    });
  });

  catWrap.querySelectorAll('.cat-rail-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat;
      state.visibleCount = PAGE_SIZE;
      renderExploreFilters();
      renderPlacesGrid();
    });
  });

  timeWrap.querySelectorAll('.time-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.timeSlot = btn.dataset.slot;
      state.visibleCount = PAGE_SIZE;
      renderExploreFilters();
      renderPlacesGrid();
    });
  });

  document.getElementById('trending-btn')?.classList.toggle('active', state.trendingOnly);
  document.getElementById('open-now-btn')?.classList.toggle('active', state.openNow);
  document.getElementById('high-rated-btn')?.classList.toggle('active', state.minRating >= 4.7);
  document.getElementById('budget-btn')?.classList.toggle('active', state.budgetOnly);
  document.getElementById('vegan-btn')?.classList.toggle('active', state.veganOnly);
  document.getElementById('late-night-btn')?.classList.toggle('active', state.lateNightOnly);
  document.getElementById('near-me-btn')?.classList.toggle('active', state.nearMe);

  const activeCount = getActiveDrawerFilterCount();
  const countDot = document.getElementById('active-filter-badge');
  const toggleBtn = document.getElementById('toggle-filter-drawer-btn');
  if (countDot) {
    countDot.textContent = String(activeCount);
    countDot.classList.toggle('hidden', activeCount === 0);
  }
  toggleBtn?.classList.toggle('has-active', activeCount > 0);
}

function getFilteredPlaces() {
  const query = normalizeText(state.search.trim());
  let list = getAllPlaces().filter((p) => {
    if (state.area !== 'all' && p.area !== state.area) return false;
    if (state.category !== 'all' && p.category !== state.category) return false;
    if (state.timeSlot !== 'all' && !(p.timeSlots || []).includes(state.timeSlot)) return false;
    if (state.minRating > 0 && getPlaceStats(p).rating < state.minRating) return false;
    if (state.trendingOnly && !isTrendingPlace(p)) return false;
    if (state.openNow && !getOpenStatus(p.openHours).isOpen) return false;
    if (state.budgetOnly && (Number(p.avgCost) || 0) > 60000) return false;
    if (state.veganOnly && !isVeganPlace(p)) return false;
    if (state.lateNightOnly && !isLateNightPlace(p)) return false;
    if (query) {
      const haystack = normalizeText(
        [p.name, p.subtitle, p.areaLabel, p.address, p.description, ...(p.tags || []), ...(p.mustTry || [])].join(' ')
      );
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  if (state.nearMe && state.userLocation) {
    list = [...list].sort((a, b) => (getPlaceDistanceKm(a) ?? 9999) - (getPlaceDistanceKm(b) ?? 9999));
  } else if (state.sort === 'newest') {
    list = [...list].sort((a, b) => {
      const aComm = a.isUserContributed && !a.isBulkCatalog ? 1 : 0;
      const bComm = b.isUserContributed && !b.isBulkCatalog ? 1 : 0;
      if (aComm !== bComm) return bComm - aComm;
      return 0;
    });
  } else if (state.sort === 'rating') {
    list = [...list].sort((a, b) => getPlaceStats(b).rating - getPlaceStats(a).rating);
  } else if (state.sort === 'price-asc') {
    list = [...list].sort((a, b) => a.avgCost - b.avgCost);
  } else if (state.sort === 'price-desc') {
    list = [...list].sort((a, b) => b.avgCost - a.avgCost);
  }
  return list;
}

function buildPlaceCardHTML(rawPlace) {
  const place = getLocalizedPlace(rawPlace);
  const cat = getCategoryMeta(place.category);
  const stats = getPlaceStats(place);
  const isFav = state.favorites.includes(place.id);
  const fallbackImg = DEFAULT_CATEGORY_IMAGES[place.category] || 'images/hero-hoian.jpg';
  const distKm = getPlaceDistanceKm(place);
  const openStatus = getOpenStatus(place.openHours);

  const shortCatObj = CATEGORY_SHORT_LABELS[place.category];
  const shortCat = shortCatObj ? shortCatObj[state.lang === 'en' ? 'en' : 'vi'] : cat.label;

  let subtleBadge = '';
  if (isTrendingPlace(rawPlace)) {
    subtleBadge = `<span class="card-editorial-flag">Michelin · Hot</span>`;
  } else if (place.isUserContributed && !place.isBulkCatalog) {
    subtleBadge = `<span class="card-editorial-flag">${place.isCommunityShared ? t('badgeCommunity') : t('badgeUserAdded')}</span>`;
  }

  return `
    <article class="place-card" data-place-id="${place.id}" data-open-detail="${place.id}">
      <div class="card-media">
        <img src="${place.image}" alt="${escapeHTML(place.name)}" loading="lazy" onerror="this.onerror=null;this.src='${fallbackImg}';" />
        ${subtleBadge}
        <button type="button" class="fav-icon-btn ${isFav ? 'is-fav' : ''}" data-toggle-fav="${place.id}" title="${isFav ? 'Bỏ yêu thích' : 'Lưu yêu thích'}" aria-label="Favorite">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
          </svg>
        </button>
        <button type="button" class="quick-trip-fab" data-quick-add-trip="${place.id}" title="${t('btnAddTripShort')}" aria-label="${t('btnAddTripShort')}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>

      <div class="card-body">
        <div class="card-row-top">
          <h3 class="card-title">${escapeHTML(place.name)}</h3>
          <span class="card-rating">★ ${stats.rating}</span>
        </div>
        <div class="card-row-meta">
          <span>${escapeHTML(place.areaLabel)}</span>
          <span class="meta-sep">·</span>
          <span>${escapeHTML(shortCat)}</span>
          ${distKm !== null ? `<span class="meta-sep">·</span><span>${distKm < 1 ? `${Math.round(distKm * 1000)}m` : `${distKm.toFixed(1)}km`}</span>` : ''}
        </div>
        <div class="card-row-bottom">
          <span class="card-price-val">${escapeHTML(place.priceRange)}</span>
          <span class="card-open-dot is-${openStatus.statusClass}">${openStatus.label}</span>
        </div>
      </div>
    </article>
  `;
}

function attachCardInteractions(container) {
  container.querySelectorAll('[data-open-detail]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-toggle-fav]') || e.target.closest('[data-quick-add-trip]')) return;
      openPlaceModal(el.dataset.openDetail);
    });
  });

  container.querySelectorAll('[data-toggle-fav]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFavorite(btn.dataset.toggleFav);
    });
  });

  container.querySelectorAll('[data-quick-add-trip]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openAddTripModal(btn.dataset.quickAddTrip);
    });
  });
}

function renderPlacesGrid() {
  const list = getFilteredPlaces();
  const grid = document.getElementById('places-grid');
  const resultsCount = document.getElementById('results-count');
  const resetBtn = document.getElementById('reset-filters-btn');
  const paginationBar = document.getElementById('places-pagination');
  const loadMoreBtn = document.getElementById('load-more-btn');

  const isFiltered =
    state.search.trim() !== '' ||
    state.area !== 'all' ||
    state.category !== 'all' ||
    state.timeSlot !== 'all' ||
    state.minRating > 0 ||
    state.openNow ||
    state.trendingOnly ||
    state.budgetOnly ||
    state.veganOnly ||
    state.lateNightOnly ||
    state.nearMe;
  resetBtn.classList.toggle('hidden', !isFiltered);
  document.getElementById('editorial-reel-banner')?.classList.toggle('hidden', isFiltered);
  document.getElementById('editorial-collections')?.classList.toggle('hidden', isFiltered);
  resultsCount.innerHTML = t('showingCount', list.length, getAllPlaces().length);

  if (list.length === 0) {
    paginationBar?.classList.add('hidden');
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1;">
        <h3>Không tìm thấy địa điểm phù hợp</h3>
        <p>Thử đổi từ khóa, khung giờ hoặc tự đóng góp quán ruột của riêng bạn nhé.</p>
        <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
          <button class="btn btn-primary" id="inline-reset-filters">Hiển thị tất cả địa điểm</button>
          <button class="btn btn-outline" id="empty-contribute-btn">+ Đóng góp địa điểm mới</button>
        </div>
      </div>
    `;
    document.getElementById('inline-reset-filters')?.addEventListener('click', resetExploreFilters);
    document.getElementById('empty-contribute-btn')?.addEventListener('click', openContributeModal);
    return;
  }

  const visibleSlice = list.slice(0, state.visibleCount);
  grid.innerHTML = visibleSlice.map(buildPlaceCardHTML).join('');
  attachCardInteractions(grid);

  const remaining = list.length - visibleSlice.length;
  if (paginationBar && loadMoreBtn) {
    if (remaining > 0) {
      paginationBar.classList.remove('hidden');
      loadMoreBtn.textContent =
        state.lang === 'en'
          ? `Load more (${remaining} left)`
          : `Xem thêm ${Math.min(PAGE_SIZE, remaining)} địa điểm (còn ${remaining})`;
    } else {
      paginationBar.classList.add('hidden');
    }
  }
}

function resetExploreFilters() {
  state.search = '';
  state.area = 'all';
  state.category = 'all';
  state.timeSlot = 'all';
  state.minRating = 0;
  state.openNow = false;
  state.trendingOnly = false;
  state.budgetOnly = false;
  state.veganOnly = false;
  state.lateNightOnly = false;
  state.nearMe = false;
  state.visibleCount = PAGE_SIZE;
  state.sort = 'featured';
  document.getElementById('search-input').value = '';
  document.getElementById('search-clear').classList.add('hidden');
  document.getElementById('sort-select').value = 'featured';
  renderExploreFilters();
  renderPlacesGrid();
}

/* ==================== FAVORITES LOGIC ==================== */
function toggleFavorite(placeId) {
  const place = getPlaceById(placeId);
  if (!place) return;
  const idx = state.favorites.indexOf(placeId);
  if (idx >= 0) {
    state.favorites.splice(idx, 1);
    showToast(`Đã bỏ lưu "${place.name}"`);
  } else {
    state.favorites.unshift(placeId);
    showToast(`Đã lưu "${place.name}" vào Yêu thích`);
  }
  saveJSON(STORAGE_KEYS.favorites, state.favorites);
  updateGlobalBadges();
  renderPlacesGrid();
  if (state.activeTab === 'journal') renderPersonalSection();
}

/* ==================== MEDIA LIGHTBOX & PLACE GALLERY HELPERS (V34) ==================== */
let lightboxItems = [];
let lightboxIdx = 0;

function renderLightboxSlide() {
  const stage = document.getElementById('lightbox-stage');
  const caption = document.getElementById('lightbox-caption');
  const prevBtn = document.getElementById('lightbox-prev');
  const nextBtn = document.getElementById('lightbox-next');
  const item = lightboxItems[lightboxIdx];
  if (!stage || !item) return;

  if (item.type === 'video') {
    stage.innerHTML = `<video src="${item.url}" controls autoplay playsinline></video>`;
  } else {
    stage.innerHTML = `<img src="${item.url}" alt="${escapeHTML(item.label || 'Ảnh trải nghiệm')}" />`;
  }
  if (caption) {
    const tagLabel = item.tag === 'menu' ? '📋 Thực đơn · ' : item.type === 'video' ? '🎬 Video · ' : '';
    caption.textContent = `${tagLabel}${item.label || ''} (${lightboxIdx + 1}/${lightboxItems.length})`;
  }
  prevBtn?.classList.toggle('hidden', lightboxItems.length <= 1);
  nextBtn?.classList.toggle('hidden', lightboxItems.length <= 1);
}

function openMediaLightbox(items, startIndex = 0) {
  if (!items?.length) return;
  lightboxItems = items;
  lightboxIdx = Math.max(0, Math.min(startIndex, items.length - 1));
  document.getElementById('media-lightbox')?.classList.remove('hidden');
  renderLightboxSlide();
}

function closeMediaLightbox() {
  const lb = document.getElementById('media-lightbox');
  const stage = document.getElementById('lightbox-stage');
  if (stage) stage.innerHTML = '';
  lb?.classList.add('hidden');
}

function getReviewMediaList(rev) {
  if (Array.isArray(rev.media) && rev.media.length) return rev.media;
  if (rev.photo) return [{ type: 'image', url: rev.photo, tag: 'food' }];
  return [];
}

function collectPlaceMedia(place, reviews) {
  const items = [];
  if (place.image) {
    items.push({
      type: 'image',
      url: place.image,
      tag: 'cover',
      label: `Ảnh đại diện · ${place.name}`,
      sub: 'Ảnh tuyển chọn',
    });
  }
  reviews.forEach((r) => {
    getReviewMediaList(r).forEach((m) => {
      items.push({
        type: m.type === 'video' ? 'video' : 'image',
        url: m.url,
        tag: m.tag || (m.type === 'video' ? 'video' : 'food'),
        label: r.author || 'Khách trải nghiệm',
        sub: r.date || 'Mới nhất',
      });
    });
  });
  return items;
}

function computeRatingBreakdown(stats, reviews) {
  const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  if (reviews.length >= 5) {
    reviews.forEach((r) => {
      const s = Math.max(1, Math.min(5, Math.round(Number(r.rating) || 5)));
      counts[s] += 1;
    });
    const total = reviews.length;
    return [5, 4, 3, 2, 1].map((star) => ({ star, pct: Math.round((counts[star] / total) * 100) }));
  }
  // Smooth realistic distribution anchored to the place's real rating
  const avg = Number(stats.rating) || 4.7;
  const p5 = Math.min(88, Math.max(45, Math.round((avg - 3.6) * 65)));
  const p4 = Math.min(35, Math.max(8, Math.round((100 - p5) * 0.62)));
  const p3 = Math.max(2, Math.round((100 - p5 - p4) * 0.55));
  const p2 = Math.max(1, Math.round((100 - p5 - p4 - p3) * 0.55));
  const p1 = Math.max(0, 100 - p5 - p4 - p3 - p2);
  return [
    { star: 5, pct: p5 },
    { star: 4, pct: p4 },
    { star: 3, pct: p3 },
    { star: 2, pct: p2 },
    { star: 1, pct: p1 },
  ];
}

/* ==================== PLACE DETAIL & REVIEW MODAL ==================== */
function openPlaceModal(placeId) {
  const rawPlace = getPlaceById(placeId);
  if (!rawPlace) return;
  const place = getLocalizedPlace(rawPlace);

  const cat = getCategoryMeta(place.category);
  const stats = getPlaceStats(place);
  const isFav = state.favorites.includes(place.id);
  const reviews = getMergedReviews(place);
  const fallbackImg = DEFAULT_CATEGORY_IMAGES[place.category] || 'images/hero-hoian.jpg';
  const gmapsUrl = getGoogleMapsUrl(place);
  const gmapsPlaceUrl = getGoogleMapsPlaceUrl(place);
  const socialQuery = encodeURIComponent(`${place.name.replace(/\(.*?\)/g, '').trim()} ${place.area === 'hoian' ? 'Hội An' : 'Đà Nẵng'}`);
  const tiktokSearchUrl = `https://www.tiktok.com/search?q=${socialQuery}`;
  const facebookSearchUrl = `https://www.facebook.com/search/top?q=${socialQuery}`;

  const modal = document.getElementById('place-modal');
  const body = document.getElementById('place-modal-body');

  body.innerHTML = `
    <div class="detail-hero">
      <img src="${place.image}" alt="${escapeHTML(place.name)}" onerror="this.onerror=null;this.src='${fallbackImg}';" />
      <div class="detail-hero-gradient"></div>
      <div class="detail-hero-caption">
        <span class="badge-pill">
          <span class="cat-dot" style="background:${cat.color}"></span>
          ${cat.label} · ${escapeHTML(place.areaLabel)}
        </span>
        <h2 id="modal-place-title">${escapeHTML(place.name)}</h2>
        <div>★ ${stats.rating} (${stats.count}) · ${escapeHTML(place.priceRange)}</div>
      </div>
    </div>

    <div class="detail-content">
      <div class="detail-action-row">
        <button class="btn btn-primary btn-sm" id="modal-add-trip-btn">${t('btnAddToTrip')}</button>
        <a class="btn btn-teal btn-sm" href="${gmapsUrl}" target="_blank" rel="noopener noreferrer">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>
          ${t('btnDirectionsGmaps')}
        </a>
        <a class="btn btn-outline btn-sm" href="${gmapsPlaceUrl}" target="_blank" rel="noopener noreferrer">
          ★ ${t('btnReviewsGmaps')}
        </a>
        <a class="btn btn-outline btn-sm" href="${tiktokSearchUrl}" target="_blank" rel="noopener noreferrer" title="Xem video review thực tế trên TikTok">
          🎵 Review TikTok
        </a>
        <a class="btn btn-outline btn-sm" href="${facebookSearchUrl}" target="_blank" rel="noopener noreferrer" title="Xem bài review trên Facebook">
          📘 Facebook
        </a>
        <button class="btn btn-outline btn-sm" id="modal-fav-btn">${isFav ? t('btnSaved') : t('btnSaveFav')}</button>
        <button class="btn ${state.checkins.includes(place.id) ? 'btn-teal' : 'btn-outline'} btn-sm" id="modal-checkin-btn">${state.checkins.includes(place.id) ? '✓ Đã check-in' : '📍 Check-in'}</button>
        <button class="btn btn-outline btn-sm" id="modal-view-map-btn">${t('btnViewOnMap')}</button>
        <button class="btn btn-outline btn-sm" id="modal-suggest-edit-btn">✏️ Cập nhật ảnh / thông tin</button>
        ${
          place.isUserContributed
            ? `<button class="btn btn-danger-ghost btn-sm" id="modal-delete-user-place">${t('btnDeleteUserPlace')}</button>`
            : ''
        }
      </div>

      <p style="margin:0 0 18px; font-size:0.95rem;">${escapeHTML(place.description)}</p>
      ${
        place.contributor
          ? `<p style="margin:-10px 0 16px; font-size:0.82rem; color:var(--teal); font-weight:600;">${t('proposedBy')}: ${escapeHTML(place.contributor)}</p>`
          : ''
      }

      <div class="detail-info-grid">
        <div class="detail-info-item">
          <strong>${t('infoAddress')}</strong>
          ${escapeHTML(place.address)}
        </div>
        <div class="detail-info-item">
          <strong>${t('infoHours')}</strong>
          ${escapeHTML(place.openHours)}
        </div>
        <div class="detail-info-item">
          <strong>${t('infoBestTime')}</strong>
          ${escapeHTML(place.bestTime)}
        </div>
        <div class="detail-info-item">
          <strong>${t('infoCost')}</strong>
          ${escapeHTML(place.priceRange)}
        </div>
      </div>

      ${
        place.mustTry?.length
          ? `
        <div>
          <strong style="font-size:0.9rem;">${t('mustTryTitle')}</strong>
          <div class="must-try-list">
            ${place.mustTry.map((m) => `<span class="must-try-chip">${escapeHTML(m)}</span>`).join('')}
          </div>
        </div>
      `
          : ''
      }

      ${
        place.localTip
          ? `
        <div class="local-tip-box">
          <strong>${t('localTipTitle')}</strong>
          ${escapeHTML(place.localTip)}
        </div>
      `
          : ''
      }

      ${(() => {
        const allMedia = collectPlaceMedia(place, reviews);
        const videoCount = allMedia.filter((m) => m.type === 'video').length;
        const menuCount = allMedia.filter((m) => m.tag === 'menu').length;
        return `
        <div class="place-media-section">
          <div class="place-media-head">
            <h3>Ảnh và video (${allMedia.length})</h3>
            <div class="media-filter-pills" id="place-media-filters">
              <button type="button" class="media-filter-pill active" data-media-filter="all">Tất cả (${allMedia.length})</button>
              <button type="button" class="media-filter-pill" data-media-filter="recent">Mới nhất</button>
              <button type="button" class="media-filter-pill" data-media-filter="video">🎬 Video (${videoCount})</button>
              <button type="button" class="media-filter-pill" data-media-filter="menu">📋 Thực đơn (${menuCount})</button>
            </div>
          </div>
          <div class="media-strip" id="place-media-strip"></div>
          <div class="add-media-cta-wrap">
            <button type="button" class="add-media-cta" id="jump-add-media-btn">
              <span>＋</span> Thêm ảnh và video
            </button>
          </div>
        </div>
        `;
      })()}

      <div class="reviews-section">
        <h3>Tóm tắt bài đánh giá</h3>
        ${(() => {
          const bars = computeRatingBreakdown(stats, reviews);
          const fullStars = Math.round(Number(stats.rating) || 5);
          return `
          <div class="rating-summary-card">
            <div class="rating-bars">
              ${bars
                .map(
                  (b) => `
                <div class="rating-bar-row">
                  <span>${b.star}</span>
                  <div class="rating-bar-track"><div class="rating-bar-fill" style="width:${b.pct}%"></div></div>
                </div>
              `
                )
                .join('')}
            </div>
            <div class="rating-big-score">
              <strong>${String(stats.rating).replace('.', ',')}</strong>
              <div class="rating-big-stars">${'★'.repeat(fullStars)}${'☆'.repeat(5 - fullStars)}</div>
              <div class="rating-big-count">${stats.count.toLocaleString('vi-VN')} đánh giá</div>
            </div>
          </div>
          `;
        })()}

        <div id="modal-reviews-list">
          ${
            reviews.length
              ? reviews
                  .map((r, rIdx) => {
                    const mediaList = getReviewMediaList(r);
                    return `
                  <div class="review-card" data-review-id="${escapeHTML(r.id || '')}">
                    <div class="review-head">
                      <strong>${escapeHTML(r.author)} <span style="font-weight:400; color:var(--ink-soft);">· ${escapeHTML(r.date)}</span></strong>
                      <div class="review-head-right">
                        <span class="review-stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span>
                        ${
                          state.isAdmin && r.id && !String(r.id).startsWith('r') && !String(r.id).startsWith('ex')
                            ? `<button type="button" class="review-delete-btn" data-delete-review="${escapeHTML(r.id)}">🗑️ Xóa</button>`
                            : ''
                        }
                      </div>
                    </div>
                    <p style="margin:0; font-size:0.88rem;">${escapeHTML(r.text)}</p>
                    ${
                      mediaList.length
                        ? `<div class="review-media-grid">
                            ${mediaList
                              .map(
                                (m, mIdx) => `
                              <button type="button" class="review-media-thumb" data-rev-idx="${rIdx}" data-media-idx="${mIdx}" aria-label="Phóng to ảnh/video đánh giá">
                                ${
                                  m.type === 'video'
                                    ? `<video src="${m.url}" muted playsinline preload="metadata"></video><span class="media-video-badge">▶</span>`
                                    : `<img src="${m.url}" alt="Ảnh đánh giá từ ${escapeHTML(r.author)}" loading="lazy" />`
                                }
                              </button>
                            `
                              )
                              .join('')}
                          </div>`
                        : ''
                    }
                  </div>
                `;
                  })
                  .join('')
              : `<p style="font-size:0.86rem; color:var(--ink-muted);">${t('noReviewsYet')}</p>`
          }
        </div>

        <form class="review-form" id="modal-review-form">
          <h4>${t('writeReviewTitle')}</h4>
          <div class="star-picker" id="review-star-picker">
            ${[1, 2, 3, 4, 5]
              .map((n) => `<button type="button" class="star-btn active" data-star="${n}" aria-label="${n} stars">★</button>`)
              .join('')}
          </div>
          <div class="form-row-2">
            <div class="form-group">
              <label for="rev-author">${t('revAuthorLabel')}</label>
              <input type="text" id="rev-author" required placeholder="Vd: Minh Anh" />
            </div>
            <div class="form-group">
              <label for="rev-media-tag">Phân loại ảnh / video</label>
              <select id="rev-media-tag" class="select-input full-width">
                <option value="food">🍜 Món ăn / Không gian</option>
                <option value="menu">📋 Thực đơn (Menu)</option>
              </select>
            </div>
          </div>
          <div class="form-group">
            <label for="rev-text">${t('revTextLabel')}</label>
            <input type="text" id="rev-text" required placeholder="Chia sẻ hương vị, không gian, giá cả hoặc mẹo nhỏ cho mọi người..." />
          </div>
          <div class="form-group">
            <label for="rev-media">Đính kèm nhiều ảnh &amp; video ngắn (tối đa 4 ảnh + 1 video ≤ 15MB)</label>
            <input type="file" id="rev-media" accept="image/*,video/mp4,video/quicktime,video/webm" multiple class="file-input" />
            <div id="rev-media-status" class="form-hint hidden" style="margin-top:6px;"></div>
            <div class="rev-media-preview-strip hidden" id="rev-media-preview-strip"></div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm" id="rev-submit-btn">${t('revSubmitBtn')}</button>
        </form>
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  document.getElementById('modal-add-trip-btn').addEventListener('click', () => {
    closePlaceModal();
    openAddTripModal(place.id);
  });

  document.getElementById('modal-fav-btn').addEventListener('click', () => {
    toggleFavorite(place.id);
    openPlaceModal(place.id);
  });

  document.getElementById('modal-checkin-btn')?.addEventListener('click', () => {
    toggleCheckin(place.id);
    openPlaceModal(place.id);
  });

  document.getElementById('modal-view-map-btn').addEventListener('click', () => {
    closePlaceModal();
    state.mapRouteDay = null;
    state.mapArea = 'all';
    state.mapCategory = 'all';
    state.selectedMapPlaceId = place.id;
    switchTab('map');
    setTimeout(() => focusPlaceOnMap(place.id), 180);
  });

  document.getElementById('modal-suggest-edit-btn')?.addEventListener('click', () => {
    closePlaceModal();
    openSuggestEditModal(place.id);
  });

  document.getElementById('modal-delete-user-place')?.addEventListener('click', async () => {
    try {
      await persistDeletePlace(place.id);
    } catch {
      // Still clean up local state
    }
    state.userPlaces = state.userPlaces.filter((p) => p.id !== place.id);
    state.favorites = state.favorites.filter((fid) => fid !== place.id);
    state.trip.forEach((d) => {
      d.items = d.items.filter((it) => it.placeId !== place.id);
    });
    saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
    saveJSON(STORAGE_KEYS.favorites, state.favorites);
    saveJSON(STORAGE_KEYS.trip, state.trip);
    closePlaceModal();
    refreshAllViews();
    showToast(`Đã xóa địa điểm "${place.name}"`);
  });

  // Render Google Maps-style Media Gallery Strip
  const allPlaceMedia = collectPlaceMedia(place, reviews);
  let activeMediaFilter = 'all';
  const mediaStripEl = document.getElementById('place-media-strip');

  const renderPlaceMediaStrip = () => {
    if (!mediaStripEl) return;
    let list = allPlaceMedia;
    if (activeMediaFilter === 'video') list = allPlaceMedia.filter((m) => m.type === 'video');
    else if (activeMediaFilter === 'menu') list = allPlaceMedia.filter((m) => m.tag === 'menu');
    else if (activeMediaFilter === 'recent') list = allPlaceMedia.slice(1).length ? allPlaceMedia.slice(1) : allPlaceMedia;

    if (!list.length) {
      mediaStripEl.innerHTML = `<div class="form-hint" style="padding:14px 4px;">Chưa có ${activeMediaFilter === 'video' ? 'video' : 'ảnh thực đơn'} nào — bấm <strong>+ Thêm ảnh và video</strong> bên dưới để trở thành người đóng góp đầu tiên nhé!</div>`;
      return;
    }

    mediaStripEl.innerHTML = list
      .map(
        (m, idx) => `
      <button type="button" class="media-tile" data-strip-idx="${idx}">
        ${
          m.type === 'video'
            ? `<video src="${m.url}" muted playsinline preload="metadata"></video><span class="media-video-badge">▶</span>`
            : `<img src="${m.url}" alt="${escapeHTML(m.label)}" loading="lazy" onerror="this.onerror=null;this.src='${fallbackImg}';" />`
        }
        <div class="media-tile-overlay">
          <span class="media-tile-title">${m.tag === 'menu' ? '📋 Thực đơn' : m.type === 'video' ? '🎬 Video' : escapeHTML(m.label)}</span>
          <span class="media-tile-sub">${escapeHTML(m.sub || '')}</span>
        </div>
      </button>
    `
      )
      .join('');

    mediaStripEl.querySelectorAll('.media-tile').forEach((tile) => {
      tile.addEventListener('click', () => {
        openMediaLightbox(list, Number(tile.dataset.stripIdx) || 0);
      });
    });
  };
  renderPlaceMediaStrip();

  document.getElementById('place-media-filters')?.querySelectorAll('.media-filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      activeMediaFilter = pill.dataset.mediaFilter || 'all';
      document.getElementById('place-media-filters')?.querySelectorAll('.media-filter-pill').forEach((p) => {
        p.classList.toggle('active', p === pill);
      });
      renderPlaceMediaStrip();
    });
  });

  document.getElementById('jump-add-media-btn')?.addEventListener('click', () => {
    const form = document.getElementById('modal-review-form');
    form?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => document.getElementById('rev-media')?.click(), 320);
  });

  let selectedStars = 5;
  const starBtns = body.querySelectorAll('.star-btn');
  starBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedStars = Number(btn.dataset.star);
      starBtns.forEach((b) => b.classList.toggle('active', Number(b.dataset.star) <= selectedStars));
    });
  });

  let pendingReviewMedia = [];
  const revMediaInput = document.getElementById('rev-media');
  const revMediaStatus = document.getElementById('rev-media-status');
  const revPreviewStrip = document.getElementById('rev-media-preview-strip');

  const renderPendingMediaPreviews = () => {
    if (!revPreviewStrip) return;
    if (!pendingReviewMedia.length) {
      revPreviewStrip.classList.add('hidden');
      revPreviewStrip.innerHTML = '';
      return;
    }
    revPreviewStrip.classList.remove('hidden');
    revPreviewStrip.innerHTML = pendingReviewMedia
      .map(
        (m, idx) => `
      <div class="rev-preview-chip">
        ${
          m.type === 'video'
            ? `<video src="${m.previewUrl}" muted playsinline></video><span class="media-video-badge" style="width:22px;height:22px;font-size:0.65rem;">▶</span>`
            : `<img src="${m.url}" alt="Xem trước ảnh" />`
        }
        <button type="button" class="rev-preview-remove" data-remove-media="${idx}" aria-label="Xóa">&times;</button>
      </div>
    `
      )
      .join('');
    revPreviewStrip.querySelectorAll('[data-remove-media]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pendingReviewMedia.splice(Number(btn.dataset.removeMedia), 1);
        renderPendingMediaPreviews();
      });
    });
  };

  revMediaInput?.addEventListener('change', async () => {
    const files = Array.from(revMediaInput.files || []);
    if (!files.length) return;
    const tagVal = document.getElementById('rev-media-tag')?.value || 'food';
    if (revMediaStatus) {
      revMediaStatus.classList.remove('hidden');
      revMediaStatus.textContent = 'Đang xử lý ảnh / video...';
    }

    for (const file of files) {
      const isVid = file.type.startsWith('video/');
      if (isVid) {
        if (pendingReviewMedia.filter((m) => m.type === 'video').length >= 1) {
          showToast('Mỗi lượt đánh giá hỗ trợ tối đa 1 video ngắn.');
          continue;
        }
        if (file.size > 15 * 1024 * 1024) {
          showToast('Video vượt quá 15MB — hãy chọn video ngắn gọn hơn nhé!');
          continue;
        }
        pendingReviewMedia.push({
          type: 'video',
          file,
          previewUrl: URL.createObjectURL(file),
          tag: 'video',
        });
      } else if (file.type.startsWith('image/')) {
        if (pendingReviewMedia.filter((m) => m.type === 'image').length >= 4) {
          showToast('Mỗi lượt đánh giá hỗ trợ tối đa 4 ảnh.');
          continue;
        }
        const res = await compressImageFile(file, { maxWidth: 960, maxHeight: 960, quality: 0.74 });
        if (res?.dataUrl) {
          pendingReviewMedia.push({ type: 'image', url: res.dataUrl, tag: tagVal });
        }
      }
    }
    if (revMediaStatus) {
      const imgC = pendingReviewMedia.filter((m) => m.type === 'image').length;
      const vidC = pendingReviewMedia.filter((m) => m.type === 'video').length;
      revMediaStatus.textContent = `Đã chọn ${imgC} ảnh${vidC ? ` + ${vidC} video` : ''} — sẵn sàng đăng!`;
    }
    revMediaInput.value = '';
    renderPendingMediaPreviews();
  });

  document.getElementById('modal-reviews-list')?.addEventListener('click', async (ev) => {
    const thumbBtn = ev.target.closest('.review-media-thumb');
    if (thumbBtn) {
      const revObj = reviews[Number(thumbBtn.dataset.revIdx)];
      if (revObj) {
        const list = getReviewMediaList(revObj).map((m) => ({
          ...m,
          label: `${revObj.author} · ${revObj.date}`,
        }));
        openMediaLightbox(list, Number(thumbBtn.dataset.mediaIdx) || 0);
      }
      return;
    }

    const delBtn = ev.target.closest('[data-delete-review]');
    if (!delBtn || !state.isAdmin) return;
    const revId = delBtn.dataset.deleteReview;
    delBtn.disabled = true;
    try {
      await persistDeleteReview(revId);
    } catch {
      // Still remove locally if delete RLS policy not enabled yet
    }
    if (state.userReviews[place.id]) {
      state.userReviews[place.id] = state.userReviews[place.id].filter((r) => r.id !== revId);
      saveJSON(STORAGE_KEYS.reviews, state.userReviews);
    }
    renderPlacesGrid();
    openPlaceModal(place.id);
    showToast('Đã xóa đánh giá (Quản trị viên).');
  });

  document.getElementById('modal-review-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!checkRateLimit('review', 30000)) return;
    const author = document.getElementById('rev-author').value.trim();
    const text = document.getElementById('rev-text').value.trim();
    if (!author || !text) return;

    const submitBtn = document.getElementById('rev-submit-btn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = pendingReviewMedia.length ? 'Đang tải ảnh/video lên...' : 'Đang gửi...';
    }

    const tagVal = document.getElementById('rev-media-tag')?.value || 'food';
    const mediaPayload = pendingReviewMedia.map((m) => ({
      ...m,
      tag: m.type === 'video' ? 'video' : tagVal,
    }));

    const today = new Date();
    const dateStr = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
    const draftRev = {
      id: 'ur-' + Date.now(),
      author,
      date: dateStr,
      rating: selectedStars,
      text,
      photo: mediaPayload.find((m) => m.type === 'image')?.url || null,
      media: mediaPayload,
      helpful: 0,
    };

    let savedRev = draftRev;
    try {
      savedRev = await persistNewReview(place.id, draftRev);
    } catch {
      // Fallback to local (drop unuploaded File blobs before localStorage)
      savedRev = {
        ...draftRev,
        media: mediaPayload.filter((m) => m.type === 'image' && m.url),
      };
    }

    if (!state.userReviews[place.id]) state.userReviews[place.id] = [];
    state.userReviews[place.id].unshift(savedRev);
    saveJSON(STORAGE_KEYS.reviews, state.userReviews);
    updateGlobalBadges();
    renderPlacesGrid();
    showToast(
      state.backendMode !== 'local'
        ? 'Đã đăng đánh giá & ảnh/video lên kho cộng đồng!'
        : 'Cảm ơn bạn đã gửi đánh giá!'
    );
    openPlaceModal(place.id);
  });
}

function closePlaceModal() {
  document.getElementById('place-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

/* ==================== CONTRIBUTE NEW PLACE MODAL + MINI-MAP PICKER ==================== */
function setPickerCoords(lat, lng, panMap = true) {
  const latFixed = Number(lat).toFixed(5);
  const lngFixed = Number(lng).toFixed(5);
  document.getElementById('cp-lat').value = latFixed;
  document.getElementById('cp-lng').value = lngFixed;
  const display = document.getElementById('cp-coords-display');
  if (display) display.textContent = `${latFixed}, ${lngFixed}`;

  if (pickerMarker) {
    pickerMarker.setLatLng([Number(latFixed), Number(lngFixed)]);
  }
  if (pickerMap && panMap) {
    pickerMap.setView([Number(latFixed), Number(lngFixed)], Math.max(pickerMap.getZoom(), 13));
  }
}

function initContributePickerMap() {
  const container = document.getElementById('contribute-mini-map');
  if (!container || typeof window.L === 'undefined') return;

  const lat = Number(document.getElementById('cp-lat').value) || 16.0645;
  const lng = Number(document.getElementById('cp-lng').value) || 108.2210;

  if (!pickerMap) {
    pickerMap = window.L.map('contribute-mini-map', {
      center: [lat, lng],
      zoom: 13,
    });

    window.L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 19,
      }
    ).addTo(pickerMap);

    const pinIcon = window.L.divIcon({
      className: 'custom-pin-wrapper',
      html: `<div class="custom-pin" style="background:#B84228"><span>+</span></div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 34],
    });

    pickerMarker = window.L.marker([lat, lng], { draggable: true, icon: pinIcon }).addTo(pickerMap);

    pickerMarker.on('dragend', () => {
      const pos = pickerMarker.getLatLng();
      setPickerCoords(pos.lat, pos.lng, false);
    });

    pickerMap.on('click', (ev) => {
      setPickerCoords(ev.latlng.lat, ev.latlng.lng, false);
    });
  } else {
    setPickerCoords(lat, lng, true);
  }

  setTimeout(() => pickerMap?.invalidateSize(), 160);
}

function openContributeModal() {
  document.getElementById('contribute-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  initContributePickerMap();
}

function closeContributeModal() {
  document.getElementById('contribute-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

/* ==================== INTERACTIVE MAP (LEAFLET) ==================== */
function initMapIfNeeded() {
  if (leafletMap) return;
  const mapEl = document.getElementById('leaflet-map');

  if (typeof window.L === 'undefined') {
    mapEl.innerHTML = `
      <div class="empty-state" style="margin:30px;">
        <h3>Bản đồ cần kết nối Internet để tải lớp bản đồ</h3>
        <p>Bạn vẫn có thể xem toàn bộ tọa độ và danh sách điểm dừng ở cột bên trái.</p>
      </div>
    `;
    return;
  }

  leafletMap = window.L.map('leaflet-map', {
    center: [15.98, 108.25],
    zoom: 11,
    scrollWheelZoom: true,
  });

  mapBaseLayers = {
    voyager: window.L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 19,
      }
    ),
    satellite: window.L.layerGroup([
      window.L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri',
          maxZoom: 19,
        }
      ),
      window.L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          opacity: 0.92,
        }
      ),
    ]),
    osm: window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }),
  };

  mapBaseLayers[activeMapStyle].addTo(leafletMap);

  const switcher = document.getElementById('map-style-switcher');
  if (switcher && !switcher.dataset.bound) {
    switcher.dataset.bound = '1';
    switcher.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-map-style]');
      if (!btn || !mapBaseLayers) return;
      const nextStyle = btn.dataset.mapStyle;
      if (!mapBaseLayers[nextStyle] || nextStyle === activeMapStyle) return;
      leafletMap.removeLayer(mapBaseLayers[activeMapStyle]);
      activeMapStyle = nextStyle;
      mapBaseLayers[activeMapStyle].addTo(leafletMap);
      switcher.querySelectorAll('.map-style-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.mapStyle === activeMapStyle);
      });
    });
  }

  markerLayer = window.L.layerGroup().addTo(leafletMap);
  routeLayer = window.L.layerGroup().addTo(leafletMap);
  osmLayer = window.L.layerGroup().addTo(leafletMap);

  const catSelect = document.getElementById('map-category-select');
  catSelect.innerHTML = CATEGORIES.map((c) => `<option value="${c.id}">${c.label}</option>`).join('');

  const legend = document.getElementById('map-legend');
  legend.innerHTML = CATEGORIES.filter((c) => c.id !== 'all')
    .map(
      (c) => `<span class="legend-item"><span class="cat-dot" style="background:${c.color}"></span>${c.label}</span>`
    )
    .join('');
}

function renderMapRouteSelector() {
  const wrap = document.getElementById('map-route-selector');
  const buttons = [
    `<button class="map-route-pill ${state.mapRouteDay === null ? 'active' : ''}" data-map-route="all">${t('mapAllPlaces')}</button>`,
    ...state.trip.map(
      (d, idx) =>
        `<button class="map-route-pill ${state.mapRouteDay === idx ? 'active' : ''}" data-map-route="${idx}">${t('mapRouteDay', d.day, d.items.length)}</button>`
    ),
  ];
  wrap.innerHTML = buttons.join('');

  wrap.querySelectorAll('[data-map-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.mapRoute;
      state.mapRouteDay = val === 'all' ? null : Number(val);
      renderMapRouteSelector();
      renderMapContent();
    });
  });
}

function getMapVisiblePlaces() {
  if (state.mapRouteDay !== null) {
    const dayObj = state.trip[state.mapRouteDay];
    if (!dayObj) return [];
    return dayObj.items
      .map((item, idx) => {
        const place = getPlaceById(item.placeId);
        return place ? { place, order: idx + 1, time: item.time, note: item.note } : null;
      })
      .filter(Boolean);
  }

  return getAllPlaces()
    .filter((p) => {
      if (state.mapArea !== 'all' && p.area !== state.mapArea) return false;
      if (state.mapCategory !== 'all' && p.category !== state.mapCategory) return false;
      return true;
    })
    .map((place) => ({ place, order: null }));
}

function renderMapContent() {
  const rawEntries = getMapVisiblePlaces();
  // Cap simultaneous markers when viewing unfiltered full catalog to keep mobile 60fps smooth
  const entries = state.mapRouteDay !== null ? rawEntries : rawEntries.slice(0, 120);
  const sidebarList = document.getElementById('map-places-list');

  if (entries.length === 0) {
    sidebarList.innerHTML = `<p style="padding:18px; color:var(--ink-muted); font-size:0.86rem;">Không có địa điểm nào trong bộ lọc này.</p>`;
  } else {
    sidebarList.innerHTML = entries
      .map(({ place, order, time }) => {
        const cat = getCategoryMeta(place.category);
        const stats = getPlaceStats(place);
        const fallbackImg = DEFAULT_CATEGORY_IMAGES[place.category] || 'images/hero-hoian.jpg';
        return `
          <button class="map-list-item ${state.selectedMapPlaceId === place.id ? 'selected' : ''}" data-map-focus="${place.id}">
            <img class="map-list-thumb" src="${place.image}" alt="${escapeHTML(place.name)}" onerror="this.onerror=null;this.src='${fallbackImg}';" />
            <div class="map-list-info">
              <h4>${order ? `${order}. ` : ''}${escapeHTML(place.name)}</h4>
              <div class="map-list-meta">
                ${time ? `<strong>${escapeHTML(time)}</strong> · ` : ''}★ ${stats.rating} · ${escapeHTML(place.areaLabel)}
              </div>
              <div class="map-list-meta" style="color:${cat.color}; font-weight:600; margin-top:3px;">${cat.label}</div>
            </div>
          </button>
        `;
      })
      .join('');

    sidebarList.querySelectorAll('[data-map-focus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        focusPlaceOnMap(btn.dataset.mapFocus);
      });
    });
  }

  if (!leafletMap || !markerLayer || !routeLayer) return;

  markerLayer.clearLayers();
  routeLayer.clearLayers();
  markerMap.clear();

  const latLngs = [];

  entries.forEach(({ place, order, time }) => {
    const cat = getCategoryMeta(place.category);
    const stats = getPlaceStats(place);
    const pinColor = order ? '#146E64' : cat.color;
    const pinLabel = order ? String(order) : '★';
    const gmapsUrl = getGoogleMapsUrl(place);
    const fallbackImg = DEFAULT_CATEGORY_IMAGES[place.category] || 'images/hero-hoian.jpg';

    const icon = window.L.divIcon({
      className: 'custom-pin-wrapper',
      html: `<div class="custom-pin" style="background:${pinColor}"><span>${pinLabel}</span></div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 34],
      popupAnchor: [0, -32],
    });

    const marker = window.L.marker(place.coords, { icon });
    const popupHTML = `
      <div class="map-popup">
        <img src="${place.image}" alt="${escapeHTML(place.name)}" onerror="this.onerror=null;this.src='${fallbackImg}';" />
        <h4>${order ? `Điểm ${order}: ` : ''}${escapeHTML(place.name)}</h4>
        <p>${time ? `Giờ dự kiến: <strong>${escapeHTML(time)}</strong><br/>` : ''}★ ${stats.rating} · ${escapeHTML(place.priceRange)}</p>
        <div class="map-popup-actions">
          <button class="btn btn-primary btn-sm" data-popup-detail="${place.id}">Chi tiết</button>
          <a class="btn btn-teal btn-sm" href="${gmapsUrl}" target="_blank" rel="noopener noreferrer">Chỉ đường</a>
          <button class="btn btn-outline btn-sm" data-popup-trip="${place.id}">+ Lịch</button>
        </div>
      </div>
    `;

    marker.bindPopup(popupHTML, { maxWidth: 270 });
    marker.on('popupopen', (ev) => {
      const node = ev.popup.getElement();
      if (!node) return;
      node.querySelector('[data-popup-detail]')?.addEventListener('click', () => openPlaceModal(place.id));
      node.querySelector('[data-popup-trip]')?.addEventListener('click', () => openAddTripModal(place.id));
    });

    marker.addTo(markerLayer);
    markerMap.set(place.id, marker);
    latLngs.push(place.coords);
  });

  if (state.mapRouteDay !== null && latLngs.length >= 2) {
    window.L.polyline(latLngs, {
      color: '#146E64',
      weight: 4,
      opacity: 0.85,
      dashArray: '8 8',
    }).addTo(routeLayer);
  }

  if (latLngs.length > 0) {
    const bounds = window.L.latLngBounds(latLngs);
    leafletMap.fitBounds(bounds, { padding: [46, 46], maxZoom: 14 });
  }
}

function focusPlaceOnMap(placeId) {
  state.selectedMapPlaceId = placeId;
  document.querySelectorAll('.map-list-item').forEach((item) => {
    item.classList.toggle('selected', item.dataset.mapFocus === placeId);
  });

  const place = getPlaceById(placeId);
  const marker = markerMap.get(placeId);
  if (leafletMap && place && marker) {
    leafletMap.flyTo(place.coords, 14, { duration: 0.7 });
    marker.openPopup();
  }
}

/* ==================== OPENSTREETMAP OVERPASS NEARBY SCANNER (FREE) ==================== */
async function scanNearbyOSM() {
  if (!leafletMap || !osmLayer) return;
  const btn = document.getElementById('map-scan-osm-btn');
  const center = leafletMap.getCenter();
  const lat = center.lat;
  const lng = center.lng;

  btn.disabled = true;
  const prevLabel = btn.textContent;
  btn.textContent = state.lang === 'en' ? 'Scanning OSM...' : 'Đang quét quanh đây...';

  const query = `[out:json][timeout:15];(node["amenity"~"restaurant|cafe|fast_food"]["name"](around:1600,${lat},${lng});node["tourism"~"attraction|viewpoint|museum"]["name"](around:1600,${lat},${lng}););out body 35;`;

  try {
    const endpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://z.overpass-api.de/api/interpreter',
    ];
    let data = null;
    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: 'data=' + encodeURIComponent(query),
        });
        if (res.ok) {
          data = await res.json();
          break;
        }
      } catch {}
    }
    if (!data) throw new Error('All Overpass mirrors busy');
    const nodes = (data.elements || []).filter((el) => el.tags?.name && el.lat && el.lon);

    osmLayer.clearLayers();
    if (nodes.length === 0) {
      showToast(
        state.lang === 'en'
          ? 'No extra OSM spots found in this 1.6 km radius — pan closer to Da Nang or Hoi An center.'
          : 'Không tìm thấy thêm quán OSM trong bán kính 1,6 km — hãy kéo bản đồ gần trung tâm Đà Nẵng hoặc Hội An rồi thử lại.'
      );
      return;
    }

    const existingNames = new Set(getAllPlaces().map((p) => normalizeText(p.name)));
    let addedPins = 0;

    nodes.forEach((el) => {
      const name = el.tags.name.trim();
      if (existingNames.has(normalizeText(name))) return;
      addedPins++;
      const amenity = el.tags.amenity || el.tags.tourism || 'restaurant';
      const cat =
        amenity === 'cafe'
          ? 'cafe'
          : amenity === 'attraction' || amenity === 'viewpoint' || amenity === 'museum'
          ? 'tham-quan'
          : 'dac-san';
      const address =
        [el.tags['addr:housenumber'], el.tags['addr:street'], el.tags['addr:district']].filter(Boolean).join(' ') ||
        (el.lat < 15.94 ? 'TP. Hội An' : 'TP. Đà Nẵng');
      const gmaps = `https://www.google.com/maps/dir/?api=1&destination=${el.lat},${el.lon}`;

      const icon = window.L.divIcon({
        className: 'custom-pin-wrapper',
        html: `<div class="custom-pin" style="background:#6D28D9"><span>+</span></div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 30],
        popupAnchor: [0, -28],
      });

      const marker = window.L.marker([el.lat, el.lon], { icon });
      marker.bindPopup(
        `
        <div class="map-popup">
          <h4>${escapeHTML(name)}</h4>
          <p><strong>OpenStreetMap</strong> · ${escapeHTML(amenity)}<br/>${escapeHTML(address)}</p>
          <div class="map-popup-actions">
            <button class="btn btn-primary btn-sm" data-save-osm="${el.id}">+ Lưu vào Phố &amp; Vị</button>
            <a class="btn btn-teal btn-sm" href="${gmaps}" target="_blank" rel="noopener noreferrer">Chỉ đường</a>
          </div>
        </div>
        `,
        { maxWidth: 260 }
      );

      marker.on('popupopen', (ev) => {
        const node = ev.popup.getElement();
        node?.querySelector(`[data-save-osm="${el.id}"]`)?.addEventListener('click', async () => {
          const area = el.lat < 15.94 ? 'hoian' : 'danang';
          const draft = {
            id: `osm-${el.id}`,
            isUserContributed: true,
            isCommunityShared: state.backendMode !== 'local',
            name,
            subtitle: `Địa điểm thực tế khám phá từ bản đồ OpenStreetMap (${amenity})`,
            area,
            areaLabel: area === 'hoian' ? 'TP. Hội An' : 'TP. Đà Nẵng',
            category: cat,
            timeSlots: ['sang', 'trua', 'chieu', 'toi'],
            priceLevel: 1,
            priceRange: '40.000đ – 100.000đ',
            avgCost: 65000,
            rating: 4.6,
            reviewCount: 1,
            openHours: el.tags.opening_hours || '07:00 – 21:00',
            bestTime: 'Cả ngày',
            address,
            coords: [el.lat, el.lon],
            image: DEFAULT_CATEGORY_IMAGES[cat] || 'images/mi-quang.jpg',
            tags: ['OpenStreetMap', area === 'hoian' ? 'Hội An' : 'Đà Nẵng'],
            mustTry: [name],
            localTip: 'Được lưu từ tính năng Quét quán quanh đây trên bản đồ Phố & Vị.',
            description: `${name} (${address}) — tìm thấy trực tiếp trên bản đồ OpenStreetMap.`,
            contributor: 'OpenStreetMap Radar',
            reviews: [],
          };
          let saved = draft;
          try {
            saved = await persistNewPlace(draft);
          } catch {}
          state.userPlaces.unshift(saved);
          saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
          refreshAllViews();
          showToast(`Đã lưu "${name}" vào cẩm nang Phố & Vị!`);
        });
      });

      marker.addTo(osmLayer);
    });

    showToast(
      state.lang === 'en'
        ? `Found ${addedPins} real nearby spots from OpenStreetMap (purple pins)! Tap any pin to save.`
        : `Quét được ${addedPins} quán & điểm thực tế quanh đây (ghim tím)! Chạm vào ghim để lưu vào Phố & Vị.`
    );
  } catch {
    showToast('Máy chủ OpenStreetMap Overpass đang bận — vui lòng thử lại sau vài giây.');
  } finally {
    btn.disabled = false;
    btn.textContent = prevLabel;
  }
}

/* ==================== GOOGLE MAPS PLACES API (NEW) IMPORTER ==================== */
function openGmapsImportModal() {
  const savedKey = localStorage.getItem(STORAGE_KEYS.gmapsKey) || '';
  document.getElementById('gmaps-api-key').value = savedKey;
  document.getElementById('gmaps-import-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeGmapsImportModal() {
  document.getElementById('gmaps-import-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

async function runGooglePlacesSearch(apiKey, query, minRating, minReviews) {
  const fetchBtn = document.getElementById('gmaps-fetch-btn');
  fetchBtn.disabled = true;
  fetchBtn.textContent = 'Đang tìm trên Google Maps...';

  try {
    localStorage.setItem(STORAGE_KEYS.gmapsKey, apiKey);
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.types,places.regularOpeningHours',
      },
      body: JSON.stringify({
        textQuery: query,
        languageCode: state.lang === 'en' ? 'en' : 'vi',
        maxResultCount: 20,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${errText.slice(0, 120)}`);
    }

    const data = await res.json();
    const existingNames = new Set(getAllPlaces().map((p) => normalizeText(p.name)));
    const filtered = (data.places || [])
      .filter((p) => (p.rating || 0) >= minRating && (p.userRatingCount || 0) >= minReviews)
      .filter((p) => !existingNames.has(normalizeText(p.displayName?.text || '')))
      .sort((a, b) => (b.rating || 0) - (a.rating || 0));

    lastGmapsResults = filtered;
    const wrap = document.getElementById('gmaps-results-wrap');
    const summary = document.getElementById('gmaps-results-summary');
    const listEl = document.getElementById('gmaps-results-list');

    wrap.classList.remove('hidden');
    summary.textContent = `Tìm thấy ${filtered.length} quán mới đạt ≥ ${minRating}★ & ≥ ${minReviews} đánh giá`;

    if (filtered.length === 0) {
      listEl.innerHTML = `<p style="font-size:0.86rem; color:var(--ink-muted);">Không có kết quả mới nào đạt ngưỡng lọc này (hoặc các quán đều đã có sẵn trong app). Thử hạ ngưỡng đánh giá hoặc đổi từ khóa nhé.</p>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (p, idx) => `
        <label class="gmaps-result-row">
          <input type="checkbox" name="gmaps-pick" value="${idx}" checked />
          <div>
            <h4>${escapeHTML(p.displayName?.text || 'Địa điểm')} <span class="rating-chip">★ ${p.rating} (${(p.userRatingCount || 0).toLocaleString('vi-VN')})</span></h4>
            <div class="gmaps-result-meta">${escapeHTML(p.formattedAddress || '')}</div>
          </div>
        </label>
      `
      )
      .join('');
  } catch (err) {
    showToast(`Lỗi Google Places API (${err.message}). Kiểm tra lại API Key & đã bật Places API (New) chưa nhé.`);
  } finally {
    fetchBtn.disabled = false;
    fetchBtn.textContent = 'Tìm quán đánh giá cao trên Google Maps';
  }
}

async function saveSelectedGmapsPlaces() {
  const checked = [...document.querySelectorAll('input[name="gmaps-pick"]:checked')].map((el) => Number(el.value));
  if (checked.length === 0) {
    showToast('Hãy tích chọn ít nhất 1 quán để lưu.');
    return;
  }

  const saveBtn = document.getElementById('gmaps-save-selected-btn');
  saveBtn.disabled = true;
  let savedCount = 0;

  for (const idx of checked) {
    const p = lastGmapsResults[idx];
    if (!p) continue;
    const name = p.displayName?.text?.trim() || 'Địa điểm';
    const address = p.formattedAddress || 'Đà Nẵng – Hội An';
    const lat = Number(p.location?.latitude) || 16.0645;
    const lng = Number(p.location?.longitude) || 108.221;
    const types = p.types || [];
    const area = normalizeText(address).includes('hoi an') || lat < 15.94 ? 'hoian' : 'danang';
    const category = types.includes('cafe')
      ? 'cafe'
      : types.includes('seafood_restaurant')
      ? 'hai-san'
      : types.includes('tourist_attraction') || types.includes('museum')
      ? 'tham-quan'
      : 'dac-san';
    const rating = Number(p.rating) || 4.6;
    const reviewCount = Number(p.userRatingCount) || 100;
    const hours = p.regularOpeningHours?.weekdayDescriptions?.[0] || '07:00 – 21:00';

    const draft = {
      id: `gmap-${String(p.id || Date.now()).slice(0, 18)}`,
      isUserContributed: true,
      isCommunityShared: state.backendMode !== 'local',
      name,
      subtitle: `Đạt ${rating}★ (${reviewCount.toLocaleString('vi-VN')} đánh giá trên Google Maps)`,
      area,
      areaLabel: area === 'hoian' ? 'TP. Hội An' : 'TP. Đà Nẵng',
      category,
      timeSlots: ['sang', 'trua', 'chieu', 'toi'],
      priceLevel: 2,
      priceRange: '50.000đ – 150.000đ',
      avgCost: 80000,
      rating,
      reviewCount,
      openHours: hours,
      bestTime: 'Cả ngày',
      address,
      coords: [lat, lng],
      image: DEFAULT_CATEGORY_IMAGES[category] || 'images/mi-quang.jpg',
      tags: ['Google Maps Top', `${rating}★ (${reviewCount})`],
      mustTry: [name],
      localTip: `Địa điểm nổi bật nhập từ Google Maps (${rating}★ · ${reviewCount.toLocaleString('vi-VN')} lượt đánh giá).`,
      description: `${name} tại ${address} — đạt ${rating}★ từ ${reviewCount.toLocaleString('vi-VN')} lượt đánh giá trên Google Maps.`,
      contributor: 'Google Maps Import',
      reviews: [],
    };

    let saved = draft;
    try {
      saved = await persistNewPlace(draft);
    } catch {}
    state.userPlaces.unshift(saved);
    savedCount++;
  }

  saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
  saveBtn.disabled = false;
  closeGmapsImportModal();
  refreshAllViews();
  showToast(`Đã lưu thành công ${savedCount} quán đánh giá cao từ Google Maps vào Phố & Vị!`);
}

/* ==================== TRIP PLANNER & EXPORT ==================== */
function saveTrip() {
  saveJSON(STORAGE_KEYS.trip, state.trip);
  updateGlobalBadges();
}

function renderPlannerTemplates() {
  const wrap = document.getElementById('planner-templates');
  wrap.innerHTML = Object.values(TRIP_TEMPLATES)
    .map((tpl) => {
      const label = state.lang === 'en' ? TEMPLATE_EN[tpl.id]?.label || tpl.label : tpl.label;
      const desc = state.lang === 'en' ? TEMPLATE_EN[tpl.id]?.description || tpl.description : tpl.description;
      return `
      <button class="template-card-btn" data-apply-template="${tpl.id}">
        <strong>${escapeHTML(label)}</strong>
        <span>${escapeHTML(desc)}</span>
      </button>
    `;
    })
    .join('');

  wrap.querySelectorAll('[data-apply-template]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tpl = TRIP_TEMPLATES[btn.dataset.applyTemplate];
      if (!tpl) return;
      state.trip = structuredClone(tpl.days);
      state.activeDayIndex = 0;
      saveTrip();
      renderPlanner();
      const label = state.lang === 'en' ? TEMPLATE_EN[tpl.id]?.label || tpl.label : tpl.label;
      showToast(state.lang === 'en' ? `Applied template "${label}"` : `Đã áp dụng mẫu "${label}"`);
    });
  });
}

/* ==================== SMART TRIP GENERATOR ==================== */
function generateSmartItinerary({ daysCount, dailyBudget, areaFocus, pace, vibes }) {
  const all = getAllPlaces();
  const stopsPerDay = pace === 'relax' ? 4 : 6;

  // Map selected vibe chips to categories
  const preferredCats = new Set();
  if (vibes.includes('dac-san')) preferredCats.add('dac-san');
  if (vibes.includes('seafood-cafe')) {
    preferredCats.add('hai-san');
    preferredCats.add('cafe');
  }
  if (vibes.includes('tham-quan')) preferredCats.add('tham-quan');
  if (vibes.includes('bien-thien-nhien')) preferredCats.add('bien-thien-nhien');

  const slotSchedule =
    pace === 'relax'
      ? [
          { slot: 'sang', time: '08:00', targetCats: ['cafe', 'dac-san'] },
          { slot: 'trua', time: '12:00', targetCats: ['dac-san', 'hai-san'] },
          { slot: 'chieu', time: '16:00', targetCats: ['bien-thien-nhien', 'tham-quan', 'cafe'] },
          { slot: 'toi', time: '19:00', targetCats: ['hai-san', 'dac-san', 'tham-quan'] },
        ]
      : [
          { slot: 'sang', time: '07:00', targetCats: ['cafe', 'dac-san'] },
          { slot: 'sang', time: '09:30', targetCats: ['bien-thien-nhien', 'tham-quan'] },
          { slot: 'trua', time: '12:00', targetCats: ['dac-san', 'hai-san'] },
          { slot: 'chieu', time: '15:30', targetCats: ['cafe', 'tham-quan'] },
          { slot: 'chieu', time: '17:15', targetCats: ['bien-thien-nhien', 'tham-quan'] },
          { slot: 'toi', time: '19:30', targetCats: ['hai-san', 'dac-san', 'tham-quan'] },
        ];

  const usedIds = new Set();
  const days = [];
  // Group consecutive days by city (e.g. 4 days = Day 1-2 Da Nang -> Day 3-4 Hoi An) so travelers never zigzag
  const daNangDays = daysCount === 1 ? 0 : Math.ceil(daysCount / 2);
  let daNangDayIdx = 0;
  let hoiAnDayIdx = 0;

  for (let d = 1; d <= daysCount; d++) {
    let dayArea = areaFocus;
    if (areaFocus === 'all') {
      if (daysCount === 1) dayArea = 'all';
      else dayArea = d <= daNangDays ? 'danang' : 'hoian';
    }

    let areaLabelTitle = '';
    if (dayArea === 'danang') {
      daNangDayIdx += 1;
      const dnTitlesVi = [
        'Khám phá Biển & Ẩm thực Đà Nẵng',
        'Sơn Trà, Biểu tượng & Đặc sản Đà Thành',
        'Bà Nà Hills, Cafe chill & Hải sản Đà Nẵng',
        'Khám phá thêm góc bản địa Đà Nẵng',
      ];
      const dnTitlesEn = [
        'Da Nang Coastal & Food Discovery',
        'Son Tra, Bridges & Da Nang Specialties',
        'Ba Na Hills, Cafes & Seafood Da Nang',
        'More Local Gems in Da Nang',
      ];
      areaLabelTitle = (state.lang === 'en' ? dnTitlesEn : dnTitlesVi)[Math.min(daNangDayIdx - 1, 3)];
    } else if (dayArea === 'hoian') {
      hoiAnDayIdx += 1;
      const haTitlesVi = [
        'Di sản Phố Cổ & Đặc sản Hội An',
        'Biển An Bàng, Rừng Dừa & Cà phê Hội An',
        'Làng nghề Trà Quế, Thanh Hà & Ẩm thực Hội An',
        'Nhịp sống chậm & Quán ngon Hội An',
      ];
      const haTitlesEn = [
        'Hoi An Heritage & Local Flavors',
        'An Bang Beach, Coconut Forest & Hoi An Cafes',
        'Tra Que, Thanh Ha Craft Villages & Food',
        'Slow Living & Hidden Gems in Hoi An',
      ];
      areaLabelTitle = (state.lang === 'en' ? haTitlesEn : haTitlesVi)[Math.min(hoiAnDayIdx - 1, 3)];
    } else {
      areaLabelTitle = state.lang === 'en' ? 'Da Nang – Hoi An Express Highlights' : 'Trải nghiệm tinh hoa Đà Nẵng – Hội An';
    }

    let dayCost = 0;
    const effectiveBudget = dailyBudget > 0 ? dailyBudget : 20000000;
    const dayItems = [];

    for (let sIdx = 0; sIdx < stopsPerDay; sIdx++) {
      const { slot, time, targetCats } = slotSchedule[sIdx];

      const scorePlace = (p) => {
        if (usedIds.has(p.id)) return -999;
        if (areaFocus !== 'all' && p.area !== areaFocus) return -999;
        if (dayArea !== 'all' && p.area !== dayArea) return -999;
        const st = getPlaceStats(p);
        let score = (st.rating || 4.5) * 10;
        // Favor curated flagship & high-review spots over random low-review entries
        if (!p.isBulkCatalog) score += 20;
        if ((st.count || 0) >= 100) score += 8;
        if ((p.timeSlots || []).includes(slot)) score += 20;
        if (targetCats.includes(p.category)) score += 24;
        if (preferredCats.size === 0 || preferredCats.has(p.category)) score += 18;
        // Budget fit check
        if (dayCost + p.avgCost <= effectiveBudget) {
          score += 18;
        } else if (p.avgCost > effectiveBudget * 0.75) {
          score -= 40;
        } else {
          score -= 14;
        }
        // Keep meals balanced (avoid 2 identical categories back-to-back)
        const prev = dayItems.length ? getPlaceById(dayItems[dayItems.length - 1].placeId) : null;
        if (prev && prev.category === p.category) score -= 18;
        return score;
      };

      const ranked = [...all].sort((a, b) => scorePlace(b) - scorePlace(a));
      const pick = ranked.find((p) => scorePlace(p) > -500);
      if (!pick) break;

      usedIds.add(pick.id);
      dayCost += pick.avgCost;
      const localized = getLocalizedPlace(pick);
      dayItems.push({
        uid: `smart-${Date.now()}-${d}-${sIdx}`,
        placeId: pick.id,
        time,
        note: localized.mustTry?.[0]
          ? `${state.lang === 'en' ? 'Try' : 'Gợi ý'}: ${localized.mustTry[0]}`
          : localized.subtitle,
      });
    }

    days.push({
      day: d,
      title: `${t('dayLabel', d)}: ${areaLabelTitle}`,
      items: dayItems,
    });
  }

  state.trip = days;
  state.activeDayIndex = 0;
  saveTrip();
  renderPlanner();

  const totalCost = days.reduce(
    (sum, day) => sum + day.items.reduce((acc, it) => acc + (getPlaceById(it.placeId)?.avgCost || 0), 0),
    0
  );
  showToast(
    state.lang === 'en'
      ? `Smart ${daysCount}-day plan ready! Est. budget ~${formatVND(totalCost)}`
      : `Đã tạo lịch trình ${daysCount} ngày tối ưu! Chi phí dự kiến ~${formatVND(totalCost)}`
  );
}

/* ==================== SHAREABLE ITINERARY URL ==================== */
function encodeBase64UrlUTF8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64UrlUTF8(b64) {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function buildShareableTripUrl() {
  const compact = state.trip.map((d) => ({
    d: d.day,
    t: d.title,
    i: d.items.map((it) => [it.placeId, it.time, it.note || '']),
  }));
  const encoded = encodeBase64UrlUTF8(JSON.stringify(compact));
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  const baseUrl = isNative
    ? 'https://pho-va-vi.netlify.app/'
    : `${window.location.origin}${window.location.pathname}`;
  return `${baseUrl}?trip=${encoded}`;
}

async function shareItineraryLink() {
  const shareUrl = buildShareableTripUrl();
  const shareTitle =
    state.lang === 'en'
      ? `Phố & Vị — ${state.trip.length}-Day Da Nang & Hoi An Itinerary`
      : `Phố & Vị — Lịch trình Đà Nẵng · Hội An (${state.trip.length} ngày)`;
  const shareText =
    state.lang === 'en'
      ? 'Check out my Da Nang & Hoi An food & travel itinerary!'
      : 'Xem lịch trình ăn chơi Đà Nẵng – Hội An mình vừa lập trên Phố & Vị nhé!';

  try {
    if (window.location.protocol.startsWith('http')) {
      window.history.replaceState({}, '', `?trip=${shareUrl.split('?trip=')[1]}`);
    }
  } catch {}

  // Native Capacitor Share plugin (iOS / Android app)
  const capShare = window.Capacitor?.Plugins?.Share;
  if (capShare?.share) {
    try {
      await capShare.share({ title: shareTitle, text: shareText, url: shareUrl });
      return;
    } catch {
      // User dismissed or fallback below
    }
  }

  // Native mobile Web Share API (Safari iOS / Android Chrome)
  if (typeof navigator.share === 'function' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try {
      await navigator.share({ title: shareTitle, text: shareText, url: shareUrl });
      return;
    } catch {
      // Fallback to clipboard copy
    }
  }

  try {
    await navigator.clipboard.writeText(shareUrl);
    showToast(
      state.lang === 'en'
        ? 'Shareable itinerary link copied! Send it to friends to open immediately.'
        : 'Đã sao chép link lịch trình! Gửi cho bạn bè bấm mở xem ngay nhé.'
    );
  } catch {
    showToast(
      state.lang === 'en'
        ? 'Shareable link generated in the browser address bar!'
        : 'Đã gắn link chia sẻ ngay trên thanh địa chỉ trình duyệt!'
    );
  }
}

function loadSharedTripFromURL() {
  const params = new URLSearchParams(window.location.search);
  const encoded = params.get('trip');
  if (!encoded) return false;

  try {
    const parsed = JSON.parse(decodeBase64UrlUTF8(encoded));
    if (!Array.isArray(parsed) || parsed.length === 0) return false;

    const restored = parsed.map((d, idx) => ({
      day: Number(d.d) || idx + 1,
      title: String(d.t || `Ngày ${idx + 1}`),
      items: Array.isArray(d.i)
        ? d.i
            .filter((row) => Array.isArray(row) && row[0] && getPlaceById(row[0]))
            .map((row, sIdx) => ({
              uid: `shared-${Date.now()}-${idx}-${sIdx}`,
              placeId: String(row[0]),
              time: String(row[1] || '09:00'),
              note: String(row[2] || ''),
            }))
        : [],
    }));

    state.trip = restored;
    state.activeDayIndex = 0;
    saveTrip();
    const banner = document.getElementById('shared-trip-banner');
    const bannerText = document.getElementById('shared-trip-banner-text');
    if (banner && bannerText) {
      bannerText.textContent =
        state.lang === 'en'
          ? `Opened a shared ${restored.length}-day itinerary from link. You can customize or save it freely!`
          : `Đã mở lịch trình ${restored.length} ngày được chia sẻ qua link. Bạn có thể tùy chỉnh tự do!`;
      banner.classList.remove('hidden');
    }
    switchTab('planner');
    return true;
  } catch {
    return false;
  }
}

/* ==================== CLOUD CONFIG MODAL (SUPABASE) ==================== */
function openCloudModal() {
  const cfg = getActiveSupabaseConfig();
  document.getElementById('sb-url-input').value = cfg.url || '';
  document.getElementById('sb-key-input').value = cfg.anonKey || '';
  document.getElementById('cloud-modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeCloudModal() {
  document.getElementById('cloud-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

/* ==================== ADMIN MODERATION MODAL ==================== */
function updateContributeModerationHint() {
  const hintEl = document.getElementById('cp-moderation-hint');
  const submitBtn = document.getElementById('cp-submit-btn');
  if (!hintEl || !submitBtn) return;
  if (state.isAdmin) {
    hintEl.textContent = 'Đang ở chế độ Quản trị — ảnh sẽ được tự động nén nhẹ và quán mới hiển thị công khai ngay lập tức.';
    submitBtn.textContent = 'Đăng trực tiếp lên Phố & Vị';
  } else {
    hintEl.textContent =
      'Ảnh tải lên sẽ tự động nén nhẹ (~80–150 KB). Quán mới do khách đóng góp sẽ hiển thị công khai sau khi quản trị viên duyệt.';
    submitBtn.textContent = 'Gửi địa điểm chờ duyệt';
  }
}

function updateAdminPendingBadge() {
  const badge = document.getElementById('admin-pending-badge');
  if (!badge) return;
  const count = getPendingPlaces().length;
  badge.textContent = String(count);
  badge.classList.toggle('hidden', count === 0);
  updateContributeModerationHint();
}

function openAdminModal() {
  const modal = document.getElementById('admin-modal');
  if (!modal) return;
  renderAdminPanel();
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeAdminModal() {
  const modal = document.getElementById('admin-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  document.body.style.overflow = '';
}

function openSuggestEditModal(placeId) {
  const place = getPlaceById(placeId);
  const modal = document.getElementById('suggest-edit-modal');
  if (!place || !modal) return;

  pendingEditCompressedPhoto = null;
  document.getElementById('se-target-id').value = place.id;
  document.getElementById('se-target-name-hint').innerHTML = `Đang cập nhật cho: <strong>${escapeHTML(place.name)}</strong>`;
  document.getElementById('se-subtitle').value = place.subtitle || '';
  document.getElementById('se-price-range').value = place.priceRange || '';
  document.getElementById('se-hours').value = place.openHours || '';
  document.getElementById('se-address').value = place.address || '';
  document.getElementById('se-tip').value = place.localTip || '';
  document.getElementById('se-contributor').value = '';
  const photoInput = document.getElementById('se-photo');
  if (photoInput) photoInput.value = '';
  const previewBox = document.getElementById('se-photo-preview-box');
  previewBox?.classList.add('hidden');

  const hintEl = document.getElementById('se-moderation-hint');
  const submitBtn = document.getElementById('se-submit-btn');
  if (state.isAdmin) {
    if (hintEl) hintEl.textContent = 'Đang ở chế độ Quản trị — ảnh và thông tin sẽ cập nhật trực tiếp vào quán gốc ngay lập tức.';
    if (submitBtn) submitBtn.textContent = 'Cập nhật trực tiếp quán này';
  } else {
    if (hintEl)
      hintEl.textContent =
        'Đề xuất cập nhật sẽ giữ nguyên toàn bộ đánh giá & yêu thích cũ của quán và hiển thị công khai sau khi quản trị viên duyệt.';
    if (submitBtn) submitBtn.textContent = 'Gửi đề xuất cập nhật';
  }

  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeSuggestEditModal() {
  const modal = document.getElementById('suggest-edit-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  document.body.style.overflow = '';
}

async function applyPlaceUpdate(targetPlace, updates) {
  const merged = {
    ...targetPlace,
    image: updates.image || targetPlace.image,
    subtitle: updates.subtitle || targetPlace.subtitle,
    priceRange: updates.priceRange || targetPlace.priceRange,
    openHours: updates.openHours || targetPlace.openHours,
    address: updates.address || targetPlace.address,
    localTip: updates.localTip ?? targetPlace.localTip ?? '',
    description: updates.description || updates.subtitle || targetPlace.description,
    contributor: updates.contributor || targetPlace.contributor || 'Cộng đồng',
    id: targetPlace.id,
    tags: getVisibleTags(targetPlace.tags),
    isPending: false,
    editTargetId: null,
  };

  let saved = merged;
  try {
    saved = await persistUpsertPlace(merged);
  } catch {
    // Keep merged locally if offline
  }

  const normalizedSaved = {
    ...merged,
    ...saved,
    id: targetPlace.id,
    isBulkCatalog: Boolean(targetPlace.isBulkCatalog),
    isGoogleTop: Boolean(targetPlace.isGoogleTop),
    isPending: false,
    editTargetId: null,
    tags: getVisibleTags(merged.tags),
  };

  const existingIdx = state.userPlaces.findIndex((p) => p.id === targetPlace.id);
  if (existingIdx >= 0) {
    state.userPlaces[existingIdx] = normalizedSaved;
  } else {
    state.userPlaces.unshift(normalizedSaved);
  }
  saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
  return normalizedSaved;
}

function renderAdminPanel() {
  const pinBox = document.getElementById('admin-pin-box');
  const panelBody = document.getElementById('admin-panel-body');
  const summaryEl = document.getElementById('admin-pending-summary');
  const listEl = document.getElementById('admin-pending-list');
  if (!pinBox || !panelBody || !listEl) return;

  pinBox.classList.toggle('hidden', state.isAdmin);
  panelBody.classList.toggle('hidden', !state.isAdmin);
  if (!state.isAdmin) return;

  const pending = getPendingPlaces();
  renderAdminEventsList();
  const analyticsBox = document.getElementById('admin-analytics-box');
  if (analyticsBox) {
    const allPublic = getAllPlaces();
    const trendingCount = allPublic.filter(isTrendingPlace).length;
    const totalReviews = allPublic.reduce((s, p) => s + getPlaceStats(p).count, 0);
    const usage = loadJSON('phovavi_usage_v1', { visits: 1, randomSpins: 0, storyExports: 0 });
    analyticsBox.innerHTML = `
      <div class="admin-stat-tile"><strong>${allPublic.length}</strong><span>Tổng địa điểm</span></div>
      <div class="admin-stat-tile"><strong>${trendingCount}</strong><span>🔥 Hot MXH</span></div>
      <div class="admin-stat-tile"><strong>${totalReviews.toLocaleString('vi-VN')}</strong><span>Tổng đánh giá</span></div>
      <div class="admin-stat-tile"><strong>${usage.visits || 1}</strong><span>Lượt mở máy này</span></div>
    `;
  }
  if (summaryEl) {
    summaryEl.textContent = `Đang có ${pending.length} mục chờ duyệt`;
  }

  if (!pending.length) {
    listEl.innerHTML = `<div class="empty-state" style="padding:28px 16px;"><h3>Không có mục nào chờ duyệt</h3><p>Khi khách hàng đóng góp quán mới hoặc đề xuất cập nhật ảnh/thông tin, mục đó sẽ xuất hiện tại đây để bạn kiểm duyệt.</p></div>`;
    return;
  }

  listEl.innerHTML = pending
    .map((p) => {
      const cat = getCategoryMeta(p.category);
      const fallbackImg = DEFAULT_CATEGORY_IMAGES[p.category] || 'images/hero-hoian.jpg';
      const orig = p.editTargetId ? getPlaceById(p.editTargetId) : null;
      const isEdit = Boolean(p.editTargetId);
      const photoChanged = Boolean(orig && p.image && p.image !== orig.image);

      return `
        <div class="admin-pending-card" data-pending-id="${escapeHTML(p.id)}">
          ${
            !photoChanged
              ? `<img class="admin-pending-thumb" src="${p.image}" alt="${escapeHTML(p.name)}" onerror="this.onerror=null;this.src='${fallbackImg}';" />`
              : ''
          }
          <div class="admin-pending-info">
            ${isEdit ? `<span class="admin-edit-badge">✏️ Đề xuất cập nhật quán có sẵn</span>` : ''}
            <h4>${escapeHTML(p.name)}</h4>
            ${
              photoChanged
                ? `<div class="admin-photo-compare">
                    <img src="${orig.image}" alt="Ảnh cũ" title="Ảnh cũ" onerror="this.onerror=null;this.src='${fallbackImg}';" />
                    <span>→</span>
                    <img src="${p.image}" alt="Ảnh mới" title="Ảnh mới" onerror="this.onerror=null;this.src='${fallbackImg}';" />
                  </div>`
                : ''
            }
            <p class="admin-pending-meta">${escapeHTML(cat.label)} · ${escapeHTML(p.areaLabel || '')} · ${escapeHTML(p.priceRange || '')} · ${escapeHTML(p.openHours || '')}</p>
            <p class="admin-pending-meta">Đề xuất bởi: <strong>${escapeHTML(p.contributor || 'Cộng đồng')}</strong> · ${escapeHTML(p.address || '')}</p>
            <p class="admin-pending-desc">${escapeHTML(p.subtitle || p.description || '')}</p>
            <div class="admin-pending-actions">
              <button type="button" class="btn btn-teal btn-sm" data-approve-place="${escapeHTML(p.id)}">${isEdit ? '✓ Duyệt cập nhật' : '✓ Duyệt công khai'}</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-reject-place="${escapeHTML(p.id)}">✕ Từ chối &amp; Xóa</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

async function approvePendingPlace(placeId) {
  const idx = state.userPlaces.findIndex((p) => p.id === placeId);
  if (idx === -1) return;
  const target = state.userPlaces[idx];
  try {
    if (target.editTargetId) {
      const original = getPlaceById(target.editTargetId);
      if (original) {
        await applyPlaceUpdate(original, {
          image: target.image,
          subtitle: target.subtitle,
          priceRange: target.priceRange,
          openHours: target.openHours,
          address: target.address,
          localTip: target.localTip,
          description: target.description,
          contributor: target.contributor,
        });
      }
      try {
        await persistDeletePlace(target.id);
      } catch {}
      state.userPlaces = state.userPlaces.filter((p) => p.id !== target.id);
      saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
      refreshAllViews();
      renderAdminPanel();
      showToast(`Đã duyệt cập nhật cho "${original?.name || target.name}" — giữ nguyên đánh giá & yêu thích cũ!`);
      return;
    }

    const approved = await persistApprovePlace(target);
    state.userPlaces[idx] = { ...approved, isPending: false, tags: getVisibleTags(approved.tags) };
    saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
    refreshAllViews();
    renderAdminPanel();
    showToast(`Đã duyệt "${target.name}" — quán đã hiển thị công khai!`);
  } catch (err) {
    showToast(`Không thể duyệt quán: ${err?.message || 'Lỗi kết nối'}`);
  }
}

async function rejectPendingPlace(placeId) {
  const target = state.userPlaces.find((p) => p.id === placeId);
  if (!target) return;
  try {
    await persistDeletePlace(placeId);
  } catch {
    // Still remove locally if backend unavailable
  }
  state.userPlaces = state.userPlaces.filter((p) => p.id !== placeId);
  saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
  refreshAllViews();
  renderAdminPanel();
  showToast(`Đã từ chối và xóa "${target.name}".`);
}

function getSlotFromTime(timeStr = '08:00') {
  const hour = Number(String(timeStr).split(':')[0]) || 8;
  if (hour < 11) return 'sang';
  if (hour < 14) return 'trua';
  if (hour < 18) return 'chieu';
  return 'toi';
}

function getSlotAlternatives(place, timeStr, usedIdsInDay, limit = 5) {
  const slot = getSlotFromTime(timeStr);
  const all = getAllPlaces();
  return all
    .filter((p) => p.id !== place.id && !usedIdsInDay.has(p.id) && p.area === place.area && p.category === place.category)
    .sort((a, b) => {
      const score = (x) => {
        const st = getPlaceStats(x);
        return (
          (!x.isBulkCatalog ? 25 : 0) +
          ((x.timeSlots || []).includes(slot) ? 15 : 0) +
          (st.rating || 4.5) * 10 +
          Math.min(10, Math.log10((st.count || 1) + 1) * 3)
        );
      };
      return score(b) - score(a);
    })
    .slice(0, limit);
}

function renderPlanner() {
  if (state.activeDayIndex >= state.trip.length) {
    state.activeDayIndex = Math.max(0, state.trip.length - 1);
  }

  const currentDay = state.trip[state.activeDayIndex];

  const totalStops = state.trip.reduce((acc, d) => acc + d.items.length, 0);
  const calcDayCost = (dayObj) =>
    dayObj.items.reduce((sum, it) => sum + (getPlaceById(it.placeId)?.avgCost || 0), 0);
  const dayCost = currentDay ? calcDayCost(currentDay) : 0;
  const totalCost = state.trip.reduce((sum, d) => sum + calcDayCost(d), 0);

  document.getElementById('summary-days').textContent = `${state.trip.length} ${t('daysUnit')}`;
  document.getElementById('summary-stops').textContent = `${totalStops} ${t('stopsUnit')}`;
  document.getElementById('summary-day-cost').textContent = formatVND(dayCost);
  document.getElementById('summary-total-cost').textContent = formatVND(totalCost);

  const tabsWrap = document.getElementById('planner-day-tabs');
  tabsWrap.innerHTML = state.trip
    .map(
      (d, idx) => `
      <button class="day-tab ${idx === state.activeDayIndex ? 'active' : ''}" data-day-idx="${idx}">
        ${t('dayLabel', d.day)} (${d.items.length})
      </button>
    `
    )
    .join('');

  tabsWrap.querySelectorAll('.day-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeDayIndex = Number(btn.dataset.dayIdx);
      renderPlanner();
    });
  });

  const titleInput = document.getElementById('day-title-input');
  titleInput.value = currentDay.title;
  document.getElementById('delete-day-btn').classList.toggle('hidden', state.trip.length <= 1);

  const timeline = document.getElementById('planner-timeline');
  if (currentDay.items.length === 0) {
    timeline.innerHTML = `
      <div class="empty-state">
        <h3>Ngày ${currentDay.day} đang trống lịch</h3>
        <p>Thêm quán ăn đặc sản, quán cà phê hoặc điểm tham quan vào ngày này để tự động tính chi phí và vẽ bản đồ tuyến đường.</p>
        <button class="btn btn-primary" id="empty-add-stop-btn">+ Thêm điểm dừng đầu tiên</button>
      </div>
    `;
    document.getElementById('empty-add-stop-btn')?.addEventListener('click', () => openAddTripModal());
    return;
  }

  const usedIdsInDay = new Set(currentDay.items.map((it) => it.placeId));

  timeline.innerHTML = currentDay.items
    .map((item, idx) => {
      const place = getPlaceById(item.placeId);
      if (!place) return '';
      const cat = getCategoryMeta(place.category);
      const gmapsUrl = getGoogleMapsUrl(place);
      const fallbackImg = DEFAULT_CATEGORY_IMAGES[place.category] || 'images/hero-hoian.jpg';
      const alts = getSlotAlternatives(place, item.time, usedIdsInDay, 5);
      const altsHTML = alts.length
        ? `
          <div class="timeline-alts">
            <span class="timeline-alts-label">Gợi ý ${escapeHTML(cat.label)} ngon khác khung ${escapeHTML(item.time)} (chạm để đổi):</span>
            <div class="timeline-alts-chips">
              ${alts
                .map((alt) => {
                  const altStats = getPlaceStats(alt);
                  const altFallback = DEFAULT_CATEGORY_IMAGES[alt.category] || 'images/hero-hoian.jpg';
                  return `
                    <button type="button" class="alt-place-chip" data-swap-uid="${escapeHTML(item.uid)}" data-swap-place="${escapeHTML(alt.id)}" title="Đổi sang ${escapeHTML(alt.name)} (${escapeHTML(alt.priceRange)})">
                      <img src="${alt.image}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${altFallback}';" />
                      <span class="alt-chip-name">${escapeHTML(alt.name)}</span>
                      <span class="alt-chip-rate">★ ${altStats.rating}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

      return `
        <div class="timeline-item" data-stop-uid="${item.uid}">
          <div class="timeline-time-col">
            <span class="stop-order-badge">${idx + 1}</span>
            <input type="time" class="time-input-inline" value="${escapeHTML(item.time)}" data-edit-time="${item.uid}" aria-label="Giờ dự kiến" />
          </div>
          <img class="timeline-thumb" src="${place.image}" alt="${escapeHTML(place.name)}" data-open-detail="${place.id}" onerror="this.onerror=null;this.src='${fallbackImg}';" />
          <div class="timeline-info">
            <h4 data-open-detail="${place.id}">${escapeHTML(place.name)}</h4>
            <div class="timeline-meta">
              <span style="color:${cat.color}; font-weight:600;">${cat.label}</span> · ${escapeHTML(place.areaLabel)} · Dự kiến ~${formatVND(place.avgCost)}
            </div>
            <input type="text" class="note-input-inline" value="${escapeHTML(item.note || '')}" placeholder="Nhấn để thêm ghi chú..." data-edit-note="${item.uid}" />
          </div>
          <div class="timeline-controls">
            <a class="icon-square-btn" href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" title="Chỉ đường Google Maps" aria-label="Chỉ đường Google Maps">↗</a>
            <button class="icon-square-btn" data-move-up="${idx}" title="Đưa lên trước" ${idx === 0 ? 'disabled style="opacity:.35"' : ''}>↑</button>
            <button class="icon-square-btn" data-move-down="${idx}" title="Đưa xuống sau" ${idx === currentDay.items.length - 1 ? 'disabled style="opacity:.35"' : ''}>↓</button>
            <button class="icon-square-btn danger" data-remove-stop="${item.uid}" title="Xóa điểm này">&times;</button>
          </div>
          ${altsHTML}
        </div>
      `;
    })
    .join('');

  timeline.querySelectorAll('[data-open-detail]').forEach((el) => {
    el.addEventListener('click', () => openPlaceModal(el.dataset.openDetail));
  });

  timeline.querySelectorAll('[data-swap-uid]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = currentDay.items.find((i) => i.uid === btn.dataset.swapUid);
      const nextPlace = getPlaceById(btn.dataset.swapPlace);
      if (!target || !nextPlace) return;
      target.placeId = nextPlace.id;
      const localized = getLocalizedPlace(nextPlace);
      target.note = localized.mustTry?.[0]
        ? `${state.lang === 'en' ? 'Try' : 'Gợi ý'}: ${localized.mustTry[0]}`
        : localized.subtitle;
      saveTrip();
      renderPlanner();
      showToast(`Đã đổi khung ${target.time} sang "${nextPlace.name}"!`);
    });
  });

  timeline.querySelectorAll('[data-edit-time]').forEach((input) => {
    input.addEventListener('change', () => {
      const target = currentDay.items.find((i) => i.uid === input.dataset.editTime);
      if (target) {
        target.time = input.value;
        saveTrip();
      }
    });
  });

  timeline.querySelectorAll('[data-edit-note]').forEach((input) => {
    input.addEventListener('change', () => {
      const target = currentDay.items.find((i) => i.uid === input.dataset.editNote);
      if (target) {
        target.note = input.value.trim();
        saveTrip();
      }
    });
  });

  timeline.querySelectorAll('[data-move-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.moveUp);
      if (idx > 0) {
        [currentDay.items[idx - 1], currentDay.items[idx]] = [currentDay.items[idx], currentDay.items[idx - 1]];
        saveTrip();
        renderPlanner();
      }
    });
  });

  timeline.querySelectorAll('[data-move-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.moveDown);
      if (idx < currentDay.items.length - 1) {
        [currentDay.items[idx + 1], currentDay.items[idx]] = [currentDay.items[idx], currentDay.items[idx + 1]];
        saveTrip();
        renderPlanner();
      }
    });
  });

  timeline.querySelectorAll('[data-remove-stop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentDay.items = currentDay.items.filter((i) => i.uid !== btn.dataset.removeStop);
      saveTrip();
      renderPlanner();
      showToast('Đã xóa điểm khỏi lịch trình');
    });
  });
}

function buildPrintableSheetAndPrint() {
  const sheet = document.getElementById('print-itinerary-sheet');
  const totalStops = state.trip.reduce((sum, d) => sum + d.items.length, 0);
  const totalCost = state.trip.reduce(
    (sum, d) => sum + d.items.reduce((s, it) => s + (getPlaceById(it.placeId)?.avgCost || 0), 0),
    0
  );
  const todayStr = new Date().toLocaleDateString('vi-VN');

  sheet.innerHTML = `
    <div class="print-header">
      <div>
        <h1>Lịch Trình Du Lịch &amp; Ẩm Thực Đà Nẵng – Hội An</h1>
        <div class="print-meta">Tạo từ ứng dụng Phố &amp; Vị · Ngày xuất: ${todayStr}</div>
      </div>
      <div class="print-meta" style="text-align:right;">
        <strong>${state.trip.length} ngày · ${totalStops} điểm dừng</strong><br/>
        Ngân sách dự kiến: <strong>${formatVND(totalCost)} / người</strong>
      </div>
    </div>

    ${state.trip
      .map((day) => {
        const dayCost = day.items.reduce((s, it) => s + (getPlaceById(it.placeId)?.avgCost || 0), 0);
        return `
          <div class="print-day">
            <h2>${escapeHTML(day.title)} — Dự kiến ${formatVND(dayCost)}</h2>
            <table class="print-table">
              <thead>
                <tr>
                  <th style="width:70px;">Giờ</th>
                  <th style="width:220px;">Địa điểm &amp; Khu vực</th>
                  <th>Địa chỉ &amp; Ghi chú</th>
                  <th style="width:100px;">Chi phí</th>
                </tr>
              </thead>
              <tbody>
                ${day.items
                  .map((item) => {
                    const p = getPlaceById(item.placeId);
                    if (!p) return '';
                    return `
                      <tr>
                        <td><strong>${escapeHTML(item.time)}</strong></td>
                        <td>
                          <strong>${escapeHTML(p.name)}</strong><br/>
                          <span style="color:#665B53; font-size:8.5pt;">${escapeHTML(p.areaLabel)}</span>
                        </td>
                        <td>
                          <div>${escapeHTML(item.note || '')}</div>
                          <div style="color:#665B53; font-size:8.5pt; margin-top:3px;">Đ/c: ${escapeHTML(p.address)}</div>
                        </td>
                        <td>~${formatVND(p.avgCost)}</td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `;
      })
      .join('')}
  `;

  window.print();
}

async function copyItineraryToClipboard() {
  const totalCost = state.trip.reduce(
    (sum, d) => sum + d.items.reduce((s, it) => s + (getPlaceById(it.placeId)?.avgCost || 0), 0),
    0
  );

  const lines = [
    'LỊCH TRÌNH DU LỊCH & ẨM THỰC ĐÀ NẴNG – HỘI AN (Phố & Vị)',
    `Tổng thời lượng: ${state.trip.length} ngày · Ngân sách ăn chơi dự kiến: ~${formatVND(totalCost)}/người`,
    '',
  ];

  state.trip.forEach((day) => {
    lines.push(`=== ${day.title} ===`);
    day.items.forEach((item, idx) => {
      const p = getPlaceById(item.placeId);
      if (!p) return;
      lines.push(`${idx + 1}. [${item.time}] ${p.name} (${p.areaLabel}) — ~${formatVND(p.avgCost)}`);
      if (item.note) lines.push(`   Ghi chú: ${item.note}`);
      lines.push(`   Địa chỉ: ${p.address}`);
    });
    lines.push('');
  });

  const text = lines.join('\n');
  try {
    await navigator.clipboard.writeText(text);
    showToast('Đã sao chép lịch trình! Bạn có thể dán ngay vào Zalo hoặc Messenger.');
  } catch {
    showToast('Trình duyệt không hỗ trợ sao chép tự động — hãy dùng nút In / Xuất PDF nhé.');
  }
}

function exportBackupJSON() {
  const payload = {
    app: 'PhoVaVi',
    version: 2,
    exportedAt: new Date().toISOString(),
    trip: state.trip,
    favorites: state.favorites,
    journal: state.journal,
    userPlaces: state.userPlaces,
    userReviews: state.userReviews,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pho-va-vi-lich-trinh-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Đã tải xuống file sao lưu (.json)');
}

function importBackupJSON(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || !Array.isArray(data.trip)) {
        throw new Error('Invalid format');
      }
      state.trip = data.trip;
      if (Array.isArray(data.favorites)) state.favorites = data.favorites;
      if (Array.isArray(data.journal)) state.journal = data.journal;
      if (Array.isArray(data.userPlaces)) state.userPlaces = data.userPlaces;
      if (data.userReviews && typeof data.userReviews === 'object') state.userReviews = data.userReviews;

      saveJSON(STORAGE_KEYS.trip, state.trip);
      saveJSON(STORAGE_KEYS.favorites, state.favorites);
      saveJSON(STORAGE_KEYS.journal, state.journal);
      saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
      saveJSON(STORAGE_KEYS.reviews, state.userReviews);

      state.activeDayIndex = 0;
      refreshAllViews();
      showToast('Đã khôi phục dữ liệu từ file sao lưu thành công!');
    } catch {
      showToast('File sao lưu không đúng định dạng Phố & Vị (.json)');
    }
  };
  reader.readAsText(file);
}

function openAddTripModal(preselectPlaceId = null) {
  const modal = document.getElementById('add-trip-modal');
  const placeSelect = document.getElementById('trip-pick-place');
  const daySelect = document.getElementById('trip-pick-day');
  const noteInput = document.getElementById('trip-pick-note');

  placeSelect.innerHTML = getAllPlaces()
    .map((p) => `<option value="${p.id}">${escapeHTML(p.name)} (${escapeHTML(p.areaLabel)})</option>`)
    .join('');

  if (preselectPlaceId) {
    placeSelect.value = preselectPlaceId;
  }

  daySelect.innerHTML = state.trip
    .map((d, idx) => `<option value="${idx}">Ngày ${d.day}: ${escapeHTML(d.title.replace(/^Ngày \d+:\s*/, ''))}</option>`)
    .join('');

  daySelect.value = String(state.activeDayIndex);
  noteInput.value = '';

  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeAddTripModal() {
  document.getElementById('add-trip-modal').classList.add('hidden');
  document.body.style.overflow = '';
}

/* ==================== FAVORITES & PERSONAL JOURNAL ==================== */
function populateJournalPlaceSelect() {
  const placeSelect = document.getElementById('journal-place');
  const currentVal = placeSelect.value;
  placeSelect.innerHTML =
    `<option value="">— Không gắn địa điểm cụ thể —</option>` +
    getAllPlaces()
      .map((p) => `<option value="${p.id}">${escapeHTML(p.name)}</option>`)
      .join('');
  placeSelect.value = currentVal;
}

function renderPersonalSection() {
  document.getElementById('fav-count-inline').textContent = state.favorites.length;
  document.getElementById('diary-count-inline').textContent = state.journal.length;
  const ckEl = document.getElementById('checkin-count-inline');
  if (ckEl) ckEl.textContent = state.checkins.length;

  document.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.subtab === state.personalSubtab);
  });
  document.getElementById('subview-favorites').classList.toggle('active', state.personalSubtab === 'favorites');
  document.getElementById('subview-diary').classList.toggle('active', state.personalSubtab === 'diary');
  document.getElementById('subview-passport')?.classList.toggle('active', state.personalSubtab === 'passport');
  renderPassportSection();

  const favPlaces = state.favorites.map(getPlaceById).filter(Boolean);
  const favGrid = document.getElementById('favorites-grid');
  const favEmpty = document.getElementById('favorites-empty');

  if (favPlaces.length === 0) {
    favGrid.innerHTML = '';
    favEmpty.classList.remove('hidden');
  } else {
    favEmpty.classList.add('hidden');
    favGrid.innerHTML = favPlaces.map(buildPlaceCardHTML).join('');
    attachCardInteractions(favGrid);
  }

  populateJournalPlaceSelect();

  const journalList = document.getElementById('journal-list');
  if (state.journal.length === 0) {
    journalList.innerHTML = `
      <div class="empty-state">
        <h3>Chưa có dòng nhật ký nào</h3>
        <p>Ghi lại món ăn làm bạn nhớ mãi hoặc một buổi chiều đẹp trời ở Đà Nẵng – Hội An bằng biểu mẫu bên cạnh nhé.</p>
      </div>
    `;
    return;
  }

  journalList.innerHTML = state.journal
    .map((entry) => {
      const linkedPlace = entry.placeId ? getPlaceById(entry.placeId) : null;
      return `
        <article class="diary-entry">
          <div class="diary-entry-head">
            <div>
              <h4>${escapeHTML(entry.title)}</h4>
              <div class="diary-meta">
                <span>${formatDateVN(entry.date)}</span>
                <span class="mood-pill">${escapeHTML(entry.mood)}</span>
                <span class="review-stars">${'★'.repeat(entry.rating)}</span>
                ${
                  linkedPlace
                    ? `<button class="btn-link" style="font-size:0.78rem;" data-journal-open="${linkedPlace.id}">📍 ${escapeHTML(linkedPlace.name)}</button>`
                    : ''
                }
              </div>
            </div>
            <button class="icon-square-btn danger" data-delete-journal="${entry.id}" title="Xóa bài nhật ký">&times;</button>
          </div>
          ${entry.photo ? `<img class="diary-photo" src="${entry.photo}" alt="${escapeHTML(entry.title)}" />` : ''}
          <p class="diary-text">${escapeHTML(entry.content)}</p>
        </article>
      `;
    })
    .join('');

  journalList.querySelectorAll('[data-journal-open]').forEach((btn) => {
    btn.addEventListener('click', () => openPlaceModal(btn.dataset.journalOpen));
  });

  journalList.querySelectorAll('[data-delete-journal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.journal = state.journal.filter((j) => j.id !== btn.dataset.deleteJournal);
      saveJSON(STORAGE_KEYS.journal, state.journal);
      renderPersonalSection();
      showToast('Đã xóa bài nhật ký');
    });
  });
}

function refreshAllViews() {
  updateGlobalBadges();
  updateAdminPendingBadge();
  renderEventNoticeBar();
  renderExploreFilters();
  renderPlacesGrid();
  renderPlanner();
  renderPersonalSection();
  if (state.activeTab === 'map') {
    renderMapRouteSelector();
    renderMapContent();
  }
}

function trackAppEvent(key) {
  const usage = loadJSON('phovavi_usage_v1', { visits: 0, randomSpins: 0, storyExports: 0 });
  usage[key] = (Number(usage[key]) || 0) + 1;
  saveJSON('phovavi_usage_v1', usage);
}

function getLunarDay(date) {
  try {
    const parts = new Intl.DateTimeFormat('en-US-u-ca-chinese', { day: 'numeric', month: 'numeric' }).formatToParts(date);
    const d = Number(parts.find((p) => p.type === 'day')?.value || 0);
    const m = Number(parts.find((p) => p.type === 'month')?.value || 0);
    return { day: d, month: m };
  } catch {
    return { day: 0, month: 0 };
  }
}

function getSmartUpcomingEvents() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const date = now.getDate();
  const dow = now.getDay(); // 0=CN, 5=T6, 6=T7
  const events = [...getActiveCloudEvents()];

  // 1. Giáng sinh & Countdown Đón Năm Mới (15/12 -> 02/01)
  if (month === 12 && date >= 15) {
    const daysToNYE = Math.max(0, 31 - date);
    const nextYear = year + 1;
    events.push({
      badge: daysToNYE === 0 ? `🎆 TỐI NAY · COUNTDOWN ${nextYear}` : `🎆 CÒN ${daysToNYE} NGÀY · ĐÓN ${nextYear}`,
      title: `Lễ hội Đón Năm Mới & Countdown ${nextYear} Đà Nẵng – Hội An`,
      when: `31/12/${year} · 20:00 – 00:30`,
      location: 'Quảng trường 2/9 & Công viên Biển Đông (ĐN) · Vườn tượng An Hội (Hội An)',
      desc: 'Đại nhạc hội đếm ngược ngoài trời, trình diễn ánh sáng và không khí lễ hội rực rỡ hai bên bờ sông Hàn & Phố cổ Hội An.',
      trafficNote: 'Cấm/hạn chế xe (18:00 – 01:00): Đường 2 Tháng 9 (khu Quảng trường 2/9), Bạch Đằng (Cầu Rồng – Cầu Sông Hàn), Trần Hưng Đạo, Võ Nguyên Giáp (Công viên Biển Đông) & toàn khu Phố Cổ Hội An. Nên gửi xe từ xa trước 19:30.',
      highlight: daysToNYE <= 1,
      daysAway: daysToNYE,
      priority: 1,
      jumpPlaceId: 'cau-rong',
    });
    if (date <= 26) {
      const xmasDays = date >= 20 ? 0 : 20 - date;
      events.push({
        badge: date === 25 || date === 24 ? '🎄 HÔM NAY · GIÁNG SINH' : xmasDays === 0 ? '🎄 ĐANG DIỄN RA' : `🎄 CÒN ${xmasDays} NGÀY`,
        title: 'Lễ hội Đón Giáng sinh – Chào Năm Mới bên Cầu Rồng',
        when: `20/12 – 02/01/${nextYear}`,
        location: 'Công viên bờ Đông & bờ Tây Cầu Rồng · Đường Bạch Đằng',
        desc: 'Cây thông ánh sáng khổng lồ, chợ phiên Giáng sinh – ẩm thực đường phố và các tiết mục biểu diễn nghệ thuật mỗi tối.',
        trafficNote: 'Phân luồng giờ cao điểm (18:30 – 22:30): Hạn chế ô tô trên đường Bạch Đằng (đoạn chân Cầu Rồng) và Trần Hưng Đạo bờ Đông.',
        highlight: xmasDays === 0,
        daysAway: xmasDays,
        priority: 1,
        jumpPlaceId: 'cau-rong',
      });
    }
  } else if (month === 1 && date <= 3) {
    events.push({
      badge: `🎊 CHÀO NĂM MỚI ${year}`,
      title: `Du xuân & Không khí Năm Mới ${year} Đà Nẵng – Hội An`,
      when: `01/01 – 03/01/${year}`,
      location: 'Đường Bạch Đằng · Biển Mỹ Khê · Phố cổ Hội An',
      desc: 'Các tuyến phố đi bộ, đường đèn trang trí và Phố cổ Hội An rực rỡ chào đón du khách đầu năm mới.',
      highlight: true,
      daysAway: 0,
      priority: 1,
      jumpPlaceId: 'pho-co-hoi-an',
    });
  }

  // 2. Tết Nguyên Đán (tự động theo Âm lịch: 20 tháng Chạp -> mùng 10 tháng Giêng)
  const lunar = getLunarDay(now);
  if ((lunar.month === 12 && lunar.day >= 20) || (lunar.month === 1 && lunar.day <= 10)) {
    events.push({
      badge: '🏮 ĐANG DIỄN RA · TẾT NGUYÊN ĐÁN',
      title: 'Đường hoa Bạch Đằng & Phố đèn lồng du xuân Hội An',
      when: `Âm lịch ${lunar.day}/${lunar.month} · Xuyên Tết`,
      location: 'Đường hoa Bạch Đằng (Đà Nẵng) & Phố cổ Hội An',
      desc: 'Check-in đường hoa rực rỡ ven sông Hàn, xem bắn pháo hoa Giao thừa và du xuân thả hoa đăng tại Hội An.',
      trafficNote: 'Cấm xe tuyến phố đi bộ đường hoa Bạch Đằng, cầu Nguyễn Văn Trỗi & hạn chế ô tô quanh Trần Phú – Trần Hưng Đạo tối Giao thừa.',
      highlight: true,
      daysAway: 0,
      priority: 1,
      jumpPlaceId: 'pho-co-hoi-an',
    });
  }

  // 3. Lễ hội Pháo hoa Quốc tế Đà Nẵng (DIFF: giữa tháng 5 -> giữa tháng 7)
  if ((month === 5 && date >= 15) || month === 6 || (month === 7 && date <= 15)) {
    const daysToSat = (6 - dow + 7) % 7;
    events.push({
      badge: daysToSat === 0 ? '🎇 TỐI NAY · PHÁO HOA DIFF' : `🎇 CÒN ${daysToSat} NGÀY · PHÁO HOA DIFF`,
      title: 'Lễ hội Pháo hoa Quốc tế Đà Nẵng (DIFF)',
      when: daysToSat === 0 ? 'Tối nay · 20:00' : 'Các tối Thứ 7 hàng tuần · 20:00',
      location: 'Sông Hàn (khu vực Cảng Sông Hàn – đường Trần Hưng Đạo)',
      desc: 'Các đội pháo hoa quốc tế tranh tài trên bầu trời sông Hàn — nên đặt bàn rooftop hoặc đến bờ sông trước 19:00.',
      trafficNote: 'Cấm xe (16:00 – 23:00 các tối Thứ 7 thi đấu): Bạch Đằng, Trần Hưng Đạo, Như Nguyệt, Lê Duẩn (gần Cầu Sông Hàn) và cấm xe qua Cầu Sông Hàn từ 18:00.',
      highlight: daysToSat <= 1,
      daysAway: daysToSat,
      priority: 1,
      jumpPlaceId: 'cau-rong',
    });
  }

  // 4. Đêm Rằm Phố Cổ Hội An (14 Âm lịch hàng tháng — kiểm tra hôm nay hoặc trong 3 ngày tới)
  for (let offset = 0; offset <= 3; offset++) {
    const checkD = new Date(now.getTime() + offset * 86400000);
    const ld = getLunarDay(checkD);
    if (ld.day === 14) {
      events.push({
        badge: offset === 0 ? '🌕 TỐI NAY · ĐÊM RẰM HỘI AN' : `🌕 CÒN ${offset} NGÀY · ĐÊM RẰM`,
        title: 'Đêm Rằm Phố Cổ Hội An (14 Âm lịch)',
        when: `${checkD.getDate()}/${checkD.getMonth() + 1} · 18:00 – 22:00`,
        location: 'Phố cổ Hội An & Sông Hoài',
        desc: 'Toàn khu phố cổ tắt đèn điện, chỉ thắp đèn lồng thủ công và thả hoa đăng rực rỡ trên sông Hoài.',
        trafficNote: 'Cấm toàn bộ xe máy & ô tô (17:00 – 22:00): Nguyễn Thái Học, Bạch Đằng, Trần Phú, Lê Lợi, Nguyễn Thị Minh Khai. Gửi xe tại bãi Phan Chu Trinh hoặc Hai Bà Trưng.',
        highlight: offset === 0,
        daysAway: offset,
        priority: 2,
        jumpPlaceId: 'pho-co-hoi-an',
      });
      break;
    }
  }

  // 5. Sự kiện định kỳ cuối tuần (Cầu Rồng & Cầu Sông Hàn)
  const isDragonNight = dow === 5 || dow === 6 || dow === 0;
  const daysToDragon = isDragonNight ? 0 : (5 - dow + 7) % 7;
  events.push({
    badge: isDragonNight ? '🐉 TỐI NAY · 21:00' : `🐉 CÒN ${daysToDragon} NGÀY · T6–CN`,
    title: 'Cầu Rồng phun lửa & phun nước',
    when: isDragonNight ? 'Tối nay · 21:00 (đến sớm 20:30)' : 'Thứ 6, Thứ 7, Chủ Nhật · 21:00',
    location: 'Đầu Cầu Rồng (bờ Đông đường Trần Hưng Đạo, Đà Nẵng)',
    desc: 'Rồng phun 2 lượt lửa (9 lần/lượt) và 3 lượt nước. Góc xem đẹp nhất là công viên bờ Đông hoặc du thuyền sông Hàn.',
    trafficNote: 'Tạm cấm toàn bộ xe qua mặt Cầu Rồng từ 20:45 – 21:20 (T6, T7, CN). Đường Trần Hưng Đạo & Bạch Đằng sát chân cầu đông cục bộ — đi hướng Cầu Sông Hàn hoặc Cầu Trần Thị Lý nếu cần qua sông.',
    highlight: isDragonNight,
    daysAway: daysToDragon,
    priority: 2,
    jumpPlaceId: 'cau-rong',
  });

  const isHanBridgeNight = dow === 6 || dow === 0;
  const daysToHanBridge = isHanBridgeNight ? 0 : (6 - dow + 7) % 7;
  events.push({
    badge: isHanBridgeNight ? '🌉 TỐI NAY · 23:00' : daysToHanBridge === 1 ? '🌉 NGÀY MAI · 23:00' : `🌉 CÒN ${daysToHanBridge} NGÀY · T7–CN`,
    title: 'Cầu Sông Hàn quay 90 độ & Phố cổ Hội An lên đèn',
    when: isHanBridgeNight ? 'Tối nay · 23:00 · Hội An lên đèn 18:00' : 'Cầu Sông Hàn quay 23:00 T7–CN · Hội An lên đèn 18:00 mỗi tối',
    location: 'Cầu Sông Hàn (Đà Nẵng) & Sông Hoài (Hội An)',
    desc: 'Trải nghiệm ngắm cây cầu quay duy nhất tại Việt Nam về đêm và dạo thuyền đèn hoa đăng tại Phố cổ Hội An.',
    trafficNote: 'Cấm toàn bộ phương tiện qua Cầu Sông Hàn từ 22:45 – 00:00 tối Thứ 7 & Chủ Nhật. Lưu thông thay thế qua Cầu Rồng hoặc Cầu Thuận Phước.',
    highlight: isHanBridgeNight,
    daysAway: daysToHanBridge,
    priority: 3,
    jumpPlaceId: 'pho-co-hoi-an',
  });

  // Tự động sắp xếp sự kiện diễn ra gần nhất (hôm nay / tối nay) lên đầu
  events.sort((a, b) => (a.daysAway ?? 99) - (b.daysAway ?? 99) || (a.priority ?? 9) - (b.priority ?? 9));
  return events;
}

function openEventsModal() {
  const modal = document.getElementById('events-modal');
  const listEl = document.getElementById('events-modal-list');
  if (!modal || !listEl) return;
  const events = getSmartUpcomingEvents();
  listEl.innerHTML = events
    .map(
      (ev) => `
      <div class="event-card ${ev.highlight ? 'is-highlight' : ''}">
        <div class="event-card-top">
          <span class="event-notice-badge">${escapeHTML(ev.badge)}</span>
          <span class="event-card-when">${escapeHTML(ev.when)}</span>
        </div>
        <h4>${escapeHTML(ev.title)}</h4>
        <p>${escapeHTML(ev.desc)}</p>
        <div class="event-card-loc">📍 ${escapeHTML(ev.location)}</div>
        ${
          ev.trafficNote
            ? `<div class="event-traffic-box"><strong>🚧 Lưu ý cấm đường &amp; gửi xe</strong>${escapeHTML(ev.trafficNote)}</div>`
            : ''
        }
      </div>
    `
    )
    .join('');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeEventsModal() {
  document.getElementById('events-modal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function renderAdminEventsList() {
  const listEl = document.getElementById('admin-events-list');
  const countEl = document.getElementById('admin-events-count');
  const endDateInput = document.getElementById('ev-end-date');
  if (endDateInput && !endDateInput.value) {
    const def = new Date(Date.now() + 14 * 86400000);
    endDateInput.value = def.toISOString().slice(0, 10);
  }
  const cloudEvs = getActiveCloudEvents();
  if (countEl) countEl.textContent = String(cloudEvs.length);
  if (!listEl) return;
  if (!cloudEvs.length) {
    listEl.innerHTML = `<p class="form-hint" style="margin:4px 0 0;">Chưa có sự kiện tùy chỉnh nào — app đang tự hiển thị lịch sự kiện lễ hội theo ngày thực tế.</p>`;
    return;
  }
  listEl.innerHTML = cloudEvs
    .map(
      (ev) => `
      <div class="admin-event-row">
        <div>
          <strong>${escapeHTML(ev.badge)} ${escapeHTML(ev.title)}</strong>
          <div style="color:var(--ink-muted); font-size:0.75rem;">${escapeHTML(ev.when)} · Hết hạn: ${escapeHTML(ev.endDate)}</div>
        </div>
        <button type="button" class="review-delete-btn" data-delete-event="${escapeHTML(ev.id)}">🗑️ Xóa</button>
      </div>
    `
    )
    .join('');
  listEl.querySelectorAll('[data-delete-event]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const evId = btn.dataset.deleteEvent;
      btn.disabled = true;
      try {
        await persistDeletePlace(evId);
      } catch {}
      state.userPlaces = state.userPlaces.filter((p) => p.id !== evId);
      saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
      renderAdminEventsList();
      renderEventNoticeBar();
      showToast('Đã xóa sự kiện khỏi trang chủ.');
    });
  });
}

function renderEventNoticeBar() {
  const bar = document.getElementById('event-notice-bar');
  if (!bar) return;
  const events = getSmartUpcomingEvents();
  const top = events[0];
  if (!top) return;
  const todayEvents = events.filter((e) => e.daysAway === 0);
  const secondToday = todayEvents.length >= 2 ? todayEvents[1] : null;

  bar.classList.remove('hidden');
  bar.innerHTML = `
    <div class="event-notice-main">
      <span class="event-notice-badge">${escapeHTML(top.badge)}</span>
      <span>
        <strong>${escapeHTML(top.title)}</strong> (${escapeHTML(top.when)})
        ${
          secondToday
            ? ` · <strong>${escapeHTML(secondToday.badge)}: ${escapeHTML(secondToday.title)}</strong>`
            : ` — ${escapeHTML(top.desc)}`
        }
      </span>
    </div>
    <div class="event-notice-actions">
      <button type="button" class="btn btn-primary btn-sm" id="event-open-all-btn">📅 Lịch sự kiện (${events.length})</button>
      <button type="button" class="btn btn-outline btn-sm" id="event-jump-top">${top.jumpPlaceId === 'pho-co-hoi-an' ? 'Phố Cổ Hội An' : 'Cầu Rồng'}</button>
    </div>
  `;

  document.getElementById('event-open-all-btn')?.addEventListener('click', openEventsModal);
  document.getElementById('event-jump-top')?.addEventListener('click', () => openPlaceModal(top.jumpPlaceId || 'cau-rong'));
}

let randomSpinTimer = null;

function openRandomModal() {
  const modal = document.getElementById('random-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  spinRandomPlace();
}

function closeRandomModal() {
  const modal = document.getElementById('random-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  document.body.style.overflow = '';
  if (randomSpinTimer) {
    clearInterval(randomSpinTimer);
    randomSpinTimer = null;
  }
}

function renderRandomResultCard(place, isSpinning = false) {
  const box = document.getElementById('random-result-box');
  if (!box || !place) return;
  const stats = getPlaceStats(place);
  const fallbackImg = DEFAULT_CATEGORY_IMAGES[place.category] || 'images/hero-hoian.jpg';
  const gmapsUrl = getGoogleMapsUrl(place);
  box.classList.remove('hidden');
  box.classList.toggle('is-spinning', isSpinning);
  box.innerHTML = `
    <img class="random-result-img" src="${place.image}" alt="${escapeHTML(place.name)}" onerror="this.onerror=null;this.src='${fallbackImg}';" />
    <div class="random-result-body">
      <h4>${escapeHTML(place.name)}</h4>
      <p class="random-result-meta">★ ${stats.rating} (${stats.count}) · ${escapeHTML(place.areaLabel)} · ${escapeHTML(place.priceRange || '')}</p>
      <p class="random-result-desc">${escapeHTML(place.subtitle || place.description || '')}</p>
      <div class="random-result-actions">
        <button type="button" class="btn btn-primary btn-sm" id="random-open-detail">Xem chi tiết</button>
        <a class="btn btn-teal btn-sm" href="${gmapsUrl}" target="_blank" rel="noopener noreferrer">Chỉ đường Google Maps</a>
        <button type="button" class="btn btn-outline btn-sm" id="random-spin-again">🎲 Quay lại</button>
      </div>
    </div>
  `;
  if (!isSpinning) {
    document.getElementById('random-open-detail')?.addEventListener('click', () => {
      closeRandomModal();
      openPlaceModal(place.id);
    });
    document.getElementById('random-spin-again')?.addEventListener('click', spinRandomPlace);
  }
}

function spinRandomPlace() {
  const area = document.getElementById('random-area')?.value || 'all';
  const catFilter = document.getElementById('random-category')?.value || 'food';
  const maxBudget = Number(document.getElementById('random-budget')?.value || '0');

  let pool = getAllPlaces().filter((p) => {
    if (area !== 'all' && p.area !== area) return false;
    if (catFilter === 'food' && p.category !== 'dac-san' && p.category !== 'hai-san') return false;
    if (catFilter === 'cafe' && p.category !== 'cafe') return false;
    if (maxBudget > 0 && (Number(p.avgCost) || 0) > maxBudget) return false;
    return true;
  });

  if (!pool.length) {
    showToast('Không có quán khớp bộ lọc này — hãy nới rộng mức giá hoặc khu vực nhé!');
    return;
  }

  const curatedPool = pool.filter((p) => getPlaceStats(p).rating >= 4.5);
  const finalPool = curatedPool.length >= 4 ? curatedPool : pool;

  if (randomSpinTimer) clearInterval(randomSpinTimer);
  let ticks = 0;
  randomSpinTimer = setInterval(() => {
    const sample = finalPool[Math.floor(Math.random() * finalPool.length)];
    ticks += 1;
    if (ticks >= 7) {
      clearInterval(randomSpinTimer);
      randomSpinTimer = null;
      renderRandomResultCard(sample, false);
      trackAppEvent('randomSpins');
    } else {
      renderRandomResultCard(sample, true);
    }
  }, 80);
}

function wrapCanvasText(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text || '').split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length >= maxLines - 1) break;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
}

async function exportItineraryAsImage() {
  const day = state.trip[state.activeDayIndex] || state.trip[0];
  if (!day || !day.items?.length) {
    showToast('Ngày này chưa có điểm dừng nào để xuất ảnh!');
    return;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 1080, 1920);
  bg.addColorStop(0, '#1D1815');
  bg.addColorStop(0.55, '#29211C');
  bg.addColorStop(1, '#191411');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1920);

  const glow = ctx.createRadialGradient(900, 180, 40, 900, 180, 520);
  glow.addColorStop(0, 'rgba(184, 66, 40, 0.35)');
  glow.addColorStop(1, 'rgba(184, 66, 40, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1080, 900);

  ctx.fillStyle = '#B84228';
  ctx.beginPath();
  ctx.roundRect(72, 86, 400, 54, 27);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 24px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('PHỐ & VỊ · ĐÀ NẴNG – HỘI AN', 98, 121);

  ctx.fillStyle = '#FAF6F0';
  ctx.font = '700 54px "Playfair Display", Georgia, serif';
  const titleLines = wrapCanvasText(ctx, day.title || `Ngày ${day.day}`, 936, 2);
  let y = 212;
  for (const tl of titleLines) {
    ctx.fillText(tl, 72, y);
    y += 68;
  }

  const dayCost = day.items.reduce((s, it) => {
    const pl = getPlaceById(it.placeId);
    return s + (Number(pl?.avgCost) || 0);
  }, 0);

  ctx.fillStyle = '#E5B267';
  ctx.font = '600 28px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText(`${day.items.length} điểm dừng · Chi phí dự kiến ~${formatVND(dayCost)} / người`, 72, y + 12);

  y += 72;
  const maxItems = Math.min(day.items.length, 7);
  const cardH = Math.min(185, Math.floor((1420 - y) / Math.max(maxItems, 1)) - 22);

  for (let i = 0; i < maxItems; i++) {
    const it = day.items[i];
    const pl = getPlaceById(it.placeId);
    if (!pl) continue;

    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(72, y, 936, cardH, 24);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#B84228';
    ctx.beginPath();
    ctx.roundRect(96, y + 26, 132, 48, 24);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 26px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(it.time || '08:00', 122, y + 59);

    ctx.fillStyle = '#FAF6F0';
    ctx.font = '700 32px "Be Vietnam Pro", system-ui, sans-serif';
    const nameStr = pl.name.length > 34 ? pl.name.slice(0, 33) + '…' : pl.name;
    ctx.fillText(nameStr, 252, y + 60);

    ctx.fillStyle = '#C8BEB5';
    ctx.font = '500 24px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(`📍 ${pl.areaLabel || ''}  ·  ★ ${getPlaceStats(pl).rating}  ·  ~${formatVND(pl.avgCost || 0)}`, 252, y + 104);

    if (cardH >= 145) {
      ctx.fillStyle = '#E5B267';
      ctx.font = '400 22px "Be Vietnam Pro", system-ui, sans-serif';
      const noteText = (it.note || pl.subtitle || '').slice(0, 56);
      ctx.fillText(`✨ ${noteText}`, 252, y + 144);
    }

    y += cardH + 22;
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.roundRect(72, 1730, 936, 118, 24);
  ctx.fill();
  ctx.fillStyle = '#FAF6F0';
  ctx.font = '700 28px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('Tạo lịch trình Đà Nẵng – Hội An miễn phí tại:', 108, 1782);
  ctx.fillStyle = '#E5B267';
  ctx.font = '700 32px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('phovavi.com', 108, 1826);

  trackAppEvent('storyExports');

  const fileName = `lich-trinh-ngay-${day.day}-pho-va-vi.png`;
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast(`📸 Đã lưu ảnh Story "${fileName}" — gửi Zalo hoặc đăng Story ngay!`);
}

/* ==================== V31: LIVE WEATHER WIDGET (OPEN-METEO) ==================== */
let weatherCacheData = null;
let activeWeatherCity = 'danang';

function decodeWeatherCode(code, isDay = 1) {
  const c = Number(code);
  if (c === 0) return { icon: isDay ? '☀️' : '🌙', label: isDay ? 'Trời quang nắng đẹp' : 'Đêm quang mây' };
  if (c === 1 || c === 2) return { icon: isDay ? '🌤️' : '🌙', label: 'Ít mây, dễ chịu' };
  if (c === 3) return { icon: '☁️', label: 'Nhiều mây mát mẻ' };
  if (c === 45 || c === 48) return { icon: '🌫️', label: 'Sương mù nhẹ' };
  if ((c >= 51 && c <= 57) || (c >= 61 && c <= 65) || (c >= 80 && c <= 82)) {
    return { icon: '🌧️', label: c >= 63 || c >= 81 ? 'Mưa rào' : 'Mưa nhỏ rải rác' };
  }
  if (c >= 95) return { icon: '⛈️', label: 'Có mưa dông' };
  return { icon: isDay ? '⛅' : '☁️', label: 'Có mây' };
}

function getWeatherTravelTip(current, todayRainProb) {
  const temp = Number(current?.temperature_2m ?? 26);
  const rain = Number(todayRainProb ?? 0);
  if (rain >= 60) {
    return '☔ Khả năng mưa cao hôm nay — nhớ mang ô nhỏ/áo mưa mỏng và ưu tiên lịch trình quán ăn, cà phê trong nhà hoặc bảo tàng.';
  }
  if (temp >= 33) {
    return '🧴 Trời khá nắng nóng — nên đi biển Mỹ Khê, Bà Nà hoặc dạo phố cổ vào sáng sớm (trước 9h) và chiều mát (sau 16h), mang kem chống nắng nhé.';
  }
  if (temp <= 21) {
    return '🧥 Thời tiết se lạnh cực dễ chịu — mang thêm áo khoác mỏng nếu đi Bà Nà Hills, Sơn Trà hoặc chạy xe buổi tối ven biển.';
  }
  return '✨ Thời tiết rất lý tưởng để đi biển, check-in Sơn Trà, dạo Phố Cổ Hội An và thưởng thức ẩm thực đường phố!';
}

function updateWeatherTopbarPill() {
  const iconEl = document.getElementById('weather-pill-icon');
  const tempEl = document.getElementById('weather-pill-temp');
  const cityEl = document.getElementById('weather-pill-city');
  if (!iconEl || !tempEl || !weatherCacheData) return;

  const cityData = weatherCacheData[activeWeatherCity] || weatherCacheData.danang;
  if (!cityData?.current) return;
  const meta = decodeWeatherCode(cityData.current.weather_code, cityData.current.is_day);
  const t = Math.round(Number(cityData.current.temperature_2m));
  iconEl.textContent = meta.icon;
  tempEl.textContent = `${t}°C`;
  if (cityEl) cityEl.textContent = activeWeatherCity === 'hoian' ? 'Hội An' : 'Đà Nẵng';
}

function renderWeatherModalBody() {
  const container = document.getElementById('weather-modal-content');
  if (!container) return;

  document.querySelectorAll('.weather-city-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.weatherCity === activeWeatherCity);
  });

  if (!weatherCacheData) {
    container.innerHTML = `<p class="form-hint">Đang tải dữ liệu thời tiết thực tế từ Open-Meteo...</p>`;
    return;
  }

  const cityData = weatherCacheData[activeWeatherCity] || weatherCacheData.danang;
  const cur = cityData?.current;
  const daily = cityData?.daily;
  if (!cur || !daily) {
    container.innerHTML = `<p class="form-hint">Chưa lấy được dữ liệu thời tiết lúc này. Hãy thử tải lại sau nhé.</p>`;
    return;
  }

  const meta = decodeWeatherCode(cur.weather_code, cur.is_day);
  const todayRain = daily.precipitation_probability_max?.[0] ?? 0;
  const tip = getWeatherTravelTip(cur, todayRain);
  const dayLabels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

  const forecastRows = (daily.time || [])
    .slice(0, 5)
    .map((dateStr, idx) => {
      const d = new Date(`${dateStr}T12:00:00`);
      const name = idx === 0 ? 'Hôm nay' : idx === 1 ? 'Ngày mai' : `${dayLabels[d.getDay()]} (${d.getDate()}/${d.getMonth() + 1})`;
      const dm = decodeWeatherCode(daily.weather_code?.[idx], 1);
      const rainPct = daily.precipitation_probability_max?.[idx] ?? 0;
      const tMin = Math.round(daily.temperature_2m_min?.[idx] ?? 22);
      const tMax = Math.round(daily.temperature_2m_max?.[idx] ?? 28);
      return `
        <div class="weather-day-row">
          <span class="weather-day-name">${name}</span>
          <span>${dm.icon}</span>
          <span class="weather-day-rain">💧 ${rainPct}%</span>
          <span class="weather-day-temps">${tMax}° <span>/ ${tMin}°</span></span>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="weather-now-card">
      <div class="weather-now-left">
        <span class="weather-now-emoji">${meta.icon}</span>
        <div>
          <div class="weather-now-temp">${Math.round(cur.temperature_2m)}°C</div>
          <div class="weather-now-desc">${meta.label}</div>
        </div>
      </div>
      <div class="weather-now-metrics">
        <span>Cảm giác như <strong>${Math.round(cur.apparent_temperature)}°C</strong></span>
        <span>Độ ẩm <strong>${Math.round(cur.relative_humidity_2m)}%</strong></span>
        <span>Gió <strong>${Math.round(cur.wind_speed_10m)} km/h</strong></span>
      </div>
    </div>
    <div class="weather-travel-tip">${tip}</div>
    <div class="weather-forecast-title">Dự báo 5 ngày tới · ${activeWeatherCity === 'hoian' ? 'TP. Hội An' : 'TP. Đà Nẵng'}</div>
    <div class="weather-forecast-list">${forecastRows}</div>
  `;
}

async function initLiveWeather() {
  const cached = loadJSON('phovavi_weather_v1', null);
  const now = Date.now();
  if (cached && cached.ts && now - cached.ts < 20 * 60 * 1000 && cached.data?.danang) {
    weatherCacheData = cached.data;
    updateWeatherTopbarPill();
    return;
  }

  try {
    const url =
      'https://api.open-meteo.com/v1/forecast?latitude=16.0544,15.8801&longitude=108.2022,108.3380&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Asia%2FBangkok&forecast_days=5';
    const res = await fetch(url);
    if (!res.ok) throw new Error('weather fetch failed');
    const json = await res.json();
    if (Array.isArray(json) && json.length >= 2) {
      weatherCacheData = { danang: json[0], hoian: json[1] };
      saveJSON('phovavi_weather_v1', { ts: now, data: weatherCacheData });
      updateWeatherTopbarPill();
      if (!document.getElementById('weather-modal')?.classList.contains('hidden')) {
        renderWeatherModalBody();
      }
    }
  } catch {
    if (cached?.data?.danang) {
      weatherCacheData = cached.data;
      updateWeatherTopbarPill();
    }
  }
}

function openWeatherModal() {
  const modal = document.getElementById('weather-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  renderWeatherModalBody();
  if (!weatherCacheData) initLiveWeather();
}

function closeWeatherModal() {
  const modal = document.getElementById('weather-modal');
  if (!modal) return;
  modal.classList.add('hidden');
  document.body.style.overflow = '';
}

/* ==================== V39: SPLIT BILL, SMART PACKING & TRAVEL PASSPORT ==================== */
function switchPlannerSubtab(sub) {
  state.plannerSubtab = sub || 'schedule';
  document.querySelectorAll('[data-planner-subtab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.plannerSubtab === state.plannerSubtab);
  });
  document.getElementById('planner-subview-schedule')?.classList.toggle('active', state.plannerSubtab === 'schedule');
  document.getElementById('planner-subview-expenses')?.classList.toggle('active', state.plannerSubtab === 'expenses');
  document.getElementById('planner-subview-packing')?.classList.toggle('active', state.plannerSubtab === 'packing');
  if (state.plannerSubtab === 'expenses') renderExpensesToolkit();
  if (state.plannerSubtab === 'packing') renderPackingToolkit();
}

function computeSettlements(members, items) {
  const balances = {};
  members.forEach((m) => (balances[m] = 0));
  let totalSpent = 0;

  items.forEach((it) => {
    const amt = Number(it.amount) || 0;
    if (amt <= 0) return;
    totalSpent += amt;
    const payer = members.includes(it.payer) ? it.payer : members[0];
    if (payer) balances[payer] = (balances[payer] || 0) + amt;
    const share = amt / Math.max(members.length, 1);
    members.forEach((m) => {
      balances[m] = (balances[m] || 0) - share;
    });
  });

  const debtors = [];
  const creditors = [];
  Object.entries(balances).forEach(([name, bal]) => {
    if (bal < -500) debtors.push({ name, amt: -bal });
    else if (bal > 500) creditors.push({ name, amt: bal });
  });
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);

  const transfers = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    if (pay >= 1000) {
      transfers.push({ from: debtors[i].name, to: creditors[j].name, amount: Math.round(pay / 1000) * 1000 });
    }
    debtors[i].amt -= pay;
    creditors[j].amt -= pay;
    if (debtors[i].amt < 500) i++;
    if (creditors[j].amt < 500) j++;
  }
  return { totalSpent, perPerson: members.length ? Math.round(totalSpent / members.length) : 0, transfers };
}

function renderExpensesToolkit() {
  if (!state.expenses || !Array.isArray(state.expenses.members)) {
    state.expenses = { members: ['Bạn', 'Minh', 'Lan'], items: [] };
  }
  const { members, items } = state.expenses;

  const membersEl = document.getElementById('expense-members-list');
  if (membersEl) {
    membersEl.innerHTML = members
      .map(
        (m, idx) => `
      <span class="member-chip">
        ${escapeHTML(m)}
        ${members.length > 1 ? `<button type="button" data-remove-member="${idx}" aria-label="Xóa ${escapeHTML(m)}">&times;</button>` : ''}
      </span>
    `
      )
      .join('');
    membersEl.querySelectorAll('[data-remove-member]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.expenses.members.splice(Number(btn.dataset.removeMember), 1);
        saveJSON(STORAGE_KEYS.expenses, state.expenses);
        renderExpensesToolkit();
      });
    });
  }

  const payerSel = document.getElementById('exp-payer');
  if (payerSel) {
    const prev = payerSel.value;
    payerSel.innerHTML = members.map((m) => `<option value="${escapeHTML(m)}">${escapeHTML(m)}</option>`).join('');
    if (members.includes(prev)) payerSel.value = prev;
  }

  const { totalSpent, perPerson, transfers } = computeSettlements(members, items);
  const sumEl = document.getElementById('expense-summary-line');
  if (sumEl) {
    sumEl.textContent = `Tổng chi: ${formatVND(totalSpent)} · Bình quân ${formatVND(perPerson)} / người (${members.length} người)`;
  }

  const settleEl = document.getElementById('expense-settlements');
  if (settleEl) {
    if (!items.length) {
      settleEl.innerHTML = `<p class="form-hint" style="margin:0;">Chưa có khoản chi nào — hãy ghi khoản đầu tiên (vd: Hải sản, Grab, vé tham quan) để tự động chia tiền!</p>`;
    } else if (!transfers.length) {
      settleEl.innerHTML = `<div class="settlement-row"><span>🎉 Mọi người đã chi đều nhau — không ai cần chuyển thêm!</span></div>`;
    } else {
      settleEl.innerHTML = transfers
        .map(
          (tr) => `
        <div class="settlement-row">
          <span><strong>${escapeHTML(tr.from)}</strong> → chuyển cho <strong>${escapeHTML(tr.to)}</strong></span>
          <span class="settlement-amount">${formatVND(tr.amount)}</span>
        </div>
      `
        )
        .join('');
    }
  }

  const listEl = document.getElementById('expense-items-list');
  if (listEl) {
    if (!items.length) {
      listEl.innerHTML = `<p class="form-hint">Danh sách khoản chi đang trống.</p>`;
    } else {
      listEl.innerHTML = items
        .map(
          (it, idx) => `
        <div class="expense-row">
          <div>
            <strong>${escapeHTML(it.title)}</strong>
            <div class="expense-row-meta">${escapeHTML(it.payer)} đã trả · ${escapeHTML(it.date || '')}</div>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            <strong>${formatVND(it.amount)}</strong>
            <button type="button" class="review-delete-btn" data-del-exp="${idx}">✕</button>
          </div>
        </div>
      `
        )
        .join('');
      listEl.querySelectorAll('[data-del-exp]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.expenses.items.splice(Number(btn.dataset.delExp), 1);
          saveJSON(STORAGE_KEYS.expenses, state.expenses);
          renderExpensesToolkit();
        });
      });
    }
  }
}

function getDefaultPackingItems() {
  const dn = weatherCacheData?.danang;
  const maxRain = Math.max(...(dn?.daily?.precipitation_probability_max || [0]));
  const maxTemp = Math.max(...(dn?.daily?.temperature_2m_max || [28]));
  const minTemp = Math.min(...(dn?.daily?.temperature_2m_min || [22]));

  const base = [
    { id: 'pk-id', text: 'CCCD / Hộ chiếu & Bằng lái xe máy (nếu thuê xe)', done: false, tag: 'Bắt buộc' },
    { id: 'pk-power', text: 'Sạc dự phòng, cáp sạc điện thoại & túi chống nước', done: false, tag: 'Thiết bị' },
    { id: 'pk-cash', text: 'Tiền mặt mệnh giá nhỏ (ăn vặt, gửi xe, vé phố cổ)', done: false, tag: 'Chi tiêu' },
    { id: 'pk-shoes', text: 'Giày thể thao / sandal êm chân (đi bộ Phố Cổ & Bà Nà)', done: false, tag: 'Trang phục' },
    { id: 'pk-swim', text: 'Đồ bơi & kính râm (Biển Mỹ Khê, An Bàng, Cửa Đại)', done: false, tag: 'Đi biển' },
    { id: 'pk-temple', text: 'Trang phục lịch sự qua gối (viếng Chùa Linh Ứng, Ngũ Hành Sơn)', done: false, tag: 'Di sản' },
  ];
  if (maxRain >= 45) {
    base.unshift({ id: 'pk-rain', text: 'Ô gấp nhỏ / Áo mưa mỏng & dép chống trượt (dự báo có mưa)', done: false, tag: '🌧️ Theo thời tiết' });
  }
  if (maxTemp >= 30) {
    base.unshift({ id: 'pk-sun', text: 'Kem chống nắng SPF50+, mũ rộng vành & áo khoác chống nắng', done: false, tag: '☀️ Theo thời tiết' });
  }
  if (minTemp <= 22) {
    base.unshift({ id: 'pk-jacket', text: 'Áo khoác gió mỏng (se lạnh buổi tối ven biển & Bà Nà Hills)', done: false, tag: '🧥 Theo thời tiết' });
  }
  return base;
}

function renderPackingToolkit() {
  if (!Array.isArray(state.packing) || !state.packing.length) {
    state.packing = getDefaultPackingItems();
    saveJSON(STORAGE_KEYS.packing, state.packing);
  }
  const dn = weatherCacheData?.danang;
  const noteEl = document.getElementById('packing-weather-note');
  if (noteEl && dn?.daily) {
    const maxRain = Math.max(...(dn.daily.precipitation_probability_max || [0]));
    const tMax = Math.round(Math.max(...(dn.daily.temperature_2m_max || [28])));
    const tMin = Math.round(Math.min(...(dn.daily.temperature_2m_min || [22])));
    noteEl.textContent = `Dự báo 5 ngày tới: ${tMin}°C – ${tMax}°C · Khả năng mưa cao nhất ${maxRain}% — danh sách đã tự gợi ý đồ phù hợp!`;
  }

  const doneCount = state.packing.filter((i) => i.done).length;
  const total = state.packing.length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  const pillEl = document.getElementById('packing-progress-pill');
  const fillEl = document.getElementById('packing-progress-fill');
  if (pillEl) pillEl.textContent = `${doneCount} / ${total} món (${pct}%)`;
  if (fillEl) fillEl.style.width = `${pct}%`;

  const bodyEl = document.getElementById('packing-checklist-body');
  if (!bodyEl) return;
  bodyEl.innerHTML = state.packing
    .map(
      (item, idx) => `
    <div class="packing-item ${item.done ? 'is-done' : ''}">
      <label>
        <input type="checkbox" data-toggle-pack="${idx}" ${item.done ? 'checked' : ''} />
        <span>${escapeHTML(item.text)}</span>
      </label>
      <div style="display:flex; align-items:center; gap:6px;">
        ${item.tag ? `<span class="packing-weather-tag">${escapeHTML(item.tag)}</span>` : ''}
        <button type="button" class="review-delete-btn" data-del-pack="${idx}">✕</button>
      </div>
    </div>
  `
    )
    .join('');

  bodyEl.querySelectorAll('[data-toggle-pack]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const idx = Number(cb.dataset.togglePack);
      if (state.packing[idx]) state.packing[idx].done = cb.checked;
      saveJSON(STORAGE_KEYS.packing, state.packing);
      renderPackingToolkit();
    });
  });
  bodyEl.querySelectorAll('[data-del-pack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.packing.splice(Number(btn.dataset.delPack), 1);
      saveJSON(STORAGE_KEYS.packing, state.packing);
      renderPackingToolkit();
    });
  });
}

function toggleCheckin(placeId) {
  const place = getPlaceById(placeId);
  if (!place) return;
  const idx = state.checkins.indexOf(placeId);
  if (idx >= 0) {
    state.checkins.splice(idx, 1);
    showToast(`Đã bỏ dấu check-in "${place.name}"`);
  } else {
    state.checkins.unshift(placeId);
    showToast(`🏅 Đã đóng dấu Hộ chiếu tại "${place.name}"!`);
  }
  saveJSON(STORAGE_KEYS.checkins, state.checkins);
  if (state.activeTab === 'journal') renderPersonalSection();
}

function getPassportBadges() {
  const checkedPlaces = state.checkins.map(getPlaceById).filter(Boolean);
  const foodCount = checkedPlaces.filter((p) => p.category === 'dac-san' || p.category === 'hai-san').length;
  const michelinCount = checkedPlaces.filter(isTrendingPlace).length;
  const cafeCount = checkedPlaces.filter((p) => p.category === 'cafe').length;
  const heritageCount = checkedPlaces.filter((p) => p.category === 'tham-quan').length;
  const beachCount = checkedPlaces.filter((p) => p.category === 'bien-thien-nhien').length;
  const totalCount = checkedPlaces.length;

  return [
    { icon: '🍜', title: 'Tín đồ Ẩm thực', desc: 'Check-in 3 quán Đặc sản / Hải sản', cur: foodCount, target: 3 },
    { icon: '🔥', title: 'Thợ săn Michelin & Hot MXH', desc: 'Check-in 2 quán Michelin / Viral', cur: michelinCount, target: 2 },
    { icon: '☕', title: 'Cà phê Chill Đà – Hội', desc: 'Check-in 2 quán Cà phê', cur: cafeCount, target: 2 },
    { icon: '🏮', title: 'Người yêu Di sản', desc: 'Check-in 2 điểm Tham quan / Di sản', cur: heritageCount, target: 2 },
    { icon: '🌊', title: 'Chạm nhịp Biển xanh', desc: 'Check-in 2 điểm Biển & Thiên nhiên', cur: beachCount, target: 2 },
    { icon: '🏆', title: 'Thổ địa Đà Nẵng – Hội An', desc: 'Chinh phục 10 địa điểm bất kỳ', cur: totalCount, target: 10 },
  ];
}

function renderPassportSection() {
  const badges = getPassportBadges();
  const unlockedCount = badges.filter((b) => b.cur >= b.target).length;
  const totalChecked = state.checkins.length;

  const rankEl = document.getElementById('passport-rank-title');
  const progEl = document.getElementById('passport-progress-text');
  if (rankEl) {
    rankEl.textContent =
      totalChecked >= 10
        ? '🏆 Thổ địa Đà Nẵng – Hội An'
        : totalChecked >= 5
          ? '🧭 Nhà thám hiểm Miền Trung'
          : totalChecked >= 1
            ? '🎒 Du khách Phố & Vị'
            : '🌱 Tân binh Miền Trung';
  }
  if (progEl) {
    progEl.textContent = `Đã đóng dấu ${totalChecked} địa điểm · Mở khóa ${unlockedCount} / ${badges.length} huy hiệu`;
  }

  const bGrid = document.getElementById('passport-badges-grid');
  if (bGrid) {
    bGrid.innerHTML = badges
      .map((b) => {
        const unlocked = b.cur >= b.target;
        const pct = Math.min(100, Math.round((b.cur / b.target) * 100));
        return `
        <div class="badge-card ${unlocked ? 'is-unlocked' : ''}">
          <div class="badge-card-icon">${b.icon} ${unlocked ? '✅' : ''}</div>
          <h4>${b.title}</h4>
          <p>${b.desc} (${Math.min(b.cur, b.target)}/${b.target})</p>
          <div class="badge-progress-bar"><div style="width:${pct}%"></div></div>
        </div>
      `;
      })
      .join('');
  }

  const cGrid = document.getElementById('passport-checkins-grid');
  const cEmpty = document.getElementById('passport-empty');
  const checkedPlaces = state.checkins.map(getPlaceById).filter(Boolean);
  if (cGrid && cEmpty) {
    if (!checkedPlaces.length) {
      cGrid.innerHTML = '';
      cEmpty.classList.remove('hidden');
    } else {
      cEmpty.classList.add('hidden');
      cGrid.innerHTML = checkedPlaces.map(buildPlaceCardHTML).join('');
      attachCardInteractions(cGrid);
    }
  }
}

function exportPassportAsImage() {
  const badges = getPassportBadges();
  const unlocked = badges.filter((b) => b.cur >= b.target);
  const checkedPlaces = state.checkins.map(getPlaceById).filter(Boolean);

  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, 1080, 1920);
  bg.addColorStop(0, '#1B1613');
  bg.addColorStop(0.5, '#2A201A');
  bg.addColorStop(1, '#16110E');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 1920);

  ctx.fillStyle = '#B84228';
  ctx.beginPath();
  ctx.roundRect(72, 92, 460, 56, 28);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 24px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('🏅 HỘ CHIẾU DU LỊCH · PHỐ & VỊ', 102, 128);

  ctx.fillStyle = '#FAF6F0';
  ctx.font = '700 58px "Playfair Display", Georgia, serif';
  ctx.fillText('Hành trình Đà Nẵng – Hội An', 72, 230);

  ctx.fillStyle = '#E5B267';
  ctx.font = '700 32px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText(`Đã check-in ${checkedPlaces.length} địa điểm · ${unlocked.length}/${badges.length} huy hiệu`, 72, 294);

  // Badges section
  let y = 370;
  ctx.fillStyle = '#C8BEB5';
  ctx.font = '700 24px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('BỘ SƯU TẬP HUY HIỆU', 72, y);
  y += 28;

  badges.forEach((b, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 72 + col * 480;
    const by = y + row * 150;
    const isOk = b.cur >= b.target;
    ctx.fillStyle = isOk ? 'rgba(217, 119, 6, 0.22)' : 'rgba(255, 255, 255, 0.05)';
    ctx.strokeStyle = isOk ? 'rgba(229, 178, 103, 0.7)' : 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, by, 456, 128, 22);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FAF6F0';
    ctx.font = '700 28px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(`${b.icon} ${b.title}`, x + 22, by + 54);
    ctx.fillStyle = isOk ? '#E5B267' : '#A89F96';
    ctx.font = '600 22px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText(isOk ? '✅ Đã mở khóa!' : `Tiến độ: ${b.cur}/${b.target}`, x + 22, by + 96);
  });

  // Checked-in places list
  let py = y + 485;
  ctx.fillStyle = '#C8BEB5';
  ctx.font = '700 24px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('DẤU MỘC CHECK-IN NỔI BẬT', 72, py);
  py += 34;

  const listToDraw = checkedPlaces.slice(0, 6);
  if (!listToDraw.length) {
    ctx.fillStyle = '#A89F96';
    ctx.font = '500 26px "Be Vietnam Pro", system-ui, sans-serif';
    ctx.fillText('Hãy check-in địa điểm đầu tiên trên Phố & Vị để đóng dấu nhé!', 72, py + 24);
  } else {
    listToDraw.forEach((p, idx) => {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.beginPath();
      ctx.roundRect(72, py + idx * 96, 936, 80, 18);
      ctx.fill();
      ctx.fillStyle = '#FAF6F0';
      ctx.font = '700 28px "Be Vietnam Pro", system-ui, sans-serif';
      const nm = p.name.length > 36 ? p.name.slice(0, 35) + '…' : p.name;
      ctx.fillText(`📍 ${nm}`, 98, py + idx * 96 + 50);
      ctx.fillStyle = '#E5B267';
      ctx.font = '600 22px "Be Vietnam Pro", system-ui, sans-serif';
      ctx.fillText(`★ ${getPlaceStats(p).rating}`, 900, py + idx * 96 + 50);
    });
  }

  // Footer
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.roundRect(72, 1730, 936, 118, 24);
  ctx.fill();
  ctx.fillStyle = '#FAF6F0';
  ctx.font = '700 28px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('Mở Hộ chiếu Du lịch Đà Nẵng – Hội An miễn phí tại:', 108, 1782);
  ctx.fillStyle = '#E5B267';
  ctx.font = '700 34px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.fillText('phovavi.com', 108, 1828);

  const link = document.createElement('a');
  link.href = canvas.toDataURL('image/png');
  link.download = 'ho-chieu-pho-va-vi.png';
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast('🏅 Đã lưu ảnh Hộ chiếu Du lịch "ho-chieu-pho-va-vi.png" — đăng Story khoe ngay!');
}

function initHeroSlideshow() {
  const slides = [...document.querySelectorAll('#hero-slideshow .hero-slide')];
  if (!slides.length) return;
  const captionEl = document.getElementById('hero-slide-caption');
  const counterEl = document.getElementById('hero-slide-counter');
  const badgeBtn = document.getElementById('hero-slide-badge');

  let currentIdx = 0;
  let timer = null;

  const showSlide = (nextIdx) => {
    const targetIdx = ((nextIdx % slides.length) + slides.length) % slides.length;
    slides.forEach((img, idx) => {
      img.classList.remove('is-active', 'kb-a', 'kb-b');
      if (idx === targetIdx) {
        // Force reflow so Ken Burns animation restarts smoothly
        void img.offsetWidth;
        img.classList.add('is-active', idx % 2 === 0 ? 'kb-a' : 'kb-b');
      }
    });
    currentIdx = targetIdx;
    if (captionEl) captionEl.textContent = slides[currentIdx].dataset.caption || '';
    if (counterEl) counterEl.textContent = `${currentIdx + 1}/${slides.length}`;
  };

  const startTimer = () => {
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (!document.hidden && state.activeTab === 'explore') {
        showSlide(currentIdx + 1);
      }
    }, 5500);
  };

  showSlide(0);
  startTimer();

  badgeBtn?.addEventListener('click', () => {
    showSlide(currentIdx + 1);
    startTimer();
  });
}

/* ==================== BOOTSTRAP & EVENTS ==================== */
function init() {
  trackAppEvent('visits');
  applyTheme(state.theme);
  initHeroSlideshow();
  renderEventNoticeBar();
  initLiveWeather();

  // Language switcher (VI / EN)
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lang = btn.dataset.lang === 'en' ? 'en' : 'vi';
      try {
        localStorage.setItem(STORAGE_KEYS.lang, state.lang);
      } catch {}
      applyLanguageUI();
      showToast(state.lang === 'en' ? 'Switched language to English' : 'Đã chuyển sang Tiếng Việt');
    });
  });

  // Hidden Admin shortcut: tap brand logo 5 times within 3s (or open ?admin=1) to open Google Maps / Supabase admin tools
  let adminTapCount = 0;
  let adminTapTimer = null;
  document.querySelector('.brand').addEventListener('click', (e) => {
    e.preventDefault();
    adminTapCount++;
    clearTimeout(adminTapTimer);
    if (adminTapCount >= 5) {
      adminTapCount = 0;
      openGmapsImportModal();
      showToast('Đã mở công cụ Quản trị (Nhập quán Google Maps & Supabase)');
      return;
    }
    adminTapTimer = setTimeout(() => {
      adminTapCount = 0;
    }, 2200);
    switchTab('explore');
  });

  // Cloud Config Modal close/actions (accessible from Admin modal)
  document.getElementById('close-cloud-modal').addEventListener('click', closeCloudModal);
  document.getElementById('cloud-modal').addEventListener('click', (e) => {
    if (e.target.id === 'cloud-modal') closeCloudModal();
  });

  document.getElementById('cloud-copy-sql-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
      showToast(
        state.lang === 'en'
          ? 'Copied Supabase SQL schema! Paste into Supabase SQL Editor.'
          : 'Đã sao chép mã SQL tạo bảng Supabase! Dán vào mục SQL Editor trên Supabase.'
      );
    } catch {
      showToast('Mở tệp supabase/schema.sql để sao chép mã SQL nhé.');
    }
  });

  document.getElementById('cloud-config-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = document.getElementById('sb-url-input').value.trim();
    const key = document.getElementById('sb-key-input').value.trim();
    if (!url || !key) {
      showToast(state.lang === 'en' ? 'Please enter both URL and Anon Key.' : 'Vui lòng nhập đủ Project URL và Anon Key.');
      return;
    }
    const saveBtn = document.getElementById('cloud-save-btn');
    saveBtn.disabled = true;
    try {
      await testSupabaseConnection(url, key);
      saveRuntimeSupabaseConfig(url, key);
      closeCloudModal();
      await initSharedBackend();
      showToast(
        state.lang === 'en'
          ? 'Connected to Supabase Cloud successfully!'
          : 'Kết nối Supabase thành công! Dữ liệu cộng đồng đang đồng bộ đám mây.'
      );
    } catch (err) {
      showToast(`Chưa kết nối được Supabase (${err.message}). Hãy kiểm tra URL, Key và đã chạy schema.sql chưa nhé.`);
    } finally {
      saveBtn.disabled = false;
    }
  });

  document.getElementById('cloud-disconnect-btn').addEventListener('click', async () => {
    clearRuntimeSupabaseConfig();
    closeCloudModal();
    await initSharedBackend();
    showToast(
      state.lang === 'en'
        ? 'Disconnected Supabase — switched back to SQLite / local.'
        : 'Đã ngắt kết nối Supabase — quay về SQLite / lưu cục bộ.'
    );
  });

  // Smart Trip Generator form
  const smartDaysInput = document.getElementById('smart-days');
  const smartBudgetInput = document.getElementById('smart-budget');

  const syncSmartChips = () => {
    const dVal = Number(smartDaysInput?.value || 2);
    document.querySelectorAll('#smart-days-chips .smart-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.days) === dVal);
    });
    const rawB = smartBudgetInput?.value?.trim();
    const bVal = rawB === '' ? 0 : Math.max(0, Number(rawB) || 0);
    const livePreview = document.getElementById('smart-budget-preview');
    if (livePreview) {
      livePreview.textContent = bVal > 0 ? formatVND(bVal) : (state.lang === 'en' ? 'Unlimited' : 'Không giới hạn');
    }
    document.querySelectorAll('#smart-budget-chips .smart-chip').forEach((c) => {
      c.classList.toggle('active', Number(c.dataset.budget) === bVal);
    });
  };

  smartDaysInput?.addEventListener('input', syncSmartChips);
  smartBudgetInput?.addEventListener('input', syncSmartChips);
  document.querySelectorAll('#smart-days-chips .smart-chip').forEach((c) => {
    c.addEventListener('click', () => {
      if (smartDaysInput) smartDaysInput.value = c.dataset.days;
      syncSmartChips();
    });
  });
  document.querySelectorAll('#smart-budget-chips .smart-chip').forEach((c) => {
    c.addEventListener('click', () => {
      if (smartBudgetInput) smartBudgetInput.value = c.dataset.budget;
      syncSmartChips();
    });
  });

  document.getElementById('smart-planner-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const daysCount = Math.max(1, Math.min(14, Math.round(Number(smartDaysInput?.value) || 2)));
    const rawBudget = smartBudgetInput?.value?.trim();
    const dailyBudget = rawBudget === '' ? 0 : Math.max(0, Number(rawBudget) || 0);
    const areaFocus = document.getElementById('smart-area').value || 'all';
    const pace = document.getElementById('smart-pace').value || 'active';
    const vibes = [...document.querySelectorAll('input[name="smart-vibe"]:checked')].map((el) => el.value);
    generateSmartItinerary({ daysCount, dailyBudget, areaFocus, pace, vibes });
  });

  // Shareable Link & Shared Banner
  document.getElementById('planner-share-link-btn').addEventListener('click', shareItineraryLink);
  document.getElementById('dismiss-shared-banner').addEventListener('click', () => {
    document.getElementById('shared-trip-banner').classList.add('hidden');
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {}
  });

  document.getElementById('theme-toggle-btn').addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    showToast(state.theme === 'dark' ? 'Đã bật giao diện tối (Đêm Đèn Lồng)' : 'Đã chuyển sang giao diện sáng');
  });

  // Navigation clicks
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-jump-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jumpTab));
  });

  // Hero & Contribute triggers
  document.getElementById('hero-cta-explore')?.addEventListener('click', () => {
    document.getElementById('explore-list-anchor')?.scrollIntoView({ behavior: 'smooth' });
  });
  document.getElementById('hero-cta-planner')?.addEventListener('click', () => switchTab('planner'));
  document.getElementById('hero-cta-contribute')?.addEventListener('click', openContributeModal);
  document.getElementById('topbar-contribute-btn')?.addEventListener('click', openContributeModal);
  document.getElementById('inline-contribute-btn')?.addEventListener('click', openContributeModal);

  // V46 Filter Drawer & Editorial Collections
  const filterDrawerBtn = document.getElementById('toggle-filter-drawer-btn');
  const filterDrawerPanel = document.getElementById('filter-drawer-panel');
  const setFilterDrawerOpen = (open) => {
    if (!filterDrawerPanel || !filterDrawerBtn) return;
    filterDrawerPanel.classList.toggle('hidden', !open);
    filterDrawerBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    filterDrawerBtn.classList.toggle('is-open', open);
  };
  filterDrawerBtn?.addEventListener('click', () => {
    setFilterDrawerOpen(filterDrawerPanel?.classList.contains('hidden'));
  });
  document.getElementById('close-filter-drawer-btn')?.addEventListener('click', () => setFilterDrawerOpen(false));
  document.getElementById('drawer-reset-btn')?.addEventListener('click', () => {
    resetExploreFilters();
    setFilterDrawerOpen(false);
  });

  document.querySelectorAll('#editorial-collections [data-collection]').forEach((tile) => {
    tile.addEventListener('click', () => {
      const col = tile.dataset.collection;
      if (col === 'planner') {
        switchTab('planner');
        return;
      }
      resetExploreFilters();
      if (col === 'trending') state.trendingOnly = true;
      else if (col === 'open') state.openNow = true;
      else if (col === 'budget') state.budgetOnly = true;
      renderExploreFilters();
      renderPlacesGrid();
    });
  });

  // Randomize the 4 editorial collection tile photos on every page load
  (function refreshEditorialCollectionPhotos() {
    const all = getAllPlaces().filter((p) => p && p.image);
    const usedImgs = new Set();
    const pickUnique = (pool, fallbackList) => {
      const candidates = pool.map((p) => p.image).filter((src) => src && !usedImgs.has(src));
      const source = candidates.length ? candidates : fallbackList.filter((src) => !usedImgs.has(src));
      if (!source.length) return fallbackList[0];
      const chosen = source[Math.floor(Math.random() * source.length)];
      usedImgs.add(chosen);
      return chosen;
    };

    const scenicPool = [
      'images/ba-na-golden-bridge.jpg?v=17',
      'images/hero-hoian.jpg?v=49',
      'images/cau-rong.jpg?v=17',
      'images/my-khe-beach.jpg?v=49',
      'images/chua-linh-ung.jpg?v=49',
      'images/dong-huyen-khong.jpg?v=50',
      'images/rung-dua-bay-mau.jpg?v=50',
      'images/vinwonders-nam-hoian.jpg?v=50',
      'images/dinh-ban-co.jpg?v=33',
    ];

    const pools = {
      trending: all.filter((p) => isTrendingPlace(p)),
      open: all.filter((p) => getOpenStatus(p.openHours).isOpen && (p.category === 'dac-san' || p.category === 'cafe' || p.category === 'hai-san')),
      budget: all.filter((p) => (Number(p.avgCost) || 0) > 0 && (Number(p.avgCost) || 0) <= 60000 && (p.category === 'dac-san' || p.category === 'cafe')),
      planner: all.filter((p) => p.category === 'tham-quan' || p.category === 'bien-thien-nhien'),
    };

    const fallbacks = {
      trending: ['images/mi-quang.jpg?v=17', 'images/cao-lau.jpg?v=17', 'images/hai-san-danang.jpg?v=17'],
      open: ['images/cafe-faifo.jpg?v=17', 'images/hero-hoian.jpg?v=49', 'images/banh-mi-phuong.jpg?v=17'],
      budget: ['images/banh-xeo.jpg?v=17', 'images/mi-quang.jpg?v=17', 'images/banh-mi-phuong.jpg?v=17'],
      planner: scenicPool,
    };

    document.querySelectorAll('#editorial-collections [data-collection]').forEach((tile) => {
      const col = tile.dataset.collection;
      const imgEl = tile.querySelector('img');
      if (!imgEl || !pools[col]) return;
      const nextSrc = col === 'planner'
        ? pickUnique(scenicPool.map((image) => ({ image })), scenicPool)
        : pickUnique(pools[col], fallbacks[col]);
      imgEl.onerror = () => {
        imgEl.onerror = null;
        imgEl.src = fallbacks[col][0];
      };
      imgEl.src = nextSrc;
    });
  })();

  // Auto-pan mini-map when switching area in contribute form
  document.getElementById('cp-area').addEventListener('change', (e) => {
    if (e.target.value === 'hoian') {
      setPickerCoords(15.8780, 108.3290, true);
    } else {
      setPickerCoords(16.0645, 108.2210, true);
    }
  });

  document.getElementById('pick-center-danang').addEventListener('click', () => {
    document.getElementById('cp-area').value = 'danang';
    setPickerCoords(16.0645, 108.2210, true);
  });

  document.getElementById('pick-center-hoian').addEventListener('click', () => {
    document.getElementById('cp-area').value = 'hoian';
    setPickerCoords(15.8780, 108.3290, true);
  });

  document.getElementById('pick-my-location').addEventListener('click', async () => {
    const capGeo = window.Capacitor?.Plugins?.Geolocation;
    if (capGeo?.getCurrentPosition) {
      try {
        const pos = await capGeo.getCurrentPosition({ enableHighAccuracy: true });
        setPickerCoords(pos.coords.latitude, pos.coords.longitude, true);
        showToast('Đã chấm ghim tại vị trí hiện tại của bạn');
        return;
      } catch {
        // Fallback to browser geolocation
      }
    }
    if (!navigator.geolocation) {
      showToast('Trình duyệt không hỗ trợ định vị GPS');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPickerCoords(pos.coords.latitude, pos.coords.longitude, true);
        showToast('Đã chấm ghim tại vị trí hiện tại của bạn');
      },
      () => {
        showToast('Không thể lấy vị trí — bạn hãy chạm trực tiếp lên bản đồ để chấm điểm nhé');
      }
    );
  });

  // Auto-compress preview when user picks a place photo
  const cpPhotoInput = document.getElementById('cp-photo');
  const cpPreviewBox = document.getElementById('cp-photo-preview-box');
  const cpPreviewImg = document.getElementById('cp-photo-preview-img');
  const cpPreviewInfo = document.getElementById('cp-photo-preview-info');

  const clearContributePhotoPreview = () => {
    pendingCompressedPhoto = null;
    cpPreviewBox?.classList.add('hidden');
    if (cpPreviewImg) cpPreviewImg.src = '';
    if (cpPreviewInfo) cpPreviewInfo.textContent = '';
  };

  cpPhotoInput?.addEventListener('change', async () => {
    const file = cpPhotoInput.files?.[0];
    if (!file) {
      clearContributePhotoPreview();
      return;
    }
    if (cpPreviewBox && cpPreviewInfo) {
      cpPreviewBox.classList.remove('hidden');
      cpPreviewInfo.textContent = 'Đang tự động nén ảnh...';
    }
    const result = await compressImageFile(file, { maxWidth: 960, maxHeight: 960, quality: 0.78 });
    if (result?.dataUrl) {
      pendingCompressedPhoto = result;
      if (cpPreviewImg) cpPreviewImg.src = result.dataUrl;
      if (cpPreviewInfo) {
        const dims = result.width && result.height ? ` (${result.width}×${result.height})` : '';
        cpPreviewInfo.textContent = `Đã nén nhẹ: ${result.originalKB} KB → ${result.compressedKB} KB${dims}`;
      }
    } else {
      clearContributePhotoPreview();
    }
  });

  // Contribute form submit
  document.getElementById('contribute-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!checkRateLimit('contribute', 45000)) return;
    const name = document.getElementById('cp-name').value.trim();
    const subtitle = document.getElementById('cp-subtitle').value.trim();
    const area = document.getElementById('cp-area').value;
    const category = document.getElementById('cp-category').value;
    const priceRange = document.getElementById('cp-price-range').value.trim() || '50.000đ';
    const avgCost = Number(document.getElementById('cp-avg-cost').value) || 50000;
    const address = document.getElementById('cp-address').value.trim();
    const openHours = document.getElementById('cp-hours').value.trim() || '07:00 – 21:00';
    const contributor = document.getElementById('cp-contributor').value.trim() || 'Thành viên cộng đồng';
    const lat = Number(document.getElementById('cp-lat').value) || (area === 'hoian' ? 15.878 : 16.0645);
    const lng = Number(document.getElementById('cp-lng').value) || (area === 'hoian' ? 108.329 : 108.221);
    const mustTryRaw = document.getElementById('cp-must-try').value.trim();
    const tip = document.getElementById('cp-tip').value.trim();
    const photoInput = document.getElementById('cp-photo');

    const checkedSlots = [...document.querySelectorAll('input[name="cp-slot"]:checked')].map((el) => el.value);
    const timeSlots = checkedSlots.length ? checkedSlots : ['sang', 'trua'];
    const slotLabels = { sang: 'Sáng', trua: 'Trưa', chieu: 'Chiều', toi: 'Tối' };

    if (!name || !subtitle || !address) return;

    const needsApproval = !state.isAdmin;
    const baseTags = ['Cộng đồng đề xuất', ...timeSlots.slice(0, 2).map((s) => slotLabels[s])];
    const finalTags = needsApproval ? [...baseTags, PENDING_TAG] : baseTags;

    let imageSrc = pendingCompressedPhoto?.dataUrl || null;
    if (!imageSrc && photoInput.files?.[0]) {
      const compressed = await compressImageFile(photoInput.files[0], { maxWidth: 960, maxHeight: 960, quality: 0.78 });
      imageSrc = compressed?.dataUrl || null;
    }

    const draftPlace = {
      id: 'user-place-' + Date.now(),
      isUserContributed: true,
      isCommunityShared: state.backendMode !== 'local',
      isPending: needsApproval,
      name,
      subtitle,
      area,
      areaLabel: area === 'hoian' ? 'TP. Hội An' : 'TP. Đà Nẵng',
      category,
      timeSlots,
      priceLevel: avgCost >= 200000 ? 3 : avgCost >= 80000 ? 2 : 1,
      priceRange,
      avgCost,
      rating: 5.0,
      reviewCount: 1,
      openHours,
      bestTime: timeSlots.map((s) => slotLabels[s]).join(' · '),
      address,
      coords: [lat, lng],
      image: imageSrc || DEFAULT_CATEGORY_IMAGES[category] || 'images/hero-hoian.jpg',
      tags: finalTags,
      mustTry: mustTryRaw ? mustTryRaw.split(',').map((s) => s.trim()).filter(Boolean) : [name],
      localTip: tip || 'Địa điểm do cộng đồng Phố & Vị đề xuất.',
      description: subtitle + (tip ? ` — ${tip}` : ''),
      contributor,
      reviews: [],
    };

    let savedPlace = draftPlace;
    try {
      savedPlace = await persistNewPlace(draftPlace);
      savedPlace.isPending = needsApproval;
    } catch {
      // Fallback to localStorage seamlessly
    }

    state.userPlaces.unshift(savedPlace);
    saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
    e.target.reset();
    clearContributePhotoPreview();
    setPickerCoords(16.0645, 108.2210, false);
    closeContributeModal();
    refreshAllViews();
    if (needsApproval) {
      showToast(`Đã gửi "${savedPlace.name}" thành công! Quán đang chờ quản trị viên duyệt.`);
    } else {
      showToast(`Đã đăng trực tiếp "${savedPlace.name}" lên kho dữ liệu cộng đồng!`);
    }
  });

  // Search & Sort + Live Autocomplete Dropdown
  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('search-clear');
  const searchSuggestions = document.getElementById('search-suggestions');

  const hideSearchSuggestions = () => {
    searchSuggestions?.classList.add('hidden');
  };

  const renderSearchSuggestions = () => {
    if (!searchSuggestions) return;
    const raw = searchInput.value.trim();
    if (!raw) {
      hideSearchSuggestions();
      return;
    }
    const q = normalizeText(raw);
    const matches = getFilteredPlaces().sort((a, b) => {
      const aName = normalizeText(a.name);
      const bName = normalizeText(b.name);
      const aScore = aName.startsWith(q) ? 0 : aName.includes(q) ? 1 : 2;
      const bScore = bName.startsWith(q) ? 0 : bName.includes(q) ? 1 : 2;
      return aScore - bScore;
    });

    if (!matches.length) {
      searchSuggestions.innerHTML = `<div class="search-sugg-empty">Không tìm thấy quán nào khớp "${escapeHTML(raw)}".</div>`;
      searchSuggestions.classList.remove('hidden');
      return;
    }

    const top = matches.slice(0, 6);
    searchSuggestions.innerHTML =
      top
        .map((p) => {
          const stats = getPlaceStats(p);
          const st = getOpenStatus(p.openHours);
          const fallbackImg = DEFAULT_CATEGORY_IMAGES[p.category] || 'images/hero-hoian.jpg';
          return `
            <button type="button" class="search-sugg-item" data-sugg-id="${escapeHTML(p.id)}">
              <img class="search-sugg-thumb" src="${p.image}" alt="${escapeHTML(p.name)}" onerror="this.onerror=null;this.src='${fallbackImg}';" />
              <div class="search-sugg-info">
                <div class="search-sugg-name">${escapeHTML(p.name)}</div>
                <div class="search-sugg-meta">★ ${stats.rating} · ${escapeHTML(p.areaLabel)} · ${escapeHTML(p.priceRange)}</div>
              </div>
              <span class="open-status-pill is-${st.statusClass}">● ${st.label}</span>
            </button>
          `;
        })
        .join('') +
      `<button type="button" class="search-sugg-footer" id="search-sugg-scroll-btn">Xem tất cả ${matches.length} kết quả bên dưới ↓</button>`;
    searchSuggestions.classList.remove('hidden');
  };

  searchInput.addEventListener('input', () => {
    state.search = searchInput.value;
    state.visibleCount = PAGE_SIZE;
    searchClear.classList.toggle('hidden', state.search.length === 0);
    renderPlacesGrid();
    renderSearchSuggestions();
  });

  searchInput.addEventListener('focus', () => {
    if (searchInput.value.trim()) renderSearchSuggestions();
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      hideSearchSuggestions();
      document.getElementById('results-count')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (e.key === 'Escape') {
      hideSearchSuggestions();
    }
  });

  searchSuggestions?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-sugg-id]');
    if (item) {
      hideSearchSuggestions();
      openPlaceModal(item.dataset.suggId);
      return;
    }
    if (e.target.closest('#search-sugg-scroll-btn')) {
      hideSearchSuggestions();
      document.getElementById('results-count')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-box')) hideSearchSuggestions();
  });

  searchClear.addEventListener('click', () => {
    state.search = '';
    state.visibleCount = PAGE_SIZE;
    searchInput.value = '';
    searchClear.classList.add('hidden');
    hideSearchSuggestions();
    renderPlacesGrid();
    searchInput.focus();
  });

  document.getElementById('sort-select').addEventListener('change', (e) => {
    state.sort = e.target.value;
    state.nearMe = false;
    renderExploreFilters();
    renderPlacesGrid();
  });

  // Quick filters: Open Now, >= 4.7★, Budget, Vegan, Late Night, Near Me
  document.getElementById('open-now-btn')?.addEventListener('click', () => {
    state.openNow = !state.openNow;
    state.visibleCount = PAGE_SIZE;
    renderExploreFilters();
    renderPlacesGrid();
  });

  document.getElementById('high-rated-btn').addEventListener('click', () => {
    state.minRating = state.minRating >= 4.7 ? 0 : 4.7;
    state.visibleCount = PAGE_SIZE;
    renderExploreFilters();
    renderPlacesGrid();
  });

  document.getElementById('budget-btn')?.addEventListener('click', () => {
    state.budgetOnly = !state.budgetOnly;
    state.visibleCount = PAGE_SIZE;
    renderExploreFilters();
    renderPlacesGrid();
  });

  document.getElementById('vegan-btn')?.addEventListener('click', () => {
    state.veganOnly = !state.veganOnly;
    state.visibleCount = PAGE_SIZE;
    renderExploreFilters();
    renderPlacesGrid();
  });

  document.getElementById('trending-btn')?.addEventListener('click', () => {
    state.trendingOnly = !state.trendingOnly;
    state.visibleCount = PAGE_SIZE;
    renderExploreFilters();
    renderPlacesGrid();
  });

  document.getElementById('late-night-btn')?.addEventListener('click', () => {
    state.lateNightOnly = !state.lateNightOnly;
    state.visibleCount = PAGE_SIZE;
    renderExploreFilters();
    renderPlacesGrid();
  });

  document.getElementById('near-me-btn').addEventListener('click', async () => {
    if (state.nearMe) {
      state.nearMe = false;
      renderExploreFilters();
      renderPlacesGrid();
      return;
    }

    const activateWithCoords = (lat, lng, fallbackNote = false) => {
      state.userLocation = { lat, lng };
      state.nearMe = true;
      state.visibleCount = PAGE_SIZE;
      renderExploreFilters();
      renderPlacesGrid();
      showToast(
        fallbackNote
          ? 'Đang sắp xếp theo khoảng cách từ trung tâm Cầu Rồng Đà Nẵng (bật GPS để tính chính xác vị trí của bạn).'
          : 'Đã sắp xếp các địa điểm gần vị trí hiện tại của bạn nhất!'
      );
    };

    const capGeo = window.Capacitor?.Plugins?.Geolocation;
    if (capGeo?.getCurrentPosition) {
      try {
        const pos = await capGeo.getCurrentPosition({ enableHighAccuracy: true });
        activateWithCoords(pos.coords.latitude, pos.coords.longitude);
        return;
      } catch {}
    }

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => activateWithCoords(pos.coords.latitude, pos.coords.longitude),
        () => activateWithCoords(16.0611, 108.2275, true),
        { timeout: 6000 }
      );
    } else {
      activateWithCoords(16.0611, 108.2275, true);
    }
  });

  document.getElementById('load-more-btn').addEventListener('click', () => {
    state.visibleCount += PAGE_SIZE;
    renderPlacesGrid();
  });

  document.getElementById('show-all-btn').addEventListener('click', () => {
    state.visibleCount = getAllPlaces().length;
    renderPlacesGrid();
  });

  // Customer-friendly Radar shortcut: jumps straight to Map & scans nearby OSM spots (zero API key!)
  document.getElementById('quick-radar-map-btn')?.addEventListener('click', () => {
    switchTab('map');
    setTimeout(() => scanNearbyOSM(), 320);
  });

  // Admin-only Google Maps Importer Modal events
  document.getElementById('gmaps-open-cloud-btn')?.addEventListener('click', () => {
    closeGmapsImportModal();
    openCloudModal();
  });
  document.getElementById('close-gmaps-import-modal').addEventListener('click', closeGmapsImportModal);
  document.getElementById('gmaps-import-modal').addEventListener('click', (e) => {
    if (e.target.id === 'gmaps-import-modal') closeGmapsImportModal();
  });
  document.getElementById('gmaps-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const apiKey = document.getElementById('gmaps-api-key').value.trim();
    const query = document.getElementById('gmaps-query').value.trim();
    const minRating = Number(document.getElementById('gmaps-min-rating').value) || 4.5;
    const minReviews = Number(document.getElementById('gmaps-min-reviews').value) || 200;
    if (!apiKey || !query) return;
    runGooglePlacesSearch(apiKey, query, minRating, minReviews);
  });
  document.getElementById('gmaps-clear-key-btn').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.gmapsKey);
    document.getElementById('gmaps-api-key').value = '';
    showToast('Đã xóa Google Maps API Key khỏi trình duyệt');
  });
  document.getElementById('gmaps-save-selected-btn').addEventListener('click', saveSelectedGmapsPlaces);

  document.getElementById('reset-filters-btn').addEventListener('click', resetExploreFilters);

  // Map filters & OSM scanner
  document.getElementById('map-scan-osm-btn').addEventListener('click', scanNearbyOSM);
  document.getElementById('map-area-select').addEventListener('change', (e) => {
    state.mapArea = e.target.value;
    state.mapRouteDay = null;
    renderMapRouteSelector();
    renderMapContent();
  });
  document.getElementById('map-category-select').addEventListener('change', (e) => {
    state.mapCategory = e.target.value;
    state.mapRouteDay = null;
    renderMapRouteSelector();
    renderMapContent();
  });
  document.getElementById('map-fit-all').addEventListener('click', () => {
    renderMapContent();
  });

  // Planner actions
  document.getElementById('day-title-input').addEventListener('input', (e) => {
    const day = state.trip[state.activeDayIndex];
    if (day) {
      day.title = e.target.value;
      saveTrip();
    }
  });

  document.getElementById('add-day-btn').addEventListener('click', () => {
    const nextNum = state.trip.length + 1;
    state.trip.push({
      day: nextNum,
      title: `Ngày ${nextNum}: Tự do khám phá & thưởng thức đặc sản`,
      items: [],
    });
    state.activeDayIndex = state.trip.length - 1;
    saveTrip();
    renderPlanner();
    showToast(`Đã thêm Ngày ${nextNum} vào lịch trình`);
  });

  document.getElementById('delete-day-btn').addEventListener('click', () => {
    if (state.trip.length <= 1) return;
    state.trip.splice(state.activeDayIndex, 1);
    state.trip.forEach((d, i) => {
      d.day = i + 1;
    });
    state.activeDayIndex = Math.max(0, state.activeDayIndex - 1);
    saveTrip();
    renderPlanner();
    showToast('Đã xóa ngày khỏi lịch trình');
  });

  document.getElementById('open-add-stop-btn').addEventListener('click', () => openAddTripModal());

  document.getElementById('planner-show-map-btn').addEventListener('click', () => {
    state.mapRouteDay = state.activeDayIndex;
    switchTab('map');
  });

  // V39: Planner subtabs (Schedule / Split Bill / Packing & Transport) + Passport export
  document.querySelectorAll('[data-planner-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => switchPlannerSubtab(btn.dataset.plannerSubtab));
  });

  document.getElementById('expense-add-member-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('expense-new-member');
    const name = inp?.value.trim();
    if (!name) return;
    if (!state.expenses.members.includes(name)) {
      state.expenses.members.push(name);
      saveJSON(STORAGE_KEYS.expenses, state.expenses);
      renderExpensesToolkit();
    }
    if (inp) inp.value = '';
  });

  document.getElementById('expense-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = document.getElementById('exp-title')?.value.trim();
    const amount = Number(document.getElementById('exp-amount')?.value || 0);
    const payer = document.getElementById('exp-payer')?.value || state.expenses.members[0] || 'Bạn';
    if (!title || amount <= 0) return;
    const now = new Date();
    const dStr = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}`;
    state.expenses.items.unshift({ id: 'exp-' + Date.now(), title, amount, payer, date: dStr });
    saveJSON(STORAGE_KEYS.expenses, state.expenses);
    e.target.reset();
    renderExpensesToolkit();
    showToast(`💸 Đã ghi khoản chi "${title}" (${formatVND(amount)})`);
  });

  document.getElementById('expense-copy-btn')?.addEventListener('click', async () => {
    const { members, items } = state.expenses;
    const { totalSpent, perPerson, transfers } = computeSettlements(members, items);
    const lines = [
      '💸 BẢNG CHIA TIỀN CHUYẾN ĐI ĐÀ NẴNG – HỘI AN (Phố & Vị)',
      `Tổng chi: ${formatVND(totalSpent)} · Bình quân: ${formatVND(perPerson)}/người (${members.length} người)`,
      '',
      '📋 KẾT QUẢ CHIA TIỀN:',
      ...(transfers.length
        ? transfers.map((t) => `- ${t.from} → chuyển ${t.to}: ${formatVND(t.amount)}`)
        : ['- Mọi người đã chi đều nhau!']),
      '',
      'Tạo miễn phí tại: https://phovavi.com',
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast('📋 Đã sao chép bảng chia tiền — dán thẳng vào nhóm Zalo nhé!');
    } catch {
      showToast('Không thể tự sao chép — hãy chụp màn hình gửi nhóm nhé!');
    }
  });

  document.getElementById('expense-clear-btn')?.addEventListener('click', () => {
    state.expenses.items = [];
    saveJSON(STORAGE_KEYS.expenses, state.expenses);
    renderExpensesToolkit();
    showToast('Đã xóa danh sách khoản chi.');
  });

  document.getElementById('packing-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('packing-new-item');
    const txt = inp?.value.trim();
    if (!txt) return;
    if (!Array.isArray(state.packing)) state.packing = getDefaultPackingItems();
    state.packing.unshift({ id: 'pk-' + Date.now(), text: txt, done: false, tag: 'Cá nhân' });
    saveJSON(STORAGE_KEYS.packing, state.packing);
    if (inp) inp.value = '';
    renderPackingToolkit();
  });

  document.getElementById('passport-export-btn')?.addEventListener('click', exportPassportAsImage);

  document.getElementById('close-events-modal')?.addEventListener('click', closeEventsModal);
  document.getElementById('events-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'events-modal') closeEventsModal();
  });

  document.getElementById('admin-event-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.isAdmin) return;
    const title = document.getElementById('ev-title')?.value.trim();
    const when = document.getElementById('ev-when')?.value.trim();
    const location = document.getElementById('ev-location')?.value.trim() || 'Đà Nẵng – Hội An';
    const endDate = document.getElementById('ev-end-date')?.value || '2099-12-31';
    const desc = document.getElementById('ev-desc')?.value.trim();
    const trafficNote = document.getElementById('ev-traffic')?.value.trim() || '';
    const badge = document.getElementById('ev-badge')?.value || '🎆 SỰ KIỆN LỚN';
    if (!title || !when || !desc) return;

    const btn = document.getElementById('ev-submit-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Đang đăng...';
    }

    const evRecord = {
      id: `ev-${Date.now()}`,
      name: title,
      subtitle: desc,
      area: location.toLowerCase().includes('hội an') ? 'hoian' : 'danang',
      areaLabel: location,
      category: 'tham-quan',
      timeSlots: ['toi'],
      priceLevel: 1,
      priceRange: 'Sự kiện',
      avgCost: 0,
      rating: 5,
      reviewCount: 0,
      openHours: when,
      bestTime: when,
      address: location,
      coords: [16.061, 108.227],
      image: 'images/cau-rong.jpg',
      tags: [EVENT_TAG, `badge:${badge}`, `end:${endDate}`, ...(trafficNote ? [`traffic:${trafficNote}`] : [])],
      mustTry: [],
      localTip: '',
      description: desc,
      reviews: [],
      isUserContributed: true,
    };

    try {
      await persistNewPlace(evRecord);
    } catch {}
    state.userPlaces.unshift(evRecord);
    saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
    e.target.reset();
    if (btn) {
      btn.disabled = false;
      btn.textContent = '+ Đăng sự kiện ngay';
    }
    renderAdminEventsList();
    renderEventNoticeBar();
    showToast(`🎉 Đã đăng sự kiện "${title}" lên trang chủ cho mọi người!`);
  });

  document.getElementById('lightbox-close')?.addEventListener('click', closeMediaLightbox);
  document.getElementById('media-lightbox')?.addEventListener('click', (e) => {
    if (e.target.id === 'media-lightbox') closeMediaLightbox();
  });
  document.getElementById('lightbox-prev')?.addEventListener('click', () => {
    if (!lightboxItems.length) return;
    lightboxIdx = (lightboxIdx - 1 + lightboxItems.length) % lightboxItems.length;
    renderLightboxSlide();
  });
  document.getElementById('lightbox-next')?.addEventListener('click', () => {
    if (!lightboxItems.length) return;
    lightboxIdx = (lightboxIdx + 1) % lightboxItems.length;
    renderLightboxSlide();
  });

  document.getElementById('weather-pill-btn')?.addEventListener('click', openWeatherModal);
  document.getElementById('close-weather-modal')?.addEventListener('click', closeWeatherModal);
  document.getElementById('weather-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'weather-modal') closeWeatherModal();
  });
  document.querySelectorAll('.weather-city-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeWeatherCity = btn.dataset.weatherCity === 'hoian' ? 'hoian' : 'danang';
      updateWeatherTopbarPill();
      renderWeatherModalBody();
    });
  });

  document.getElementById('random-pick-btn')?.addEventListener('click', openRandomModal);
  document.getElementById('footer-random-btn')?.addEventListener('click', openRandomModal);
  document.getElementById('close-random-modal')?.addEventListener('click', closeRandomModal);
  document.getElementById('random-spin-btn')?.addEventListener('click', spinRandomPlace);
  document.getElementById('random-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'random-modal') closeRandomModal();
  });

  document.getElementById('planner-export-image-btn')?.addEventListener('click', exportItineraryAsImage);
  document.getElementById('planner-print-btn').addEventListener('click', buildPrintableSheetAndPrint);
  document.getElementById('planner-copy-btn').addEventListener('click', copyItineraryToClipboard);
  document.getElementById('planner-export-json-btn').addEventListener('click', exportBackupJSON);
  document.getElementById('planner-import-json-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) importBackupJSON(file);
    e.target.value = '';
  });

  // Add Trip Modal Form
  document.getElementById('add-trip-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const placeId = document.getElementById('trip-pick-place').value;
    const dayIdx = Number(document.getElementById('trip-pick-day').value);
    const time = document.getElementById('trip-pick-time').value;
    const note = document.getElementById('trip-pick-note').value.trim();

    const targetDay = state.trip[dayIdx];
    const place = getPlaceById(placeId);
    if (!targetDay || !place) return;

    targetDay.items.push({
      uid: 'trip-' + Date.now(),
      placeId,
      time,
      note: note || `Khám phá & thưởng thức tại ${place.name}`,
    });

    targetDay.items.sort((a, b) => a.time.localeCompare(b.time));
    state.activeDayIndex = dayIdx;
    saveTrip();
    closeAddTripModal();
    if (state.activeTab === 'planner') renderPlanner();
    showToast(`Đã thêm "${place.name}" vào Ngày ${targetDay.day}`);
  });

  // Personal subtabs
  document.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.personalSubtab = btn.dataset.subtab;
      renderPersonalSection();
    });
  });

  document.getElementById('journal-date').value = new Date().toISOString().slice(0, 10);

  document.getElementById('journal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = document.getElementById('journal-title').value.trim();
    const date = document.getElementById('journal-date').value;
    const placeId = document.getElementById('journal-place').value;
    const mood = document.getElementById('journal-mood').value;
    const rating = Number(document.getElementById('journal-rating').value);
    const content = document.getElementById('journal-content').value.trim();
    const photoInput = document.getElementById('journal-photo');

    if (!title || !content) return;

    const finalizeEntry = (photoDataUrl = null) => {
      state.journal.unshift({
        id: 'j-' + Date.now(),
        title,
        date,
        placeId,
        mood,
        rating,
        content,
        photo: photoDataUrl,
      });
      saveJSON(STORAGE_KEYS.journal, state.journal);
      e.target.reset();
      document.getElementById('journal-date').value = new Date().toISOString().slice(0, 10);
      renderPersonalSection();
      showToast('Đã lưu kỷ niệm vào nhật ký hành trình!');
    };

    const file = photoInput.files?.[0];
    if (file) {
      compressImageFile(file, { maxWidth: 960, maxHeight: 960, quality: 0.78 }).then((res) =>
        finalizeEntry(res?.dataUrl || null)
      );
    } else {
      finalizeEntry(null);
    }
  });

  // Suggest Edit Modal Controls & Photo Compression
  const sePhotoInput = document.getElementById('se-photo');
  const sePreviewBox = document.getElementById('se-photo-preview-box');
  const sePreviewImg = document.getElementById('se-photo-preview-img');
  const sePreviewInfo = document.getElementById('se-photo-preview-info');

  sePhotoInput?.addEventListener('change', async () => {
    const file = sePhotoInput.files?.[0];
    if (!file) {
      pendingEditCompressedPhoto = null;
      sePreviewBox?.classList.add('hidden');
      return;
    }
    if (sePreviewBox && sePreviewInfo) {
      sePreviewBox.classList.remove('hidden');
      sePreviewInfo.textContent = 'Đang tự động nén ảnh...';
    }
    const result = await compressImageFile(file, { maxWidth: 960, maxHeight: 960, quality: 0.78 });
    if (result?.dataUrl) {
      pendingEditCompressedPhoto = result;
      if (sePreviewImg) sePreviewImg.src = result.dataUrl;
      if (sePreviewInfo) {
        const dims = result.width && result.height ? ` (${result.width}×${result.height})` : '';
        sePreviewInfo.textContent = `Đã nén nhẹ: ${result.originalKB} KB → ${result.compressedKB} KB${dims}`;
      }
    } else {
      pendingEditCompressedPhoto = null;
      sePreviewBox?.classList.add('hidden');
    }
  });

  document.getElementById('close-suggest-edit-modal')?.addEventListener('click', closeSuggestEditModal);
  document.getElementById('suggest-edit-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'suggest-edit-modal') closeSuggestEditModal();
  });

  document.getElementById('suggest-edit-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!checkRateLimit('edit', 45000)) return;
    const targetId = document.getElementById('se-target-id').value;
    const original = getPlaceById(targetId);
    if (!original) return;

    const subtitle = document.getElementById('se-subtitle').value.trim() || original.subtitle;
    const priceRange = document.getElementById('se-price-range').value.trim() || original.priceRange;
    const openHours = document.getElementById('se-hours').value.trim() || original.openHours;
    const address = document.getElementById('se-address').value.trim() || original.address;
    const localTip = document.getElementById('se-tip').value.trim();
    const contributor = document.getElementById('se-contributor').value.trim() || 'Thành viên cộng đồng';

    let newImage = pendingEditCompressedPhoto?.dataUrl || null;
    if (!newImage && sePhotoInput?.files?.[0]) {
      const compressed = await compressImageFile(sePhotoInput.files[0], { maxWidth: 960, maxHeight: 960, quality: 0.78 });
      newImage = compressed?.dataUrl || null;
    }

    const updates = {
      image: newImage || original.image,
      subtitle,
      priceRange,
      openHours,
      address,
      localTip: localTip || original.localTip || '',
      description: subtitle + (localTip ? ` — ${localTip}` : ''),
      contributor,
    };

    if (state.isAdmin) {
      await applyPlaceUpdate(original, updates);
      pendingEditCompressedPhoto = null;
      closeSuggestEditModal();
      refreshAllViews();
      showToast(`Đã cập nhật trực tiếp ảnh & thông tin cho "${original.name}"!`);
      return;
    }

    const proposal = {
      ...original,
      ...updates,
      id: 'edit-' + Date.now(),
      isUserContributed: true,
      isCommunityShared: state.backendMode !== 'local',
      isBulkCatalog: false,
      isGoogleTop: false,
      isPending: true,
      editTargetId: original.id,
      tags: ['Đề xuất cập nhật', PENDING_TAG, EDIT_TAG_PREFIX + original.id],
    };

    let savedProposal = proposal;
    try {
      savedProposal = await persistNewPlace(proposal);
      savedProposal.isPending = true;
      savedProposal.editTargetId = original.id;
    } catch {
      // Fallback to localStorage
    }

    state.userPlaces.unshift(savedProposal);
    saveJSON(STORAGE_KEYS.userPlaces, state.userPlaces);
    pendingEditCompressedPhoto = null;
    closeSuggestEditModal();
    refreshAllViews();
    showToast(`Đã gửi đề xuất cập nhật cho "${original.name}"! Chờ quản trị viên duyệt.`);
  });

  // Admin Moderation Modal Controls
  document.getElementById('open-admin-btn')?.addEventListener('click', openAdminModal);
  document.getElementById('close-admin-modal')?.addEventListener('click', closeAdminModal);
  document.getElementById('admin-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'admin-modal') closeAdminModal();
  });

  document.getElementById('admin-pin-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const pinInput = document.getElementById('admin-pin-input');
    const entered = (pinInput?.value || '').trim();
    if (entered === ADMIN_PIN) {
      state.isAdmin = true;
      try {
        localStorage.setItem(STORAGE_KEYS.adminUnlocked, '1');
      } catch {}
      if (pinInput) pinInput.value = '';
      renderAdminPanel();
      updateAdminPendingBadge();
      showToast('Đã mở khóa chế độ Quản trị viên!');
    } else {
      showToast('Mã PIN quản trị không đúng.');
      pinInput?.focus();
    }
  });

  document.getElementById('admin-lock-btn')?.addEventListener('click', () => {
    state.isAdmin = false;
    try {
      localStorage.removeItem(STORAGE_KEYS.adminUnlocked);
    } catch {}
    renderAdminPanel();
    updateAdminPendingBadge();
    showToast('Đã khóa chế độ Quản trị viên.');
  });

  document.getElementById('admin-refresh-btn')?.addEventListener('click', async () => {
    await initSharedBackend();
    renderAdminPanel();
    showToast('Đã làm mới danh sách chờ duyệt.');
  });

  document.getElementById('admin-pending-list')?.addEventListener('click', async (e) => {
    const approveBtn = e.target.closest('[data-approve-place]');
    if (approveBtn) {
      approveBtn.disabled = true;
      await approvePendingPlace(approveBtn.dataset.approvePlace);
      return;
    }
    const rejectBtn = e.target.closest('[data-reject-place]');
    if (rejectBtn) {
      rejectBtn.disabled = true;
      await rejectPendingPlace(rejectBtn.dataset.rejectPlace);
    }
  });

  // Modal Close Controls
  document.getElementById('close-place-modal').addEventListener('click', closePlaceModal);
  document.getElementById('place-modal').addEventListener('click', (e) => {
    if (e.target.id === 'place-modal') closePlaceModal();
  });

  document.getElementById('close-add-trip-modal').addEventListener('click', closeAddTripModal);
  document.getElementById('add-trip-modal').addEventListener('click', (e) => {
    if (e.target.id === 'add-trip-modal') closeAddTripModal();
  });

  document.getElementById('close-contribute-modal').addEventListener('click', closeContributeModal);
  document.getElementById('contribute-modal').addEventListener('click', (e) => {
    if (e.target.id === 'contribute-modal') closeContributeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePlaceModal();
      closeAddTripModal();
      closeContributeModal();
      closeCloudModal();
      closeGmapsImportModal();
      closeAdminModal();
      closeSuggestEditModal();
    }
  });

  // PWA Service Worker registration & Install App flow
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js?v=28', { updateViaCache: 'none' })
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {});
    });
  }

  const installBtn = document.getElementById('install-pwa-btn');
  const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());
  const isStandalone =
    isNativeApp ||
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  if (isStandalone && installBtn) {
    installBtn.classList.add('hidden');
  }

  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredInstallPrompt = ev;
    installBtn?.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installBtn?.classList.add('hidden');
    showToast(
      state.lang === 'en'
        ? 'Phố & Vị installed on your home screen!'
        : 'Đã cài Phố & Vị lên màn hình chính thành công!'
    );
  });

  installBtn?.addEventListener('click', async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        deferredInstallPrompt = null;
      }
      return;
    }
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    if (isIOS) {
      showToast(
        state.lang === 'en'
          ? 'On iPhone/iPad: tap Share (↑) → "Add to Home Screen".'
          : 'Trên iPhone/iPad: chạm nút Chia sẻ (↑) ở Safari → chọn "Thêm vào MH chính".'
      );
    } else {
      showToast(
        state.lang === 'en'
          ? 'Open browser menu (⋮) → "Install app" or "Add to Home screen" (works on HTTPS).'
          : 'Bấm menu trình duyệt (⋮) → "Cài đặt ứng dụng" hoặc "Thêm vào màn hình chính" (tự bật khi đưa lên HTTPS).'
      );
    }
  });

  // Initial render + Shared backend sync + Shared URL trip / Admin check
  applyLanguageUI();
  initSharedBackend().finally(() => {
    loadSharedTripFromURL();
    if (new URLSearchParams(window.location.search).get('admin') === '1') {
      openGmapsImportModal();
    }
  });
}

init();
