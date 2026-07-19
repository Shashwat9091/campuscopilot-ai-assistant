import { google } from "googleapis";
import { assertGoogleOAuthConfigured } from "./config.js";

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "openid"
];

export function createOAuthClient() {
  assertGoogleOAuthConfigured();
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI || `${process.env.BACKEND_URL}/auth/google/callback`
  );
}

export function getGoogleAuthUrl(state) {
  const oauth2Client = createOAuthClient();
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: SCOPES,
    state
  });
}

export async function exchangeCodeForUser(code) {
  const oauth2Client = createOAuthClient();
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
  const { data: profile } = await oauth2.userinfo.get();

  return { profile, tokens };
}

function getHeader(message, name) {
  const headers = message.payload?.headers || [];
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || "";
}

function base64UrlDecode(data = "") {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf-8");
}

function stripHtml(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+\n/g, "\n")
    .replace(/\n\s+/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function collectBodyParts(payload, result = { text: [], html: [] }) {
  if (!payload) return result;

  const mimeType = payload.mimeType || "";
  const bodyData = payload.body?.data;
  if (bodyData && mimeType === "text/plain") result.text.push(base64UrlDecode(bodyData));
  if (bodyData && mimeType === "text/html") result.html.push(base64UrlDecode(bodyData));

  if (payload.parts?.length) {
    for (const part of payload.parts) collectBodyParts(part, result);
  }

  return result;
}

function extractBody(message) {
  const parts = collectBodyParts(message.payload);
  if (parts.text.length) return parts.text.join("\n\n").trim();
  if (parts.html.length) return stripHtml(parts.html.join("\n\n"));
  const raw = message.payload?.body?.data;
  if (raw) return base64UrlDecode(raw);
  return message.snippet || "";
}

export function parseGmailMessage(message) {
  const subject = getHeader(message, "Subject") || "(No subject)";
  const sender = getHeader(message, "From") || "Unknown sender";
  const dateHeader = getHeader(message, "Date");
  const receivedAt = dateHeader ? new Date(dateHeader).toISOString() : new Date(Number(message.internalDate)).toISOString();
  const body = extractBody(message);

  return {
    gmailMessageId: message.id,
    threadId: message.threadId,
    subject,
    sender,
    receivedAt,
    snippet: message.snippet || "",
    body
  };
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export async function fetchRelevantEmails(tokens, options = {}) {
  const oauth2Client = createOAuthClient();
  oauth2Client.setCredentials(tokens);

  const gmail = google.gmail({ version: "v1", auth: oauth2Client });

  // Keep sync predictable for hosted deployments: inspect only the newest
  // configured number of messages from the last 15 days. There is deliberately
  // no pagination here, so one click cannot expand into hundreds of emails.
  const configuredQuery = String(process.env.GMAIL_SYNC_QUERY || "").trim();
  const q = configuredQuery || "newer_than:15d";
  const configuredLimit = Number(process.env.GMAIL_MAX_RESULTS || 30);
  const messageLimit = Math.max(
    1,
    Math.min(100, Number.isFinite(configuredLimit) ? Math.floor(configuredLimit) : 30)
  );
  const configuredConcurrency = Number(process.env.GMAIL_FETCH_CONCURRENCY || 10);
  const fetchConcurrency = Math.max(
    1,
    Math.min(20, Number.isFinite(configuredConcurrency) ? configuredConcurrency : 10)
  );
  const skipMessageIds = options.skipMessageIds instanceof Set
    ? options.skipMessageIds
    : new Set(options.skipMessageIds || []);

  const listResponse = await gmail.users.messages.list({
    userId: "me",
    q,
    maxResults: messageLimit
  });

  const messageRefs = listResponse.data.messages || [];

  // Gmail message contents are immutable. Already analysed messages count
  // toward the 30-message sync window but are not downloaded or sent to Gemini.
  const refsToFetch = messageRefs.filter((item) => !skipMessageIds.has(item.id));

  const emails = await mapWithConcurrency(refsToFetch, fetchConcurrency, async (item) => {
    const { data: fullMessage } = await gmail.users.messages.get({
      userId: "me",
      id: item.id,
      format: "full"
    });
    return parseGmailMessage(fullMessage);
  });

  return {
    emails,
    totalMatched: messageRefs.length,
    skippedKnown: messageRefs.length - refsToFetch.length,
    pagesFetched: 1,
    query: q,
    messageLimit
  };
}
