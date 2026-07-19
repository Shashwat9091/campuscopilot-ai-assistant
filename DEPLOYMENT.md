# CampusCopilot v1.8 deployment

## Architecture

- **Vercel:** React + Vite frontend
- **Render Web Service:** Node.js + Express backend
- **Render PostgreSQL:** users, encrypted Google tokens, email-analysis cache, tasks, chat history, OAuth states, and app sessions

The backend remains on Render because Gmail synchronization can take longer than a typical serverless request. Vercel serves the public website.

## Before you start

You need:

1. A GitHub account
2. A Vercel account
3. A Render account
4. Your Google OAuth Client ID and Client Secret
5. Your Gemini API key

Never upload `backend/.env` or `frontend/.env` to GitHub.

## 1. Upload the project to GitHub

Create a new private or public GitHub repository. From this project folder:

```powershell
git init
git add .
git commit -m "CampusCopilot v1.8 PostgreSQL deployment"
git branch -M main
git remote add origin YOUR_GITHUB_REPOSITORY_URL
git push -u origin main
```

The included `.gitignore` files exclude real `.env` files and `node_modules`.

## 2. Create the backend and PostgreSQL database on Render

The root `render.yaml` is a Render Blueprint.

1. Open Render Dashboard.
2. Choose **Blueprints → New Blueprint Instance**.
3. Connect the GitHub repository.
4. Render detects `render.yaml` and creates:
   - `campuscopilot-backend`
   - `campuscopilot-postgres`
5. Fill the secret environment variables when requested.

Use temporary placeholders for the two URLs until Vercel is created:

```text
FRONTEND_URL=https://temporary.example
BACKEND_URL=https://campuscopilot-backend.onrender.com
GOOGLE_REDIRECT_URI=https://campuscopilot-backend.onrender.com/auth/google/callback
```

Add these real secrets:

```text
TOKEN_ENCRYPTION_KEY=<copy the exact value from your old backend/.env, or create one long random value>
GOOGLE_CLIENT_ID=<your Client ID>
GOOGLE_CLIENT_SECRET=<your Client Secret>
GEMINI_API_KEY=<your Gemini key>
```

Do not change the generated `DATABASE_URL`. The Blueprint connects it to Render PostgreSQL automatically.

When deployment finishes, open:

```text
https://YOUR-BACKEND.onrender.com/health
```

It should report `ok: true` and include a database timestamp.

## 3. Deploy the frontend on Vercel

1. Open Vercel Dashboard and choose **Add New → Project**.
2. Import the same GitHub repository.
3. Set **Root Directory** to `frontend`.
4. Framework preset: **Vite**.
5. Build command: `npm run build`.
6. Output directory: `dist`.
7. Add this environment variable:

```text
VITE_API_URL=https://YOUR-BACKEND.onrender.com
```

8. Deploy.

Vercel gives a URL similar to:

```text
https://campuscopilot.vercel.app
```

## 4. Update Render with the final Vercel URL

In the Render backend's **Environment** page, set:

```text
FRONTEND_URL=https://campuscopilot.vercel.app
BACKEND_URL=https://YOUR-BACKEND.onrender.com
GOOGLE_REDIRECT_URI=https://YOUR-BACKEND.onrender.com/auth/google/callback
```

Save and redeploy.

The backend uses bearer sessions stored in PostgreSQL instead of cross-site cookies, so Vercel and Render can use different domains reliably.

## 5. Update Google OAuth

In Google Cloud → Google Auth Platform → Clients → your Web client, keep localhost and add production values.

Authorized JavaScript origins:

```text
http://localhost:5173
https://campuscopilot.vercel.app
```

Authorized redirect URIs:

```text
http://localhost:5000/auth/google/callback
https://YOUR-BACKEND.onrender.com/auth/google/callback
```

The production redirect URI must exactly match the Render environment variable.

Keep OAuth in **Testing** mode for the hackathon and add your demo Gmail account under **Test users**.

## 6. Migrate your old JSON data into PostgreSQL (optional)

This is only needed to preserve tasks and chat history from v1.6.

1. In Render PostgreSQL, copy the **External Database URL**.
2. In the new project's local `backend/.env`, set:

```text
DATABASE_URL=<Render external database URL>
DATABASE_SSL=true
TOKEN_ENCRYPTION_KEY=<the exact same value configured on Render>
```

3. Run this from the new `backend` folder:

```powershell
npm.cmd install
npm.cmd run migrate:json -- "C:\path\to\old-project\backend\data\store.json"
```

Do not run the migration repeatedly unless necessary. It is designed to upsert most records, but keep an untouched backup of the old JSON file.

## 7. Final test

Test this complete flow:

```text
Open Vercel URL
→ Connect Gmail
→ Google consent
→ Return to Vercel
→ Sync Gmail
→ Tasks appear
→ Complete/ignore a task
→ Switch pages and reload
→ Tasks and chat history remain
```

Also check:

```text
https://YOUR-BACKEND.onrender.com/api/config/status
```

Expected key values:

```json
{
  "databaseConfigured": true,
  "storage": "postgresql",
  "googleOAuthConfigured": true,
  "geminiConfigured": true
}
```

## Important hackathon limitation

Render free web services can sleep after inactivity, so the first request may take longer. Open the application and run one Gmail sync several minutes before the judging demo.
