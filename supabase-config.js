/**
 * Phố & Vị — Cấu hình kết nối Supabase (Cloud Multi-User Sync)
 *
 * Bạn có thể cấu hình bằng 1 trong 2 cách:
 * - Cách 1 (để deploy cố định lên Internet): điền trực tiếp `url` và `anonKey` bên dưới.
 * - Cách 2 (dùng thử ngay trên trình duyệt): nhấn vào nhãn trạng thái đồng bộ trên app
 *   và dán Project URL + Anon Key vào khung Cài đặt Supabase.
 */

const RUNTIME_KEY = 'phovavi_supabase_runtime_v1';

export const PENDING_TAG = '__pending__';
export const EVENT_TAG = '__event__';
export const EDIT_TAG_PREFIX = '__edit__:';
export const REVIEW_PHOTO_MARKER = '\n[[PHOTO:';
export const REVIEW_MEDIA_MARKER = '\n[[MEDIA:';
export const STORAGE_BUCKET = 'pho-va-vi-photos';
export const ADMIN_PIN = '2026';

export function parseReviewContent(rawText) {
  const str = String(rawText || '');
  const mediaIdx = str.indexOf(REVIEW_MEDIA_MARKER);
  if (mediaIdx !== -1) {
    const text = str.slice(0, mediaIdx).trim();
    const rest = str.slice(mediaIdx + REVIEW_MEDIA_MARKER.length);
    const endIdx = rest.lastIndexOf(']]');
    const jsonRaw = endIdx !== -1 ? rest.slice(0, endIdx).trim() : '';
    let media = [];
    try {
      const parsed = JSON.parse(jsonRaw);
      if (Array.isArray(parsed)) {
        media = parsed.filter(
          (m) =>
            m &&
            typeof m.url === 'string' &&
            (m.url.startsWith('https://') || m.url.startsWith('http://') || m.url.startsWith('data:image/'))
        );
      }
    } catch {}
    const firstImg = media.find((m) => m.type !== 'video')?.url || null;
    return { text, photo: firstImg, media };
  }

  const idx = str.indexOf(REVIEW_PHOTO_MARKER);
  if (idx === -1) return { text: str, photo: null, media: [] };
  const text = str.slice(0, idx).trim();
  const rest = str.slice(idx + REVIEW_PHOTO_MARKER.length);
  const endIdx = rest.indexOf(']]');
  const photo = endIdx !== -1 ? rest.slice(0, endIdx).trim() : null;
  const isValidPhoto =
    photo && (photo.startsWith('https://') || photo.startsWith('http://') || photo.startsWith('data:image/'));
  const validPhoto = isValidPhoto ? photo : null;
  return {
    text,
    photo: validPhoto,
    media: validPhoto ? [{ type: 'image', url: validPhoto }] : [],
  };
}

