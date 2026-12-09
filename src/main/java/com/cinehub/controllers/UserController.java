package com.cinehub.controllers;

import com.cinehub.models.User;
import com.cinehub.services.UserService;
import com.cinehub.utils.JsonUtils;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * Bộ điều khiển Quản trị Tài khoản và Phân quyền (/api/users).
 * Giới hạn nghiêm ngặt chỉ vai trò Quản lý rạp (MANAGER) được phép truy cập.
 *
 * @author Phạm Văn Quyết (202416331)
 * @author Hà Sỹ Bách (202416129)
 * @version 1.0
 */
public class UserController extends BaseController implements HttpHandler {

    private final UserService userService = new UserService();

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        String method = exchange.getRequestMethod();
        try {
            User manager = requireRole(exchange, ROLE_MANAGER);
            if (manager == null) {
                return;
            }

            if ("GET".equalsIgnoreCase(method)) {
                Map<String, String> params = parseQueryParams(exchange);
                List<User> users = userService.getAllUsers(params.get("role"), params.get("keyword"));
                StringBuilder sb = new StringBuilder("[");
                for (int i = 0; i < users.size(); i++) {
                    if (i > 0) {
                        sb.append(",");
                    }
                    sb.append(userToJson(users.get(i)));
                }
                sb.append("]");
                sendJson(exchange, 200, sb.toString());
            } else if ("POST".equalsIgnoreCase(method)) {
                Map<String, String> body = JsonUtils.parseFlatObject(readRequestBody(exchange));
                String action = body.getOrDefault("action", "create");
                UserService.UserActionResult res;
                if ("create".equalsIgnoreCase(action)) {
                    res = userService.createUser(
                            body.get("username"),
                            body.get("password"),
                            body.get("fullName"),
                            body.get("email"),
                            body.get("phone"),
                            body.get("role")
                    );
                } else if ("update".equalsIgnoreCase(action)) {
                    int targetId = Integer.parseInt(body.getOrDefault("userId", "0"));
                    res = userService.updateUser(
                            manager.getUserId(),
                            targetId,
                            body.get("fullName"),
                            body.get("email"),
                            body.get("phone"),
                            body.get("role")
                    );
                } else if ("toggleStatus".equalsIgnoreCase(action)) {
                    int targetId = Integer.parseInt(body.getOrDefault("userId", "0"));
                    res = userService.toggleUserStatus(manager.getUserId(), targetId);
                } else if ("resetPassword".equalsIgnoreCase(action)) {
                    int targetId = Integer.parseInt(body.getOrDefault("userId", "0"));
                    res = userService.resetPassword(targetId, body.get("newPassword"));
                } else {
                    sendError(exchange, 400, "INVALID_ACTION", "Thao tác không hợp lệ: " + action);
                    return;
                }

                String userPart = res.getUser() != null ? ",\"user\":" + userToJson(res.getUser()) : "";
                sendJson(exchange, 200, "{\"success\":" + res.isSuccess()
                        + ",\"code\":\"" + JsonUtils.escape(res.getCode()) + "\""
                        + ",\"message\":\"" + JsonUtils.escape(res.getMessage()) + "\""
                        + userPart + "}");
            } else {
                sendError(exchange, 405, "METHOD_NOT_ALLOWED", "Phương thức không được hỗ trợ.");
            }
        } catch (Exception ex) {
            handleException(exchange, ex);
        }
    }

    private String userToJson(User u) {
        return "{\"userId\":" + u.getUserId()
                + ",\"username\":\"" + JsonUtils.escape(u.getUsername()) + "\""
                + ",\"fullName\":\"" + JsonUtils.escape(u.getFullName()) + "\""
                + ",\"email\":\"" + JsonUtils.escape(u.getEmail()) + "\""
                + ",\"phone\":\"" + JsonUtils.escape(u.getPhone()) + "\""
                + ",\"role\":\"" + JsonUtils.escape(u.getRole()) + "\""
                + ",\"status\":\"" + JsonUtils.escape(u.getStatus()) + "\"}";
    }
}
