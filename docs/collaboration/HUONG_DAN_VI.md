# MR. AUTOPOST CLOUD
## Hướng dẫn cộng tác toàn diện và đặc tả chức năng
Phiên bản 1.0 · Tiếng Việt · Yêu cầu mục tiêu và các kiểm thử nghiệm thu còn lại

[Español](GUIA_ES.md) · [English](GUIDE_EN.md) · [Tiếng Việt](HUONG_DAN_VI.md)

## 01. Lời nhờ hỗ trợ chân thành
Chào bạn! Cảm ơn bạn rất nhiều vì đã dành thời gian xem xét dự án này và cho tôi xem ứng dụng bot của bạn. Tôi đã dành rất nhiều giờ để xây dựng, kiểm thử và sửa lỗi MR. AUTOPOST CLOUD. Tôi rất mong hoàn thành dự án, nhưng cũng khá nản lòng vì vẫn chưa tự động hóa được tất cả công việc hằng ngày. Tôi chân thành mong nhận được sự giúp đỡ của bạn và rất trân trọng mọi lời góp ý, dù nhỏ. Tôi không mong bạn phải giải quyết mọi vấn đề ngay lập tức.

Tôi muốn nhờ bạn xem xét toàn bộ mã nguồn và vận dụng kinh nghiệm của mình để giúp tôi tích hợp các bot đăng bài đáng tin cậy. Tôi không có ý định sao chép ứng dụng của bạn hay yêu cầu bạn xây dựng lại ứng dụng của tôi từ đầu. Tôi sẵn sàng lắng nghe ý kiến và học hỏi kinh nghiệm của bạn. Mục tiêu là một hệ thống quản lý mạng xã hội thông minh, có thể học từ kết quả thực tế và đăng nội dung với ít thao tác thủ công nhất.

## 02. Mục tiêu và phân chia trách nhiệm
**Quy trình:** Kết nối tài khoản → tải tệp gốc → nhận diện → nghiên cứu → chuẩn bị bằng AI → lên lịch → phê duyệt → thực thi → xác minh → đo lường → học hỏi → lặp lại.

- Người dùng cung cấp video MP4, ảnh bìa, hình ảnh, ý tưởng, kịch bản tùy chọn và phụ đề SRT. Không cần tự viết siêu dữ liệu hay chọn giờ cho từng nội dung.
- Bộ não thông minh nghiên cứu, phân tích và tạo tiêu đề, mô tả, hashtag, thẻ SEO, đề xuất danh sách phát, nhạc phù hợp và chiến lược. Đây không chỉ là việc gửi một yêu cầu chung cho GPT.
- Lịch đăng thông minh chuyển chiến lược thành ngày giờ cụ thể cho mỗi nội dung và nền tảng. Người dùng chọn ngày và phê duyệt cả lô.
- Bot thực hiện các thao tác: tải tệp, điền các trường đã chuẩn bị, bật tùy chọn phù hợp, lên lịch và xác minh kết quả. Bot không cần nghiên cứu biên tập lại hay tự đặt ra quyết định.
- Sau khi đăng, hệ thống thu thập số liệu thực tế để cải thiện lô tiếp theo. Không sửa bài đã được phê duyệt nếu chưa có sự cho phép.

Một lô thông thường gồm 7–8 Shorts/Reels, một bộ 10 ảnh và một video MP4 đã dựng từ bộ ảnh: tổng cộng 9–10 nội dung, tối đa 36–40 lượt đăng nếu tất cả đích đến đều tương thích. Hệ thống cũng phải hỗ trợ số lượng khác, ví dụ 10 Reels. Không tự động đăng video nguồn dài. Ứng dụng không cần tự dựng video từ bộ ảnh.

## 03. Cài đặt sạch, ngôn ngữ và tài khoản
Yêu cầu: Windows, Git, Node.js 22 trở lên và PowerShell. Sao chép kho mã nguồn cộng tác riêng tư bằng tài khoản GitHub của chính bạn đã được cấp quyền. Không sử dụng thư mục, token hay giấy phép của chủ sở hữu trước đó. Giữ nguyên tệp đánh dấu `.mr-collaborator-isolated`.

