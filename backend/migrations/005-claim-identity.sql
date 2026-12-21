ALTER TABLE claims
  ADD COLUMN identity_photo MEDIUMBLOB DEFAULT NULL,
  ADD COLUMN identity_expires_at DATETIME DEFAULT NULL,
  ADD INDEX idx_claims_identity_expiry (identity_expires_at);
