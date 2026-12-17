#!/usr/bin/env python3
"""
Quét và chọn lọc ~350–450 quán ăn, quán cà phê, hải sản & điểm đi chơi CÓ THẬT
toàn khu vực Đà Nẵng & Hội An từ OpenStreetMap Overpass API, sau đó nạp thẳng lên Supabase.
Miễn phí 100%, không cần API Key, chỉ dùng thư viện chuẩn Python.
"""

import json
import os
import re
import ssl
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

SSL_CTX = (
    ssl.create_default_context(cafile="/etc/ssl/cert.pem")
    if os.path.exists("/etc/ssl/cert.pem")
    else ssl.create_default_context()
)

SUPABASE_URL = "https://lvipqrhooojksuqowiru.supabase.co"
SUPABASE_ANON_KEY = "sb_publishable_MiVkf8ZLNyEIlSIrRChuLQ_4-54__iH"

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
    "https://z.overpass-api.de/api/interpreter",
]

# Split urban Da Nang into 3 fast sub-zones so Overpass never times out
REGIONS = [
    ("danang", "Hải Châu – Thanh Khê, Đà Nẵng", (16.03, 108.18, 16.09, 108.23), 110),
    ("danang", "Sơn Trà – Biển Mỹ Khê, Đà Nẵng", (16.04, 108.23, 16.11, 108.28), 95),
    ("danang", "Ngũ Hành Sơn, Đà Nẵng", (15.99, 108.23, 16.05, 108.27), 60),
    ("hoian", "TP. Hội An", (15.85, 108.29, 15.94, 108.39), 140),
]

# Skip generic/chain/non-local-travel clutter
EXCLUDE_PATTERNS = re.compile(
    r"\b(circle k|winmart|vinmart|gs25|7-eleven|ministop|bách hóa xanh|bach hoa xanh|pharmacy|nhà thuốc|atm|bank|ngân hàng|highlands? coffee|kfc|lotteria|jollibee|mcdonald|pizza hut|domino|starbucks)\b",
    re.IGNORECASE,
)


