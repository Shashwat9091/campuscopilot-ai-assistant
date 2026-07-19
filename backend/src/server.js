import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import crypto from "crypto";
import { closeDatabase, databaseHealth, initializeDatabase } from "./db.js";
import { analyzeEmail, analyzeEmailBatch, chatWithTasks } from "./ai.js";
import { getConfigStatus } from "./config.js";
import { isStudentTaskQuestion, IRRELEVANT_RESPONSE } from "./guardrails.js";
import {
  buildPresetResponse,
  getPriorityReasons,
  getTaskTiming,
  isUpcomingTask,
  PRESET_INTENTS,
  PRESET_LABELS,
  presetResponseToText
} from "./taskInsights.js";
import { exchangeCodeForUser, fetchRelevantEmails, getGoogleAuthUrl } from "./gmail.js";
import {
  archiveTaskForEmail,
  clearChats,
  consumeOAuthState,
  createAppSession,
  createOAuthState,
  getOrCreateDemoUser,
  getUserById,
  getUserIdFromAppSession,
  listChats,
  listCompletedGmailMessageIds,
  listEmails,
  listTasks,
  markEmailAnalyzed,
  saveChat,
  saveEmail,
  saveTask,
  revokeAppSession,
  updateTaskStatus,
  upsertUserFromGoogle
} from "./store.js";

const app = express();
const PORT = Number(process.env.PORT || 5000);
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const ALLOWED_ORIGINS = new Set(
  [FRONTEND_URL, ...(process.env.FRONTEND_URLS || "").split(",")]
    .map((value) => value.trim().replace(/\/$/, ""))
    .filter(Boolean)
);

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(morgan("dev"));
app.use(express.json({ limit: "1mb" }));
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.has(origin.replace(/\/$/, ""))) return callback(null, true);
      return callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    allowedHeaders: ["Content-Type", "Authorization"],
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
  })
);

function getBearerToken(req) {
  const header = String(req.headers.authorization || "");
  return header.startsWith("Bearer ") ? header.slice(7).trim() : null;
}

async function getCurrentUser(req) {
  const token = getBearerToken(req);
  if (!token) return null;
  const userId = await getUserIdFromAppSession(token);
  return userId ? getUserById(userId) : null;
}

async function getActiveUser(req) {
  return (await getCurrentUser(req)) || getOrCreateDemoUser();
}

