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

  // Scan every Gmail message from the last 30 days. Gemini determines whether
  // each message contains a genuine action item, so keyword-only Gmail filters
  // cannot silently hide valid tasks.
  const legacyKeywordQuery =
    'newer_than:30d (deadline OR submit OR assignment OR registration OR placement OR exam OR form OR "last date" OR due) -category:promotions';
  const configuredQuery = String(process.env.GMAIL_SYNC_QUERY || "").trim();
  const q = !configuredQuery || configuredQuery === legacyKeywordQuery ? "newer_than:30d" : configuredQuery;

  // This is only the Gmail API page size, not a total-message cap. Pagination
  // continues until Gmail has no nextPageToken, so every matching message in
  // the 30-day window is considered.
  const configuredPageSize = Number(process.env.GMAIL_PAGE_SIZE || 500);
  const pageSize = Math.max(1, Math.min(500, Number.isFinite(configuredPageSize) ? configuredPageSize : 500));
  const configuredConcurrency = Number(process.env.GMAIL_FETCH_CONCURRENCY || 10);
  const fetchConcurrency = Math.max(
    1,
    Math.min(20, Number.isFinite(configuredConcurrency) ? configuredConcurrency : 10)
  );
  const skipMessageIds = options.skipMessageIds instanceof Set
    ? options.skipMessageIds
    : new Set(options.skipMessageIds || []);

  const messageRefs = [];
  let pageToken;
  let pagesFetched = 0;

  do {
    const listResponse = await gmail.users.messages.list({
      userId: "me",
      q,
      maxResults: pageSize,
      pageToken
    });

    pagesFetched += 1;
    messageRefs.push(...(listResponse.data.messages || []));
    pageToken = listResponse.data.nextPageToken || undefined;
  } while (pageToken);

  // Gmail message contents are immutable. Once an email has been analysed
  // successfully, later syncs only need to see its ID in the list response;
  // downloading the entire body again would waste most of the sync time.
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
    pagesFetched,
    query: q
  };
}
