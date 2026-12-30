# CampusCopilot — AI Student Deadline Assistant

CampusCopilot is a full-stack student productivity prototype that turns college emails and notices into an organized task dashboard. It uses structured email analysis to identify required actions, deadlines and priorities, so students can focus on what needs to be done instead of repeatedly checking their inbox.

**Version:** 1.9.0 · **Project type:** Full-stack AI application / hackathon prototype

## Problem

Important academic deadlines, internship announcements, registration forms and administrative notices often arrive alongside routine emails. CampusCopilot addresses this by converting unstructured text into actionable, reviewable task records and keeping outstanding work visible.

## Features

- **Gmail synchronization:** Connect an account through Google OAuth and read relevant messages using the Gmail read-only scope. By default, a sync checks the newest 30 messages from the last 15 days, without unbounded pagination.
- **Manual notice analysis:** Paste a sample email or notice without connecting Gmail. This also provides an local heuristic demo when the mock provider is selected.
- **AI-assisted extraction:** Identify whether action is required, a title, summary, category, deadline, priority, next action, confidence level and supporting source evidence.
- **Task dashboard:** View pending and overdue tasks, priority explanations and deadline status; mark items completed or ignored.
- **Task assistant:** Use predefined, data-driven questions about this week's deadlines, previous-week deadlines, high-priority tasks and today's work. The backend also includes a scoped conversational endpoint using extracted tasks and recent history.
- **Efficient processing:** Cache completed analyses using email identifiers and content hashes, avoid refetching already analyzed messages, batch model requests, and use upserts to avoid duplicate tasks.
- **Persistent data:** PostgreSQL stores task records, email metadata and analysis, conversations and application sessions.

> The **Resume Analyzer** screen is a coming-soon placeholder, not an implemented resume-analysis feature.

## How it works

```mermaid
flowchart TD
    A[Google OAuth / Gmail read-only] --> B[Gmail sync and message parsing]
    C[Manual notice input] --> D[Email normalization]
    B --> D
    D --> E[Deduplication and analysis cache]
    E --> F[Structured extraction]
    F --> G[Gemini / OpenAI / mock analyzer]
    G --> H[Task records and priority logic]
    H --> I[(PostgreSQL)]
    I --> J[React task dashboard]
    I --> K[Task assistant and history]
```

1. **Ingest:** The backend reads authorized Gmail messages or accepts manually pasted text.
2. **Normalize and deduplicate:** The message is parsed into a consistent representation, and completed cached analyses are reused.
3. **Extract:** The configured analysis provider returns structured action-item data. Mock mode uses keyword and date-pattern heuristics instead of an external model.
4. **Persist:** Actionable records are saved in PostgreSQL and associated with their original message. Existing tasks remain pending until completed or ignored.
5. **Present:** The frontend displays tasks, deadlines, priority explanations and assistant responses.

## Technology stack

| Layer | Implementation |
|---|---|
| Frontend | React 18, Vite, Lucide React, CSS |
| Backend | Node.js 22, Express, REST API |
| Database | PostgreSQL, node-postgres |
| AI | Google Gemini, optional OpenAI API, or built-in mock analyzer |
| Email integration | Gmail API and Google OAuth 2.0 |
| Session handling | PostgreSQL-backed bearer sessions, expiring OAuth state |
| Deployment configuration | Vercel frontend, Render backend and PostgreSQL |

## Repository structure

```text
campuscopilot-ai-assistant/
├── backend/
│   ├── src/
│   │   ├── server.js          # HTTP routes and application orchestration
│   │   ├── gmail.js           # OAuth, message retrieval and parsing
│   │   ├── ai.js              # Provider selection and extraction
│   │   ├── prompts.js         # Structured extraction and chat prompts
│   │   ├── taskInsights.js    # Deadline and priority reasoning
│   │   ├── guardrails.js      # Student-task scope filtering
│   │   ├── store.js           # Persistence and session operations
│   │   ├── db.js              # PostgreSQL connection and schema
│   │   └── config.js          # Environment configuration checks
│   ├── scripts/
│   │   └── migrate-json-store.js
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── main.jsx
│   │   └── styles.css
│   └── .env.example
├── render.yaml
├── setup-windows.ps1
├── run-windows.ps1
├── DEPLOYMENT.md
├── CHANGELOG.md
└── VERSION.txt
```

## Run locally

### Prerequisites

