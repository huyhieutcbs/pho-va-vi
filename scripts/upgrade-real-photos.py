#!/usr/bin/env python3
"""
Thu thập kho ảnh chụp THẬT chuẩn xác từ Wikimedia Commons Categories + Openverse (lọc chặt theo tiêu đề),
kiểm tra HTTP 200 cho từng URL, và cập nhật lại toàn bộ 460 địa điểm trên Supabase.
"""

import concurrent.futures
import json
import os
import re
import ssl
import unicodedata
import urllib.parse
import urllib.request

SUPABASE_URL = "https://lvipqrhooojksuqowiru.supabase.co"
SUPABASE_ANON_KEY = "sb_publishable_MiVkf8ZLNyEIlSIrRChuLQ_4-54__iH"

SSL_CTX = (
    ssl.create_default_context(cafile="/etc/ssl/cert.pem")
    if os.path.exists("/etc/ssl/cert.pem")
    else ssl.create_default_context()
)

BAD_TITLE_RE = re.compile(
    r"(box|refrigerate|costume|selfie|portrait|marine|soldier|navy|military|president|meeting|conference|logo|map|diagram|flag|airport|train|poster|flyer|receipt|menu|sign|building construction|120424-m|07\.11|sunset|sunrise|scooter|motorbike|traffic|screenshot|avatar|cartoon|illustration|drawing|vector|clipart)",
    re.IGNORECASE,
)