function dataUrlToBlob(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const binStr = atob(m[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  return { blob: new Blob([bytes], { type: mime }), mime, ext };
}

export async function sbUploadMediaBlob(blob, mime = 'application/octet-stream', ext = 'bin', folder = 'reviews', prefix = 'media') {
  const cfg = getActiveSupabaseConfig();
  if (!cfg.url || !cfg.anonKey || !blob) return null;
  const safePrefix = String(prefix || 'media').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'media';
  const safeFolder = String(folder || 'reviews').replace(/[^a-zA-Z0-9_-]/g, '') || 'reviews';
  const safeExt = String(ext || 'bin').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'bin';
  const path = `${safeFolder}/${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${safeExt}`;

  const headers = {
    apikey: cfg.anonKey,
    'Content-Type': mime || 'application/octet-stream',
    'x-upsert': 'true',
  };
  if (cfg.anonKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${cfg.anonKey}`;
  }

  try {
    const res = await fetch(`${cfg.url}/storage/v1/object/${STORAGE_BUCKET}/${path}`, {
      method: 'POST',
      headers,
      body: blob,
    });
    if (!res.ok) return null;
    return `${cfg.url}/storage/v1/object/public/${STORAGE_BUCKET}/${path}`;
  } catch {
    return null;
  }
}

export async function sbUploadImage(dataUrl, folder = 'uploads', prefix = 'img') {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return null;
  }
  const cfg = getActiveSupabaseConfig();
  if (!cfg.url || !cfg.anonKey) return null;
  const parsed = dataUrlToBlob(dataUrl);
  if (!parsed) return null;

  const safePrefix = String(prefix || 'img').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'img';
  const safeFolder = String(folder || 'uploads').replace(/[^a-zA-Z0-9_-]/g, '') || 'uploads';
  const path = `${safeFolder}/${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${parsed.ext}`;

  const headers = {
    apikey: cfg.anonKey,
    'Content-Type': parsed.mime,
    'x-upsert': 'true',
  };
  if (cfg.anonKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${cfg.anonKey}`;
  }

  try {
    const res = await fetch(`${cfg.url}/storage/v1/object/${STORAGE_BUCKET}/${path}`, {
      method: 'POST',
      headers,
      body: parsed.blob,
    });
    if (!res.ok) return null;
    return `${cfg.url}/storage/v1/object/public/${STORAGE_BUCKET}/${path}`;
  } catch {
    return null;
  }
}

export const SUPABASE_CONFIG = {
  url: 'https://lvipqrhooojksuqowiru.supabase.co',
  anonKey: 'sb_publishable_MiVkf8ZLNyEIlSIrRChuLQ_4-54__iH',
};

export function getActiveSupabaseConfig() {
  if (SUPABASE_CONFIG.url?.trim() && SUPABASE_CONFIG.anonKey?.trim()) {
    return {
      url: SUPABASE_CONFIG.url.trim().replace(/\/+$/, ''),
      anonKey: SUPABASE_CONFIG.anonKey.trim(),
      source: 'file',
    };
  }
  try {
    const raw = localStorage.getItem(RUNTIME_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.url?.trim() && parsed?.anonKey?.trim()) {
        return {
          url: parsed.url.trim().replace(/\/+$/, ''),
          anonKey: parsed.anonKey.trim(),
          source: 'runtime',
        };
      }
    }
  } catch {}
  return { url: '', anonKey: '', source: 'none' };
}

export function saveRuntimeSupabaseConfig(url, anonKey) {
  try {
    localStorage.setItem(
      RUNTIME_KEY,
      JSON.stringify({ url: url.trim().replace(/\/+$/, ''), anonKey: anonKey.trim() })
    );
  } catch {}
}

export function clearRuntimeSupabaseConfig() {
  try {
    localStorage.removeItem(RUNTIME_KEY);
  } catch {}
}

export function isSupabaseConfigured() {
  const cfg = getActiveSupabaseConfig();
  return Boolean(cfg.url && cfg.anonKey);
}

function supabaseHeaders(anonKey, extra = {}) {
  const headers = {
    apikey: anonKey,
    'Content-Type': 'application/json',
    ...extra,
  };
  // Legacy anon JWT keys require Bearer auth; new sb_publishable_ keys authenticate via apikey header
  if (anonKey && anonKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${anonKey}`;
  }
  return headers;
}

export async function testSupabaseConnection(url, anonKey) {
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = anonKey.trim();
  const res = await fetch(`${cleanUrl}/rest/v1/places?select=id&limit=1`, {
    headers: supabaseHeaders(cleanKey),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}`);
  }
  return true;
}

export async function sbListPlaces() {
  const cfg = getActiveSupabaseConfig();
  const res = await fetch(`${cfg.url}/rest/v1/places?select=*&order=created_at.desc&limit=1000`, {
    headers: supabaseHeaders(cfg.anonKey),
  });
  if (!res.ok) throw new Error('Supabase list places failed');
  const rows = await res.json();
  return rows.map((row) => {
    const isBulkOsm = String(row.id || '').startsWith('osm-');
    const isGmap = String(row.id || '').startsWith('gmap-');
    // Parse Google rating from contributor string like "Google Maps (4.8★)" if present
    const gMatch = String(row.contributor || '').match(/(\d(?:\.\d)?)★/);
    const revMatch = String(row.subtitle || '').match(/\(([\d.,]+)\s*đánh giá/i);
    const derivedRating = gMatch ? Number(gMatch[1]) : isBulkOsm ? 4.5 : 4.9;
    const derivedCount = revMatch
      ? Number(revMatch[1].replace(/[.,]/g, '')) || 100
      : isBulkOsm
      ? 12
      : 1;
    const tagsList = Array.isArray(row.tags) ? row.tags : ['Cộng đồng đề xuất'];
    const isPending = tagsList.includes(PENDING_TAG);
    const editTag = tagsList.find((t) => typeof t === 'string' && t.startsWith(EDIT_TAG_PREFIX));
    const editTargetId = editTag ? editTag.slice(EDIT_TAG_PREFIX.length) : null;
    return {
      id: row.id,
      isUserContributed: !isBulkOsm && !isGmap,
      isCommunityShared: true,
      isBulkCatalog: isBulkOsm || isGmap,
      isGoogleTop: isGmap,
      isPending,
      editTargetId,
      name: row.name,
      subtitle: row.subtitle,
      area: row.area,
      areaLabel: row.area_label,
      category: row.category,
      timeSlots: Array.isArray(row.time_slots) ? row.time_slots : ['sang', 'trua'],
      priceLevel: row.price_level || 1,
      priceRange: row.price_range,
      avgCost: row.avg_cost || 50000,
      rating: derivedRating,
      reviewCount: derivedCount,
      openHours: row.open_hours,
      bestTime: row.best_time,
      address: row.address,
      coords: [row.lat, row.lng],
      image: row.image,
      tags: tagsList,
      mustTry: Array.isArray(row.must_try) ? row.must_try : [row.name],
      localTip: row.local_tip || '',
      description: row.description || row.subtitle,
      contributor: row.contributor || 'Cộng đồng',
      reviews: [],
    };
  });
}

export async function sbCreatePlace(place) {
  const cfg = getActiveSupabaseConfig();
  const id = place.id || `sb-${Date.now()}`;
  const body = {
    id,
    name: place.name,
    subtitle: place.subtitle,
    area: place.area,
    area_label: place.areaLabel,
    category: place.category,
    time_slots: place.timeSlots,
    price_level: place.priceLevel,
    price_range: place.priceRange,
    avg_cost: place.avgCost,
    open_hours: place.openHours,
    best_time: place.bestTime,
    address: place.address,
    lat: place.coords[0],
    lng: place.coords[1],
    image: place.image,
    tags: place.tags,
    must_try: place.mustTry,
    local_tip: place.localTip,
    description: place.description,
    contributor: place.contributor || 'Cộng đồng',
  };

  if (typeof body.image === 'string' && body.image.startsWith('data:image/')) {
    const uploadedUrl = await sbUploadImage(body.image, 'places', id);
    if (uploadedUrl) {
      body.image = uploadedUrl;
    }
  }

  const res = await fetch(`${cfg.url}/rest/v1/places`, {
    method: 'POST',
    headers: supabaseHeaders(cfg.anonKey, { Prefer: 'return=representation' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Supabase insert place failed');
  return { ...place, id, image: body.image, isUserContributed: true, isCommunityShared: true };
}

export async function sbDeletePlace(placeId) {
  const cfg = getActiveSupabaseConfig();
  const res = await fetch(`${cfg.url}/rest/v1/places?id=eq.${encodeURIComponent(placeId)}`, {
    method: 'DELETE',
    headers: supabaseHeaders(cfg.anonKey),
  });
  if (!res.ok) throw new Error('Supabase delete place failed');
}

export async function sbApprovePlace(place) {
  const cfg = getActiveSupabaseConfig();
  const cleanTags = (place.tags || []).filter((t) => t !== PENDING_TAG);
  const approvedPlace = { ...place, tags: cleanTags, isPending: false };

  // Try PATCH first (works when UPDATE RLS policy is enabled)
  try {
    const patchRes = await fetch(`${cfg.url}/rest/v1/places?id=eq.${encodeURIComponent(place.id)}`, {
      method: 'PATCH',
      headers: supabaseHeaders(cfg.anonKey, { Prefer: 'return=representation' }),
      body: JSON.stringify({ tags: cleanTags }),
    });
    if (patchRes.ok) {
      const updated = await patchRes.json().catch(() => []);
      if (Array.isArray(updated) && updated.length > 0) {
        return approvedPlace;
      }
    }
  } catch {
    // Fallback below
  }

  // Fallback for Supabase projects with DELETE + INSERT RLS policies enabled
  await sbDeletePlace(place.id);
  return await sbCreatePlace(approvedPlace);
}

export async function sbUpsertPlace(place) {
  const cfg = getActiveSupabaseConfig();
  const cleanTags = (place.tags || []).filter((t) => t !== PENDING_TAG && !String(t).startsWith(EDIT_TAG_PREFIX));
  let finalImage = place.image;
  if (typeof finalImage === 'string' && finalImage.startsWith('data:image/')) {
    const uploadedUrl = await sbUploadImage(finalImage, 'places', place.id || 'edit');
    if (uploadedUrl) {
      finalImage = uploadedUrl;
    }
  }
  const cleanPlace = { ...place, image: finalImage, tags: cleanTags, isPending: false, editTargetId: null };

  // Try PATCH first (if row exists and UPDATE RLS is enabled)
  try {
    const patchRes = await fetch(`${cfg.url}/rest/v1/places?id=eq.${encodeURIComponent(place.id)}`, {
      method: 'PATCH',
      headers: supabaseHeaders(cfg.anonKey, { Prefer: 'return=representation' }),
      body: JSON.stringify({
        image: cleanPlace.image,
        subtitle: cleanPlace.subtitle,
        price_range: cleanPlace.priceRange,
        open_hours: cleanPlace.openHours,
        address: cleanPlace.address,
        local_tip: cleanPlace.localTip || '',
        description: cleanPlace.description || cleanPlace.subtitle,
        tags: cleanTags,
        contributor: cleanPlace.contributor || 'Cộng đồng',
      }),
    });
    if (patchRes.ok) {
      const updated = await patchRes.json().catch(() => []);
      if (Array.isArray(updated) && updated.length > 0) {
        return cleanPlace;
      }
    }
  } catch {
    // Fallback below
  }

  // Fallback: DELETE (ignore if row doesn't exist yet, e.g. curated place override) + POST with exact same id
  try {
    await sbDeletePlace(place.id);
  } catch {
    // Row may not exist in Supabase yet
  }
  return await sbCreatePlace(cleanPlace);
}

export async function sbListReviews() {
  const cfg = getActiveSupabaseConfig();
  const res = await fetch(`${cfg.url}/rest/v1/reviews?select=*&order=created_at.desc`, {
    headers: supabaseHeaders(cfg.anonKey),
  });
  if (!res.ok) throw new Error('Supabase list reviews failed');
  const rows = await res.json();
  const grouped = {};
  rows.forEach((r) => {
    if (!grouped[r.place_id]) grouped[r.place_id] = [];
    const parsed = parseReviewContent(r.text);
    grouped[r.place_id].push({
      id: r.id,
      author: r.author,
      date: r.date,
      rating: r.rating,
      text: parsed.text,
      photo: parsed.photo,
      media: parsed.media || [],
      helpful: r.helpful || 0,
    });
  });
  return grouped;
}

export async function sbCreateReview(review) {
  const cfg = getActiveSupabaseConfig();
  const id = review.id || `sbrev-${Date.now()}`;
  const rawMedia = Array.isArray(review.media) ? review.media : [];
  const uploadedMedia = [];

  for (let i = 0; i < rawMedia.length; i++) {
    const item = rawMedia[i];
    if (!item) continue;
    if (item.type === 'video' && item.file) {
      const ext = (item.file.name || '').split('.').pop()?.toLowerCase() || 'mp4';
      const url = await sbUploadMediaBlob(item.file, item.file.type || 'video/mp4', ext, 'reviews', `${id}-v${i}`);
      if (url) {
        uploadedMedia.push({ type: 'video', url, tag: item.tag || 'video' });
      }
    } else if (typeof item.url === 'string' && item.url.startsWith('data:image/')) {
      const url = await sbUploadImage(item.url, 'reviews', `${id}-p${i}`);
      uploadedMedia.push({ type: 'image', url: url || item.url, tag: item.tag || 'food' });
    } else if (typeof item.url === 'string' && /^https?:\/\//.test(item.url)) {
      uploadedMedia.push({ type: item.type === 'video' ? 'video' : 'image', url: item.url, tag: item.tag || 'food' });
    }
  }

  let finalPhoto = uploadedMedia.find((m) => m.type !== 'video')?.url || review.photo || null;
  if (!uploadedMedia.length && typeof finalPhoto === 'string' && finalPhoto.startsWith('data:image/')) {
    const uploadedUrl = await sbUploadImage(finalPhoto, 'reviews', id);
    if (uploadedUrl) {
      finalPhoto = uploadedUrl;
    }
  }

  let encodedText = review.text;
  if (uploadedMedia.length) {
    encodedText = `${review.text}${REVIEW_MEDIA_MARKER}${JSON.stringify(uploadedMedia)}]]`;
  } else if (finalPhoto) {
    encodedText = `${review.text}${REVIEW_PHOTO_MARKER}${finalPhoto}]]`;
  }

  const body = {
    id,
    place_id: review.placeId,
    author: review.author,
    date: review.date,
    rating: review.rating,
    text: encodedText,
    helpful: 0,
  };
  const res = await fetch(`${cfg.url}/rest/v1/reviews`, {
    method: 'POST',
    headers: supabaseHeaders(cfg.anonKey),
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Supabase insert review failed');
  return { ...review, id, photo: finalPhoto, media: uploadedMedia };
}

export async function sbDeleteReview(reviewId) {
  const cfg = getActiveSupabaseConfig();
  const res = await fetch(`${cfg.url}/rest/v1/reviews?id=eq.${encodeURIComponent(reviewId)}`, {
    method: 'DELETE',
    headers: supabaseHeaders(cfg.anonKey),
  });
  if (!res.ok) throw new Error('Supabase delete review failed');
}

export const SUPABASE_SCHEMA_SQL = `create table if not exists public.places (
  id text primary key,
  name text not null,
  subtitle text not null,
  area text not null check (area in ('danang', 'hoian')),
  area_label text not null,
  category text not null,
  time_slots jsonb not null default '["sang","trua"]'::jsonb,
  price_level integer not null default 1,
  price_range text not null,
  avg_cost integer not null default 50000,
  open_hours text not null default '07:00 – 21:00',
  best_time text not null default 'Cả ngày',
  address text not null,
  lat double precision not null,
  lng double precision not null,
  image text not null,
  tags jsonb not null default '[]'::jsonb,
  must_try jsonb not null default '[]'::jsonb,
  local_tip text not null default '',
  description text not null default '',
  contributor text not null default 'Cộng đồng',
  created_at timestamptz not null default now()
);

create table if not exists public.reviews (
  id text primary key,
  place_id text not null,
  author text not null,
  date text not null,
  rating integer not null check (rating between 1 and 5),
  text text not null,
  helpful integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_reviews_place_id on public.reviews(place_id);
alter table public.places enable row level security;
alter table public.reviews enable row level security;
create policy "Public read places" on public.places for select using (true);
create policy "Public insert places" on public.places for insert with check (true);
create policy "Public delete places" on public.places for delete using (true);
create policy "Public read reviews" on public.reviews for select using (true);
create policy "Public insert reviews" on public.reviews for insert with check (true);
create policy "Public delete reviews" on public.reviews for delete using (true);

insert into storage.buckets (id, name, public)
values ('pho-va-vi-photos', 'pho-va-vi-photos', true)
on conflict (id) do nothing;

create policy "Public read pho-va-vi-photos" on storage.objects
  for select using (bucket_id = 'pho-va-vi-photos');
create policy "Public upload pho-va-vi-photos" on storage.objects
  for insert with check (bucket_id = 'pho-va-vi-photos');`;
