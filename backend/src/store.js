import crypto from "crypto";
import { v4 as uuidv4 } from "uuid";
import { pool } from "./db.js";

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function deriveEncryptionKey() {
  const material = process.env.TOKEN_ENCRYPTION_KEY || process.env.SESSION_SECRET || "development-only-token-key";
  return crypto.createHash("sha256").update(String(material)).digest();
}

function encryptTokens(tokens) {
  if (!tokens) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${ciphertext.toString("base64url")}`;
}

function decryptTokens(value) {
  if (!value) return null;
  if (!String(value).startsWith("v1.")) {
    try { return JSON.parse(value); } catch { return null; }
  }
  try {
    const [, ivValue, tagValue, cipherValue] = String(value).split(".");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      deriveEncryptionKey(),
      Buffer.from(ivValue, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(cipherValue, "base64url")),
      decipher.final()
    ]);
    return JSON.parse(plaintext.toString("utf8"));
  } catch (error) {
    console.error("Unable to decrypt stored Google tokens. Check TOKEN_ENCRYPTION_KEY.", error.message);
    return null;
  }
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    picture: row.picture,
    googleTokens: decryptTokens(row.google_tokens_encrypted),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapEmail(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    gmailMessageId: row.gmail_message_id,
    threadId: row.thread_id,
    subject: row.subject,
    sender: row.sender,
    receivedAt: toIso(row.received_at),
    snippet: row.snippet,
    bodyPreview: row.body_preview,
    contentHash: row.content_hash,
    analysisStatus: row.analysis_status,
    analysisResult: row.analysis_result,
    analyzedAt: toIso(row.analyzed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    lastSeenAt: toIso(row.last_seen_at)
  };
}

function mapTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    emailId: row.email_id,
    sourceType: row.source_type,
    title: row.title,
    summary: row.summary,
    category: row.category,
    deadline: toIso(row.deadline),
    priority: row.priority,
    actionRequired: row.action_required,
    nextAction: row.next_action,
    confidence: row.confidence,
    sourceEvidence: row.source_evidence,
    sourceSubject: row.source_subject,
    sourceSender: row.source_sender,
    status: row.status === "done" ? "completed" : row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapChat(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    message: row.message,
    answer: row.answer,
    intent: row.intent,
    responseData: row.response_data,
    createdAt: toIso(row.created_at)
  };
}

function tokenHash(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

export function createContentHash({ subject = "", sender = "", body = "", snippet = "" }) {
  return crypto
    .createHash("sha256")
    .update([subject, sender, body, snippet].join("\n---\n"))
    .digest("hex");
}

export async function getOrCreateDemoUser() {
  const id = uuidv4();
  const result = await pool.query(
    `INSERT INTO users (id, email, name, picture)
     VALUES ($1, 'demo@campuscopilot.local', 'Demo User', NULL)
     ON CONFLICT (email) DO UPDATE SET updated_at = users.updated_at
     RETURNING *`,
    [id]
  );
  return mapUser(result.rows[0]);
}

export async function upsertUserFromGoogle(profile, tokens) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query("SELECT * FROM users WHERE email = $1 FOR UPDATE", [profile.email]);
    const existing = existingResult.rows[0];
    const oldTokens = decryptTokens(existing?.google_tokens_encrypted) || {};
    const mergedTokens = {
      ...oldTokens,
      ...tokens,
      refresh_token: tokens.refresh_token || oldTokens.refresh_token
    };

    let row;
    if (existing) {
      const result = await client.query(
        `UPDATE users
         SET name = $2, picture = $3, google_tokens_encrypted = $4, updated_at = now()
         WHERE id = $1 RETURNING *`,
        [existing.id, profile.name || profile.email, profile.picture || null, encryptTokens(mergedTokens)]
      );
      row = result.rows[0];
    } else {
      const result = await client.query(
        `INSERT INTO users (id, email, name, picture, google_tokens_encrypted)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [uuidv4(), profile.email, profile.name || profile.email, profile.picture || null, encryptTokens(mergedTokens)]
      );
      row = result.rows[0];
    }
    await client.query("COMMIT");
    return mapUser(row);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getUserById(userId) {
  const result = await pool.query("SELECT * FROM users WHERE id = $1", [userId]);
  return mapUser(result.rows[0]);
}

