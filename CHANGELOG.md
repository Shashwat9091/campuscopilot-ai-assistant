# Changelog

## v1.8.0

- Enlarged the Resume Analyzer **COMING SOON** treatment with high-contrast styling and subtle motion.
- Kept the complete 30-day Gmail scan and unlimited message pagination.
- Skips full-body downloads for Gmail messages whose stored analysis is already complete.
- Increased Gmail page size to 500 and default body-fetch concurrency to 10.
- Increased Gemini extraction batches to 15 emails.
- Counts AI response time toward the rate-limit interval, reducing unnecessary post-response waiting.
- Retains PostgreSQL persistence and deployment readiness from v1.7.

## v1.7.0

- Replaced local JSON storage with PostgreSQL.
- Added automatic schema creation and database health reporting.
- Added encrypted storage for Google OAuth tokens.
- Added PostgreSQL-backed bearer sessions and database-backed OAuth state validation.
- Removed dependence on cross-site session cookies for Vercel + Render deployment.
- Added legacy `store.json` migration utility.
- Added a Render Blueprint that creates the Node backend and PostgreSQL database.
- Added a complete Vercel + Render + Google OAuth deployment guide.
- Updated frontend authentication handling for hosted cross-domain deployment.
- Updated server dependencies and passed a production frontend build.

## v1.6.0

- Paginated every Gmail message in the last 30 days.
- Kept pending and overdue tasks visible until completed or ignored.
