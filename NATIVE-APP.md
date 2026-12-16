# Đóng gói App Native iOS & Android cho Phố & Vị (Capacitor)

Dự án đã được cấu hình sẵn toàn bộ nền tảng **Capacitor** (`package.json`, `capacitor.config.json`) dùng chung 100% mã nguồn giao diện (`deploy-ready/`) và cơ sở dữ liệu đám mây **Supabase**.

---

## Cách 1: Build file `.apk` Android tự động trên đám mây (KHÔNG cần cài Android Studio)

1. Tạo 1 kho lưu trữ mới trên **GitHub** (vd: `pho-va-vi`) và đẩy toàn bộ thư mục dự án lên nhánh `main`.
2. Trên GitHub, vào tab **Actions** → chọn workflow **`Build Android APK (Capacitor)`** → bấm **Run workflow**.
3. Sau ~3 phút, tải tệp **`PhoVaVi-Android-APK`** (`app-debug.apk`) về gửi thẳng cho điện thoại Android cài dùng như ứng dụng gốc!

---

## Cách 2: Build App iOS (App Store) & Android ngay trên máy Mac

### 1. Cài công cụ cần thiết (chỉ làm 1 lần)
- **Node.js (bản LTS):** tải trực tiếp và cài từ https://nodejs.org
- **Để build iOS (iPhone / App Store):** cài **Xcode** miễn phí từ Mac App Store, sau đó chạy trong Terminal:
  ```bash
  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
  sudo gem install cocoapods
  ```
- **Để build Android (CH Play) trực tiếp trên máy:** cài **Android Studio** từ https://developer.android.com/studio

### 2. Khởi tạo & mở App Native
Mở Terminal tại `/Users/mac/.gemini/antigravity/scratch/pho-va-vi` và chạy:

```bash
# Cài các gói Capacitor đã khai báo sẵn
npm install

# Tạo & mở dự án iPhone trong Xcode
npm run cap:add:ios
npm run cap:ios

# (Tùy chọn) Tạo & mở dự án Android trong Android Studio
npm run cap:add:android
npm run cap:android
```

### 3. Cập nhật code sau này
Mỗi lần bạn chỉnh sửa giao diện hoặc dữ liệu trong `index.html`, `styles.css`, `app.js`, `data.js`, chỉ cần chạy đúng **1 lệnh**:

```bash
npm run cap:sync
```

Capacitor sẽ tự chạy `build-deploy.py` và đồng bộ toàn bộ bản mới nhất sang cả dự án iOS lẫn Android!

---

## Chi phí phát hành lên Kho ứng dụng chính thức
- **Google Play Store (CH Play):** phí mở tài khoản nhà phát triển **\$25** *(đóng 1 lần duy nhất)*.
- **Apple App Store (iOS):** phí tài khoản Apple Developer **\$99 / năm**.
- **Lưu ý quyền GPS & Ảnh trên iOS:** Khi mở trong Xcode, thêm mô tả tiếng Việt cho `NSLocationWhenInUseUsageDescription` (*"Phố & Vị cần vị trí của bạn để chấm tọa độ quán ăn trên bản đồ"*) và `NSPhotoLibraryUsageDescription` (*"Phố & Vị cần truy cập thư viện ảnh để bạn tải ảnh món ăn và nhật ký hành trình"*).
