package cn.campus.errand.student;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.Pattern;
import java.time.Instant;

public final class StudentContracts {
    private StudentContracts() {}
    public record LoginRequest(@NotBlank @Size(max = 512) String code) {}
    public record RegisterRequest(
            @NotBlank @Pattern(regexp = "[A-Za-z0-9_]{3,32}") String username,
            @NotBlank @Size(max = 64) String nickname,
            @NotBlank @Size(min = 8, max = 64) String password,
            @NotBlank @Size(min = 8, max = 64) String confirmPassword) {}
    public record PasswordLoginRequest(@NotBlank @Size(max = 32) String username,
                                       @NotBlank @Size(max = 64) String password) {}
    public record RegistrationResult(long id, String username, String nickname) {}
    public record StudentProfile(long id, String nickname, String contact) {
        static StudentProfile from(StudentAccount account) {
            return new StudentProfile(account.id(), account.nickname(), account.contact());
        }
    }
    public record LoginResult(String accessToken, String tokenType, Instant expiresAt, StudentProfile student) {}
}