```powershell
npm ci --ignore-scripts --include=dev
npm test
npm test --prefix web
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/04_iniciar.ps1 -HybridPublish
```

Mở http://127.0.0.1:4173/. Chọn ES, EN hoặc VI trên thanh đầu trang. Để dừng: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/06_detener.ps1`. Khi cập nhật, lưu các thay đổi trên nhánh riêng và chạy `git pull --ff-only` trên nhánh sạch; chạy `npm ci` nếu lockfile thay đổi. Xem xét thay đổi mới trước khi sử dụng.

Ở chế độ chính thức cục bộ, ban đầu không có thương hiệu hoặc tài khoản kết nối; chế độ mô phỏng có thể hiển thị dữ liệu giả được ghi chú rõ ràng và không có khả năng đăng thật. Ngôn ngữ điều khiển giao diện và các đề xuất biên tập mới; tác vụ đang chạy giữ ngôn ngữ ban đầu và bài đăng cũ không thay đổi. Giữ nguyên tên chính thức, ID, tệp SRT và múi giờ. Một số thông báo nội bộ vẫn có thể bằng tiếng Tây Ban Nha: hãy báo lại.

Tạo một thương hiệu hoặc dự án cho mỗi chủ đề, rồi nhóm các tài khoản YouTube, Facebook, Instagram và TikTok đã được cấp quyền. Có thể quản lý nhiều dự án. Mỗi dự án có thống kê, bộ nhớ, tùy chọn, lịch đăng và đích đến riêng. Không trộn lẫn đối tượng khán giả hoặc thông tin xác thực. Giao diện tổng quan dùng logo MR. AUTOPOST CLOUD; nhận diện kênh riêng chỉ xuất hiện khi được chọn.

## 04. Kết nối bốn mạng xã hội và các trợ lý AI
Các bước dưới đây mô tả quy trình mong muốn; tên nút và chức năng có thể khác nhau tùy tài khoản hoặc phiên bản. Việc đăng nhập thật bằng tài khoản mới chưa được chứng nhận hoàn tất.

**YouTube:** 1) Mở studio.youtube.com bằng tài khoản thử nghiệm của bạn. 2) Xác nhận đúng kênh. 3) Trong mục Mạng xã hội của MR, chọn YouTube và dùng OAuth chính thức; cấu hình ứng dụng OAuth riêng nếu cần. 4) Xem xét sự đồng ý và quyền đọc, thống kê, tải video và phụ đề phù hợp. 5) Xác minh riêng danh tính kênh, thời hạn token và khả năng đăng bài. Kết nối không đồng nghĩa với quyền đăng bài. Phải tuân thủ hạn chế kiểm duyệt dự án của nền tảng.

**Facebook:** 1) Đăng nhập facebook.com với quyền quản trị trang hợp lệ. 2) Chọn trang thử nghiệm. 3) Nếu cần cấu hình ứng dụng, dùng developers.facebook.com/apps/ và ứng dụng của bạn; kiểm tra chế độ và quyền như pages_show_list, pages_read_engagement, pages_manage_posts tùy thao tác. 4) Đăng ký/cấp quyền kết nối chính thức trong MR. 5) Xác minh trang, quyền và gia hạn token. Không yêu cầu kết nối lại nếu quyền truy cập vẫn còn hiệu lực.

