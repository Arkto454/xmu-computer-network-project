package cn.campus.errand.student;

import cn.campus.errand.admin.AdminTokenStore;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class StudentPasswordAuthIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired StudentMapper mapper;
    @Autowired PasswordEncoder encoder;
    @Autowired AdminTokenStore adminTokens;

    @BeforeEach
    void prepare() {
        jdbc.update("DELETE FROM errand_task");
        jdbc.update("DELETE FROM student_user");
    }

    private Map<String, String> registration(String username) {
        return Map.of("username", username, "nickname", " 测试同学 ",
                "password", "Course123!", "confirmPassword", "Course123!");
    }

    private MvcResult postJson(String path, Object body) throws Exception {
        return mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body))).andReturn();
    }

    private String login(String username) throws Exception {
        var result = postJson("/api/student/auth/login", Map.of("username", username, "password", "Course123!"));
        assertThat(result.getResponse().getStatus()).isEqualTo(200);
        return json.readTree(result.getResponse().getContentAsString()).path("data").path("accessToken").asText();
    }

    @Test
    void registrationStoresHashAndLoginWorksWithoutWechat() throws Exception {
        var result = postJson("/api/student/auth/register", registration("Alice_01"));
        assertThat(result.getResponse().getStatus()).isEqualTo(201);
        var body = json.readTree(result.getResponse().getContentAsString());
        assertThat(body.path("data").path("username").asText()).isEqualTo("alice_01");
        assertThat(result.getResponse().getContentAsString()).doesNotContain("password", "Course123!", "accessToken");
        var account = mapper.findByUsername("alice_01");
        assertThat(account.nickname()).isEqualTo("测试同学");
        assertThat(account.appId()).isNull();
        assertThat(account.wechatOpenid()).isNull();
        assertThat(account.passwordHash()).isNotEqualTo("Course123!");
        assertThat(encoder.matches("Course123!", account.passwordHash())).isTrue();
        mvc.perform(get("/api/student/me").header("Authorization", "Bearer " + login(" ALICE_01 ")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(account.id()))
                .andExpect(jsonPath("$.data.nickname").value("测试同学"))
                .andExpect(jsonPath("$.data.passwordHash").doesNotExist());
    }

    @Test
    void duplicateCaseVariantIsRejectedWithoutChangingPasswordOrProfile() throws Exception {
        postJson("/api/student/auth/register", registration("Alice_01"));
        var before = mapper.findByUsername("alice_01");
        var duplicate = postJson("/api/student/auth/register", Map.of("username", "ALICE_01", "nickname", "其他人",
                "password", "Different123!", "confirmPassword", "Different123!"));
        assertThat(duplicate.getResponse().getStatus()).isEqualTo(409);
        assertThat(json.readTree(duplicate.getResponse().getContentAsString()).path("code").asText()).isEqualTo("USERNAME_TAKEN");
        assertThat(mapper.findByUsername("alice_01")).isEqualTo(before);
        login("alice_01");
    }

    @Test
    void malformedRegistrationAndMismatchedPasswordsCreateNoStudent() throws Exception {
        for (Object body : List.of(Map.of(), registration("ab"), registration("bad name"),
                Map.of("username", "valid_01", "nickname", " ", "password", "Course123!", "confirmPassword", "Course123!"),
                Map.of("username", "valid_01", "nickname", "同学", "password", "short", "confirmPassword", "short"),
                Map.of("username", "valid_01", "nickname", "同学", "password", "Course123!", "confirmPassword", "Course124!"))) {
            assertThat(postJson("/api/student/auth/register", body).getResponse().getStatus()).isEqualTo(400);
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM student_user", Integer.class)).isZero();
    }

    @Test
    void bcryptByteLimitIsEnforcedForRegisterAndLogin() throws Exception {
        String password = "密".repeat(25);
        assertThat(postJson("/api/student/auth/register", Map.of("username", "valid_01", "nickname", "同学",
                "password", password, "confirmPassword", password)).getResponse().getStatus()).isEqualTo(400);
        assertThat(postJson("/api/student/auth/login", Map.of("username", "valid_01", "password", password))
                .getResponse().getStatus()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM student_user", Integer.class)).isZero();
    }

    @Test
    void wrongPasswordUnknownAndDisabledAccountsCannotLogin() throws Exception {
        postJson("/api/student/auth/register", registration("alice_01"));
        String token = login("alice_01");
        for (var body : List.of(Map.of("username", "alice_01", "password", "Wrong123!"),
                Map.of("username", "unknown", "password", "Course123!"))) {
            var response = postJson("/api/student/auth/login", body).getResponse();
            assertThat(response.getStatus()).isEqualTo(401);
            assertThat(json.readTree(response.getContentAsString()).path("code").asText()).isEqualTo("LOGIN_FAILED");
        }
        jdbc.update("UPDATE student_user SET enabled=FALSE WHERE username='alice_01'");
        assertThat(postJson("/api/student/auth/login", Map.of("username", "alice_01", "password", "Course123!"))
                .getResponse().getStatus()).isEqualTo(401);
        mvc.perform(get("/api/student/me").header("Authorization", "Bearer " + token)).andExpect(status().isUnauthorized());
    }

    @Test
    void malformedLoginIsRejected() throws Exception {
        for (Object body : List.of(Map.of(), Map.of("username", " ", "password", "Course123!"),
                Map.of("username", "valid_01", "password", ""),
                Map.of("username", "a".repeat(33), "password", "Course123!"))) {
            assertThat(postJson("/api/student/auth/login", body).getResponse().getStatus()).isEqualTo(400);
        }
    }

    @Test
    void repeatLoginReplacesOldTokenAndAdminTokenIsRejected() throws Exception {
        postJson("/api/student/auth/register", registration("alice_01"));
        String first = login("alice_01"), second = login("alice_01");
        mvc.perform(get("/api/student/me").header("Authorization", "Bearer " + first)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/student/me").header("Authorization", "Bearer " + second)).andExpect(status().isOk());
        mvc.perform(get("/api/admin/me").header("Authorization", "Bearer " + second)).andExpect(status().isUnauthorized());
        String admin = adminTokens.issue(mapper.findByUsername("alice_01").id()).value();
        mvc.perform(get("/api/student/me").header("Authorization", "Bearer " + admin)).andExpect(status().isUnauthorized());
    }

    @Test
    void simultaneousCaseVariantRegistrationsCreateOnlyOneAccount() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        try {
            var one = pool.submit(() -> { ready.countDown(); ready.await(5, TimeUnit.SECONDS);
                return postJson("/api/student/auth/register", registration("Race_01")).getResponse().getStatus(); });
            var two = pool.submit(() -> { ready.countDown(); ready.await(5, TimeUnit.SECONDS);
                return postJson("/api/student/auth/register", registration("RACE_01")).getResponse().getStatus(); });
            assertThat(List.of(one.get(15, TimeUnit.SECONDS), two.get(15, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(201, 409);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM student_user", Integer.class)).isEqualTo(1);
        } finally { pool.shutdownNow(); }
    }

    @Test
    void passwordAccountsCanPublishAndOtherAccountsCannotCancelTheirTask() throws Exception {
        postJson("/api/student/auth/register", registration("owner_01"));
        postJson("/api/student/auth/register", registration("viewer_01"));
        String owner = login("owner_01"), viewer = login("viewer_01");
        var request = Map.of("title", "账密账号任务", "type", "EXPRESS", "pickupLocation", "测试点A",
                "deliveryLocation", "测试点B", "deadlineAt", Instant.now().plusSeconds(3600).toString(),
                "rewardAmount", "1.00", "publisherPhone", "13800000000");
        var result = mvc.perform(post("/api/student/tasks").header("Authorization", "Bearer " + owner)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(request)))
                .andExpect(status().isOk()).andReturn();
        long id = json.readTree(result.getResponse().getContentAsString()).path("data").path("id").asLong();
        mvc.perform(get("/api/student/tasks/" + id).header("Authorization", "Bearer " + viewer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.privateInfo").doesNotExist())
                .andExpect(content().string(not(containsString("13800000000"))));
        mvc.perform(post("/api/student/tasks/" + id + "/cancel").header("Authorization", "Bearer " + viewer))
                .andExpect(status().is4xxClientError());
        mvc.perform(get("/api/student/tasks/" + id)).andExpect(status().isUnauthorized());
    }
}
