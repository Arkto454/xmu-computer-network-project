package cn.campus.errand.student;

import java.sql.DatabaseMetaData;
import java.sql.ResultSetMetaData;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 为已有微信学生表补充账密字段，保留学生编号及任务关联。 */
@Component
@DependsOnDatabaseInitialization
public class StudentSchemaInitializer implements InitializingBean {
    private final JdbcTemplate jdbc;

    public StudentSchemaInitializer(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Override
    public void afterPropertiesSet() {
        var schema = jdbc.query("SELECT * FROM student_user WHERE 1=0", result -> {
            ResultSetMetaData metadata = result.getMetaData();
            Map<String, Integer> columns = new HashMap<>();
            for (int i = 1; i <= metadata.getColumnCount(); i++) {
                columns.put(metadata.getColumnName(i).toLowerCase(Locale.ROOT), metadata.isNullable(i));
            }
            return new Schema(metadata.getTableName(1), columns);
        });
        if (!schema.columns().containsKey("username")) {
            jdbc.execute("ALTER TABLE student_user ADD COLUMN username VARCHAR(32)");
        }
        if (!schema.columns().containsKey("password_hash")) {
            jdbc.execute("ALTER TABLE student_user ADD COLUMN password_hash VARCHAR(100)");
        }
        for (String column : new String[]{"app_id", "wechat_openid"}) {
            if (schema.columns().get(column) == ResultSetMetaData.columnNoNulls) {
                int length = column.equals("app_id") ? 64 : 128;
                jdbc.execute("ALTER TABLE student_user MODIFY COLUMN " + column + " VARCHAR(" + length + ") NULL");
            }
        }
        boolean usernameUnique = Boolean.TRUE.equals(jdbc.execute((ConnectionCallback<Boolean>) connection -> {
            Map<String, List<String>> indexes = new HashMap<>();
            DatabaseMetaData metadata = connection.getMetaData();
            try (var result = metadata.getIndexInfo(connection.getCatalog(), null, schema.table(), true, false)) {
                while (result.next()) {
                    String name = result.getString("INDEX_NAME");
                    String column = result.getString("COLUMN_NAME");
                    if (name != null && column != null) {
                        indexes.computeIfAbsent(name, key -> new ArrayList<>())
                                .add(column.toLowerCase(Locale.ROOT));
                    }
                }
            }
            return indexes.values().stream().anyMatch(columns -> columns.equals(List.of("username")));
        }));
        if (!usernameUnique) jdbc.execute("CREATE UNIQUE INDEX uk_student_username ON student_user(username)");
    }

    private record Schema(String table, Map<String, Integer> columns) {}
}
