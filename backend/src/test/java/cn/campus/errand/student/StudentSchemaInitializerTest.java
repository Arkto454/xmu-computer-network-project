package cn.campus.errand.student;

import java.sql.DriverManager;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import static org.assertj.core.api.Assertions.assertThat;

class StudentSchemaInitializerTest {
    @Test
    void upgradesLegacyTableTwiceAndPreservesWechatIdentity() throws Exception {
        String url = "jdbc:h2:mem:migration_" + UUID.randomUUID() + ";MODE=MySQL";
        try (var connection = DriverManager.getConnection(url, "sa", "")) {
            var jdbc = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
            jdbc.execute("""
                    CREATE TABLE student_user (
                        id BIGINT AUTO_INCREMENT PRIMARY KEY,
                        app_id VARCHAR(64) NOT NULL, wechat_openid VARCHAR(128) NOT NULL,
                        nickname VARCHAR(64) NOT NULL,
                        CONSTRAINT uk_student_wechat_identity UNIQUE(app_id, wechat_openid))
                    """);
            jdbc.update("INSERT INTO student_user(id, app_id, wechat_openid, nickname) VALUES (17, 'old-app', 'old-openid', '原同学')");
            var upgrade = new StudentSchemaInitializer(jdbc);
            upgrade.afterPropertiesSet();
            jdbc.update("INSERT INTO student_user(username,password_hash,nickname) VALUES ('alice', 'hash', '新同学')");
            upgrade.afterPropertiesSet();
            assertThat(jdbc.queryForObject("SELECT nickname FROM student_user WHERE id=17", String.class)).isEqualTo("原同学");
            assertThat(jdbc.queryForObject("SELECT wechat_openid FROM student_user WHERE id=17", String.class)).isEqualTo("old-openid");
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM student_user", Integer.class)).isEqualTo(2);
            org.junit.jupiter.api.Assertions.assertThrows(org.springframework.dao.DuplicateKeyException.class,
                    () -> jdbc.update("INSERT INTO student_user(username,password_hash,nickname) VALUES ('alice','other','重复')"));
        }
    }
}
