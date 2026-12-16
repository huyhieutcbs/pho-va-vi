# Phố & Vị — Cẩm Nang Du Lịch & Ẩm Thực Đà Nẵng · Hội An (v2.1 — Cộng đồng dùng chung)

Ứng dụng web du lịch & ẩm thực bản địa **Đà Nẵng – Hội An** hỗ trợ đóng góp quán mới bằng bản đồ chạm chọn vị trí, lưu trữ cộng đồng dùng chung qua **Python + SQLite** (chạy ngay không cần cài thêm thư viện) và sẵn sàng kết nối **Supabase** để đưa lên Internet.

## Tính năng nổi bật

1. **Khám phá 16 điểm đến & quán ngon tuyển chọn + Lọc theo khung giờ** (*Sáng · Trưa · Chiều · Tối*) + nút **Chỉ đường Google Maps**.
2. **Đóng góp quán ngon / điểm đến mới kèm bản đồ chạm chọn vị trí**
   - Chạm hoặc kéo ghim đỏ trực tiếp trên bản đồ mini (hoặc dùng nút *Đà Nẵng / Hội An / Vị trí của tôi*) thay vì phải nhớ kinh độ/vĩ độ.
   - Khi chạy qua `server.py` (hoặc Supabase), mọi quán ăn & đánh giá mới được lưu vào cơ sở dữ liệu chung (`phovavi.db`) để mọi người dùng cùng thấy ngay.
3. **Bản đồ tương tác (Leaflet + OpenStreetMap)** với ghim màu theo danh mục và chế độ vẽ **tuyến đường theo từng ngày**.
4. **Lập lịch trình 3 mẫu có sẵn, In PDF & Sao lưu `.json`** (*2N1Đ Kinh điển · Food Tour 1 ngày · 3N2Đ Khám phá sâu*).
5. **Yêu thích, Nhật ký cá nhân & Dark Mode (Đêm Đèn Lồng)**.

## Chạy ứng dụng với cơ sở dữ liệu dùng chung (Python + SQLite)

```bash
python3 server.py
```

Sau đó mở trình duyệt tại `http://localhost:8088` (hoặc dùng IP máy tính trên cùng mạng Wi-Fi để điện thoại cùng truy cập và đóng góp chung). Dữ liệu cộng đồng được lưu tự động trong tệp `phovavi.db`.

## Đưa lên Internet với Supabase (cộng đồng toàn cầu)

1. Tạo dự án miễn phí tại [supabase.com](https://supabase.com).
2. Mở **SQL Editor** trên Supabase, dán và chạy toàn bộ tệp `supabase/schema.sql`.
3. Mở tệp `supabase-config.js`, điền `url` (Project URL) và `anonKey` (Anon Public Key) của bạn.
4. Đưa thư mục này lên bất kỳ dịch vụ hosting tĩnh nào (Vercel, Netlify, Cloudflare Pages, GitHub Pages) — ứng dụng sẽ tự động chuyển sang trạng thái **Đồng bộ đám mây (Supabase)**!