# Each bucket uses curated Wikimedia Categories + strictly title-checked Openverse queries
BUCKET_SOURCES = {
    "viet_coffee": {
        "wm_cats": ["Coffee_in_Vietnam", "Iced_coffee"],
        "ov": ["vietnamese coffee", "ca phe sua da", "egg coffee vietnam"],
        "must_words": ["coffee", "cafe", "caphe", "ca phe", "espresso", "latte", "iced coffee"],
        "bad_words": ["pho", "noodle", "noodles", "soup", "bun", "rice", "banh", "meal", "lunch", "dinner", "breakfast"],
    },
    "modern_cafe": {
        "wm_cats": ["Latte_art", "Cappuccino", "Espresso"],
        "ov": ["latte art cappuccino", "pour over coffee", "espresso coffee cup", "coffee shop interior"],
        "must_words": ["coffee", "latte", "cappuccino", "espresso", "cafe", "barista", "roast", "pour over"],
        "bad_words": ["pho", "noodle", "noodles", "soup", "bun", "rice", "banh", "meal", "lunch", "dinner", "breakfast"],
    },
    "tea_bakery": {
        "wm_cats": ["Matcha", "Croissants", "Milk_tea"],
        "ov": ["matcha latte", "croissant coffee", "iced fruit tea", "bubble tea"],
        "must_words": ["tea", "matcha", "croissant", "croissants", "pastry", "pastries", "cake", "cakes", "bakery", "boba", "smoothie", "smoothies", "juice"],
    },
    "viet_soup": {
        "wm_cats": ["Phở", "Bún_bò_Huế"],
        "ov": ["pho noodle soup", "bun bo hue", "hu tieu vietnam", "mi quang"],
        "must_words": ["pho", "bun", "hu tieu", "noodle", "noodles", "soup", "soups", "mi quang", "banh canh"],
    },
    "viet_rice_dry": {
        "wm_cats": ["Cơm_tấm", "Bún_chả"],
        "ov": ["com tam vietnam", "vietnamese chicken rice", "bun thit nuong", "cao lau"],
        "must_words": ["rice", "com tam", "com ga", "bun cha", "bun thit", "noodle", "noodles", "chicken", "pork", "cao lau", "mi quang"],
    },
    "viet_street": {
        "wm_cats": ["Bánh_xèo"],
        "ov": ["banh xeo", "goi cuon", "vietnamese spring rolls", "banh cuon", "banh beo"],
        "must_words": ["banh", "banh xeo", "banh cuon", "banh beo", "spring roll", "spring rolls", "goi cuon", "nem"],
    },
    "banh_mi": {
        "wm_cats": ["Bánh_mì"],
        "ov": ["banh mi"],
        "must_words": ["banh mi", "baguette", "baguettes", "sandwich", "sandwiches"],
    },
    "vegetarian": {
        "wm_cats": ["Vegetarian_cuisine", "Tofu_dishes"],
        "ov": ["vegetarian tofu dish", "vegan tofu bowl", "stir fried tofu vegetables", "vietnamese vegetarian food", "vegan noodle tofu"],
        "must_words": ["vegetarian", "vegan", "tofu", "tempeh", "chay"],
        "bad_words": ["burger", "pizza", "club", "meeting", "madebydasha", "sanamente"],
    },
    "seafood": {
        "wm_cats": ["Seafood_of_Vietnam"],
        "ov": ["grilled oysters", "garlic prawns", "crab seafood dish", "steamed clams mussels", "grilled squid"],
        "must_words": ["seafood", "oyster", "oysters", "prawn", "prawns", "shrimp", "shrimps", "crab", "crabs", "lobster", "clam", "clams", "mussel", "mussels", "squid", "fish", "cua", "hai san", "oc"],
    },
    "hotpot_bbq": {
        "wm_cats": ["Hot_pot"],
        "ov": ["hot pot dinner", "grilled meat bbq platter"],
        "must_words": ["hot pot", "hotpot", "lau", "bbq", "grill", "grilled", "meat", "skewer", "skewers"],
    },
    "pizza_italian": {
        "wm_cats": ["Neapolitan_pizza", "Pizza_Margherita"],
        "ov": ["margherita pizza", "wood fired pizza", "pepperoni pizza", "spaghetti pasta"],
        "must_words": ["pizza", "pizzas", "margherita", "neapolitan", "pasta", "spaghetti"],
    },
    "burger_western": {
        "wm_cats": ["Cheeseburgers", "Beefsteak"],
        "ov": ["gourmet burger", "grilled beef steak"],
        "must_words": ["burger", "burgers", "steak", "steaks", "fries", "beef", "grill", "grilled"],
    },
    "japanese": {
        "wm_cats": ["Sushi", "Ramen"],
        "ov": ["sushi sashimi platter", "japanese ramen"],
        "must_words": ["sushi", "sashimi", "ramen", "nigiri", "maki", "japanese"],
    },
    "korean": {
        "wm_cats": ["Bibimbap", "Korean_barbecue"],
        "ov": ["korean bibimbap", "korean bbq"],
        "must_words": ["bibimbap", "korean", "kimchi", "bulgogi", "bbq"],
    },
    "indian_thai": {
        "wm_cats": ["Pad_Thai", "Indian_cuisine"],
        "ov": ["pad thai noodles", "indian curry naan"],
        "must_words": ["pad thai", "thai", "curry", "curries", "naan", "indian", "masala", "biryani"],
    },
    "dessert": {
        "wm_cats": ["Chè"],
        "ov": ["vietnamese che", "ice cream sundae dessert"],
        "must_words": ["che", "dessert", "desserts", "ice cream", "gelato", "pudding", "sweet", "sweets"],
    },
    "landmark_pagoda": {
        "wm_cats": ["Pagodas_in_Da_Nang", "Pagodas_in_Hoi_An"],
        "ov": ["linh ung pagoda", "vietnam pagoda temple"],
        "must_words": ["pagoda", "pagodas", "chua", "temple", "temples", "buddha"],
    },
    "landmark_heritage": {
        "wm_cats": ["Hoi_An", "Da_Nang"],
        "ov": ["hoi an lanterns", "dragon bridge da nang", "hoi an ancient town"],
        "must_words": ["hoi an", "da nang", "bridge", "lantern", "lanterns", "river", "street", "market"],
    },
    "beach_nature": {
        "wm_cats": ["Beaches_of_Da_Nang"],
        "ov": ["my khe beach", "an bang beach", "da nang beach"],
        "must_words": ["beach", "beaches", "bien", "sea", "ocean", "da nang", "hoi an", "coast"],
    },
}

