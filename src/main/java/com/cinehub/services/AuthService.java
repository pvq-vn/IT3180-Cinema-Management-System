package com.cinehub.services;

import com.cinehub.models.User;
import com.cinehub.utils.DatabaseConnection;
import com.cinehub.utils.PasswordUtils;
import com.cinehub.utils.SessionManager;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.regex.Pattern;

/**
 * Lớp dịch vụ xử lý nghiệp vụ Xác thực đăng nhập và Phân quyền người dùng (AuthService).
 * Cấu trúc luồng điều khiển của phương thức {@link #authenticate(String, String)} được thiết kế
 * tường minh phục vụ Kiểm thử Hộp trắng theo Đồ thị luồng điều khiển (Control Flow Graph - CFG).
 *
 * @author Vũ Việt Tiến (202416362)
 * @version 2.0
 */
public class AuthService {

    private static final Pattern USERNAME_PATTERN = Pattern.compile("^[a-zA-Z0-9._-]{3,30}$");
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final Pattern PHONE_PATTERN = Pattern.compile("^0[0-9]{9,10}$");
    private static final int MIN_PASSWORD_LENGTH = 6;

    /**
     * Kết quả trả về của nghiệp vụ xác thực đăng nhập.
     */
    public static class AuthResult {
        private final boolean success;
        private final String statusCode;
        private final String message;
        private final String sessionToken;
        private final User user;

        /**
         * Khởi tạo kết quả xác thực.
         *
         * @param success      Trạng thái thành công hay thất bại
         * @param statusCode   Mã kết quả (SUCCESS, INVALID_INPUT, USER_NOT_FOUND, ACCOUNT_LOCKED, WRONG_PASSWORD)
         * @param message      Thông báo tiếng Việt
         * @param sessionToken Mã phiên làm việc (nếu thành công)
         * @param user         Đối tượng người dùng (nếu thành công)
         */
        public AuthResult(boolean success, String statusCode, String message,
                          String sessionToken, User user) {
            this.success = success;
            this.statusCode = statusCode;
            this.message = message;
            this.sessionToken = sessionToken;
            this.user = user;
        }

        public boolean isSuccess() {
            return success;
        }

        public String getStatusCode() {
            return statusCode;
        }

        public String getMessage() {
            return message;
        }

        public String getSessionToken() {
            return sessionToken;
        }

        public User getUser() {
            return user;
        }
    }

    /**
     * Xác thực thông tin đăng nhập của người dùng (Kiểm thử Hộp trắng CFG: V(G) = 5).
     * Các nút điều khiển (CFG Nodes):
     * - Node 1: Kiểm tra username hoặc password bị rỗng/null
     * - Node 2: Trả về lỗi INVALID_INPUT
     * - Node 3: Truy vấn thông tin User từ CSDL theo username
     * - Node 4: Kiểm tra bản ghi User có tồn tại hay không
     * - Node 5: Trả về lỗi USER_NOT_FOUND
     * - Node 6: Kiểm tra trạng thái tài khoản có bị khóa (LOCKED) hay không
     * - Node 7: Trả về lỗi ACCOUNT_LOCKED
     * - Node 8: Đối chiếu mật khẩu với chuỗi băm PBKDF2 (đọc được cả SHA-256 cũ của dữ liệu mẫu)
     * - Node 9: Trả về lỗi WRONG_PASSWORD
     * - Node 10: Khởi tạo Session Token và trả về kết quả SUCCESS
     * - Node 11: Điểm kết thúc phương thức (Exit)
     *
     * @param username Tên đăng nhập
     * @param password Mật khẩu dạng văn bản thuần
     * @return Đối tượng {@link AuthResult} chứa trạng thái và thông tin phiên
     */
    public AuthResult authenticate(String username, String password) {
        // [Node 1] Kiểm tra dữ liệu đầu vào rỗng hoặc null
        if (PasswordUtils.isBlank(username) || PasswordUtils.isBlank(password)) {
            // [Node 2] Trả về lỗi dữ liệu đầu vào không hợp lệ
            return new AuthResult(false, "INVALID_INPUT",
                    "Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.", null, null);
        }

        // [Node 3] Truy vấn người dùng theo tên đăng nhập
        User foundUser = findByUsername(username.trim());

        // [Node 4] Kiểm tra sự tồn tại của tài khoản
        if (foundUser == null) {
            // [Node 5] Trả về lỗi không tìm thấy tài khoản
            return new AuthResult(false, "USER_NOT_FOUND",
                    "Tài khoản không tồn tại trên hệ thống.", null, null);
        }

        // [Node 6] Kiểm tra trạng thái khóa của tài khoản
        if ("LOCKED".equalsIgnoreCase(foundUser.getStatus())) {
            // [Node 7] Trả về lỗi tài khoản bị khóa
            return new AuthResult(false, "ACCOUNT_LOCKED",
                    "Tài khoản của bạn đã bị khóa. Vui lòng liên hệ Quản lý rạp.", null, null);
        }

        // [Node 8] Đối chiếu mật khẩu băm (PBKDF2 có salt, hoặc SHA-256 cũ của dữ liệu mẫu)
        if (!PasswordUtils.verifyPassword(password, foundUser.getPasswordHash())) {
            // [Node 9] Trả về lỗi sai mật khẩu
            return new AuthResult(false, "WRONG_PASSWORD",
                    "Mật khẩu không chính xác. Vui lòng kiểm tra lại.", null, null);
        }

        // [Node 10] Nâng cấp băm cũ sang PBKDF2 (nếu cần) và khởi tạo phiên đăng nhập hợp lệ
        upgradeLegacyHash(foundUser, password);
        String token = SessionManager.createSession(foundUser);
        return new AuthResult(true, "SUCCESS",
                "Đăng nhập thành công. Xin chào " + foundUser.getFullName() + "!", token, foundUser);
        // [Node 11] Kết thúc hàm
    }