**Instagram và TikTok:** quy trình tham chiếu sử dụng Zernio cho hai mạng này. 1) Đăng nhập zernio.com bằng tài khoản của bạn. 2) Trong Connections, cấp quyền cho tài khoản Instagram và TikTok thử nghiệm, kiểm tra danh tính. 3) Tạo API key riêng với quyền cần thiết. 4) Kiểm tra chính sách không lưu giữ nội dung nếu có trong Settings → Data & privacy, và điều kiện/chi phí tại Billing. 5) Đăng ký key trong thẻ Zernio của MR; phải cấp phép rõ ràng nếu cần truyền/lưu tạm thời ra bên ngoài. 6) Xác minh tài khoản và khả năng của từng định dạng. Không mặc định gói Free hay chính sách không lưu giữ luôn được bảo đảm; không tự bật dịch vụ trả phí. Nếu dùng bộ kết nối chính thức khác, ghi lại cách chuyển đổi.

**Gemini, Muse AI, GPT và Claude:** mở mục Trợ lý AI, chọn từng nhà cung cấp và cấu hình API hoặc đăng nhập qua cơ chế được phép nếu có. Người dùng mới tự cấp quyền tài khoản của mình; không tự động dùng lại phiên đăng nhập toàn hệ thống. Xác minh trạng thái thực, chức năng, mô hình và hạn mức. Gói thuê bao trò chuyện không đồng nghĩa với quyền API hay sử dụng không giới hạn. Nếu cần Muse MCP/Cloudflare, dùng thông tin xác thực riêng, cấp phép rõ ràng và chỉ chạy khi cần. Không bắt buộc có bốn gói trả phí.

## 05. Bộ não thông minh có khả năng chịu lỗi và bộ nhớ
Quy trình ưu tiên: YouTube Research → Gemini → Muse AI → GPT → Claude. Gemini là bộ điều phối ưu tiên, không bắt buộc. Muse hỗ trợ sáng tạo và phần mở đầu thu hút; GPT tối ưu SEO và văn bản; Claude kiểm tra tính nhất quán và chất lượng. Khi còn 4, 3, 2 hoặc 1 AI, chỉ phân công lại công việc cho trợ lý có khả năng phù hợp và giữ kết quả hợp lệ. Nếu không còn AI, tạm dừng phân tích mới; bài đã được phê duyệt vẫn có thể tiếp tục nếu không cần quyết định mới. Ghi rõ trợ lý thực sự đã chạy; có sẵn không có nghĩa là đã thực thi. Không bịa dữ liệu nghiên cứu hay mô phỏng thành kết quả thực.

Nhận diện ưu tiên kịch bản đủ thông tin, SRT gốc, SRT dịch, âm thanh, rồi mới đến khung hình/video khi cần. Kiểm tra liên kết theo nội dung, ngôn ngữ và định dạng. Không phân tích cùng một video bốn lần. Nghiên cứu một lần, chia sẻ ngữ cảnh tối thiểu và tái sử dụng theo dự án, ngôn ngữ và thời hạn phù hợp. Không lưu lâu dài tệp đa phương tiện ngoài bản gốc của người dùng; việc lưu tạm bên ngoài phải có sự đồng ý và chính sách rõ ràng.

**Phân tích nội bộ:** nút Phân tích/Nghiên cứu phải hoạt động cả khi không tải video mới. Truy vấn theo từng mạng: lượt xem, giữ chân người xem, thời điểm rời bỏ, tương tác, bình luận, chia sẻ, người theo dõi, CTR hoặc lượt hiển thị nếu có, hoạt động theo giờ, địa lý, thời lượng, tần suất, chủ đề, tiêu đề, ảnh bìa, mô tả, hashtag và SEO. Phân biệt số 0 thực với dữ liệu không có, dữ liệu mới với lịch sử. Tìm điểm yếu và nguyên nhân khả dĩ.

**Phân tích bên ngoài:** dùng YouTube Research, xu hướng Google, thống kê có sẵn và nguồn công khai/được phép để nghiên cứu đối thủ, thị trường ngách tương tự hoặc liên quan và nội dung vượt trội bất thường (outlier). So sánh hiệu suất nổi bật với trung vị của chính kênh, tuổi bài đăng và định dạng; không so sánh lượt xem thô thiếu ngữ cảnh. Tìm mẫu có thể áp dụng, không sao chép nội dung hay bịa số liệu riêng tư của đối thủ.