EXACT_LANDMARK_QUERIES = {
    "cho han": ("wm", "Han Market Da Nang"),
    "han market": ("wm", "Han Market Da Nang"),
    "nha tho": ("wm", "Da Nang Cathedral"),
    "con ga": ("wm", "Da Nang Cathedral"),
    "chua cau": ("wm", "Chua Cau Hoi An"),
    "cau nhat ban": ("wm", "Chua Cau Hoi An"),
    "phuc kien": ("wm", "Phuc Kien Assembly Hall Hoi An"),
    "tan ky": ("wm", "Tan Ky House Hoi An"),
    "phung hung": ("wm", "Phung Hung Old House Hoi An"),
    "cau song han": ("wm", "Han River Bridge Da Nang"),
    "cau thuan phuoc": ("wm", "Thuan Phuoc Bridge"),
    "cau tran thi ly": ("wm", "Tran Thi Ly Bridge"),
    "non nuoc": ("wm", "Non Nuoc beach Da Nang"),
    "cu lao cham": ("wm", "Cham Islands"),
    "chua ong": ("wm", "Quan Cong Temple Hoi An"),
    "cong caphe": ("ov", "Cong Caphe"),
    "banh mi phuong": ("ov", "Banh Mi Phuong"),
}


def normalize_text(s: str) -> str:
    s = unicodedata.normalize("NFD", (s or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return s.replace("đ", "d").strip()


def api_get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "PhoVaVi-PhotoSync/2.5 (contact@phovavi.vn)"})
    with urllib.request.urlopen(req, timeout=15, context=SSL_CTX) as r:
        return json.loads(r.read().decode("utf-8"))


def check_url_ok(url: str) -> bool:
    if not url or not url.startswith("https://"):
        return False
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36",
            "Referer": "https://pho-va-vi.netlify.app/",
        },
        method="HEAD",
    )
    try:
        with urllib.request.urlopen(req, timeout=8, context=SSL_CTX) as r:
            ctype = (r.headers.get("Content-Type") or "").lower()
            return r.status == 200 and ctype.startswith("image/")
    except Exception:
        return False


def has_word(norm: str, words: list[str] | tuple[str, ...]) -> bool:
    for w in words:
        if re.search(rf"(?<![a-z0-9.]){re.escape(w)}(?![a-z0-9])", norm):
            return True
    return False


def title_is_clean(title: str, must_words: list[str] | None = None, bad_words: list[str] | None = None) -> bool:
    if not title or BAD_TITLE_RE.search(title):
        return False
    norm = normalize_text(title)
    if bad_words and has_word(norm, bad_words):
        return False
    if must_words and not has_word(norm, must_words):
        return False
    return True


def wm_cat_search(cat_name: str, limit: int = 18, bad_words: list[str] | None = None) -> list[str]:
    try:
        data = api_get(
            "https://commons.wikimedia.org/w/api.php?"
            + urllib.parse.urlencode(
                {
                    "action": "query",
                    "format": "json",
                    "generator": "categorymembers",
                    "gcmtitle": f"Category:{cat_name}",
                    "gcmtype": "file",
                    "gcmlimit": limit,
                    "prop": "imageinfo",
                    "iiprop": "url|mime|size",
                    "iiurlwidth": 900,
                }
            )
        )
        urls = []
        for p in data.get("query", {}).get("pages", {}).values():
            title = p.get("title", "")
            if not title_is_clean(title, None, bad_words):
                continue
            ii = (p.get("imageinfo") or [{}])[0]
            mime = ii.get("mime", "")
            w, h = ii.get("width") or 0, ii.get("height") or 0
            if mime in ("image/jpeg", "image/png") and w >= 600 and h >= 400 and w >= h * 0.85:
                u = (ii.get("thumburl") or ii.get("url") or "").split("?")[0]
                if u:
                    urls.append(u)
        return urls
    except Exception:
        return []


