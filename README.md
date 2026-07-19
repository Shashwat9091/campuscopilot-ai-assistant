# CampusCopilot AI Assistant v1.8.0

CampusCopilot connects to Gmail with read-only OAuth, scans every email from the last 30 days, reuses stored analysis for unchanged messages, extracts student action items, and keeps unresolved upcoming and overdue tasks visible until the user chooses **Completed** or **Ignore**.


## v1.8 resume visibility and faster synchronization

- The Resume Analyzer page now has a large animated **COMING SOON** banner that is immediately visible.
- Gmail still checks every message in the configured 30-day window with no total message cap.
- Already completed email analyses are skipped before full Gmail bodies are downloaded.
- Gmail list pages use the maximum 500 IDs per page and new message bodies are fetched concurrently.
- Gemini uses batches of up to 15 emails. Its response time counts toward the safe request interval instead of adding a full delay afterward.
- The PostgreSQL, Vercel, Render, OAuth and task-history architecture from v1.7 remains unchanged.

## v1.7 storage and deployment upgrade

- Replaced `backend/data/store.json` with PostgreSQL.
- Automatically creates the required database tables on startup.
- Stores users, email-analysis cache, tasks, chat history, OAuth states, and app sessions in PostgreSQL.
- Encrypts Google OAuth tokens before saving them.
- Uses database-backed bearer sessions, avoiding fragile cross-site cookies between Vercel and Render.
- Includes a legacy JSON-to-PostgreSQL migration command.
- Includes a root `render.yaml` Blueprint for the backend and PostgreSQL database.
- Frontend remains ready for Vercel.

## Local environment

Create `backend/.env` from `backend/.env.example`. PostgreSQL is now required:

```env
DATABASE_URL=postgresql://user:password@localhost:5432/campuscopilot
TOKEN_ENCRYPTION_KEY=a-long-random-secret
```

Your existing OAuth and Gemini values remain in the same backend `.env` file. The frontend `.env` remains:

```env
VITE_API_URL=http://localhost:5000
```

On Windows, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
powershell -ExecutionPolicy Bypass -File .\run-windows.ps1
```

The setup script now asks for a PostgreSQL connection string in addition to OAuth and Gemini credentials.

## Deploy

Follow [DEPLOYMENT.md](./DEPLOYMENT.md) for the complete beginner-friendly flow:

```text
Frontend → Vercel
Backend → Render
Database → Render PostgreSQL
```

## Migrate old v1.6 data

From the new `backend` folder:

```powershell
npm.cmd run migrate:json -- "C:\path\to\old-project\backend\data\store.json"
```

The new `DATABASE_URL` and the same `TOKEN_ENCRYPTION_KEY` used by the hosted backend must be configured first.

## Safety

Never commit or share:

- `backend/.env`
- `frontend/.env`
- Google Client Secret
- Gemini API key
- PostgreSQL connection URL
- token-encryption key