def normalize_text(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return s.replace("đ", "d").strip()


def fetch_overpass(bbox: tuple[float, float, float, float]) -> list[dict]:
    s, w, n, e = bbox
    query = f"""
    [out:json][timeout:45];
    (
      node["amenity"~"^(restaurant|cafe|fast_food|food_court|ice_cream|bar|pub)$"]["name"]({s},{w},{n},{e});
      way["amenity"~"^(restaurant|cafe|fast_food|food_court|ice_cream)$"]["name"]({s},{w},{n},{e});
      node["tourism"~"^(attraction|viewpoint|museum|gallery|theme_park)$"]["name"]({s},{w},{n},{e});
      way["tourism"~"^(attraction|viewpoint|museum|theme_park)$"]["name"]({s},{w},{n},{e});
      node["natural"="beach"]["name"]({s},{w},{n},{e});
      way["leisure"="park"]["name"]({s},{w},{n},{e});
    );
    out center 1200;
    """
    body = ("data=" + urllib.parse.quote(query)).encode("utf-8")
    for ep in OVERPASS_ENDPOINTS:
        try:
            req = urllib.request.Request(
                ep,
                data=body,
                headers={
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                    "User-Agent": "PhoVaVi-TravelApp/2.3 (DaNang-HoiAn)",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=55, context=SSL_CTX) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data.get("elements", [])
        except Exception as err:
            print(f"  [!] Overpass mirror {ep} failed: {err}", file=sys.stderr)
    return []


def classify_element(tags: dict, name: str) -> tuple[str, str, list[str], int, str]:
    amenity = tags.get("amenity", "")
    tourism = tags.get("tourism", "")
    cuisine = (tags.get("cuisine") or "").lower()
    norm = normalize_text(name)

    if tags.get("natural") == "beach" or tags.get("leisure") == "park" or "bai bien" in norm or "beach" in norm or "cong vien" in norm:
        return "bien-thien-nhien", "images/my-khe-beach.jpg", ["sang", "chieu"], 30000, "Miễn phí · Dịch vụ 30.000đ – 80.000đ"

    if tourism in ("attraction", "viewpoint", "museum", "gallery", "theme_park") or "chua " in norm or "bao tang" in norm or "dinh " in norm:
        img = "images/hero-hoian.jpg" if "hoi an" in norm or "chua" in norm else "images/cau-rong.jpg"
        return "tham-quan", img, ["sang", "chieu", "toi"], 50000, "Miễn phí – 80.000đ"

    if amenity not in ("cafe", "ice_cream", "bar", "pub") and (
        "hai san" in norm or "seafood" in norm or "seafood" in cuisine or re.search(r"\boc\b", norm)
    ):
        return "hai-san", "images/hai-san-danang.jpg", ["trua", "toi"], 220000, "150.000đ – 350.000đ / người"

    if amenity in ("cafe", "ice_cream", "bar", "pub") or "coffee" in norm or "ca phe" in norm or "cafe" in norm or "tra sua" in norm or "che " in norm or "kem " in norm:
        return "cafe", "images/cafe-faifo.jpg", ["sang", "chieu", "toi"], 50000, "30.000đ – 75.000đ"

    # Food / local specialties
    if "cao lau" in norm:
        img = "images/cao-lau.jpg"
    elif "banh mi" in norm:
        img = "images/banh-mi-phuong.jpg"
    elif "banh xeo" in norm or "nem lui" in norm or "banh trang" in norm:
        img = "images/banh-xeo.jpg"
    elif "com ga" in norm:
        img = "https://commons.wikimedia.org/wiki/Special:FilePath/C%C6%A1m_g%C3%A0_Tam_K%E1%BB%B3,_Qu%C3%A3ng_Nam.JPG?width=900"
    elif "bun " in norm or "pho " in norm:
        img = "https://commons.wikimedia.org/wiki/Special:FilePath/B%C3%BAn_ch%E1%BA%A3_c%C3%A1,_th%C3%A1ng_8_n%C4%83m_2018.JPG?width=900"
    else:
        img = "images/mi-quang.jpg"

    slots = ["sang", "trua", "toi"]
    if amenity == "fast_food":
        slots = ["sang", "chieu", "toi"]
    return "dac-san", img, slots, 65000, "35.000đ – 95.000đ"


def score_quality(tags: dict, name: str) -> int:
    score = 0
    if len(name) < 3 or len(name) > 70:
        return -100
    if EXCLUDE_PATTERNS.search(name):
        return -100
    if tags.get("addr:street"):
        score += 30
    if tags.get("addr:housenumber"):
        score += 15
    if tags.get("opening_hours"):
        score += 20
    if tags.get("cuisine"):
        score += 15
    if tags.get("website") or tags.get("phone") or tags.get("contact:phone") or tags.get("contact:facebook"):
        score += 15
    if tags.get("tourism") in ("attraction", "viewpoint", "museum"):
        score += 25
    norm = normalize_text(name)
    # Boost authentic Vietnamese dishes & local venues
    local_keywords = ("mi quang", "cao lau", "banh xeo", "bun ", "pho ", "com ga", "hai san", "seafood", "banh mi", "che ", "oc ", "coffee", "ca phe", "cafe", "roaster", "bistro", "kitchen", "quan ", "nha hang", "chua ", "bai ", "cau ")
    if any(k in norm for k in local_keywords):
        score += 20
    return score


def build_address(tags: dict, fallback_area: str) -> str:
    parts = []
    num = tags.get("addr:housenumber", "").strip()
    street = tags.get("addr:street", "").strip()
    if num and street:
        parts.append(f"{num} {street}")
    elif street:
        parts.append(street)
    suburb = tags.get("addr:suburb") or tags.get("addr:district") or tags.get("addr:quarter") or ""
    if suburb.strip():
        parts.append(suburb.strip())
    parts.append(fallback_area)
    return ", ".join(parts)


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
    with urllib.request.urlopen(req, timeout=30, context=SSL_CTX) as resp:
        resp.read()


def main():
    seen_names: set[str] = set()
    all_rows: list[dict] = []

    for area_id, area_label, bbox, limit in REGIONS:
        print(f"Đang quét OpenStreetMap khu vực {area_label}...")
        elements = fetch_overpass(bbox)
        print(f"  Tìm thấy {len(elements)} phần tử thô.")
        time.sleep(2)

        scored = []
        for el in elements:
            tags = el.get("tags") or {}
            name = (tags.get("name:vi") or tags.get("name") or "").strip()
            if not name:
                continue
            lat = el.get("lat") or (el.get("center") or {}).get("lat")
            lng = el.get("lon") or (el.get("center") or {}).get("lon")
            if lat is None or lng is None:
                continue
            q = score_quality(tags, name)
            if q < 15:
                continue
            scored.append((q, el, name, float(lat), float(lng)))

        scored.sort(key=lambda x: x[0], reverse=True)
        picked = 0

        for q, el, name, lat, lng in scored:
            if picked >= limit:
                break
            norm = normalize_text(name)
            if norm in seen_names:
                continue
            seen_names.add(norm)

            tags = el.get("tags") or {}
            cat, img, slots, avg_cost, price_range = classify_element(tags, name)
            address = build_address(tags, area_label)
            hours = (tags.get("opening_hours") or "07:00 – 22:00").strip()
            cuisine = (tags.get("cuisine") or "").replace("_", " ").replace(";", ", ").strip()
            cat_vi = {
                "dac-san": "Quán ăn & Ẩm thực",
                "hai-san": "Hải sản",
                "cafe": "Cà phê & Đồ uống",
                "tham-quan": "Điểm tham quan",
                "bien-thien-nhien": "Biển & Công viên",
            }[cat]

            subtitle = (
                f"{cat_vi} tại {area_label}" + (f" · Phong vị: {cuisine}" if cuisine else "")
            )
            tag_list = [cat_vi, area_label.replace("TP. ", "")]
            if cuisine:
                tag_list.append(cuisine.split(",")[0].strip().title())

            row = {
                "id": f"osm-{el.get('type', 'n')[0]}{el.get('id')}",
                "name": name,
                "subtitle": subtitle,
                "area": area_id,
                "area_label": area_label,
                "category": cat,
                "time_slots": slots,
                "price_level": 3 if avg_cost >= 200000 else (2 if avg_cost >= 90000 else 1),
                "price_range": price_range,
                "avg_cost": avg_cost,
                "open_hours": hours,
                "best_time": "Sáng · Trưa · Tối" if len(slots) >= 3 else "Sáng · Chiều",
                "address": address,
                "lat": round(lat, 6),
                "lng": round(lng, 6),
                "image": img,
                "tags": tag_list[:3],
                "must_try": [name],
                "local_tip": f"Địa điểm có thật tại {address}. Nhấn Chỉ đường Google Maps để xem thêm ảnh thực tế và review mới nhất từ Google!",
                "description": f"{name} tọa lạc tại {address}. Thuộc nhóm {cat_vi.lower()} được đồng bộ tự động từ dữ liệu bản đồ thực tế khu vực {area_label}.",
                "contributor": "Bản đồ mở Đà Nẵng – Hội An",
            }
            all_rows.append(row)
            picked += 1

        print(f"  Đã chọn lọc {picked} địa điểm chất lượng nhất tại {area_label}.")

    # Push to Supabase in clean chunks of 50
    chunk_size = 50
    for i in range(0, len(all_rows), chunk_size):
        batch = all_rows[i : i + chunk_size]
        push_batch_supabase(batch)
        print(f"  ✓ Đã nạp lên Supabase: {min(i + chunk_size, len(all_rows))}/{len(all_rows)}")

    print(f"\nHOÀN TẤT! Đã nạp tổng cộng {len(all_rows)} địa điểm thật lên Supabase.")


if __name__ == "__main__":
    main()
