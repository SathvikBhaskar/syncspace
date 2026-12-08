# SyncSpace — Technical Debt Register

Track intentional shortcuts, temporary compromises, and structural limitations honestly.

| ID | Description | Reason Introduced | Impact | Severity | Proposed Improvement | Priority | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TD-001 | Local Windows host has Redis 3.0.504 installed natively while Docker targets Redis 7 | Pre-existing host service | Redis 3 lacks modern ACLs and stream features if accidentally used instead of Docker Redis 7 | Low | Standardize all local dev/CI execution on Docker Compose Redis 7 | Medium | OPEN |
