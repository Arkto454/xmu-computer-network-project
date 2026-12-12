package cn.campus.errand.student;

import cn.campus.errand.common.ApiException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.context.annotation.DependsOn;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import static cn.campus.errand.student.StudentContracts.*;

@Service
@DependsOn("studentSchemaInitializer")
public class StudentAuthService {
    private final WeChatGateway wechat;
    private final StudentMapper mapper;
    private final StudentTokenStore tokens;

    private final PasswordEncoder encoder;
    private final String dummyHash;

    public StudentAuthService(WeChatGateway wechat, StudentMapper mapper, StudentTokenStore tokens,
                              PasswordEncoder encoder) {
        this.wechat = wechat;
        this.mapper = mapper;
        this.tokens = tokens;
        this.encoder = encoder;
        this.dummyHash = encoder.encode("unused-student-password");
    }

    @Transactional
    public RegistrationResult register(RegisterRequest request) {
        validatePasswordLength(request.password());
        if (!request.password().equals(request.confirmPassword())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "PASSWORD_MISMATCH", "两次输入的密码不一致");
        }
        String username = request.username().toLowerCase(Locale.ROOT);
        String nickname = request.nickname().trim();
        if (nickname.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "昵称不能为空");
        }
        if (mapper.findByUsername(username) != null) throw usernameTaken();
        String hash = encoder.encode(request.password());
        try { mapper.insertPasswordAccount(username, hash, nickname); }
        catch (DuplicateKeyException e) { throw usernameTaken(); }
        StudentAccount student = mapper.findByUsername(username);
        return new RegistrationResult(student.id(), student.username(), student.nickname());
    }

    public LoginResult login(PasswordLoginRequest request) {
        validatePasswordLength(request.password());
        String username = request.username().trim().toLowerCase(Locale.ROOT);
        StudentAccount student = mapper.findByUsername(username);
        boolean matches = encoder.matches(request.password(), student == null ? dummyHash : student.passwordHash());
        if (student == null || !matches || !student.enabled()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "LOGIN_FAILED", "账号或密码错误，或账号不可用");
        }
        var token = tokens.issue(student.id());
        return new LoginResult(token.value(), "Bearer", token.expiresAt(), StudentProfile.from(student));
    }

    private static void validatePasswordLength(String password) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "密码 UTF-8 长度不能超过 72 字节");
        }
    }

    private static ApiException usernameTaken() {
        return new ApiException(HttpStatus.CONFLICT, "USERNAME_TAKEN", "账号已存在，请更换账号或直接登录");
    }

    public LoginResult login(LoginRequest request) {
        var identity = wechat.exchange(request.code());
        StudentAccount student = mapper.findByIdentity(identity.appId(), identity.openId());
        if (student == null) {
            try { mapper.insert(identity.appId(), identity.openId()); }
            catch (DuplicateKeyException e) {
                // 并发首次登录时，另一请求已创建该身份，下面重新读取同一账号。
                if (mapper.findByIdentity(identity.appId(), identity.openId()) == null) throw e;
            }
            student = mapper.findByIdentity(identity.appId(), identity.openId());
        }
        if (student == null) throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "登录暂时不可用");
        if (!student.enabled()) throw new ApiException(HttpStatus.FORBIDDEN, "ACCOUNT_DISABLED", "账号已被禁用");
        var token = tokens.issue(student.id());
        return new LoginResult(token.value(), "Bearer", token.expiresAt(), StudentProfile.from(student));
    }

    public StudentProfile authenticate(String authorization) {
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) throw unauthorized();
        Long id = tokens.resolve(authorization.substring(7).trim());
        StudentAccount student = id == null ? null : mapper.findById(id);
        if (student == null || !student.enabled()) throw unauthorized();
        return StudentProfile.from(student);
    }

    private ApiException unauthorized() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "请登录或重新获取登录凭据");
    }
}
