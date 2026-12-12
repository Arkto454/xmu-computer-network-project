package cn.campus.errand.student;

import org.apache.ibatis.annotations.*;

@Mapper
public interface StudentMapper {
    @Select("SELECT id, app_id, wechat_openid, nickname, contact, enabled, username, password_hash FROM student_user WHERE app_id=#{appId} AND wechat_openid=#{openId}")
    StudentAccount findByIdentity(@Param("appId") String appId, @Param("openId") String openId);

    @Select("SELECT id, app_id, wechat_openid, nickname, contact, enabled, username, password_hash FROM student_user WHERE id=#{id}")
    StudentAccount findById(long id);

    @Select("SELECT id, app_id, wechat_openid, nickname, contact, enabled, username, password_hash FROM student_user WHERE username=#{username}")
    StudentAccount findByUsername(String username);

    @Insert("INSERT INTO student_user (username, password_hash, nickname) VALUES (#{username}, #{passwordHash}, #{nickname})")
    int insertPasswordAccount(@Param("username") String username, @Param("passwordHash") String passwordHash,
                              @Param("nickname") String nickname);

    @Insert("INSERT INTO student_user (app_id, wechat_openid, nickname) VALUES (#{appId}, #{openId}, '微信用户')")
    int insert(@Param("appId") String appId, @Param("openId") String openId);
}