export async function createOAuthState(ttlMinutes = 10) {
  const state = crypto.randomBytes(32).toString("base64url");
  await pool.query(
    `INSERT INTO oauth_states (state_hash, expires_at)
     VALUES ($1, now() + ($2 || ' minutes')::interval)`,
    [tokenHash(state), String(ttlMinutes)]
  );
  return state;
}

export async function consumeOAuthState(state) {
  if (!state) return false;
  const result = await pool.query(
    `DELETE FROM oauth_states
     WHERE state_hash = $1 AND expires_at > now()
     RETURNING state_hash`,
    [tokenHash(state)]
  );
  return result.rowCount === 1;
}

export async function createAppSession(userId, ttlDays = 14) {
  const token = crypto.randomBytes(48).toString("base64url");
  await pool.query(
    `INSERT INTO app_sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + ($3 || ' days')::interval)`,
    [tokenHash(token), userId, String(ttlDays)]
  );
  return token;
}

export async function getUserIdFromAppSession(token) {
  if (!token) return null;
  const result = await pool.query(
    `SELECT user_id FROM app_sessions
     WHERE token_hash = $1 AND expires_at > now()`,
    [tokenHash(token)]
  );
  return result.rows[0]?.user_id || null;
}

export async function revokeAppSession(token) {
  if (!token) return 0;
  const result = await pool.query("DELETE FROM app_sessions WHERE token_hash = $1", [tokenHash(token)]);
  return result.rowCount;
}

