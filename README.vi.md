# MR. AUTOPOST CLOUD

[Español](README.md) · [English](README.en.md) · [Tiếng Việt](README.vi.md)

Nền tảng đa ngôn ngữ giúp tự động hóa biên tập và đăng nội dung lên YouTube, Facebook, Instagram và TikTok.

## Bắt đầu nhanh (Windows)
Yêu cầu: Git, Node.js 22 trở lên và PowerShell. Sao chép kho mã nguồn riêng tư này bằng tài khoản của bạn đã được cấp quyền. Mở PowerShell trong thư mục vừa sao chép:

```powershell
npm ci --ignore-scripts --include=dev
npm test
npm test --prefix web
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/04_iniciar.ps1 -HybridPublish
```
Mở http://127.0.0.1:4173/ và chọn ES, EN hoặc VI ở thanh trên cùng. Để dừng ứng dụng, chạy `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/06_detener.ps1`.

## Sử dụng lần đầu
- Kết nối tài khoản của chính bạn trong mục Mạng xã hội và Trợ lý AI. Cấu hình nhà cung cấp theo quyền hạn và điều khoản sử dụng; gói thuê bao trò chuyện không đồng nghĩa với quyền truy cập API.
- Tải lên video MP4, ảnh bìa và các tệp SRT tương ứng; kịch bản là tùy chọn. Hệ thống ưu tiên văn bản hợp lệ trước khi phân tích âm thanh và khung hình.
- Xem lại đề xuất biên tập: YouTube Research → Gemini → Muse → GPT → Claude. Gemini là bộ điều phối chính.
- Kiểm thử một nội dung trong phòng thử nghiệm, xác thực mà chưa đăng, rồi chỉ cấp phép đăng lên tài khoản thử nghiệm của chính bạn. Kiểm tra ID từ xa và siêu dữ liệu trên nền tảng.
- Trong Lịch đăng thông minh, chọn ngày, xem lại giờ đề xuất và phê duyệt lô nội dung. Múi giờ độc lập với ngôn ngữ.

## Cộng tác và trạng thái dự án
Bản sao sạch khởi động mà không có tài khoản của chủ sở hữu. Không xóa `.mr-collaborator-isolated`; không chia sẻ `.runtime`, thông tin xác thực, cookie, phiên đăng nhập, tệp đa phương tiện hoặc tệp `.env` thật. Không thêm bí mật vào GitHub Actions. Làm việc trên nhánh riêng và gửi Pull Request; không hợp nhất khi chưa được xem xét. Chỉ sử dụng tài khoản thử nghiệm của bạn và cơ chế được nền tảng cho phép.

Báo cáo kiểm toán bản phát hành ban đầu ghi nhận 378 bài kiểm thử đạt, không có lỗi và 3 bài bị bỏ qua. Việc đăng nội dung thực tế đầy đủ và đăng nhập bằng tài khoản mới vẫn cần kiểm thử nghiệm thu. Không bảo đảm mọi chức năng đều được từng nền tảng hỗ trợ. Các bot tương lai phải là bộ tích hợp được cô lập, có cấp quyền, báo cáo tiến độ, giới hạn số lần thử lại, ngăn đăng trùng và xác minh từ xa; không được vượt qua cơ chế bảo mật.

## Tài liệu kỹ thuật
[Kiến trúc](docs/ARCHITECTURE.md) · [Khả năng hỗ trợ](docs/CAPABILITIES.md) · [Hợp đồng giao diện](contracts/) · [Thiết kế](DESIGN.md)

Hướng dẫn đầy đủ có hình minh họa sẽ được chuẩn bị sau khi xác nhận hoạt động thực tế.