**Học hỏi:** lưu quan sát theo dự án và mạng, gồm ngày, nguồn, số liệu, chiến lược, giả thuyết, bằng chứng, độ tin cậy và kết quả. So sánh các khoảng 24 giờ, 72 giờ, 7 ngày và dài hơn khi đủ dữ liệu. Đánh giá theo định dạng, thời gian và cỡ mẫu; phân biệt tương quan với quan hệ nhân quả. Thử điều chỉnh hợp lý tiêu đề, mô tả, hashtag và giờ đăng cho lô sau, đo lường và giữ chiến lược hiệu quả. Đề xuất cải thiện ảnh bìa, dựng phim và lời kể cho người sáng tạo; không sửa bản gốc. Học hỏi ở đây là bộ nhớ và đánh giá bền vững, không phải huấn luyện lại mô hình của nhà cung cấp. Cho phép xem xét và hoàn tác chiến lược.

## 06. Quy trình tải nội dung và Lịch đăng thông minh hằng ngày
1. Chọn dự án và đích đến; tải MP4, ảnh bìa, SRT ES/EN, kịch bản tùy chọn và mười ảnh theo thứ tự. Tự liên kết bằng tên và dấu vân tay tệp; hiển thị dấu kiểm, cảnh báo và tệp thiếu cho từng nội dung. Xem trước trong từng thẻ mà không cần giảm mức thu phóng. Cho phép sắp xếp lại bộ ảnh.
2. Nhận diện và kiểm tra khả năng tương thích theo mạng. Chỉ loại nội dung không tương thích kèm lý do; không chặn các nội dung khác. Không yêu cầu SRT cho bộ ảnh.
3. Tự tạo đề xuất theo đích đến: tiêu đề nếu có trường, mô tả kèm hashtag, thẻ SEO riêng nếu áp dụng, danh sách phát có thật, khai báo và nhạc đề xuất. Hiển thị bằng chứng và trạng thái. Chưa đăng ở bước này.
4. Tự chuyển sang Lịch đăng thông minh. Chọn Hôm nay, Ngày mai (mặc định) hoặc ngày tùy chỉnh. Múi giờ có thể cấu hình độc lập với ngôn ngữ. Ở chế độ bình thường, người dùng không chọn giờ cho từng nội dung.
5. Nghiên cứu giờ đăng dựa trên hoạt động khán giả, lịch sử, thứ trong tuần, địa lý, hiệu suất chủ đề/định dạng, bài hiện có, tần suất, xu hướng Google/YouTube và giới hạn nền tảng. Google Trends không tự chứng minh giờ đăng tối ưu. Khi thiếu dữ liệu, đánh dấu giờ đề xuất là tạm thời, loại giờ đã qua và tránh đăng quá dày.
6. Hiển thị từng nội dung, đích đến, ngày giờ địa phương, chế độ thực thi, điều kiện và xung đột. Phê duyệt lô một lần; có thể loại một nội dung hoặc mạng. Giữ thứ tự kể chuyện đối với các phần liên tiếp.
7. Ưu tiên gửi cả lô để lên lịch trực tiếp trên nền tảng khi có thể. Nếu không có cơ chế lên lịch từ xa được phép, thực thi đúng giờ bằng hàng đợi cục bộ; cảnh báo rằng máy tính, phiên đăng nhập và tệp gốc phải còn khả dụng. Không khẳng định có thể tắt máy trước khi xác minh lịch từ xa và hoàn tất các bước hỗ trợ.
8. Xác minh ID từ xa, trạng thái, thời gian và siêu dữ liệu. Không đăng trùng video hay coi bản nháp là thành công. Bộ não thu thập số liệu để cải thiện lô tiếp theo.

