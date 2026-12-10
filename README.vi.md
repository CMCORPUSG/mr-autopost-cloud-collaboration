# MR. AUTOPOST CLOUD

[Español](README.md) · [English](README.en.md) · [Tiếng Việt](README.vi.md)

Nền tảng đa ngôn ngữ giúp tự động hóa biên tập và đăng nội dung lên YouTube, Facebook, Instagram và TikTok.

## Lời nhờ hỗ trợ chân thành

Chào bạn! Cảm ơn bạn rất nhiều vì đã dành thời gian xem xét dự án này. Tôi rất mong muốn hoàn thành dự án, nhưng để đi được đến giai đoạn hiện tại, tôi đã gặp không ít khó khăn. Tôi đã dành nhiều thời gian phát triển, kiểm thử và sửa lỗi hệ thống, tuy nhiên vẫn còn những thao tác mà tôi chưa thể tự động hóa hoàn toàn. Tôi chân thành mong bạn giúp đỡ, đặc biệt vì bạn có kinh nghiệm xây dựng bot và các giải pháp tự động hóa. Tôi không mong bạn phải giải quyết mọi thứ cùng một lúc; bất kỳ lời khuyên, góp ý hay cải tiến nào của bạn cũng đều rất quý giá đối với tôi.

### Mục tiêu tôi muốn đạt được

Tôi muốn chỉ cần tải các tệp gốc lên một lần, sau đó hệ thống tự chuẩn bị và lên lịch đăng nội dung trên tất cả các mạng xã hội. Một lô nội dung thông thường gồm 7–8 video ngắn, ảnh bìa và phụ đề tiếng Tây Ban Nha và tiếng Anh tương ứng, một bài đăng dạng carousel gồm 10 ảnh và một video được tạo từ các ảnh đó. Kịch bản là tùy chọn. Các trợ lý AI cần nghiên cứu, tạo tiêu đề, mô tả, hashtag và thẻ SEO, đồng thời điều chỉnh nội dung phù hợp với từng nền tảng. Sau đó, tôi chỉ muốn chọn ngày đăng, xem lại và phê duyệt cả lô; hệ thống Lịch đăng thông minh sẽ tự xác định giờ đăng và theo dõi quá trình gửi mà không đăng trùng.

### Những phần tôi rất mong bạn hỗ trợ

- Xem xét mã nguồn và chạy các bài kiểm thử từ một bản cài đặt sạch; kiểm tra kết nối với tài khoản AI và bốn mạng xã hội của chính bạn.
- Kiểm thử toàn bộ quy trình tải tệp, nhận diện nội dung (ưu tiên kịch bản/SRT), tạo nội dung biên tập và đăng bài; đồng thời kiểm tra cả ba ngôn ngữ.
- YouTube: kiểm tra tiêu đề, mô tả, thẻ SEO, danh sách phát, ảnh bìa khi được hỗ trợ, các khai báo chính xác, phụ đề SRT tiếng Tây Ban Nha/tiếng Anh và lịch đăng. Việc tải video ở chế độ riêng tư đã được xác nhận ở phiên bản trước, nhưng vẫn cần kiểm tra đầy đủ siêu dữ liệu.
- Facebook: kiểm tra video/Reels, bài đăng nhiều ảnh, thẻ, ảnh bìa và phụ đề khi được hỗ trợ. Instagram: Reels, carousel, mô tả, ảnh bìa và lịch đăng. TikTok: video, carousel, nhạc được phép sử dụng và các tùy chọn đăng bài được hỗ trợ.
- Thiết kế bot hoặc bộ tích hợp theo mô-đun cho các thao tác lặp lại được phép mà API chính thức chưa hỗ trợ, không vượt qua các giới hạn, quyền hạn hay cơ chế bảo mật.
- Cải thiện độ ổn định: tránh tình trạng tải vô thời hạn, hiển thị tiến độ, khôi phục khi lỗi mà không tải lên trùng lặp, xác minh kết quả thực tế trên từng nền tảng và kiểm thử quy trình lên lịch hàng loạt hoàn chỉnh.

Tôi mong trước tiên bạn có thể làm quen với hệ thống, rồi chúng ta cùng quyết định những phần cần sửa và tự động hóa. Bạn không cần sử dụng tài khoản hay thông tin xác thực của tôi: mã nguồn được tách riêng khỏi dữ liệu cá nhân, và mọi kiểm thử cần dùng tài khoản của chính bạn đã được cấp quyền. Nếu nền tảng không cho phép một thao tác nào đó, tôi rất mong bạn giải thích giới hạn và đề xuất phương án hợp lệ.

Tôi biết đây là một dự án khá tham vọng. Tôi thực sự trân trọng thời gian, sự kiên nhẫn và kinh nghiệm của bạn. Cảm ơn bạn rất nhiều vì đã giúp tôi tiếp tục hoàn thiện dự án.

## Tài liệu cộng tác đầy đủ

Ngoài đăng bài, bộ não cần phân tích số liệu nội bộ và bên ngoài, so sánh thị trường ngách và outlier, học theo từng dự án và cải thiện tiêu đề, ảnh bìa, hashtag và giờ đăng dựa trên kết quả. Gemini là bộ điều phối ưu tiên; bất kỳ AI khả dụng nào có đủ năng lực đều có thể tiếp tục. Bot thực hiện thao tác được phép, không thay thế nghiên cứu biên tập.

[Hướng dẫn tiếng Tây Ban Nha](docs/collaboration/GUIA_ES.md) · [Word](docs/collaboration/GUIA_ES.docx)

[Hướng dẫn tiếng Anh](docs/collaboration/GUIDE_EN.md) · [Word](docs/collaboration/GUIDE_EN.docx)

[Hướng dẫn tiếng Việt](docs/collaboration/HUONG_DAN_VI.md) · [Word](docs/collaboration/HUONG_DAN_VI.docx)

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