    /**
     * Băm lại mật khẩu định dạng SHA-256 cũ (không salt) sang PBKDF2 có salt ngay sau khi đăng nhập đúng.
     * Không làm gì nếu tài khoản đã ở định dạng mới.
     *
     * @param user          Người dùng vừa xác thực thành công
     * @param plainPassword Mật khẩu văn bản thuần vừa nhập
     */
    void upgradeLegacyHash(User user, String plainPassword) {
        if (!PasswordUtils.needsUpgrade(user.getPasswordHash())) {
            return;
        }
        String newHash = PasswordUtils.hashPassword(plainPassword);
        try (Connection conn = DatabaseConnection.getConnection();
             PreparedStatement ps = conn.prepareStatement("UPDATE users SET password_hash = ? WHERE user_id = ?")) {
            ps.setString(1, newHash);
            ps.setInt(2, user.getUserId());
            ps.executeUpdate();
            user.setPasswordHash(newHash);
        } catch (SQLException ex) {
            // Không chặn đăng nhập nếu nâng cấp thất bại; lần sau sẽ thử lại
            System.err.println("[AUTH] Không nâng cấp được mật khẩu cho user #" + user.getUserId()
                    + ": " + ex.getMessage());
        }
    }

    /**
     * Tìm kiếm người dùng trong cơ sở dữ liệu theo tên đăng nhập.
     *
     * @param username Tên đăng nhập cần tìm
     * @return Đối tượng {@link User} hoặc null nếu không tồn tại
     */
    public User findByUsername(String username) {
        String sql = "SELECT user_id, username, password_hash, full_name, email, phone, role, status "
                + "FROM users WHERE LOWER(username) = LOWER(?)";
        try (Connection conn = DatabaseConnection.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setString(1, username);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return new User(
                            rs.getInt("user_id"),
                            rs.getString("username"),
                            rs.getString("password_hash"),
                            rs.getString("full_name"),
                            rs.getString("email"),
                            rs.getString("phone"),
                            rs.getString("role"),
                            rs.getString("status")
                    );
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi truy vấn người dùng: " + ex.getMessage(), ex);
        }
        return null;
    }

