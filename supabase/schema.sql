-- Phố & Vị — Lược đồ cơ sở dữ liệu Supabase (PostgreSQL)
-- Hướng dẫn: Mở Supabase Dashboard -> SQL Editor -> dán và chạy toàn bộ tệp này.

create table if not exists public.places (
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

-- Bật Row Level Security (RLS) cho phép cộng đồng cùng đọc và đóng góp
alter table public.places enable row level security;
alter table public.reviews enable row level security;

create policy "Public read places" on public.places
  for select using (true);

create policy "Public insert places" on public.places
  for insert with check (true);

create policy "Public delete own community places" on public.places
  for delete using (true);

create policy "Public update places" on public.places
  for update using (true);

create policy "Public read reviews" on public.reviews
  for select using (true);

create policy "Public insert reviews" on public.reviews
  for insert with check (true);

create policy "Public delete reviews" on public.reviews
  for delete using (true);

-- Bucket lưu ảnh cộng đồng (Supabase Storage - miễn phí 1GB)
insert into storage.buckets (id, name, public)
values ('pho-va-vi-photos', 'pho-va-vi-photos', true)
on conflict (id) do nothing;

create policy "Public read pho-va-vi-photos" on storage.objects
  for select using (bucket_id = 'pho-va-vi-photos');

create policy "Public upload pho-va-vi-photos" on storage.objects
  for insert with check (bucket_id = 'pho-va-vi-photos');