## 07. Facebook và Instagram: quy trình thao tác của bot
**Facebook – Video/Reel:** 1) Chọn đúng trang. 2) Tạo Reel/video và tải MP4 gốc. 3) Điền tiêu đề nếu có trường, mô tả và hashtag; gắn ảnh bìa. 4) Bật tùy chọn gắn nhãn tự động nếu nút tồn tại và phù hợp; xác định đó là nhãn AI hay chức năng khác, không nhầm với SEO hoặc phụ đề tự động. 5) Trong Edit → Captions → Upload SubRip, tải tiếng Tây Ban Nha Mỹ Latinh và tiếng Anh Mỹ, xác minh cả hai. 6) Kiểm tra bản quyền; tiếp tục. 7) Áp dụng đối tượng công khai, chia sẻ tin công khai, remix và sử dụng âm thanh gốc theo tùy chọn đã xác nhận; tắt quảng cáo trả phí khi đúng sự thật; khai báo AI khi áp dụng. 8) Thêm nhạc nhẹ được phép nếu phù hợp, giữ giọng kể và bản gốc; không cắt video. 9) Lên lịch hoặc đăng và xác minh.

**Facebook – Bộ ảnh:** tạo một bài nhiều ảnh tự nhiên, tải mười ảnh gốc theo thứ tự, thêm mô tả/hashtag, đối tượng công khai và nhãn AI khi áp dụng. Đăng hoặc lên lịch. Không tạo mười bài riêng hay quảng cáo. **Video từ bộ ảnh:** dùng MP4 đã được cung cấp và theo quy trình video; tránh chồng thêm nhạc.

**Instagram – Reel:** 1) Tạo bài → chọn MP4 từ máy tính. 2) Chọn Original khi cắt khung; giữ tỉ lệ và toàn bộ thời lượng. 3) Edit → Cover photo → chọn ảnh bìa cung cấp nếu được hỗ trợ. 4) Giữ âm thanh gốc, không thêm nhạc trong quy trình yêu cầu. 5) Thêm mô tả và hashtag; tiêu đề chỉ khi giao diện có trường. 6) Bật tùy chọn gắn nhãn/AI phù hợp với nội dung và khả năng nền tảng; mặc định bỏ qua vị trí, cộng tác viên và gắn thẻ người. Không đổi trợ năng hay cài đặt nâng cao nếu chưa được phép. 7) Chia sẻ hoặc lên lịch và xác minh.

**Instagram – Bộ ảnh:** tạo bài, chọn mười ảnh đúng thứ tự, chọn Original, bỏ qua bộ lọc và điều chỉnh, nhập mô tả/hashtag rồi đăng hoặc lên lịch. MP4 từ bộ ảnh theo quy trình Reel. SRT có thể cung cấp ngữ cảnh biên tập nhưng không bắt buộc tải thành phụ đề riêng trên Instagram. Kiểm tra ảnh bìa, tỉ lệ và nhu cầu chuyển đổi mà không sửa bản gốc.

## 08. TikTok và YouTube: quy trình thao tác của bot
**TikTok – Video:** chọn đúng tài khoản → TikTok Studio/Upload → Videos → MP4. Nhập mô tả/tiêu đề phù hợp và hashtag; ảnh bìa cung cấp nếu được hỗ trợ. Chọn nhạc nhẹ được phép, giữ rõ giọng kể; chất lượng cao và hiển thị công khai nếu được phép. Xác minh bản quyền, khai báo AI/thương mại và tùy chọn tương tác. Mặc định không cắt hay thêm chữ. Lên lịch và xác minh.

**TikTok – Ảnh:** Upload → Photos → mười ảnh gốc liên tiếp; tiêu đề, mô tả và hashtag. Chọn âm thanh phù hợp, được phép, đang thịnh hành nếu thích hợp. Hiển thị công khai khi được phép, theo giờ Lịch đăng thông minh và xác nhận một bài ảnh duy nhất. MP4 từ bộ ảnh theo quy trình video. Giới hạn quan sát trong giao diện tham chiếu (tiêu đề 90 ký tự, mô tả 4.000 ký tự) không thay thế kiểm tra giới hạn API/nền tảng hiện tại. Bản nháp hoặc Creator Inbox không phải bài đã đăng được xác nhận.

