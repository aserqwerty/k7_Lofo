CREATE TABLE IF NOT EXISTS admin_activity_log (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  admin_id INT UNSIGNED NOT NULL,
  admin_name VARCHAR(100) NOT NULL,
  report_id INT UNSIGNED NOT NULL,
  report_title VARCHAR(160) NOT NULL,
  action ENUM('approve', 'reject') NOT NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_admin_activity_action (action, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
