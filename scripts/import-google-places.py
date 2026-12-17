#!/usr/bin/env python3
"""
Công cụ dòng lệnh nhập hàng loạt quán ăn & điểm đến ĐÁNH GIÁ CAO từ Google Places API (New)
trực tiếp vào bảng `places` trên Supabase của Phố & Vị (chỉ dùng thư viện chuẩn Python).

Cách 1 — Quét trọn bộ 12 chủ đề ăn uống & đi chơi Đà Nẵng – Hội An tự động:
  GOOGLE_PLACES_API_KEY="AIzaSy..." python3 scripts/import-google-places.py --preset all

Cách 2 — Tìm theo từ khóa bất kỳ:
  GOOGLE_PLACES_API_KEY="AIzaSy..." python3 scripts/import-google-places.py "quán cà phê đẹp Đà Nẵng" 4.5 200
"""

import json
import os
import ssl
import sys
import urllib.request

SSL_CTX = (
    ssl.create_default_context(cafile="/etc/ssl/cert.pem")
    if os.path.exists("/etc/ssl/cert.pem")
    else ssl.create_default_context()
)

SUPABASE_URL = "https://lvipqrhooojksuqowiru.supabase.co"
SUPABASE_ANON_KEY = "sb_publishable_MiVkf8ZLNyEIlSIrRChuLQ_4-54__iH"

PRESET_QUERIES = [
    "quán ăn ngon đặc sản Đà Nẵng",
    "mì quảng ngon nổi tiếng Đà Nẵng",
    "bún chả cá bún bò ngon Đà Nẵng",
    "bánh xèo nem lụi bánh tráng cuốn thịt heo Đà Nẵng",
    "nhà hàng hải sản tươi sống ngon Đà Nẵng",
    "quán ốc ăn vặt ngon Đà Nẵng",
    "quán chè kem bơ tráng miệng ngon Đà Nẵng",
    "quán cà phê đẹp view biển view sông Hàn Đà Nẵng",
    "rooftop bar chill view đẹp Đà Nẵng",
    "địa điểm du lịch vui chơi check-in nổi tiếng Đà Nẵng",
    "bãi biển chùa công viên thiên nhiên Đà Nẵng",
    "quán ăn ngon đặc sản phố cổ Hội An",
    "cao lầu cơm gà ngon nổi tiếng Hội An",
    "bánh mì ngon nổi tiếng Hội An",
    "nhà hàng quán ăn view sông đẹp Hội An",
    "quán cà phê rooftop đồng lúa đẹp Hội An",
    "nhà hàng hải sản biển An Bàng Hội An",
    "địa điểm tham quan check-in làng nghề Hội An",
]


def fetch_google_places(api_key: str, query: str) -> list[dict]:
    req = urllib.request.Request(
        "https://places.googleapis.com/v1/places:searchText",
        data=json.dumps({"textQuery": query, "languageCode": "vi", "maxResultCount": 20}).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "X-Goog-Api-Key": api_key,
            "X-Goog-FieldMask": (
                "places.id,places.displayName,places.formattedAddress,places.location,"
                "places.rating,places.userRatingCount,places.types,places.regularOpeningHours"
            ),
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20, context=SSL_CTX) as resp:
        return json.loads(resp.read().decode("utf-8")).get("places", [])


def push_batch_supabase(rows: list[dict]) -> None:
    if not rows:
        return
    req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/places",
        data=json.dumps(rows, ensure_ascii=False).encode("utf-8"),
        headers={
            "apikey": SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
            "Prefer": "resolution=ignore-duplicates",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=25, context=SSL_CTX) as resp:
        resp.read()


