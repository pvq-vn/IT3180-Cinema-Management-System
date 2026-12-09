# CineHub CMS — Hệ thống Website Quản lý và Đặt vé Rạp chiếu phim (v2.0)

- **Học phần:** IT3180 — Nhập môn Công nghệ Phần mềm (Trường CNTT&TT — Đại học Bách khoa Hà Nội)
- **Học kỳ:** 2025.2 (Năm học 2025–2026)
- **Giảng viên hướng dẫn:** TS. Nguyễn Nhất Hải
- **Nhóm thực hiện:** Nhóm 3 (CineHub Team)
- **Kho lưu trữ GitHub:** <https://github.com/pvq-vn/IT3180-Cinema-Management-System>

| STT | Họ và tên | MSSV | Vai trò dự án (Scrum & SCM) | Phân hệ phụ trách |
| :-: | :--- | :---: | :--- | :--- |
| 1 | **Phạm Văn Quyết** | `202416331` | Project Manager / Scrum Master / Trưởng ban CCB | Scope, ProjectPlan, Thống kê & Báo cáo doanh thu, Quản trị tài khoản |
| 2 | **Vũ Việt Tiến** | `202416362` | Product Owner / Business Analyst / Thành viên CCB | SRS Document, Quản lý Phim & Lịch chiếu, Đặt vé trực tuyến |
| 3 | **Hà Sỹ Bách** | `202416129` | Software Architect / Lead Dev / SCM Manager | SDD Document, Kiến trúc MVC, Sơ đồ ghế & Khóa giao dịch (`BR02`, `BR03`, `R01`), Bảo mật PBKDF2 |
| 4 | **Lê Anh Tuấn** | `202416639` | UI/UX Designer / Frontend Developer | Thiết kế Giao diện Dark Cinema v2.0, Quầy POS, Cổng Soát vé QR |
| 5 | **Nguyễn Xuân Hồng Quân** | `202416321` | QA/QC Lead / Tester / Configuration Auditor | TestPlan, TestReport (Kiểm thử Hộp trắng CFG & Hộp đen), Quản lý Combo F&B |

---

## 1. Kiến trúc Phần mềm (Web MVC — Java 21)

Mã nguồn được tổ chức theo kiến trúc phân tầng **Model – View – Controller – Service (Web MVC)** và tuân thủ **Sun Java Coding Conventions & Javadoc**:

- `src/main/java/com/cinehub/models/`: 9 lớp thực thể ánh xạ 10 bảng CSDL 3NF (`User`, `Movie`, `Auditorium`, `Seat`, `Showtime`, `ShowtimeSeat`, `Combo`, `Invoice`, `Ticket`) cùng cấu trúc tái cấu trúc mã nguồn (**Refactoring — Chương 8**): đa hình tính giá ghế `SeatPricingPolicy` (`StandardSeatPricing`, `VipSeatPricing`, `CoupleSeatPricing`) và mẫu Null Object (`ComboOrderItem` / `NullComboOrderItem`).
- `src/main/java/com/cinehub/services/`: 8 lớp dịch vụ nghiệp vụ (`AuthService`, `UserService`, `MovieService`, `AuditoriumService`, `ShowtimeService`, `ComboService`, `BookingService`, `ReportService`) thực thi nghiêm ngặt 5 quy tắc nghiệp vụ **BR01–BR05** và kiểm soát xung đột đồng thời **R01**.
- `src/main/java/com/cinehub/controllers/`: 8 lớp điều khiển RESTful HTTP (`BaseController`, `AuthController`, `UserController`, `MovieController`, `ShowtimeController`, `ComboController`, `BookingController`, `ReportController`).
- `src/main/java/com/cinehub/utils/`: `DatabaseConnection` (JDBC H2/MySQL), `PasswordUtils` (**PBKDF2-HMAC-SHA256** 120.000 vòng + salt ngẫu nhiên 16 byte, tự nâng cấp mật khẩu cũ), `SessionManager` (token 256-bit, thu hồi phiên tức thì theo `userId`), `JsonUtils`, `AppConfig`.
- `src/main/resources/`: Giao diện **Dark Cinema v2.0** (`templates/index.html`, `static/css/style.css`, `static/js/app.js`, `static/favicon.svg`, và 7 áp phích vector tùy chỉnh trong `static/posters/*.svg`) tách riêng Trang chủ Phim với Trang Đặt vé độc lập (`#booking/<id>`) và tách quy trình **3 bước (Suất & Ghế → Bắp nước F&B → Thanh toán)** cho cả Đặt vé trực tuyến lẫn Quầy POS.
- `config/`: Lược đồ CSDL 10 bảng chuẩn 3NF (`schema.sql`), dữ liệu khởi tạo (`seed_data.sql`), cấu hình kết nối mẫu (`db.properties.example`) và cấu hình Checkstyle (`checkstyle.xml`).
- `test/com/cinehub/CineHubTestRunner.java`: Bộ **52 ca kiểm thử tự động** (Hộp trắng CFG, Hộp đen Bảng quyết định, Đa luồng `CountDownLatch` chống trùng ghế `R01`, Phân quyền RBAC HTTP trên cổng riêng `18089`, Hồi quy PBKDF2 & Các tính năng v2.0).