async function requireGoogleUser(req, res, next) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return res.status(401).json({ error: "Connect Gmail first." });
    if (!user.googleTokens?.access_token && !user.googleTokens?.refresh_token) {
      return res.status(401).json({ error: "Gmail tokens missing. Reconnect Gmail." });
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

app.get("/health", async (_req, res) => {
  const database = await databaseHealth();
  res.json({ ok: true, service: "CampusCopilot backend", time: new Date().toISOString(), database });
});

app.get("/api/config/status", (_req, res) => {
  res.json(getConfigStatus());
});

app.get("/auth/google", async (_req, res) => {
  try {
    const state = await createOAuthState();
    res.redirect(getGoogleAuthUrl(state));
  } catch (error) {
    console.error(error);
    res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent(error.message)}`);
  }
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || typeof code !== "string") return res.status(400).send("Missing OAuth code.");
    if (!state || !(await consumeOAuthState(state))) {
      return res.status(400).send("Invalid or expired OAuth state. Please return to the app and connect Gmail again.");
    }

    const { profile, tokens } = await exchangeCodeForUser(code);
    const user = await upsertUserFromGoogle(profile, tokens);
    const appSessionToken = await createAppSession(user.id);

    // The fragment is handled by the frontend and is not sent in normal HTTP requests.
    res.redirect(`${FRONTEND_URL}/dashboard#session_token=${encodeURIComponent(appSessionToken)}`);
  } catch (error) {
    console.error(error);
    res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent(error.message)}`);
  }
});

app.post("/api/logout", async (req, res) => {
  await revokeAppSession(getBearerToken(req));
  res.json({ ok: true });
});

app.get("/api/me", async (req, res) => {
  const user = await getCurrentUser(req);
  if (!user) return res.json({ connected: false, user: null });
  res.json({
    connected: true,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      picture: user.picture
    }
  });
});

app.post("/api/manual-analyze", async (req, res) => {
  try {
    const user = await getActiveUser(req);
    const { subject = "Manual email", sender = "Manual input", receivedAt, body } = req.body;
    if (!body || body.trim().length < 20) {
      return res.status(400).json({ error: "Please paste a longer email/notice body." });
    }

    // The same pasted notice gets the same ID, so clicking Analyze repeatedly
    // updates one canonical task instead of creating duplicates.
    const manualMessageId = `manual-${crypto
      .createHash("sha256")
      .update(`${subject}\n${sender}\n${body}`)
      .digest("hex")
      .slice(0, 24)}`;

    const savedEmail = await saveEmail(user.id, {
      gmailMessageId: manualMessageId,
      subject,
      sender,
      receivedAt: receivedAt || new Date().toISOString(),
      snippet: body.slice(0, 160),
      body
    });

    let aiResult = savedEmail.analysisResult;
    let analyzedNow = false;

    if (savedEmail.needsAnalysis || !aiResult) {
      aiResult = await analyzeEmail({
        subject,
        sender,
        receivedAt: receivedAt || new Date().toISOString(),
        body
      });
      await markEmailAnalyzed(user.id, savedEmail.id, aiResult);
      analyzedNow = true;
    }

    let task = null;
    if (aiResult.actionRequired) {
      task = await saveTask(user.id, {
        emailId: savedEmail.id,
        sourceType: "manual",
        ...aiResult,
        sourceSubject: subject,
        sourceSender: sender
      });
    } else {
      await archiveTaskForEmail(user.id, savedEmail.id);
    }

    res.json({ analysis: aiResult, task, analyzedNow });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/gmail/sync", requireGoogleUser, async (req, res) => {
  try {
    const skipMessageIds = new Set(await listCompletedGmailMessageIds(req.user.id, 15));
    const syncResult = await fetchRelevantEmails(req.user.googleTokens, { skipMessageIds });
    const emails = syncResult.emails;
    const tasks = [];
    const pendingAnalysis = [];
    let analyzed = 0;
    let skippedNoAction = 0;
    let skippedAlreadyAnalyzed = syncResult.skippedKnown || 0;

    for (const email of emails) {
      const savedEmail = await saveEmail(req.user.id, email);

      // Reuse stored analysis for an immutable Gmail message. It is sent to
      // Gemini again only when the content hash changes or the earlier analysis
      // did not finish successfully.
      if (!savedEmail.needsAnalysis && savedEmail.analysisStatus === "complete" && savedEmail.analysisResult) {
        skippedAlreadyAnalyzed += 1;
        continue;
      }

      pendingAnalysis.push({
        sourceId: savedEmail.id,
        savedEmail,
        email,
        subject: email.subject,
        sender: email.sender,
        receivedAt: email.receivedAt,
        body: email.body
      });
    }

    // Analyze multiple emails per Gemini request. This is much safer for
    // free-tier request-per-minute limits than one API call per email.
    const batchResults = await analyzeEmailBatch(pendingAnalysis);
    const resultBySourceId = new Map(batchResults.map((item) => [String(item.sourceId), item.analysis]));

    for (const item of pendingAnalysis) {
      const aiResult = resultBySourceId.get(String(item.sourceId));
      if (!aiResult) continue;

      analyzed += 1;
      await markEmailAnalyzed(req.user.id, item.savedEmail.id, aiResult);

      if (!aiResult.actionRequired) {
        skippedNoAction += 1;
        await archiveTaskForEmail(req.user.id, item.savedEmail.id);
        continue;
      }

      const task = await saveTask(req.user.id, {
        emailId: item.savedEmail.id,
        sourceType: "gmail",
        ...aiResult,
        sourceSubject: item.email.subject,
        sourceSender: item.email.sender
      });
      tasks.push(task);
    }

    res.json({
      ok: true,
      fetched: syncResult.totalMatched ?? emails.length,
      downloaded: emails.length,
      pagesFetched: syncResult.pagesFetched,
      syncQuery: syncResult.query,
      scanWindowDays: 15,
      mailLimit: syncResult.messageLimit || 30,
      unlimitedWithinWindow: false,
      analyzed,
      skippedNoAction,
      skippedAlreadyAnalyzed,
      tasksCreatedOrUpdated: tasks.length,
      pendingTaskCount: (await listTasks(req.user.id, "pending")).length,
      upcomingTaskCount: (await listTasks(req.user.id, "pending")).filter((task) => isUpcomingTask(task)).length,
      batchesUsed: pendingAnalysis.length ? Math.ceil(pendingAnalysis.length / Number(process.env.AI_EMAIL_BATCH_SIZE || 15)) : 0,
      tasks
    });
  } catch (error) {
    console.error(error);
    const status = Number(error.statusCode || 500);
    res.status(status).json({
      error: error.message,
      code: error.code || "SYNC_FAILED",
      pendingTaskCount: (await listTasks(req.user.id, "pending")).length,
      upcomingTaskCount: (await listTasks(req.user.id, "pending")).filter((task) => isUpcomingTask(task)).length
    });
  }
});

app.get("/api/tasks", async (req, res) => {
  const user = await getActiveUser(req);
  const status = req.query.status || null;
  const scope = req.query.scope || null;
  const now = new Date();
  let tasks = await listTasks(user.id, status);
  if (scope === "upcoming") tasks = tasks.filter((task) => isUpcomingTask(task, now));

  const enrichedTasks = tasks.map((task) => {
    const timing = getTaskTiming(task, now);
    return {
      ...task,
      timingStatus: timing.status,
      timingLabel: timing.label,
      hoursUntilDeadline: timing.hoursUntilDeadline,
      dueWithin24Hours: timing.dueWithin24Hours,
      overdue: timing.overdue,
      priorityReasons: getPriorityReasons(task, now)
    };
  });

  res.json({ tasks: enrichedTasks, count: enrichedTasks.length, scope, snapshotAt: now.toISOString() });
});

app.patch("/api/tasks/:id/status", async (req, res) => {
  const user = await getActiveUser(req);
  const status = req.body.status;
  if (!["pending", "completed", "done", "ignored"].includes(status)) {
    return res.status(400).json({ error: "Invalid status." });
  }
  const task = await updateTaskStatus(user.id, req.params.id, status);
  if (!task) return res.status(404).json({ error: "Task not found." });
  res.json({ task });
});

app.get("/api/emails", async (req, res) => {
  const user = await getActiveUser(req);
  res.json({ emails: await listEmails(user.id) });
});

app.get("/api/chat/history", async (req, res) => {
  const user = await getActiveUser(req);
  const chats = await listChats(user.id, req.query.limit || 100);
  res.json({ chats });
});

app.delete("/api/chat/history", async (req, res) => {
  const user = await getActiveUser(req);
  const deleted = await clearChats(user.id);
  res.json({ ok: true, deleted });
});


app.post("/api/chat/preset", async (req, res) => {
  try {
    const user = await getActiveUser(req);
    const { intent } = req.body || {};
    const allowed = Object.values(PRESET_INTENTS);
    if (!allowed.includes(intent)) {
      return res.status(400).json({ error: "Select one of the available CampusCopilot questions." });
    }

    const tasks = await listTasks(user.id, null);
    const responseData = buildPresetResponse(intent, tasks);
    const answer = presetResponseToText(responseData);
    const message = PRESET_LABELS[intent];
    const saved = await saveChat(user.id, message, answer, { intent, responseData });

    res.json({
      answer,
      intent,
      responseData,
      chat: saved
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/chat", async (req, res) => {
  try {
    const user = await getActiveUser(req);
    const { message } = req.body;
    if (!message || message.trim().length < 2) {
      return res.status(400).json({ error: "Message is required." });
    }

    const history = await listChats(user.id, 12);
    if (!isStudentTaskQuestion(message, history.length > 0)) {
      const saved = await saveChat(user.id, message, IRRELEVANT_RESPONSE);
      return res.json({
        answer: IRRELEVANT_RESPONSE,
        irrelevant: true,
        chat: saved
      });
    }

    const tasks = await listTasks(user.id, "pending");
    const answer = await chatWithTasks(message, tasks, history);
    const saved = await saveChat(user.id, message, answer);
    res.json({ answer, irrelevant: false, chat: saved });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
});

app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(Number(error.statusCode || 500)).json({
    error: process.env.NODE_ENV === "production" ? "The server could not complete this request." : error.message,
    code: error.code || "SERVER_ERROR"
  });
});

await initializeDatabase();

const server = app.listen(PORT, "0.0.0.0", () => {
  const config = getConfigStatus();
  console.log(`CampusCopilot backend running on port ${PORT}`);
  console.log(`Frontend origins allowed by CORS: ${[...ALLOWED_ORIGINS].join(", ")}`);
  console.log(`PostgreSQL configured: ${config.databaseConfigured}`);
  console.log(`AI provider: ${config.aiProvider} | configured: ${config.aiConfigured}`);
  console.log(`Google OAuth configured: ${config.googleOAuthConfigured}`);
});

async function shutdown(signal) {
  console.log(`${signal} received. Closing server and PostgreSQL pool...`);
  server.close(async () => {
    await closeDatabase();
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
