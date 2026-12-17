#!/usr/bin/env python3
"""
Phố & Vị — Local Shared Backend Server (Python stdlib + SQLite)
Serves static web assets AND shared community REST APIs for places & reviews.
No third-party packages required.
"""

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse
import json
import os
import sqlite3
import time
import uuid

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "phovavi.db"
MAX_BODY_BYTES = 6 * 1024 * 1024  # 6 MB (supports base64 photo uploads)


def init_db() -> None:
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS places (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                subtitle TEXT NOT NULL,
                area TEXT NOT NULL,
                area_label TEXT NOT NULL,
                category TEXT NOT NULL,
                time_slots TEXT NOT NULL,
                price_level INTEGER NOT NULL DEFAULT 1,
                price_range TEXT NOT NULL,
                avg_cost INTEGER NOT NULL DEFAULT 50000,
                open_hours TEXT NOT NULL,
                best_time TEXT NOT NULL,
                address TEXT NOT NULL,
                lat REAL NOT NULL,
                lng REAL NOT NULL,
                image TEXT NOT NULL,
                tags TEXT NOT NULL,
                must_try TEXT NOT NULL,
                local_tip TEXT NOT NULL,
                description TEXT NOT NULL,
                contributor TEXT NOT NULL DEFAULT 'Cộng đồng',
                created_at INTEGER NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reviews (
                id TEXT PRIMARY KEY,
                place_id TEXT NOT NULL,
                author TEXT NOT NULL,
                date TEXT NOT NULL,
                rating INTEGER NOT NULL,
                text TEXT NOT NULL,
                helpful INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_reviews_place ON reviews(place_id)")
        conn.commit()


def row_to_place(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "isUserContributed": True,
        "isCommunityShared": True,
        "name": row["name"],
        "subtitle": row["subtitle"],
        "area": row["area"],
        "areaLabel": row["area_label"],
        "category": row["category"],
        "timeSlots": json.loads(row["time_slots"]),
        "priceLevel": row["price_level"],
        "priceRange": row["price_range"],
        "avgCost": row["avg_cost"],
        "rating": 5.0,
        "reviewCount": 1,
        "openHours": row["open_hours"],
        "bestTime": row["best_time"],
        "address": row["address"],
        "coords": [row["lat"], row["lng"]],
        "image": row["image"],
        "tags": json.loads(row["tags"]),
        "mustTry": json.loads(row["must_try"]),
        "localTip": row["local_tip"],
        "description": row["description"],
        "contributor": row["contributor"],
        "createdAt": row["created_at"],
        "reviews": [],
    }


def list_places() -> list[dict]:
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM places ORDER BY created_at DESC").fetchall()
        return [row_to_place(r) for r in rows]


def create_place(payload: dict) -> dict:
    name = str(payload.get("name", "")).strip()
    subtitle = str(payload.get("subtitle", "")).strip()
    address = str(payload.get("address", "")).strip()
    if not name or not subtitle or not address:
        raise ValueError("Thiếu tên quán, mô tả ngắn hoặc địa chỉ.")

    area = "hoian" if payload.get("area") == "hoian" else "danang"
    area_label = str(payload.get("areaLabel") or ("TP. Hội An" if area == "hoian" else "TP. Đà Nẵng")).strip()
    category = str(payload.get("category") or "dac-san").strip()
    time_slots = payload.get("timeSlots") if isinstance(payload.get("timeSlots"), list) else ["sang", "trua"]
    avg_cost = max(0, int(payload.get("avgCost") or 50000))
    price_level = 3 if avg_cost >= 200000 else (2 if avg_cost >= 80000 else 1)
    price_range = str(payload.get("priceRange") or f"{avg_cost:,}đ").strip()
    open_hours = str(payload.get("openHours") or "07:00 – 21:00").strip()
    best_time = str(payload.get("bestTime") or "Cả ngày").strip()

    coords = payload.get("coords") if isinstance(payload.get("coords"), list) and len(payload["coords"]) == 2 else None
    lat = float(coords[0]) if coords else (15.8780 if area == "hoian" else 16.0645)
    lng = float(coords[1]) if coords else (108.3290 if area == "hoian" else 108.2210)

    image = str(payload.get("image") or "images/mi-quang.jpg")
    tags = payload.get("tags") if isinstance(payload.get("tags"), list) else ["Cộng đồng đề xuất"]
    must_try = payload.get("mustTry") if isinstance(payload.get("mustTry"), list) else [name]
    local_tip = str(payload.get("localTip") or "Địa điểm do cộng đồng Phố & Vị đóng góp.").strip()
    description = str(payload.get("description") or subtitle).strip()
    contributor = str(payload.get("contributor") or "Thành viên cộng đồng").strip()

    place_id = f"community-{uuid.uuid4().hex[:10]}"
    now = int(time.time())

    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO places (
                id, name, subtitle, area, area_label, category, time_slots,
                price_level, price_range, avg_cost, open_hours, best_time,
                address, lat, lng, image, tags, must_try, local_tip,
                description, contributor, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                place_id,
                name,
                subtitle,
                area,
                area_label,
                category,
                json.dumps(time_slots, ensure_ascii=False),
                price_level,
                price_range,
                avg_cost,
                open_hours,
                best_time,
                address,
                lat,
                lng,
                image,
                json.dumps(tags, ensure_ascii=False),
                json.dumps(must_try, ensure_ascii=False),
                local_tip,
                description,
                contributor,
                now,
            ),
        )
        conn.commit()
        conn.row_factory = sqlite3.Row
        row = conn.execute("SELECT * FROM places WHERE id = ?", (place_id,)).fetchone()
        return row_to_place(row)


def delete_place(place_id: str) -> bool:
    with sqlite3.connect(DB_PATH) as conn:
        cur = conn.execute("DELETE FROM places WHERE id = ?", (place_id,))
        conn.execute("DELETE FROM reviews WHERE place_id = ?", (place_id,))
        conn.commit()
        return cur.rowcount > 0


def list_reviews_grouped() -> dict[str, list[dict]]:
    grouped: dict[str, list[dict]] = {}
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM reviews ORDER BY created_at DESC").fetchall()
        for r in rows:
            item = {
                "id": r["id"],
                "author": r["author"],
                "date": r["date"],
                "rating": r["rating"],
                "text": r["text"],
                "helpful": r["helpful"],
            }
            grouped.setdefault(r["place_id"], []).append(item)
    return grouped


def create_review(payload: dict) -> dict:
    place_id = str(payload.get("placeId", "")).strip()
    author = str(payload.get("author", "")).strip()
    text = str(payload.get("text", "")).strip()
    rating = max(1, min(5, int(payload.get("rating") or 5)))
    date_str = str(payload.get("date") or time.strftime("%d/%m/%Y")).strip()

    if not place_id or not author or not text:
        raise ValueError("Thiếu thông tin đánh giá.")

    rev_id = f"rev-{uuid.uuid4().hex[:10]}"
    now = int(time.time())

    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            """
            INSERT INTO reviews (id, place_id, author, date, rating, text, helpful, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (rev_id, place_id, author, date_str, rating, text, now),
        )
        conn.commit()

    return {
        "id": rev_id,
        "placeId": place_id,
        "author": author,
        "date": date_str,
        "rating": rating,
        "text": text,
        "helpful": 0,
    }


class PhoVaViHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        req_path = urlparse(self.path).path
        if req_path.endswith((".html", ".js", ".css")) or req_path in ("/", "/sw.js", "/manifest.json"):
            self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def _send_json(self, status: int, data: object) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_BODY_BYTES:
            raise ValueError("Dữ liệu gửi lên không hợp lệ hoặc vượt quá 6MB.")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self._send_json(200, {"ok": True, "mode": "sqlite", "db": DB_PATH.name})
            return

        if path == "/api/places":
            self._send_json(200, {"places": list_places()})
            return

        if path == "/api/reviews":
            self._send_json(200, {"reviews": list_reviews_grouped()})
            return

        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            payload = self._read_json_body()
            if path == "/api/places":
                created = create_place(payload)
                self._send_json(201, {"place": created})
                return

            if path == "/api/reviews":
                created = create_review(payload)
                self._send_json(201, {"review": created})
                return

            self._send_json(404, {"error": "Endpoint not found"})
        except ValueError as err:
            self._send_json(400, {"error": str(err)})
        except Exception as err:
            self._send_json(500, {"error": f"Server error: {err}"})

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path.startswith("/api/places/"):
            place_id = path.removeprefix("/api/places/").strip()
            if not place_id:
                self._send_json(400, {"error": "Missing place id"})
                return
            deleted = delete_place(place_id)
            if deleted:
                self._send_json(200, {"deleted": True, "id": place_id})
            else:
                self._send_json(404, {"error": "Place not found"})
            return

        self._send_json(404, {"error": "Endpoint not found"})


def main():
    init_db()
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8088"))
    server = ThreadingHTTPServer((host, port), PhoVaViHandler)
    print(f"Phố & Vị shared server running at http://localhost:{port} (SQLite: {DB_PATH})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