export async function saveEmail(userId, email) {
  const client = await pool.connect();
  const contentHash = email.contentHash || createContentHash(email);
  try {
    await client.query("BEGIN");
    const existingResult = await client.query(
      "SELECT * FROM emails WHERE user_id = $1 AND gmail_message_id = $2 FOR UPDATE",
      [userId, email.gmailMessageId]
    );
    const existing = existingResult.rows[0];
    const isNew = !existing;
    const contentChanged = Boolean(existing && existing.content_hash !== contentHash);
    let row;

    if (!existing) {
      const result = await client.query(
        `INSERT INTO emails (
          id, user_id, gmail_message_id, thread_id, subject, sender, received_at,
          snippet, body_preview, content_hash, analysis_status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending') RETURNING *`,
        [
          uuidv4(), userId, email.gmailMessageId, email.threadId || null,
          email.subject || "(No subject)", email.sender || "Unknown sender",
          email.receivedAt || new Date().toISOString(), email.snippet || "",
          email.body ? email.body.slice(0, 700) : "", contentHash
        ]
      );
      row = result.rows[0];
    } else {
      const result = await client.query(
        `UPDATE emails SET
          thread_id = $3, subject = $4, sender = $5, received_at = $6,
          snippet = $7, body_preview = $8, content_hash = $9,
          analysis_status = CASE WHEN $10 THEN 'pending' ELSE analysis_status END,
          analysis_result = CASE WHEN $10 THEN NULL ELSE analysis_result END,
          analyzed_at = CASE WHEN $10 THEN NULL ELSE analyzed_at END,
          updated_at = now(), last_seen_at = now()
         WHERE id = $1 AND user_id = $2 RETURNING *`,
        [
          existing.id, userId, email.threadId || existing.thread_id || null,
          email.subject || existing.subject, email.sender || existing.sender,
          email.receivedAt || existing.received_at, email.snippet || existing.snippet,
          email.body ? email.body.slice(0, 700) : existing.body_preview,
          contentHash, contentChanged
        ]
      );
      row = result.rows[0];
    }

    await client.query("COMMIT");
    const saved = mapEmail(row);
    return {
      ...saved,
      needsAnalysis: isNew || contentChanged || saved.analysisStatus !== "complete"
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function markEmailAnalyzed(userId, emailId, analysisResult) {
  const result = await pool.query(
    `UPDATE emails SET analysis_status='complete', analysis_result=$3, analyzed_at=now(), updated_at=now()
     WHERE id=$1 AND user_id=$2 RETURNING *`,
    [emailId, userId, analysisResult]
  );
  return mapEmail(result.rows[0]);
}

export async function listEmails(userId) {
  const result = await pool.query(
    "SELECT * FROM emails WHERE user_id=$1 ORDER BY received_at DESC",
    [userId]
  );
  return result.rows.map(mapEmail);
}

export async function listCompletedGmailMessageIds(userId, windowDays = 30) {
  const safeWindowDays = Math.max(1, Math.min(365, Number(windowDays) || 30));
  const result = await pool.query(
    `SELECT gmail_message_id FROM emails
     WHERE user_id=$1
       AND analysis_status='complete'
       AND analysis_result IS NOT NULL
       AND gmail_message_id NOT LIKE 'manual-%'
       AND received_at >= now() - ($2::int * interval '1 day')`,
    [userId, safeWindowDays]
  );
  return result.rows.map((row) => row.gmail_message_id).filter(Boolean);
}

export async function getTaskByEmailId(userId, emailId) {
  const result = await pool.query("SELECT * FROM tasks WHERE user_id=$1 AND email_id=$2", [userId, emailId]);
  return mapTask(result.rows[0]);
}

export async function saveTask(userId, task) {
  const normalized = {
    emailId: task.emailId || null,
    sourceType: task.sourceType || "gmail",
    title: task.title || "Untitled action item",
    summary: task.summary || "",
    category: task.category || "other",
    deadline: task.deadline || null,
    priority: task.priority || "medium",
    actionRequired: Boolean(task.actionRequired),
    nextAction: task.nextAction || "Review the source email.",
    confidence: task.confidence || "medium",
    sourceEvidence: task.sourceEvidence || "",
    sourceSubject: task.sourceSubject || "",
    sourceSender: task.sourceSender || ""
  };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let existingResult;
    if (normalized.emailId) {
      existingResult = await client.query(
        "SELECT * FROM tasks WHERE user_id=$1 AND email_id=$2 FOR UPDATE",
        [userId, normalized.emailId]
      );
    } else {
      existingResult = await client.query(
        `SELECT * FROM tasks WHERE user_id=$1 AND email_id IS NULL AND source_type=$2
         AND lower(title)=lower($3) AND deadline IS NOT DISTINCT FROM $4::timestamptz
         LIMIT 1 FOR UPDATE`,
        [userId, normalized.sourceType, normalized.title, normalized.deadline]
      );
    }
    const existing = existingResult.rows[0];
    let row;

    if (existing) {
      const result = await client.query(
        `UPDATE tasks SET
          source_type=$3, title=$4, summary=$5, category=$6, deadline=$7,
          priority=$8, action_required=$9, next_action=$10, confidence=$11,
          source_evidence=$12, source_subject=$13, source_sender=$14,
          status=$15, updated_at=now()
         WHERE id=$1 AND user_id=$2 RETURNING *`,
        [
          existing.id, userId, normalized.sourceType, normalized.title, normalized.summary,
          normalized.category, normalized.deadline, normalized.priority, normalized.actionRequired,
          normalized.nextAction, normalized.confidence, normalized.sourceEvidence,
          normalized.sourceSubject, normalized.sourceSender,
          task.status || existing.status || "pending"
        ]
      );
      row = result.rows[0];
    } else {
      const result = await client.query(
        `INSERT INTO tasks (
          id,user_id,email_id,source_type,title,summary,category,deadline,priority,
          action_required,next_action,confidence,source_evidence,source_subject,source_sender,status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [
          uuidv4(), userId, normalized.emailId, normalized.sourceType, normalized.title,
          normalized.summary, normalized.category, normalized.deadline, normalized.priority,
          normalized.actionRequired, normalized.nextAction, normalized.confidence,
          normalized.sourceEvidence, normalized.sourceSubject, normalized.sourceSender,
          task.status || "pending"
        ]
      );
      row = result.rows[0];
    }
    await client.query("COMMIT");
    return mapTask(row);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function archiveTaskForEmail(userId, emailId) {
  const result = await pool.query(
    `UPDATE tasks SET status = CASE WHEN status='pending' THEN 'ignored' ELSE status END, updated_at=now()
     WHERE user_id=$1 AND email_id=$2 RETURNING *`,
    [userId, emailId]
  );
  return mapTask(result.rows[0]);
}

export async function listTasks(userId, status = null) {
  const values = [userId];
  let where = "WHERE user_id=$1";
  if (status) {
    values.push(status === "done" ? "completed" : status);
    where += ` AND status=$${values.length}`;
  }
  const result = await pool.query(
    `SELECT * FROM tasks ${where}
     ORDER BY deadline ASC NULLS LAST, created_at DESC, id ASC`,
    values
  );
  return result.rows.map(mapTask);
}

export async function updateTaskStatus(userId, taskId, status) {
  const normalized = status === "done" ? "completed" : status;
  const result = await pool.query(
    "UPDATE tasks SET status=$3, updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING *",
    [taskId, userId, normalized]
  );
  return mapTask(result.rows[0]);
}

export async function saveChat(userId, message, answer, metadata = {}) {
  const result = await pool.query(
    `INSERT INTO chats (id,user_id,message,answer,intent,response_data)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [
      uuidv4(), userId, String(message || "").trim(), String(answer || "").trim(),
      metadata.intent || null, metadata.responseData || null
    ]
  );
  return mapChat(result.rows[0]);
}

export async function listChats(userId, limit = 100) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
  const result = await pool.query(
    `SELECT * FROM (
       SELECT * FROM chats WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2
     ) recent ORDER BY created_at ASC`,
    [userId, safeLimit]
  );
  return result.rows.map(mapChat);
}

export async function clearChats(userId) {
  const result = await pool.query("DELETE FROM chats WHERE user_id=$1", [userId]);
  return result.rowCount;
}

export async function importLegacyStore(raw) {
  const data = raw && typeof raw === "object" ? raw : {};
  const users = Array.isArray(data.users) ? data.users : [];
  const emails = Array.isArray(data.emails) ? data.emails : [];
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  const chats = Array.isArray(data.chats) ? data.chats : [];
  const userMap = new Map();
  const emailMap = new Map();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    for (const user of users) {
      const result = await client.query(
        `INSERT INTO users (id,email,name,picture,google_tokens_encrypted,created_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (email) DO UPDATE SET
           name=EXCLUDED.name, picture=EXCLUDED.picture,
           google_tokens_encrypted=COALESCE(EXCLUDED.google_tokens_encrypted,users.google_tokens_encrypted),
           updated_at=EXCLUDED.updated_at
         RETURNING id`,
        [
          user.id || uuidv4(), user.email, user.name || user.email, user.picture || null,
          encryptTokens(user.googleTokens || null), user.createdAt || new Date(), user.updatedAt || new Date()
        ]
      );
      userMap.set(user.id, result.rows[0].id);
    }

    for (const email of emails) {
      const mappedUserId = userMap.get(email.userId) || email.userId;
      if (!mappedUserId) continue;
      const result = await client.query(
        `INSERT INTO emails (
          id,user_id,gmail_message_id,thread_id,subject,sender,received_at,snippet,body_preview,
          content_hash,analysis_status,analysis_result,analyzed_at,created_at,updated_at,last_seen_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        ON CONFLICT (user_id,gmail_message_id) DO UPDATE SET
          subject=EXCLUDED.subject,sender=EXCLUDED.sender,received_at=EXCLUDED.received_at,
          snippet=EXCLUDED.snippet,body_preview=EXCLUDED.body_preview,content_hash=EXCLUDED.content_hash,
          analysis_status=EXCLUDED.analysis_status,analysis_result=EXCLUDED.analysis_result,
          analyzed_at=EXCLUDED.analyzed_at,updated_at=EXCLUDED.updated_at,last_seen_at=EXCLUDED.last_seen_at
        RETURNING id`,
        [
          email.id || uuidv4(), mappedUserId, email.gmailMessageId, email.threadId || null,
          email.subject || "(No subject)", email.sender || "Unknown sender",
          email.receivedAt || new Date(), email.snippet || "", email.bodyPreview || "",
          email.contentHash || createContentHash(email), email.analysisStatus || "pending",
          email.analysisResult || null, email.analyzedAt || null, email.createdAt || new Date(),
          email.updatedAt || new Date(), email.lastSeenAt || new Date()
        ]
      );
      emailMap.set(email.id, result.rows[0].id);
    }

    for (const task of tasks) {
      const mappedUserId = userMap.get(task.userId) || task.userId;
      if (!mappedUserId) continue;
      const mappedEmailId = emailMap.get(task.emailId) || task.emailId || null;
      const status = task.status === "done" ? "completed" : (task.status || "pending");
      if (mappedEmailId) {
        await client.query(
          `INSERT INTO tasks (
            id,user_id,email_id,source_type,title,summary,category,deadline,priority,action_required,
            next_action,confidence,source_evidence,source_subject,source_sender,status,created_at,updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
          ON CONFLICT (user_id,email_id) WHERE email_id IS NOT NULL DO UPDATE SET
            title=EXCLUDED.title,summary=EXCLUDED.summary,category=EXCLUDED.category,deadline=EXCLUDED.deadline,
            priority=EXCLUDED.priority,action_required=EXCLUDED.action_required,next_action=EXCLUDED.next_action,
            confidence=EXCLUDED.confidence,source_evidence=EXCLUDED.source_evidence,
            source_subject=EXCLUDED.source_subject,source_sender=EXCLUDED.source_sender,status=EXCLUDED.status,
            updated_at=EXCLUDED.updated_at`,
          [
            task.id || uuidv4(), mappedUserId, mappedEmailId, task.sourceType || "gmail",
            task.title || "Untitled action item", task.summary || "", task.category || "other",
            task.deadline || null, task.priority || "medium", Boolean(task.actionRequired),
            task.nextAction || "Review the source email.", task.confidence || "medium",
            task.sourceEvidence || "", task.sourceSubject || "", task.sourceSender || "",
            status, task.createdAt || new Date(), task.updatedAt || new Date()
          ]
        );
      } else {
        await client.query(
          `INSERT INTO tasks (
            id,user_id,email_id,source_type,title,summary,category,deadline,priority,action_required,
            next_action,confidence,source_evidence,source_subject,source_sender,status,created_at,updated_at
          ) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
          ON CONFLICT (id) DO NOTHING`,
          [
            task.id || uuidv4(), mappedUserId, task.sourceType || "manual",
            task.title || "Untitled action item", task.summary || "", task.category || "other",
            task.deadline || null, task.priority || "medium", Boolean(task.actionRequired),
            task.nextAction || "Review the source email.", task.confidence || "medium",
            task.sourceEvidence || "", task.sourceSubject || "", task.sourceSender || "",
            status, task.createdAt || new Date(), task.updatedAt || new Date()
          ]
        );
      }
    }

    for (const chat of chats) {
      const mappedUserId = userMap.get(chat.userId) || chat.userId;
      if (!mappedUserId) continue;
      await client.query(
        `INSERT INTO chats (id,user_id,message,answer,intent,response_data,created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (id) DO NOTHING`,
        [
          chat.id || uuidv4(), mappedUserId, chat.message || "", chat.answer || "",
          chat.intent || null, chat.responseData || null, chat.createdAt || new Date()
        ]
      );
    }

    await client.query("COMMIT");
    return { users: users.length, emails: emails.length, tasks: tasks.length, chats: chats.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