def wm_text_search(q: str, limit: int = 4) -> list[str]:
    try:
        data = api_get(
            "https://commons.wikimedia.org/w/api.php?"
            + urllib.parse.urlencode({"action": "query", "format": "json", "list": "search", "srsearch": q, "srnamespace": 6, "srlimit": limit})
        )
        titles = [x["title"] for x in data.get("query", {}).get("search", []) if not BAD_TITLE_RE.search(x["title"])]
        if not titles:
            return []
        data2 = api_get(
            "https://commons.wikimedia.org/w/api.php?"
            + urllib.parse.urlencode({"action": "query", "format": "json", "titles": "|".join(titles), "prop": "imageinfo", "iiprop": "url|mime|size", "iiurlwidth": 900})
        )
        urls = []
        for p in data2.get("query", {}).get("pages", {}).values():
            ii = (p.get("imageinfo") or [{}])[0]
            if ii.get("mime") in ("image/jpeg", "image/png") and (ii.get("width") or 0) >= 600 and (ii.get("height") or 0) >= 400:
                u = (ii.get("thumburl") or ii.get("url") or "").split("?")[0]
                if u:
                    urls.append(u)
        return urls
    except Exception:
        return []


def ov_strict_search(q: str, must_words: list[str] | None, limit: int = 16, bad_words: list[str] | None = None) -> list[str]:
    try:
        data = api_get("https://api.openverse.org/v1/images/?" + urllib.parse.urlencode({"q": q, "page_size": limit}))
        urls = []
        for r in data.get("results", []):
            title = r.get("title") or ""
            w, h = r.get("width") or 0, r.get("height") or 0
            u = r.get("url") or ""
            if w < 600 or h < 400 or w < h * 0.85:
                continue
            if not (u.startswith("https://live.staticflickr.com/") or u.startswith("https://upload.wikimedia.org/")):
                continue
            if title_is_clean(title, must_words, bad_words):
                urls.append(u)
        return urls
    except Exception:
        return []


def pick_bucket(row: dict) -> str:
    norm_name = normalize_text(row.get("name", ""))
    sub = row.get("subtitle", "") or ""
    cuisine_hint = normalize_text(sub.split("Phong vị:", 1)[1]) if "Phong vị:" in sub else ""
    norm = f"{norm_name} {cuisine_hint}".strip()
    cat = row.get("category", "dac-san")

    if cat == "bien-thien-nhien":
        return "beach_nature"
    if cat == "tham-quan":
        if has_word(norm_name, ("bien", "beach", "cong vien", "park")):
            return "beach_nature"
        if has_word(norm_name, ("chua", "pagoda", "temple", "dinh", "mieu")):
            return "landmark_pagoda"
        return "landmark_heritage"

    if cat == "cafe":
        if has_word(norm_name, ("tea", "tra", "matcha", "bakery", "cake", "banh ngot", "juice", "smoothie", "sinh to", "boba", "tiramisu")):
            return "tea_bakery"
        if has_word(norm_name, ("che", "kem", "ice cream", "gelato", "bingsu", "tau hu")):
            return "dessert"
        if has_word(norm_name, ("chay", "vegan", "vegetarian")):
            return "vegetarian"
        if has_word(norm_name, ("ca phe", "caphe", "phin", "sua da", "cong", "highland", "highlands", "trung", "muoi")):
            return "viet_coffee"
        return "modern_cafe"

    if cat == "hai-san" or has_word(norm_name, ("hai san", "seafood", "quan oc", "oc", "hau", "tom hum", "cua bien", "crab", "oyster", "shrimp", "lobster", "ghe", "muc")):
        return "seafood"
    if has_word(norm, ("chay", "vegan", "vegetarian")):
        return "vegetarian"
    if has_word(norm, ("banh mi", "banh my")):
        return "banh_mi"
    if has_word(norm, ("pizza", "italian", "pasta", "spaghetti")):
        return "pizza_italian"
    if has_word(norm, ("burger", "steak", "bistro", "french", "american")):
        return "burger_western"
    if has_word(norm, ("sushi", "ramen", "japan", "nhat", "izakaya", "sashimi")):
        return "japanese"
    if has_word(norm, ("korean", "han quoc", "kimchi", "bibimbap", "k-pub", "gogi", "dookki")):
        return "korean"
    if has_word(norm, ("indian", "an do", "curry", "thai", "pad thai", "tomyum")):
        return "indian_thai"
    if has_word(norm, ("lau", "hotpot", "nuong", "bbq", "grill")):
        return "hotpot_bbq"
    if has_word(norm, ("che", "kem", "ice cream", "gelato", "bingsu", "tau hu")):
        return "dessert"

    if has_word(norm, ("pho", "bun", "mi", "mien", "hu tieu", "banh canh", "cao lau", "ramen")):
        return "viet_soup"
    if has_word(norm, ("banh xeo", "nem", "cuon", "cha gio", "banh beo", "banh loc", "banh dap")):
        return "viet_street"
    return "viet_rice_dry"


