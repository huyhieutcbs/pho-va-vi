#!/usr/bin/env python3
"""
Công cụ dòng lệnh nhập hàng loạt quán ăn & điểm đến đánh giá cao từ Google Places API (New)
trực tiếp vào bảng `places` trên Supabase của Phố & Vị (chỉ dùng thư viện chuẩn Python).

Cách chạy:
  GOOGLE_PLACES_API_KEY="AIzaSy..." python3 scripts/import-google-places.py "quán ăn ngon Đà Nẵng" 4.5 200
"""

import json
import os
import sys
import urllib.request

SUPABASE_URL = "https://lvipqrhooojksuqowiru.supabase.co"
SUPABASE_ANON_KEY = "sb_publishable_MiVkf8ZLNyEIlSIrRChuLQ_4-54__iH"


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
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8")).get("places", [])


def push_to_supabase(place_row: dict) -> None:
    req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/places",
        data=json.dumps(place_row, ensure_ascii=False).encode("utf-8"),
        headers={
            "apikey": SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        resp.read()


def main():
    api_key = os.environ.get("GOOGLE_PLACES_API_KEY", "").strip()
    if not api_key:
        print("Thiếu biến môi trường GOOGLE_PLACES_API_KEY. Ví dụ:")
        print('  GOOGLE_PLACES_API_KEY="AIzaSy..." python3 scripts/import-google-places.py "quán ăn ngon Đà Nẵng" 4.5 200')
        sys.exit(1)

    query = sys.argv[1] if len(sys.argv) > 1 else "quán ăn ngon đặc sản Đà Nẵng"
    min_rating = float(sys.argv[2]) if len(sys.argv) > 2 else 4.5
    min_reviews = int(sys.argv[3]) if len(sys.argv) > 3 else 200

    print(f"Đang tìm '{query}' (≥ {min_rating}★, ≥ {min_reviews} đánh giá)...")
    places = fetch_google_places(api_key, query)
    saved = 0

    for p in places:
        rating = float(p.get("rating") or 0)
        reviews = int(p.get("userRatingCount") or 0)
        if rating < min_rating or reviews < min_reviews:
            continue

        name = p.get("displayName", {}).get("text", "").strip()
        address = p.get("formattedAddress", "").strip()
        loc = p.get("location", {})
        lat, lng = float(loc.get("latitude", 16.06)), float(loc.get("longitude", 108.22))
        types = p.get("types", [])
        area = "hoian" if ("hội an" in address.lower() or "hoi an" in address.lower() or lat < 15.94) else "danang"
        category = "cafe" if "cafe" in types else ("hai-san" if "seafood_restaurant" in types else "dac-san")
        hours = (p.get("regularOpeningHours", {}).get("weekdayDescriptions") or ["07:00 – 21:00"])[0]

        row = {
            "id": f"gmap-{p.get('id', saved)[:18]}",
            "name": name,
            "subtitle": f"Đạt {rating}★ ({reviews:,} đánh giá trên Google Maps)",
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
            "lat": lat,
            "lng": lng,
            "image": "images/cafe-faifo.jpg" if category == "cafe" else ("images/hai-san-danang.jpg" if category == "hai-san" else "images/mi-quang.jpg"),
            "tags": ["Google Maps Top", f"{rating}★ ({reviews})"],
            "must_try": [name],
            "local_tip": f"Địa điểm nổi bật nhập từ Google Maps ({rating}★ · {reviews:,} lượt đánh giá).",
            "description": f"{name} tại {address} — đạt {rating}★ từ {reviews:,} lượt đánh giá trên Google Maps.",
            "contributor": "Google Maps Import",
        }
        push_to_supabase(row)
        saved += 1
        print(f"  ✓ {name} ({rating}★ / {reviews} đánh giá)")

    print(f"Hoàn tất! Đã lưu {saved} địa điểm đánh giá cao vào Supabase.")


if __name__ == "__main__":
    main()