**YouTube – Short:** 1) Chọn kênh được phép trong Studio/Create và tải MP4. 2) Tiêu đề (tham chiếu: tối đa 100 ký tự), mô tả kèm hashtag, thẻ SEO riêng (giao diện tham chiếu: 500 ký tự). 3) Dùng ảnh bìa cung cấp nếu Shorts hỗ trợ; xác minh phản hồi và hình thu nhỏ hiển thị. 4) Truy vấn danh sách phát thật, chọn danh sách phù hợp theo nội dung và chiến lược; không bịa ID. 5) Khai báo trung thực nội dung dành cho trẻ em, quảng bá trả phí và nội dung tổng hợp bằng AI. 6) Thêm video liên quan nếu phù hợp và được hỗ trợ. 7) Chọn ngôn ngữ gốc, tải SRT tiếng Tây Ban Nha và tiếng Anh; xác minh đúng phụ đề cung cấp, không nhầm phụ đề tự động. 8) Kiểm tra, chọn hiển thị và lên lịch. Giữ riêng tư khi thử nghiệm và cho đến khi xác minh các phụ đề bắt buộc. Mô tả phải chính xác, có ngữ cảnh, nguồn thật và CTA; chương chỉ dùng mốc thời gian thực. Không mua công cụ hay bịa dữ liệu.

**YouTube – Cộng đồng:** đây không phải video Short. Tạo bài Cộng đồng, chọn mười ảnh theo thứ tự, nhập mô tả/hashtag và lên lịch nếu được phép. Ghi bằng chứng riêng. Không mặc định có quyền dùng API bài đăng hoặc lên lịch. MP4 dựng từ bộ ảnh là một Short/video riêng.

**Quy tắc chung:** dùng ảnh bìa cho tất cả video nếu có cơ chế được phép. Không thêm nhạc vào Instagram theo yêu cầu. Nhạc Facebook/TikTok phải nhẹ, phù hợp, có quyền sử dụng và không lấn át giọng kể. Hai SRT bắt buộc cho Shorts có lời kể và được yêu cầu trên Facebook; trường hợp video bộ ảnh không có lời cần chủ sở hữu xác nhận ngoại lệ trước khi tự động hóa. Xác định chính xác nút gắn nhãn tự động Facebook/Instagram trước khi lập trình. Có nút trên giao diện thủ công không chứng minh API hỗ trợ.

## 09. Chức năng của từng cửa sổ
- **Bảng điều khiển:** tổng quan hoặc kênh được chọn, số liệu thực, trạng thái mạng/AI, tác vụ sắp tới và nút Phân tích bằng bộ não. Khi chưa kết nối, hiển thị trạng thái trống; không bịa thống kê.
- **Kênh:** tạo/nhóm thương hiệu, chọn đích đến, chuyển dự án, quản lý nhận diện, đồng bộ thống kê và cô lập tài khoản.
- **Tải nội dung:** chọn tệp/thư mục, liên kết nội dung, dấu kiểm MP4/ảnh bìa/SRT/kịch bản, sắp xếp ảnh và loại nội dung không tương thích.
- **Nhận diện:** kiểm tra định dạng và nguồn biên tập, giải thích lỗi và ưu tiên kịch bản/SRT trước khi phân tích video.
- **Xem trước:** kiểm tra tệp, thứ tự, văn bản và khả năng tương thích theo đích; giữ nguyên bản gốc.
- **Lịch đăng thông minh:** chọn ngày, tính giờ, phê duyệt lô, xử lý xung đột và hiển thị chế độ từ xa/cục bộ/hỗ trợ.
- **Truyền tải:** tiến độ theo đích đến, thời gian đã chạy, thao tác hiện tại, ID từ xa, thử lại và khôi phục.
- **Lịch sử:** kết quả có thể xác minh, ngày, nền tảng, nội dung, siêu dữ liệu, lỗi và liên kết nếu có.
- **Thống kê:** số liệu thực theo kênh/mạng, xu hướng và so sánh; cung cấp dữ liệu có nguồn và ngày cho bộ não.
- **Mạng xã hội:** kết nối tài khoản, quyền, thời hạn, ON/OFF, gia hạn và khả năng đăng hoặc trạng thái bị chặn. Không in token.
- **Trợ lý AI:** kết nối qua cơ chế được phép, xác minh khả năng thực, trạng thái từng giai đoạn và chế độ chịu lỗi.
- **Yêu cầu và thông báo:** chỉ yêu cầu can thiệp khi thật cần thiết; phân biệt lỗi, cảnh báo và giới hạn API.
- **Tạm dừng:** dừng tác vụ mới an toàn, giữ ID và trạng thái; đối soát trước khi tiếp tục.
- **Phòng thử nghiệm:** chọn một nội dung và mạng, tạo/tái sử dụng văn bản, kiểm tra chưa đăng, cấp phép thử nghiệm và xác minh ở cổng chính thức.
- **Cài đặt:** ngôn ngữ, giao diện, múi giờ, tùy chọn dự án, bảo mật, cấp phép và chính sách thực thi.