    /**
     * Tìm kiếm người dùng theo mã định danh.
     *
     * @param userId Mã người dùng
     * @return Đối tượng {@link User} hoặc null nếu không tồn tại
     */
    public User findById(int userId) {
        String sql = "SELECT user_id, username, password_hash, full_name, email, phone, role, status "
                + "FROM users WHERE user_id = ?";
        try (Connection conn = DatabaseConnection.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setInt(1, userId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return new User(
                            rs.getInt("user_id"),
                            rs.getString("username"),
                            rs.getString("password_hash"),
                            rs.getString("full_name"),
                            rs.getString("email"),
                            rs.getString("phone"),
                            rs.getString("role"),
                            rs.getString("status")
                    );
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi truy vấn người dùng theo mã: " + ex.getMessage(), ex);
        }
        return null;
    }

    /**
     * Đăng ký tài khoản Khách hàng thành viên mới và khởi tạo ngay phiên đăng nhập.
     *
     * @param username Tên đăng nhập (3-30 ký tự, không dấu cách)
     * @param password Mật khẩu (tối thiểu 6 ký tự)
     * @param fullName Họ và tên đầy đủ
     * @param email    Địa chỉ email hợp lệ
     * @param phone    Số điện thoại Việt Nam (10-11 chữ số bắt đầu bằng 0)
     * @return Đối tượng {@link AuthResult}
     */
    public AuthResult registerCustomer(String username, String password, String fullName,
                                       String email, String phone) {
        String uName = username == null ? "" : username.trim();
        String fName = fullName == null ? "" : fullName.trim();
        String mail = email == null ? "" : email.trim().toLowerCase();
        String tel = phone == null ? "" : phone.trim();

        if (!USERNAME_PATTERN.matcher(uName).matches()) {
            return new AuthResult(false, "INVALID_USERNAME",
                    "Tên đăng nhập gồm 3-30 ký tự (chữ cái, số, dấu chấm, gạch dưới hoặc gạch ngang).", null, null);
        }
        if (password == null || password.length() < MIN_PASSWORD_LENGTH) {
            return new AuthResult(false, "WEAK_PASSWORD",
                    "Mật khẩu phải có ít nhất " + MIN_PASSWORD_LENGTH + " ký tự.", null, null);
        }
        if (fName.length() < 2) {
            return new AuthResult(false, "INVALID_NAME",
                    "Vui lòng nhập họ và tên đầy đủ (tối thiểu 2 ký tự).", null, null);
        }
        if (!EMAIL_PATTERN.matcher(mail).matches()) {
            return new AuthResult(false, "INVALID_EMAIL",
                    "Địa chỉ email không đúng định dạng.", null, null);
        }
        if (!PHONE_PATTERN.matcher(tel).matches()) {
            return new AuthResult(false, "INVALID_PHONE",
                    "Số điện thoại phải gồm 10-11 chữ số và bắt đầu bằng 0.", null, null);
        }

        try (Connection conn = DatabaseConnection.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COUNT(*) FROM users WHERE LOWER(username) = LOWER(?)")) {
                ps.setString(1, uName);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next() && rs.getInt(1) > 0) {
                        return new AuthResult(false, "USERNAME_EXISTS",
                                "Tên đăng nhập '" + uName + "' đã được sử dụng.", null, null);
                    }
                }
            }
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COUNT(*) FROM users WHERE LOWER(email) = LOWER(?)")) {
                ps.setString(1, mail);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next() && rs.getInt(1) > 0) {
                        return new AuthResult(false, "EMAIL_EXISTS",
                                "Địa chỉ email '" + mail + "' đã gắn với tài khoản khác.", null, null);
                    }
                }
            }

            String hash = PasswordUtils.hashPassword(password);
            String insertSql = "INSERT INTO users (username, password_hash, full_name, email, phone, role, status) "
                    + "VALUES (?, ?, ?, ?, ?, 'CUSTOMER', 'ACTIVE')";
            int newId;
            try (PreparedStatement ps = conn.prepareStatement(insertSql, Statement.RETURN_GENERATED_KEYS)) {
                ps.setString(1, uName);
                ps.setString(2, hash);
                ps.setString(3, fName);
                ps.setString(4, mail);
                ps.setString(5, tel);
                ps.executeUpdate();
                try (ResultSet keys = ps.getGeneratedKeys()) {
                    keys.next();
                    newId = keys.getInt(1);
                }
            }

            User created = new User(newId, uName, hash, fName, mail, tel, "CUSTOMER", "ACTIVE");
            String token = SessionManager.createSession(created);
            return new AuthResult(true, "REGISTERED",
                    "Đăng ký thành công! Chào mừng " + fName + " đến với CineHub.", token, created);
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi đăng ký tài khoản: " + ex.getMessage(), ex);
        }
    }

    /**
     * Cập nhật thông tin hồ sơ cá nhân của tài khoản đang đăng nhập.
     *
     * @param userId   Mã người dùng
     * @param fullName Họ và tên mới
     * @param email    Email mới
     * @param phone    Số điện thoại mới
     * @return Đối tượng {@link AuthResult}
     */
    public AuthResult updateProfile(int userId, String fullName, String email, String phone) {
        String fName = fullName == null ? "" : fullName.trim();
        String mail = email == null ? "" : email.trim().toLowerCase();
        String tel = phone == null ? "" : phone.trim();

        if (fName.length() < 2) {
            return new AuthResult(false, "INVALID_NAME",
                    "Họ và tên phải có tối thiểu 2 ký tự.", null, null);
        }
        if (!EMAIL_PATTERN.matcher(mail).matches()) {
            return new AuthResult(false, "INVALID_EMAIL",
                    "Địa chỉ email không đúng định dạng.", null, null);
        }
        if (!PHONE_PATTERN.matcher(tel).matches()) {
            return new AuthResult(false, "INVALID_PHONE",
                    "Số điện thoại phải gồm 10-11 chữ số và bắt đầu bằng 0.", null, null);
        }

        try (Connection conn = DatabaseConnection.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COUNT(*) FROM users WHERE LOWER(email) = LOWER(?) AND user_id <> ?")) {
                ps.setString(1, mail);
                ps.setInt(2, userId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next() && rs.getInt(1) > 0) {
                        return new AuthResult(false, "EMAIL_EXISTS",
                                "Địa chỉ email này đã thuộc về tài khoản khác.", null, null);
                    }
                }
            }
            try (PreparedStatement ps = conn.prepareStatement(
                    "UPDATE users SET full_name = ?, email = ?, phone = ? WHERE user_id = ?")) {
                ps.setString(1, fName);
                ps.setString(2, mail);
                ps.setString(3, tel);
                ps.setInt(4, userId);
                if (ps.executeUpdate() != 1) {
                    return new AuthResult(false, "USER_NOT_FOUND",
                            "Không tìm thấy tài khoản cần cập nhật.", null, null);
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi cập nhật hồ sơ cá nhân: " + ex.getMessage(), ex);
        }

        User updated = findById(userId);
        SessionManager.updateUserInSessions(updated);
        return new AuthResult(true, "PROFILE_UPDATED",
                "Đã cập nhật thông tin cá nhân thành công.", null, updated);
    }

    /**
     * Đổi mật khẩu của tài khoản đang đăng nhập và thu hồi các phiên ở thiết bị khác.
     *
     * @param userId          Mã người dùng
     * @param currentPassword Mật khẩu hiện tại
     * @param newPassword     Mật khẩu mới (tối thiểu 6 ký tự)
     * @param currentToken    Mã phiên hiện tại được giữ nguyên
     * @return Đối tượng {@link AuthResult}
     */
    public AuthResult changePassword(int userId, String currentPassword,
                                     String newPassword, String currentToken) {
        if (PasswordUtils.isBlank(currentPassword) || PasswordUtils.isBlank(newPassword)) {
            return new AuthResult(false, "INVALID_INPUT",
                    "Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.", null, null);
        }
        if (newPassword.length() < MIN_PASSWORD_LENGTH) {
            return new AuthResult(false, "WEAK_PASSWORD",
                    "Mật khẩu mới phải có ít nhất " + MIN_PASSWORD_LENGTH + " ký tự.", null, null);
        }
        if (newPassword.equals(currentPassword)) {
            return new AuthResult(false, "SAME_PASSWORD",
                    "Mật khẩu mới không được trùng với mật khẩu hiện tại.", null, null);
        }

        User user = findById(userId);
        if (user == null) {
            return new AuthResult(false, "USER_NOT_FOUND",
                    "Không tìm thấy tài khoản người dùng.", null, null);
        }
        if (!PasswordUtils.verifyPassword(currentPassword, user.getPasswordHash())) {
            return new AuthResult(false, "WRONG_PASSWORD",
                    "Mật khẩu hiện tại không chính xác.", null, null);
        }

        String newHash = PasswordUtils.hashPassword(newPassword);
        try (Connection conn = DatabaseConnection.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE users SET password_hash = ? WHERE user_id = ?")) {
            ps.setString(1, newHash);
            ps.setInt(2, userId);
            ps.executeUpdate();
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi đổi mật khẩu: " + ex.getMessage(), ex);
        }

        user.setPasswordHash(newHash);
        SessionManager.invalidateOtherSessions(userId, currentToken);
        SessionManager.updateUserInSessions(user);
        return new AuthResult(true, "PASSWORD_CHANGED",
                "Đổi mật khẩu thành công. Các phiên đăng nhập ở thiết bị khác đã được đăng xuất.", null, user);
    }
}