- Node.js **22.x** and npm (the backend specifies Node >=22 and <23).
- A running PostgreSQL database and a connection string.
- Optional: your own authorized Google OAuth configuration and an AI provider key for Gmail and model-backed analysis.

### 1. Clone and install

```bash
git clone https://github.com/Shashwat9091/campuscopilot-ai-assistant.git
cd campuscopilot-ai-assistant
npm run install:all
```

### 2. Configure the environment

Copy `backend/.env.example` to `backend/.env` and `frontend/.env.example` to `frontend/.env`.

For a local demo with fictional notices, set the relevant backend values:

```dotenv
PORT=5000
FRONTEND_URL=http://localhost:5173
BACKEND_URL=http://localhost:5000
DATABASE_URL=postgresql://<user>:<password>@localhost:5432/campuscopilot
DATABASE_SSL=false
AI_PROVIDER=mock
```

Replace the database placeholder with your local connection string. Keep real secrets in local environment files only. Use a stable, securely generated `TOKEN_ENCRYPTION_KEY` when enabling OAuth; changing it can make previously stored tokens unreadable.

Set the frontend API URL:

```dotenv
VITE_API_URL=http://localhost:5000
```

**AI provider options**

| Setting | Behaviour |
|---|---|
| `AI_PROVIDER=mock` | Local heuristic analysis; no external model key required |
| `AI_PROVIDER=gemini` | Requires your configured `GEMINI_API_KEY` and supported `GEMINI_MODEL` |
| `AI_PROVIDER=openai` | Requires your configured `OPENAI_API_KEY` and supported `OPENAI_MODEL` |

The backend creates the required database schema on startup. PostgreSQL is still required in mock mode.

### 3. Start the app

Open two terminals in the repository root.

**Terminal 1 — backend**

```bash
npm run dev:backend
```

**Terminal 2 — frontend**

```bash
npm run dev:frontend
```

Open **http://localhost:5173**. Verify backend/database connectivity at **http://localhost:5000/health** and configuration at **http://localhost:5000/api/config/status**.

On Windows, the repository also provides `setup-windows.ps1` and `run-windows.ps1` for the fully configured Gmail/Gemini workflow. The manual setup above is sufficient for the mock demonstration.

### 4. Try the demo

1. Open **Manual Analyze**.
2. Paste a fictional academic notice, for example: "Assignment submission reminder: submit the lab report by deadline: September 15, 2027."
3. Select **Analyze** and inspect the extracted category, priority, deadline and next action.
4. Open the dashboard and mark the task completed or ignored.
5. Open **Task Assistant** and try the available preset questions.

No real email account or external AI key is required for this mock workflow.

## Gmail and deployment

For the Gmail workflow, configure your own authorized Google OAuth client and Gmail API access using the variables in [`backend/.env.example`](backend/.env.example), including `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI`. The local callback is `http://localhost:5000/auth/google/callback`. Use only an account you are authorized to connect.

The included deployment files support a Vercel frontend and a Render Node.js backend with PostgreSQL. Follow [DEPLOYMENT.md](DEPLOYMENT.md), [UPDATE-TO-V1.9.txt](UPDATE-TO-V1.9.txt) and the current environment templates when configuring hosting. The frontend production build command is `npm run build` from `frontend/`.

The legacy JSON-to-PostgreSQL migration script is documented in the deployment guide; it is optional, and new installations do not require a migration.

## Privacy, reliability and limitations

- Gmail access is requested in read-only mode. The app does not send or modify Gmail messages.
- Google OAuth tokens are encrypted before database storage. Email metadata/previews, extraction results, tasks and chat history may be stored in PostgreSQL; a configured external model provider receives the email/task content needed for analysis.
- Never commit real environment files, API keys, database credentials, OAuth tokens or private notices. The checked-in `.env.example` files contain configuration templates.
- The unauthenticated demonstration routes use a shared demo identity. Use fictional sample data only and keep the demo local; authentication, isolation and database/session security should be reviewed before use with real student data at scale.
- Extraction is intentionally limited to one primary action per message. Dates and priority suggestions can be incorrect; always verify important deadlines against the original notice. Mock mode is heuristic, not an LLM.
- The current prototype is documented from the repository's implementation; live Gmail, external model services and hosted deployment have not been independently re-tested for this README. No dedicated automated test command is present in the checked-in package scripts.

## Project history

See [CHANGELOG.md](CHANGELOG.md) for version history, including the transition from local JSON storage to PostgreSQL, query caching, batched analysis and the v1.9 bounded Gmail synchronization window.