Ảnh chụp lớn, có đánh số và không chứa thông tin riêng tư sẽ được bổ sung sau khi xác minh các màn hình của bản cài đặt sạch. Tài liệu này mô tả quy trình cần đạt, không giả mạo ảnh chụp thực tế.

## 10. Hợp đồng kỹ thuật cho bot và khôi phục
Tích hợp các bộ điều hợp độc lập, không tạo thêm bộ não trùng lặp. Mỗi tác vụ nhận: ID dự án/nội dung, mạng và tài khoản được phép, tham chiếu tệp cục bộ và dấu vân tay, siêu dữ liệu đã duyệt, khai báo, danh sách phát nếu áp dụng, ngày giờ kèm múi giờ, chế độ lên lịch và khóa chống thực thi trùng. Giải quyết thông tin xác thực bên trong bộ điều hợp được cấp quyền; không đặt vào dữ liệu tác vụ hoặc nhật ký.

Đầu ra: trạng thái từng thao tác, tiến độ, thời gian, ID từ xa, ngày giờ xác nhận, siêu dữ liệu đã kiểm tra, lỗi chuẩn hóa, hành động tiếp theo và bằng chứng không có bí mật. Trạng thái tối thiểu: chờ → đã kiểm tra → đang tải → đã tải → đang xử lý → xác nhận đã lên lịch/riêng tư/công khai; thêm cần xem xét, thất bại, đã hủy và trùng lặp. Lưu ID từ xa ngay và đối soát trước khi thử lại. Nếu video đã tồn tại, chỉ bổ sung siêu dữ liệu còn thiếu khi được phép.

Giới hạn số tác vụ đồng thời theo nền tảng, đặt thời hạn, giải phóng giao diện trong finally, giới hạn thử lại với khoảng chờ tăng dần, hủy an toàn, circuit breaker và hàng đợi lưu siêu dữ liệu không chứa tệp media. Tiếp tục nội dung khác khi có lỗi; sau 24 giờ chưa khôi phục được thì yêu cầu can thiệp. Không dùng thời gian chờ hoặc tự động hóa để né giới hạn, CAPTCHA hay kiểm soát. Ưu tiên API/bộ kết nối chính thức; chỉ tự động hóa hỗ trợ khi được phép. Nếu không hỗ trợ, thông báo và đề xuất thao tác người dùng; không bịa thành công.

