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
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Lớp dịch vụ Quản lý Tài khoản và Phân quyền người dùng (dành riêng cho Quản lý rạp - MANAGER).
 * Hỗ trợ xem danh sách, tạo tài khoản Nhân viên/Quản lý/Khách hàng, cập nhật vai trò,
 * khóa/mở khóa tài khoản và đặt lại mật khẩu kèm thu hồi phiên làm việc tức thì.
 *
 * @author Phạm Văn Quyết (202416331)
 * @author Hà Sỹ Bách (202416129)
 * @version 1.0
 */
public class UserService {

    private static final List<String> ALLOWED_ROLES = List.of("CUSTOMER", "STAFF", "MANAGER");
    private static final Pattern USERNAME_PATTERN = Pattern.compile("^[a-zA-Z0-9._-]{3,30}$");
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    private static final Pattern PHONE_PATTERN = Pattern.compile("^0[0-9]{9,10}$");
    private static final int MIN_PASSWORD_LENGTH = 6;

    /**
     * Kết quả trả về cho các thao tác quản trị tài khoản.
     */
    public static class UserActionResult {
        private final boolean success;
        private final String code;
        private final String message;
        private final User user;

        /**
         * Khởi tạo kết quả thao tác quản trị tài khoản.
         *
         * @param success Trạng thái thành công
         * @param code    Mã trạng thái nghiệp vụ
         * @param message Thông báo tiếng Việt
         * @param user    Thông tin tài khoản sau khi thao tác (nếu có)
         */
        public UserActionResult(boolean success, String code, String message, User user) {
            this.success = success;
            this.code = code;
            this.message = message;
            this.user = user;
        }

        /**
         * Cho biết thao tác có thành công hay không.
         *
         * @return true nếu thành công
         */
        public boolean isSuccess() {
            return success;
        }

        /**
         * Lấy mã trạng thái nghiệp vụ.
         *
         * @return Chuỗi mã trạng thái
         */
        public String getCode() {
            return code;
        }

        /**
         * Lấy thông báo kết quả.
         *
         * @return Thông báo tiếng Việt
         */
        public String getMessage() {
            return message;
        }

        /**
         * Lấy đối tượng người dùng liên quan.
         *
         * @return Đối tượng {@link User} hoặc null
         */
        public User getUser() {
            return user;
        }
    }

