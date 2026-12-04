ALTER TABLE reports
  MODIFY COLUMN status ENUM('pending', 'verified', 'rejected') NOT NULL DEFAULT 'pending',
  ADD COLUMN rejection_reason VARCHAR(500) DEFAULT NULL,
  ADD INDEX idx_reports_status_date (status, occurred_at, id);
