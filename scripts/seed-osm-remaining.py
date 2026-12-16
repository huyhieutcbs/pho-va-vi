#!/usr/bin/env python3
"""
Quét nốt các quận còn lại của Đà Nẵng (Ngũ Hành Sơn, Liên Chiểu, Cẩm Lệ, Hòa Vang)
từ OpenStreetMap và nạp bổ sung thẳng lên Supabase.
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

from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import importlib.util

spec = importlib.util.spec_from_file_location("seeder", Path(__file__).resolve().parent / "seed-osm-danang-hoian.py")
seeder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seeder)

REMAINING_REGIONS = [
    ("danang", "Ngũ Hành Sơn, Đà Nẵng", (15.98, 108.23, 16.05, 108.28), 80),
    ("danang", "Liên Chiểu, Đà Nẵng", (16.05, 108.11, 16.16, 108.18), 65),
    ("danang", "Cẩm Lệ – Hòa Vang, Đà Nẵng", (15.97, 108.15, 16.04, 108.23), 55),
]


def main():
    seen_names: set[str] = set()
    all_rows: list[dict] = []

    for area_id, area_label, bbox, limit in REMAINING_REGIONS:
        print(f"Đang quét OpenStreetMap khu vực {area_label}...")
        elements = seeder.fetch_overpass(bbox)
        print(f"  Tìm thấy {len(elements)} phần tử thô.")
        time.sleep(3)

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
            q = seeder.score_quality(tags, name)
            if q < 10:
                continue
            scored.append((q, el, name, float(lat), float(lng)))

        scored.sort(key=lambda x: x[0], reverse=True)
        picked = 0
        for q, el, name, lat, lng in scored:
            if picked >= limit:
                break
            norm = seeder.normalize_text(name)
            if norm in seen_names:
                continue
            seen_names.add(norm)

            tags = el.get("tags") or {}
            cat, img, slots, avg_cost, price_range = seeder.classify_element(tags, name)
            address = seeder.build_address(tags, area_label)
            hours = (tags.get("opening_hours") or "07:00 – 22:00").strip()
            cuisine = (tags.get("cuisine") or "").replace("_", " ").replace(";", ", ").strip()
            cat_vi = {
                "dac-san": "Quán ăn & Ẩm thực",
                "hai-san": "Hải sản",
                "cafe": "Cà phê & Đồ uống",
                "tham-quan": "Điểm tham quan",
                "bien-thien-nhien": "Biển & Công viên",
            }[cat]
            subtitle = f"{cat_vi} tại {area_label}" + (f" · Phong vị: {cuisine}" if cuisine else "")
            tag_list = [cat_vi, area_label.split(",")[0].strip()]
            if cuisine:
                tag_list.append(cuisine.split(",")[0].strip().title())

            all_rows.append(
                {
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
                    "local_tip": f"Địa điểm có thật tại {address}. Nhấn Xem ảnh & review Google để xem hàng trăm đánh giá và ảnh thực tế mới nhất!",
                    "description": f"{name} tọa lạc tại {address}. Thuộc nhóm {cat_vi.lower()} khu vực {area_label}.",
                    "contributor": "Bản đồ mở Đà Nẵng – Hội An",
                }
            )
            picked += 1

        print(f"  Đã chọn lọc {picked} địa điểm chất lượng nhất tại {area_label}.")

    for i in range(0, len(all_rows), 50):
        batch = all_rows[i : i + 50]
        seeder.push_batch_supabase(batch)
        print(f"  ✓ Đã nạp thêm lên Supabase: {min(i + 50, len(all_rows))}/{len(all_rows)}")

    # Query total count on Supabase
    req = urllib.request.Request(
        f"{seeder.SUPABASE_URL}/rest/v1/places?select=id",
        headers={"apikey": seeder.SUPABASE_ANON_KEY, "Prefer": "count=exact"},
        method="HEAD",
    )
    with urllib.request.urlopen(req, timeout=15, context=seeder.SSL_CTX) as resp:
        cr = resp.headers.get("Content-Range", "")
        print(f"\nTỔNG SỐ ĐỊA ĐIỂM HIỆN CÓ TRÊN SUPABASE: {cr}")


if __name__ == "__main__":
    main()
