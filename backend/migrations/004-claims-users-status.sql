ALTER TABLE users
  ADD COLUMN status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
  ADD INDEX idx_users_status (status);

ALTER TABLE reports
  MODIFY COLUMN status ENUM('pending', 'verified', 'rejected', 'claimed') NOT NULL DEFAULT 'pending';

CREATE TABLE IF NOT EXISTS claims (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  report_id INT UNSIGNED NOT NULL,
  claimant_id INT UNSIGNED NOT NULL,
  proof TEXT NOT NULL,
  proof_key CHAR(40) DEFAULT NULL,
  proof_size INT UNSIGNED DEFAULT NULL,
  status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  rejection_reason VARCHAR(500) DEFAULT NULL,
  reviewed_by INT UNSIGNED DEFAULT NULL,
  reviewed_at DATETIME DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_claims_report_user (report_id, claimant_id),
  INDEX idx_claims_status_created (status, created_at, id),
  INDEX idx_claims_claimant (claimant_id),
  CONSTRAINT fk_claims_report FOREIGN KEY (report_id) REFERENCES reports (id) ON DELETE CASCADE,
  CONSTRAINT fk_claims_claimant FOREIGN KEY (claimant_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_claims_reviewer FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
