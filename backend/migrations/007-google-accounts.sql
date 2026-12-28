ALTER TABLE users
  MODIFY password_hash VARCHAR(255) DEFAULT NULL,
  ADD COLUMN google_sub VARCHAR(255) DEFAULT NULL,
  ADD UNIQUE KEY uq_users_google_sub (google_sub);
