# Hướng dẫn đưa Phố & Vị lên Internet miễn phí (Supabase + Vercel / Netlify)

Ứng dụng **Phố & Vị** không cần bước build phức tạp — bạn chỉ cần 3 bước ngắn (khoảng 3 phút) để mọi người trên toàn thế giới cùng mở web, thêm quán ngon và viết đánh giá chung:

## Bước 1: Tạo cơ sở dữ liệu miễn phí trên Supabase
1. Truy cập [supabase.com](https://supabase.com) và tạo 1 dự án mới (gói Free).
2. Vào mục **SQL Editor** -> **New query** -> dán toàn bộ nội dung tệp `supabase/schema.sql` (hoặc bấm nút **Sao chép mã SQL tạo bảng** ngay trong khung Cài đặt Supabase của app) rồi bấm **Run**.
3. Vào **Project Settings -> API**, sao chép 2 giá trị:
   - **Project URL** (dạng `https://xxxx.supabase.co`)
   - **anon public key**

## Bước 2: Gắn khóa kết nối vào ứng dụng
- **Cách nhanh để thử ngay trên máy:** Mở app -> bấm vào nhãn trạng thái **`● Đồng bộ cộng đồng (SQLite)`** -> dán **Project URL** và **Anon Key** -> bấm **Kiểm tra & Kết nối Supabase**.
- **Cách cố định trước khi đưa lên Internet:** Mở tệp `supabase-config.js`, điền 2 giá trị vào `SUPABASE_CONFIG.url` và `SUPABASE_CONFIG.anonKey` rồi lưu lại.

## Bước 3: Xuất bản lên Internet miễn phí
Chọn 1 trong 3 cách dễ nhất:
- **Netlify Drop (không cần Git):** Truy cập [app.netlify.com/drop](https://app.netlify.com/drop) và kéo thả toàn bộ thư mục `pho-va-vi` (trừ file `phovavi.db` & `server.py`) vào trình duyệt — có ngay link `https://...netlify.app` sau 10 giây!
- **Vercel:** Đẩy thư mục lên GitHub -> vào [vercel.com](https://vercel.com) -> Import Repo -> bấm **Deploy** (đã có sẵn tệp `vercel.json`).
- **Cloudflare Pages:** Tải trực tiếp thư mục lên Cloudflare Pages (Direct Upload).

Khi mở link công khai, ứng dụng sẽ tự động hiện **`● Đồng bộ đám mây (Supabase)`** và tất cả mọi người có thể cùng đóng góp quán ngon, viết review, tạo lịch trình thông minh và gửi link chia sẻ lịch trình cho nhau!