    /**
     * Lấy danh sách toàn bộ tài khoản trên hệ thống (không bao giờ trả về password_hash ra ngoài).
     *
     * @param roleFilter Lọc theo vai trò (ALL hoặc CUSTOMER/STAFF/MANAGER)
     * @param keyword    Từ khóa tìm kiếm theo tên đăng nhập, họ tên, email hoặc số điện thoại
     * @return Danh sách {@link User}
     */
    public List<User> getAllUsers(String roleFilter, String keyword) {
        List<User> users = new ArrayList<>();
        StringBuilder sql = new StringBuilder(
                "SELECT user_id, username, full_name, email, phone, role, status "
                + "FROM users WHERE 1=1 ");
        List<String> params = new ArrayList<>();
        if (!PasswordUtils.isBlank(roleFilter) && !"ALL".equalsIgnoreCase(roleFilter.trim())) {
            sql.append("AND UPPER(role) = UPPER(?) ");
            params.add(roleFilter.trim());
        }
        if (!PasswordUtils.isBlank(keyword)) {
            sql.append("AND (LOWER(username) LIKE ? OR LOWER(full_name) LIKE ? "
                    + "OR LOWER(email) LIKE ? OR phone LIKE ?) ");
            String kw = "%" + keyword.trim().toLowerCase() + "%";
            params.add(kw);
            params.add(kw);
            params.add(kw);
            params.add(kw);
        }
        sql.append("ORDER BY CASE role WHEN 'MANAGER' THEN 1 WHEN 'STAFF' THEN 2 ELSE 3 END, user_id ASC");

        try (Connection conn = DatabaseConnection.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql.toString())) {
            for (int i = 0; i < params.size(); i++) {
                ps.setString(i + 1, params.get(i));
            }
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    users.add(new User(
                            rs.getInt("user_id"),
                            rs.getString("username"),
                            "",
                            rs.getString("full_name"),
                            rs.getString("email"),
                            rs.getString("phone"),
                            rs.getString("role"),
                            rs.getString("status")
                    ));
                }
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi truy vấn danh sách tài khoản: " + ex.getMessage(), ex);
        }
        return users;
    }

    /**
     * Tạo mới tài khoản người dùng với vai trò chỉ định (dành cho Quản lý rạp).
     *
     * @param username Tên đăng nhập
     * @param password Mật khẩu ban đầu
     * @param fullName Họ và tên
     * @param email    Email
     * @param phone    Số điện thoại
     * @param role     Vai trò (CUSTOMER, STAFF, MANAGER)
     * @return Đối tượng {@link UserActionResult}
     */
    public UserActionResult createUser(String username, String password, String fullName,
                                       String email, String phone, String role) {
        String uName = username == null ? "" : username.trim();
        String fName = fullName == null ? "" : fullName.trim();
        String mail = email == null ? "" : email.trim().toLowerCase();
        String tel = phone == null ? "" : phone.trim();
        String normRole = PasswordUtils.isBlank(role) ? "STAFF" : role.trim().toUpperCase();

        if (!USERNAME_PATTERN.matcher(uName).matches()) {
            return new UserActionResult(false, "INVALID_USERNAME",
                    "Tên đăng nhập gồm 3-30 ký tự (chữ, số, '.', '_', '-').", null);
        }
        if (password == null || password.length() < MIN_PASSWORD_LENGTH) {
            return new UserActionResult(false, "WEAK_PASSWORD",
                    "Mật khẩu phải có ít nhất " + MIN_PASSWORD_LENGTH + " ký tự.", null);
        }
        if (fName.length() < 2) {
            return new UserActionResult(false, "INVALID_NAME",
                    "Họ và tên phải có ít nhất 2 ký tự.", null);
        }
        if (!EMAIL_PATTERN.matcher(mail).matches()) {
            return new UserActionResult(false, "INVALID_EMAIL",
                    "Địa chỉ email không hợp lệ.", null);
        }
        if (!PHONE_PATTERN.matcher(tel).matches()) {
            return new UserActionResult(false, "INVALID_PHONE",
                    "Số điện thoại phải gồm 10-11 chữ số, bắt đầu bằng 0.", null);
        }
        if (!ALLOWED_ROLES.contains(normRole)) {
            return new UserActionResult(false, "INVALID_ROLE",
                    "Vai trò không hợp lệ (chỉ nhận CUSTOMER, STAFF hoặc MANAGER).", null);
        }

        try (Connection conn = DatabaseConnection.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COUNT(*) FROM users WHERE LOWER(username) = LOWER(?)")) {
                ps.setString(1, uName);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next() && rs.getInt(1) > 0) {
                        return new UserActionResult(false, "USERNAME_EXISTS",
                                "Tên đăng nhập '" + uName + "' đã tồn tại.", null);
                    }
                }
            }
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COUNT(*) FROM users WHERE LOWER(email) = LOWER(?)")) {
                ps.setString(1, mail);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next() && rs.getInt(1) > 0) {
                        return new UserActionResult(false, "EMAIL_EXISTS",
                                "Email '" + mail + "' đã được sử dụng.", null);
                    }
                }
            }

            String hash = PasswordUtils.hashPassword(password);
            int newId;
            String sql = "INSERT INTO users (username, password_hash, full_name, email, phone, role, status) "
                    + "VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')";
            try (PreparedStatement ps = conn.prepareStatement(sql, Statement.RETURN_GENERATED_KEYS)) {
                ps.setString(1, uName);
                ps.setString(2, hash);
                ps.setString(3, fName);
                ps.setString(4, mail);
                ps.setString(5, tel);
                ps.setString(6, normRole);
                ps.executeUpdate();
                try (ResultSet keys = ps.getGeneratedKeys()) {
                    keys.next();
                    newId = keys.getInt(1);
                }
            }
            User created = new User(newId, uName, "", fName, mail, tel, normRole, "ACTIVE");
            return new UserActionResult(true, "USER_CREATED",
                    "Đã tạo tài khoản '" + uName + "' (" + normRole + ") thành công.", created);
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi tạo tài khoản: " + ex.getMessage(), ex);
        }
    }

    /**
     * Cập nhật thông tin cơ bản và vai trò của tài khoản.
     *
     * @param actorUserId  Mã Quản lý đang thực hiện
     * @param targetUserId Mã tài khoản cần cập nhật
     * @param fullName     Họ và tên mới
     * @param email        Email mới
     * @param phone        Số điện thoại mới
     * @param role         Vai trò mới
     * @return Đối tượng {@link UserActionResult}
     */
    public UserActionResult updateUser(int actorUserId, int targetUserId, String fullName,
                                       String email, String phone, String role) {
        String fName = fullName == null ? "" : fullName.trim();
        String mail = email == null ? "" : email.trim().toLowerCase();
        String tel = phone == null ? "" : phone.trim();
        String normRole = role == null ? "" : role.trim().toUpperCase();

        if (targetUserId <= 0) {
            return new UserActionResult(false, "USER_NOT_FOUND", "Không xác định được tài khoản.", null);
        }
        if (fName.length() < 2) {
            return new UserActionResult(false, "INVALID_NAME", "Họ và tên phải có ít nhất 2 ký tự.", null);
        }
        if (!EMAIL_PATTERN.matcher(mail).matches()) {
            return new UserActionResult(false, "INVALID_EMAIL", "Địa chỉ email không hợp lệ.", null);
        }
        if (!PHONE_PATTERN.matcher(tel).matches()) {
            return new UserActionResult(false, "INVALID_PHONE",
                    "Số điện thoại phải gồm 10-11 chữ số, bắt đầu bằng 0.", null);
        }
        if (!ALLOWED_ROLES.contains(normRole)) {
            return new UserActionResult(false, "INVALID_ROLE", "Vai trò không hợp lệ.", null);
        }
        if (actorUserId == targetUserId && !"MANAGER".equals(normRole)) {
            return new UserActionResult(false, "SELF_DEMOTE_FORBIDDEN",
                    "Không thể tự hạ quyền Quản lý của chính mình.", null);
        }

        AuthService authService = new AuthService();
        User existing = authService.findById(targetUserId);
        if (existing == null) {
            return new UserActionResult(false, "USER_NOT_FOUND", "Không tìm thấy tài khoản #" + targetUserId + ".", null);
        }

        try (Connection conn = DatabaseConnection.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT COUNT(*) FROM users WHERE LOWER(email) = LOWER(?) AND user_id <> ?")) {
                ps.setString(1, mail);
                ps.setInt(2, targetUserId);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next() && rs.getInt(1) > 0) {
                        return new UserActionResult(false, "EMAIL_EXISTS",
                                "Email '" + mail + "' đã thuộc tài khoản khác.", null);
                    }
                }
            }
            try (PreparedStatement ps = conn.prepareStatement(
                    "UPDATE users SET full_name = ?, email = ?, phone = ?, role = ? WHERE user_id = ?")) {
                ps.setString(1, fName);
                ps.setString(2, mail);
                ps.setString(3, tel);
                ps.setString(4, normRole);
                ps.setInt(5, targetUserId);
                ps.executeUpdate();
            }
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi cập nhật tài khoản: " + ex.getMessage(), ex);
        }

        boolean roleChanged = !normRole.equalsIgnoreCase(existing.getRole());
        User updated = authService.findById(targetUserId);
        if (roleChanged) {
            SessionManager.invalidateSessionsByUserId(targetUserId);
        } else {
            SessionManager.updateUserInSessions(updated);
        }
        updated.setPasswordHash("");
        return new UserActionResult(true, "USER_UPDATED",
                "Đã cập nhật tài khoản '" + updated.getUsername() + "' thành công.", updated);
    }

    /**
     * Khóa hoặc mở khóa một tài khoản người dùng; nếu khóa thì thu hồi ngay mọi phiên đăng nhập.
     *
     * @param actorUserId  Mã Quản lý thực hiện
     * @param targetUserId Mã tài khoản mục tiêu
     * @return Đối tượng {@link UserActionResult}
     */
    public UserActionResult toggleUserStatus(int actorUserId, int targetUserId) {
        if (actorUserId == targetUserId) {
            return new UserActionResult(false, "SELF_LOCK_FORBIDDEN",
                    "Không thể tự khóa tài khoản đang đăng nhập của chính mình.", null);
        }
        AuthService authService = new AuthService();
        User existing = authService.findById(targetUserId);
        if (existing == null) {
            return new UserActionResult(false, "USER_NOT_FOUND",
                    "Không tìm thấy tài khoản #" + targetUserId + ".", null);
        }
        String nextStatus = "LOCKED".equalsIgnoreCase(existing.getStatus()) ? "ACTIVE" : "LOCKED";
        try (Connection conn = DatabaseConnection.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE users SET status = ? WHERE user_id = ?")) {
            ps.setString(1, nextStatus);
            ps.setInt(2, targetUserId);
            ps.executeUpdate();
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi cập nhật trạng thái tài khoản: " + ex.getMessage(), ex);
        }

        if ("LOCKED".equals(nextStatus)) {
            SessionManager.invalidateSessionsByUserId(targetUserId);
        }
        existing.setStatus(nextStatus);
        existing.setPasswordHash("");
        String msg = "LOCKED".equals(nextStatus)
                ? "Đã khóa tài khoản '" + existing.getUsername() + "' và thu hồi mọi phiên hoạt động."
                : "Đã mở khóa tài khoản '" + existing.getUsername() + "'.";
        return new UserActionResult(true, "STATUS_UPDATED", msg, existing);
    }

    /**
     * Đặt lại mật khẩu mới cho tài khoản (dành cho Quản lý) và thu hồi các phiên đang hoạt động.
     *
     * @param targetUserId Mã tài khoản cần đặt lại mật khẩu
     * @param newPassword  Mật khẩu mới (tối thiểu 6 ký tự)
     * @return Đối tượng {@link UserActionResult}
     */
    public UserActionResult resetPassword(int targetUserId, String newPassword) {
        if (newPassword == null || newPassword.length() < MIN_PASSWORD_LENGTH) {
            return new UserActionResult(false, "WEAK_PASSWORD",
                    "Mật khẩu mới phải có ít nhất " + MIN_PASSWORD_LENGTH + " ký tự.", null);
        }
        AuthService authService = new AuthService();
        User existing = authService.findById(targetUserId);
        if (existing == null) {
            return new UserActionResult(false, "USER_NOT_FOUND",
                    "Không tìm thấy tài khoản #" + targetUserId + ".", null);
        }
        String hash = PasswordUtils.hashPassword(newPassword);
        try (Connection conn = DatabaseConnection.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE users SET password_hash = ? WHERE user_id = ?")) {
            ps.setString(1, hash);
            ps.setInt(2, targetUserId);
            ps.executeUpdate();
        } catch (SQLException ex) {
            throw new IllegalStateException("Lỗi đặt lại mật khẩu: " + ex.getMessage(), ex);
        }

        SessionManager.invalidateSessionsByUserId(targetUserId);
        existing.setPasswordHash("");
        return new UserActionResult(true, "PASSWORD_RESET",
                "Đã đặt lại mật khẩu cho '" + existing.getUsername() + "' và đăng xuất các phiên cũ.", existing);
    }
}