---

## 2. Phân quyền RBAC Phía Máy chủ & Không gian Làm việc

Mọi yêu cầu cần xác thực gửi mã phiên qua tiêu đề `Authorization: Bearer <token>`. Máy chủ xác định danh tính và vai trò hoàn toàn từ phiên phía máy chủ (mọi trường `userId`/`staffId` gửi từ trình duyệt đều bị bỏ qua). Khi quản lý khóa tài khoản, đổi vai trò hoặc đặt lại mật khẩu, toàn bộ phiên đang hoạt động của tài khoản đó bị thu hồi ngay lập tức.

| Nhóm API | Khách (`GUEST`) | `CUSTOMER` | `STAFF` | `MANAGER` |
| :--- | :---: | :---: | :---: | :---: |
| `GET /api/movies`, `/api/auditoriums`, `/api/showtimes`, `/api/combos`, `/api/booking/seats` | ✔ | ✔ | ✔ | ✔ |
| `POST /api/auth/login`, `POST /api/auth/register` | ✔ | ✔ | ✔ | ✔ |
| `GET /api/auth/me`, `POST /api/auth/logout`, `/api/auth/profile`, `/api/auth/change-password` | 401 | ✔ | ✔ | ✔ |
| `POST /api/booking/hold`, `/api/booking/release`, `/api/booking/checkout` (ONLINE) | 401 | ✔ | ✔ | ✔ |
| `GET /api/booking/tickets`, `GET /api/booking/invoices`, `POST /api/booking/cancel` | 401 | Chỉ của mình | Tất cả | Tất cả |
| `POST /api/booking/checkout` (POS), `POST /api/booking/checkin`, `POST /api/combos` | 401 | 403 | ✔ | ✔ |
| `POST /api/movies`, `POST /api/showtimes` (tạo/hủy suất), `GET /api/reports/dashboard`, `GET/POST /api/users` | 401 | 403 | 403 | ✔ |

---

## 3. Tài khoản Mẫu Kiểm thử (Dành cho Đánh giá & Demo)

> Lưu ý: Giao diện người dùng không chứa nút đăng nhập điền sẵn mật khẩu để bảo đảm tính thực tế như sản phẩm bàn giao. Giảng viên và kiểm thử viên có thể tự đăng ký tài khoản khách hàng mới ngay trên giao diện hoặc sử dụng các tài khoản mẫu trong `config/seed_data.sql`:

| Vai trò | Tên đăng nhập | Mật khẩu | Không gian mặc định sau đăng nhập |
| :--- | :---: | :---: | :--- |
| **Quản lý rạp (`MANAGER`)** | `admin` | `admin123` | Tổng quan KPI, Doanh thu, Phim & Lịch chiếu (`BR01`), Combo F&B, Tài khoản RBAC, Quầy POS, Soát QR |
| **Nhân viên quầy (`STAFF`)** | `staff` / `fnb_staff` | `staff123` | Quầy POS 3 bước tách biệt (Ghế → Bắp nước → Thu ngân & tính tiền thối), Cổng soát vé QR (`BR04`), Quản lý F&B |
| **Khách hàng (`CUSTOMER`)** | `customer` / `bach_hs` | `khach123` | Trang chủ Phim → Trang Đặt vé riêng 3 bước (Ghế giữ 5p → Bắp nước → Thanh toán), Ví Vé của tôi & Hóa đơn, Hồ sơ |
| **Tài khoản bị khóa (`LOCKED`)** | `locked_user` | `khach123` | Dùng kiểm chứng từ chối đăng nhập (`ACCOUNT_LOCKED`) và mở khóa trong phân hệ Tài khoản |

---

## 4. Hướng dẫn Biên dịch, Kiểm thử và Khởi chạy

Yêu cầu: **JDK 17+** (đã kiểm chứng trên **Java 21**) và thư viện H2 (`h2-1.4.200.jar` trong local Maven repository hoặc chỉ định qua classpath). Chạy trực tiếp `run-demo.bat` hoặc thực thi trong PowerShell tại thư mục gốc:

```powershell
$H2 = "$env:USERPROFILE\.m2\repository\com\h2database\h2\1.4.200\h2-1.4.200.jar"

# 1. Biên dịch toàn bộ mã nguồn và bộ kiểm thử tự động
javac -encoding UTF-8 -cp $H2 -d out `
  src\main\java\com\cinehub\models\*.java `
  src\main\java\com\cinehub\utils\*.java `
  src\main\java\com\cinehub\services\*.java `
  src\main\java\com\cinehub\controllers\*.java `
  src\main\java\com\cinehub\CineHubApplication.java `
  test\com\cinehub\CineHubTestRunner.java

# 2. Chạy bộ 52 ca kiểm thử tự động (dùng cổng kiểm thử 18089)
java "-Dfile.encoding=UTF-8" -cp "out;$H2" com.cinehub.CineHubTestRunner

# 3. Khởi động máy chủ Web MVC tại http://localhost:8080
java "-Dfile.encoding=UTF-8" -cp "out;$H2" com.cinehub.CineHubApplication
```

---

## 5. Hồ sơ Tài liệu Đồ án IT3180 (`docs/`)

Toàn bộ hồ sơ tài liệu v2.0 và bài thuyết trình đã được đồng bộ 100% với mã nguồn thực tế:

- `docs/ScopeDocument.docx` — Tài liệu Phạm vi Dự án v2.0 (In-Scope / Out-of-Scope, WBS 6 phân hệ).
- `docs/ProjectPlan.docx` — Kế hoạch Dự án v2.0 (Ước lượng UCP = 110,00 / 1.320 giờ, Gantt 4 Sprint, SCM 3 vùng IEEE 828, RMMM).
- `docs/SRS_Document.docx` — Đặc tả Yêu cầu Phần mềm v2.0 (Swimlane, FDD, 11 Use Case, 5 Business Rules `BR01–BR05`, ISO/IEC 25010).
- `docs/SDD_Document.docx` — Tài liệu Thiết kế Phần mềm v2.0 (Kiến trúc Web MVC, ECB, Sequence Diagrams, Chen ERD, CSDL 10 bảng 3NF, Detailed Class Diagram & Refactoring, Thiết kế UI/UX).
- `docs/TestPlan.docx` & `docs/TestReport.docx` — Kế hoạch & Báo cáo Kiểm thử v2.0 (CFG Hộp trắng, Bảng quyết định Hộp đen, Đa luồng `R01`, RBAC HTTP, kết quả **52/52 PASS**).
- `docs/BaoCao_IT3180_CineHub_Group3_v2.0.docx` — Báo cáo Tổng hợp Học thuật 7 Chương (gồm 21 sơ đồ chuẩn IT3180 và 10 ảnh chụp giao diện thực tế).
- `docs/CineHub_IT3180_Defense_Slides.pdf` & `docs/slides/CineHub_IT3180_Defense_Slides.tex` — Slide thuyết trình bảo vệ đồ án theo định dạng **HUST Beamer Theme**.