def import_query(api_key: str, query: str, min_rating: float, min_reviews: int, seen_ids: set[str]) -> int:
    print(f"→ Đang tìm Google Maps: '{query}' (≥ {min_rating}★, ≥ {min_reviews} đánh giá)...")
    places = fetch_google_places(api_key, query)
    rows = []

    for p in places:
        rating = float(p.get("rating") or 0)
        reviews = int(p.get("userRatingCount") or 0)
        if rating < min_rating or reviews < min_reviews:
            continue

        pid = f"gmap-{str(p.get('id', ''))[:24]}"
        if pid in seen_ids:
            continue
        seen_ids.add(pid)

        name = p.get("displayName", {}).get("text", "").strip()
        address = p.get("formattedAddress", "").strip()
        loc = p.get("location", {})
        lat, lng = float(loc.get("latitude", 16.06)), float(loc.get("longitude", 108.22))
        types = p.get("types", [])
        area = "hoian" if ("hội an" in address.lower() or "hoi an" in address.lower() or lat < 15.94) else "danang"
        category = (
            "cafe"
            if "cafe" in types or "coffee_shop" in types
            else (
                "hai-san"
                if "seafood_restaurant" in types
                else (
                    "tham-quan"
                    if any(t in types for t in ("tourist_attraction", "museum", "park", "hindu_temple", "buddhist_temple"))
                    else "dac-san"
                )
            )
        )
        hours = (p.get("regularOpeningHours", {}).get("weekdayDescriptions") or ["07:00 – 21:00"])[0]
        img = (
            "images/cafe-faifo.jpg"
            if category == "cafe"
            else (
                "images/hai-san-danang.jpg"
                if category == "hai-san"
                else ("images/hero-hoian.jpg" if category == "tham-quan" else "images/mi-quang.jpg")
            )
        )

        rows.append(
            {
                "id": pid,
                "name": name,
                "subtitle": f"Đạt {rating}★ ({reviews:,} đánh giá thật trên Google Maps)",
                "area": area,
                "area_label": "TP. Hội An" if area == "hoian" else "TP. Đà Nẵng",
                "category": category,
                "time_slots": ["sang", "trua", "chieu", "toi"],
                "price_level": 2,
                "price_range": "50.000đ – 150.000đ",
                "avg_cost": 80000,
                "open_hours": hours,
                "best_time": "Cả ngày",
                "address": address,
                "lat": round(lat, 6),
                "lng": round(lng, 6),
                "image": img,
                "tags": ["Google Maps Top", f"{rating}★ ({reviews:,})"],
                "must_try": [name],
                "local_tip": f"Địa điểm đánh giá cao từ Google Maps ({rating}★ · {reviews:,} lượt đánh giá).",
                "description": f"{name} tại {address} — đạt {rating}★ từ {reviews:,} lượt đánh giá trên Google Maps.",
                "contributor": f"Google Maps ({rating}★)",
            }
        )

    if rows:
        push_batch_supabase(rows)
        for r in rows:
            print(f"    ✓ {r['name']} — {r['subtitle']}")
    return len(rows)


def main():
    api_key = os.environ.get("GOOGLE_PLACES_API_KEY", "").strip()
    if not api_key:
        print("Thiếu biến môi trường GOOGLE_PLACES_API_KEY. Cách chạy:")
        print('  GOOGLE_PLACES_API_KEY="AIzaSy..." python3 scripts/import-google-places.py --preset all')
        sys.exit(1)

    seen_ids: set[str] = set()
    total = 0

    if len(sys.argv) >= 3 and sys.argv[1] == "--preset" and sys.argv[2] == "all":
        min_rating = float(sys.argv[3]) if len(sys.argv) > 3 else 4.4
        min_reviews = int(sys.argv[4]) if len(sys.argv) > 4 else 100
        for q in PRESET_QUERIES:
            try:
                total += import_query(api_key, q, min_rating, min_reviews, seen_ids)
            except Exception as err:
                print(f"  [!] Lỗi truy vấn '{q}': {err}")
    else:
        query = sys.argv[1] if len(sys.argv) > 1 else "quán ăn ngon đặc sản Đà Nẵng"
        min_rating = float(sys.argv[2]) if len(sys.argv) > 2 else 4.5
        min_reviews = int(sys.argv[3]) if len(sys.argv) > 3 else 200
        total += import_query(api_key, query, min_rating, min_reviews, seen_ids)

    print(f"\nHOÀN TẤT! Đã nạp tổng cộng {total} địa điểm đánh giá cao từ Google Maps vào Supabase.")


if __name__ == "__main__":
    main()
