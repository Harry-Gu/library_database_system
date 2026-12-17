-- 01  身份认证
-- 只返回登录上下文所需字段。应用负责会话签名，数据库不返回密码摘要。

-- 按唯一账号寻找启用用户，使用存储摘要中的盐验证。停用、密码不符和用户不存在均返回空集。
CREATE OR REPLACE FUNCTION authenticate_user(p_account text, p_password text)
RETURNS TABLE(user_id bigint, account text, display_name text, role text)
LANGUAGE sql STABLE AS $$
  SELECT user_id, account, display_name, role FROM app_user
  WHERE account = p_account AND status = 'active'
    AND password_hash = crypt(p_password, password_hash);
$$;