## 11. Kiểm thử và tiêu chí nghiệm thu
- Cài đặt trên hồ sơ Windows thực sự cô lập; xác minh không có tài khoản, không kế thừa phiên toàn hệ thống, ba ngôn ngữ và tạo thương hiệu. Kết nối tài khoản mới của bạn, kiểm tra quyền và gia hạn.
- Thử kịch bản, SRT, chỉ MP4, liên kết tệp, ảnh bìa, bộ ảnh và nhận diện. Đổi ngôn ngữ không làm đổi múi giờ, phiên hay lô đang chạy.
- Thử bộ não với 4/3/2/1/0 trợ lý; lỗi bộ điều phối, bộ nhớ đệm, phân tích nội bộ/bên ngoài, bộ nhớ riêng và chiến lược thay đổi theo bằng chứng.
- Với từng mạng, thực hiện thử nghiệm được phép cho video, bài nhiều ảnh và video bộ ảnh tùy khả năng; kiểm tra mọi siêu dữ liệu và tùy chọn bắt buộc. Không dùng tài khoản chủ sở hữu hay đăng công khai nếu chưa đồng ý.
- Thử lịch mười nội dung, giờ tương lai, tương thích, duyệt một phần, lên lịch từ xa và phương án cục bộ. Xác minh trạng thái thật theo đích và khởi động lại không đăng trùng.
- Chỉ mô phỏng lỗi trong kiểm thử: quá thời hạn, token hết hạn, trợ lý ngừng hoạt động, phản hồi không rõ, lỗi SRT, ảnh bìa bị từ chối. Đối soát ID từ xa, thử khôi phục và ghi bằng chứng. Mô phỏng không phải nghiệm thu thực.
- Rà soát mọi tệp và nhật ký bàn giao để loại thông tin cá nhân, bí mật, ID, phiên đăng nhập và media riêng tư. Kiểm toán độc lập mã nguồn bên ngoài trước khi tích hợp.

Trạng thái tham chiếu: báo cáo kiểm toán bản sao sạch ban đầu ghi nhận 378 kiểm thử đạt, 0 lỗi và 3 kiểm thử bỏ qua do điều kiện môi trường. Một lượt tải YouTube riêng tư cơ bản đã được xác nhận ở phiên bản trước; siêu dữ liệu đầy đủ, OAuth bằng tài khoản mới, đăng thực tế đầy đủ trên bốn mạng và lên lịch hàng loạt vẫn cần nghiệm thu. Kiểm thử đơn vị không đủ để chứng nhận sản xuất. Tài liệu này là yêu cầu, không phải tuyên bố chức năng mới đã triển khai.

## 12. Cộng tác, bảo mật và bàn giao
Chỉ làm việc trong kho mã nguồn riêng tư độc lập này, trên nhánh riêng. Không dùng hay yêu cầu tài khoản, mật khẩu, giấy phép, API key, cookie, `.env` thật, `.runtime`, hồ sơ trình duyệt, kho thông tin xác thực hoặc quyền truy cập máy tính từ xa của chủ sở hữu. Giữ tệp đánh dấu cô lập. Không thêm bí mật vào GitHub Actions. Mục tiêu là không phát sinh chi phí; không tự mua dịch vụ; ghi rõ giới hạn gói và quyền thực tế.

Gửi thay đổi qua Pull Request với tóm tắt, tệp sửa, kiểm thử, bằng chứng đã loại thông tin riêng tư, rủi ro và cách khôi phục. Rà soát phụ thuộc, script và đích mạng. Không hợp nhất khi chưa xem xét, không chạy mã bên ngoài trên máy riêng tư trước kiểm toán. Ưu tiên tôi mong bạn hỗ trợ: xem xét toàn bộ quy trình, đề xuất tích hợp bot, sửa lỗi đăng bài, củng cố khả năng học hỏi và xác minh lịch đăng hàng loạt. Hướng dẫn trực quan cuối cùng sẽ sử dụng bản cài đặt sạch và tài khoản thử nghiệm riêng của bạn.

Cảm ơn bạn vì sự kiên nhẫn và vì đã giúp tôi đưa dự án đến một phiên bản hữu ích, ổn định và an toàn.