def replace_supabase_batch(rows: list[dict]) -> None:
    if not rows:
        return
    ids_filter = ",".join(r["id"] for r in rows)
    del_req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/places?id=in.({urllib.parse.quote(ids_filter)})",
        headers={"apikey": SUPABASE_ANON_KEY, "Prefer": "return=minimal"},
        method="DELETE",
    )
    with urllib.request.urlopen(del_req, timeout=25, context=SSL_CTX) as r:
        r.read()

    post_req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/places",
        data=json.dumps(rows, ensure_ascii=False).encode("utf-8"),
        headers={"apikey": SUPABASE_ANON_KEY, "Content-Type": "application/json", "Prefer": "return=minimal"},
        method="POST",
    )
    with urllib.request.urlopen(post_req, timeout=25, context=SSL_CTX) as r:
        r.read()


def main():
    print("1. Thu thập kho ảnh sạch chuẩn chủ đề (Wikimedia Categories + Openverse lọc tiêu đề)...")
    raw_pools: dict[str, list[str]] = {}
    all_candidate_urls: set[str] = set()

    for bucket, cfg in BUCKET_SOURCES.items():
        urls = []
        bad_words = cfg.get("bad_words")
        for cat_name in cfg["wm_cats"]:
            urls.extend(wm_cat_search(cat_name, 16, bad_words))
        for q in cfg["ov"]:
            urls.extend(ov_strict_search(q, cfg["must_words"], 14, bad_words))
        deduped = list(dict.fromkeys(urls))
        raw_pools[bucket] = deduped
        all_candidate_urls.update(deduped)
        print(f"  [{bucket}] {len(deduped)} ứng viên chuẩn")

    exact_candidates: dict[str, list[str]] = {}
    for kw, (mode, q) in EXACT_LANDMARK_QUERIES.items():
        hits = wm_text_search(q, 3) if mode == "wm" else ov_strict_search(q, None, 3)
        if hits:
            exact_candidates[kw] = hits
            all_candidate_urls.update(hits)

    print(f"2. Kiểm tra HTTP 200 cho {len(all_candidate_urls)} URL ảnh...")
    valid_urls: set[str] = set()
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        futures = {pool.submit(check_url_ok, u): u for u in all_candidate_urls}
        for fut in concurrent.futures.as_completed(futures):
            u = futures[fut]
            if fut.result():
                valid_urls.add(u)
    print(f"  ✓ {len(valid_urls)}/{len(all_candidate_urls)} URL hợp lệ!")

    verified_pools = {b: [u for u in urls if u in valid_urls] for b, urls in raw_pools.items()}
    verified_exact = {kw: [u for u in urls if u in valid_urls] for kw, urls in exact_candidates.items()}

    print("3. Tải 460 địa điểm từ Supabase...")
    req = urllib.request.Request(
        f"{SUPABASE_URL}/rest/v1/places?select=*&limit=1000",
        headers={"apikey": SUPABASE_ANON_KEY},
    )
    with urllib.request.urlopen(req, timeout=20, context=SSL_CTX) as resp:
        rows = json.loads(resp.read().decode("utf-8"))

    updated_rows: list[dict] = []
    bucket_counters: dict[str, int] = {}

    for row in rows:
        pid = row["id"]
        if str(row.get("image", "")).startswith("data:") or pid.startswith("gmap-") or not pid.startswith("osm-"):
            continue

        norm = normalize_text(row.get("name", ""))
        row_changed = False

        # Heal OSM rows misclassified as hai-san due to substring 'oc ' (e.g. Ngoc, Quoc, Phuoc)
        if row.get("category") == "hai-san" and not has_word(norm, ("hai san", "seafood", "oc", "hau", "tom hum", "crab", "oyster", "shrimp", "lobster", "ghe", "muc")):
            if has_word(norm, ("ca phe", "caphe", "coffee", "cafe", "tra", "tra sua", "matcha", "tea", "espresso", "roastery", "bakery")):
                row["category"] = "cafe"
                row["time_slots"] = ["sang", "chieu", "toi"]
                row["avg_cost"] = 50000
                row["price_range"] = "30.000đ – 75.000đ"
                row_changed = True
            elif re.search(r"[a-z]oc(?![a-z0-9])", norm):
                row["category"] = "dac-san"
                row["avg_cost"] = 120000
                row["price_range"] = "50.000đ – 180.000đ"
                row_changed = True

        # Clean leftover "Hải sản" subtitle/tag text on non-seafood rows
        if row.get("category") != "hai-san":
            replacement_label = "Cà phê & Đồ uống" if row.get("category") == "cafe" else "Quán ăn & Ẩm thực"
            sub = row.get("subtitle") or ""
            if "Hải sản" in sub:
                row["subtitle"] = sub.replace("Hải sản", replacement_label)
                row_changed = True
            tags = row.get("tags") or []
            if any(t == "Hải sản" for t in tags):
                row["tags"] = [replacement_label if t == "Hải sản" else t for t in tags]
                row_changed = True

        chosen = None

        for kw, hits in verified_exact.items():
            if kw in norm and hits and (
                kw in ("cong caphe", "banh mi phuong") or row.get("category") in ("tham-quan", "bien-thien-nhien")
            ):
                chosen = hits[0]
                break

        if not chosen:
            bucket = pick_bucket(row)
            pool_urls = verified_pools.get(bucket) or verified_pools.get("viet_rice_dry") or []
            if pool_urls:
                idx = bucket_counters.get(bucket, 0)
                bucket_counters[bucket] = idx + 1
                chosen = pool_urls[idx % len(pool_urls)]

        if chosen and chosen != row.get("image"):
            row["image"] = chosen
            row_changed = True

        if row_changed:
            updated_rows.append(row)

    print(f"4. Đang cập nhật ảnh sạch cho {len(updated_rows)} địa điểm trên Supabase...")
    batch_size = 40
    for i in range(0, len(updated_rows), batch_size):
        replace_supabase_batch(updated_rows[i : i + batch_size])
        print(f"  ✓ Đã cập nhật {min(i + batch_size, len(updated_rows))}/{len(updated_rows)} địa điểm")

    with urllib.request.urlopen(
        urllib.request.Request(f"{SUPABASE_URL}/rest/v1/places?select=image&limit=1000", headers={"apikey": SUPABASE_ANON_KEY}),
        timeout=20,
        context=SSL_CTX,
    ) as verify_resp:
        after_rows = json.loads(verify_resp.read().decode("utf-8"))

    distinct_imgs = len({r["image"] for r in after_rows})
    print(f"\nXÁC MINH SUPABASE: Tổng {len(after_rows)} điểm, đang sử dụng {distinct_imgs} ảnh thật chuẩn xác khác nhau!")


if __name__ == "__main__":
    main()
