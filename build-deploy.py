#!/usr/bin/env python3
"""
Đóng gói thư mục `deploy-ready/` sạch sẽ để kéo thả lên Netlify Drop, Vercel hoặc Cloudflare Pages.
Chạy lại lệnh `python3 build-deploy.py` bất cứ khi nào bạn cập nhật `supabase-config.js` hoặc giao diện.
"""

from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "deploy-ready"

FILES_TO_COPY = [
    "index.html",
    "privacy.html",
    "styles.css",
    "app.js",
    "data.js",
    "data-extra.js",
    "i18n.js",
    "supabase-config.js",
    "manifest.json",
    "sw.js",
    "vercel.json",
]

DIRS_TO_COPY = [
    "icons",
    "images",
]


def main():
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True, exist_ok=True)

    for filename in FILES_TO_COPY:
        src = ROOT / filename
        if src.exists():
            shutil.copy2(src, DIST / filename)

    for dirname in DIRS_TO_COPY:
        src_dir = ROOT / dirname
        if src_dir.exists():
            shutil.copytree(src_dir, DIST / dirname)

    total_files = sum(1 for p in DIST.rglob("*") if p.is_file())
    print(f"Đã đóng gói xong {total_files} tệp sạch vào: {DIST}")


if __name__ == "__main__":
    main()
