import {
  buildChatPrompt,
  buildEmailBatchExtractionPrompt,
  buildEmailExtractionPrompt
} from "./prompts.js";
import { assertAIConfigured } from "./config.js";

const PROVIDER = (process.env.AI_PROVIDER || "mock").toLowerCase();
const FALLBACK_TO_MOCK = (process.env.AI_FALLBACK_TO_MOCK || "false").toLowerCase() === "true";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseJson(text) {
  if (!text) return null;
  const cleaned = text.trim().replace(/^```json/i, "").replace(/^```/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const objectStart = cleaned.indexOf("{");
    const objectEnd = cleaned.lastIndexOf("}");
    const arrayStart = cleaned.indexOf("[");
    const arrayEnd = cleaned.lastIndexOf("]");

    if (arrayStart >= 0 && arrayEnd > arrayStart && (objectStart < 0 || arrayStart < objectStart)) {
      return JSON.parse(cleaned.slice(arrayStart, arrayEnd + 1));
    }
    if (objectStart >= 0 && objectEnd > objectStart) {
      return JSON.parse(cleaned.slice(objectStart, objectEnd + 1));
    }
    throw new Error("AI did not return valid JSON");
  }
}

function normalizeExtraction(raw = {}) {
  const category = ["academics", "career_growth", "admin", "campus_life", "other"].includes(raw.category)
    ? raw.category
    : "other";
  const priority = ["high", "medium", "low"].includes(raw.priority) ? raw.priority : "medium";
  const confidence = ["high", "medium", "low"].includes(raw.confidence) ? raw.confidence : "medium";

  return {
    actionRequired: Boolean(raw.action_required ?? raw.actionRequired),
    title: raw.title || "Untitled action item",
    summary: raw.summary || "",
    category,
    deadline: raw.deadline || null,
    priority,
    nextAction: raw.next_action || raw.nextAction || "Review the source email.",
    confidence,
    sourceEvidence: raw.source_evidence || raw.sourceEvidence || ""
  };
}

function mockDeadlineFromText(text) {
  const patterns = [
    /(?:deadline|last date|due date|submit by|before|by)\s*[:\-]?\s*([A-Za-z]+\s+\d{1,2},?\s+\d{4}(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)?)/i,
    /(?:deadline|last date|due date|submit by|before|by)\s*[:\-]?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
    /(\d{1,2}\s+[A-Za-z]+\s+\d{4}(?:\s+\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)?)/i
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const parsed = new Date(match[1]);
      if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
      return match[1];
    }
  }
  return null;
}

function mockAnalyzeEmail({ subject, sender, body }) {
  const text = `${subject || ""}\n${sender || ""}\n${body || ""}`;
  const lower = text.toLowerCase();
  const actionKeywords = [
    "deadline", "submit", "submission", "assignment", "registration", "register", "form",
    "last date", "due", "fee", "exam", "upload", "apply", "placement", "internship"
  ];
  const actionRequired = actionKeywords.some((keyword) => lower.includes(keyword));
  const deadline = mockDeadlineFromText(text);

  let category = "other";
  if (/assignment|exam|quiz|lecture|course|class|lab|academic/i.test(text)) category = "academics";
  if (/placement|internship|resume|job|career|interview|company/i.test(text)) category = "career_growth";
  if (/fee|hostel|admin|office|document|id card|verification/i.test(text)) category = "admin";
  if (/club|event|seminar|workshop|fest|campus/i.test(text)) category = "campus_life";

  const priority = deadline || /urgent|mandatory|important|last date|final reminder/i.test(text) ? "high" : "medium";
  const title = subject && subject !== "(No subject)" ? subject : "Review important email";

  return {
    actionRequired,
    title,
    summary: actionRequired
      ? "This email appears to contain an action item or deadline. Review it and complete the required step."
      : "No clear pending student action was detected in this email.",
    category,
    deadline,
    priority,
    nextAction: actionRequired ? "Open the source email and complete the required action." : "No action required.",
    confidence: PROVIDER === "mock" ? "medium" : "high",
    sourceEvidence: deadline ? `Detected deadline/date: ${deadline}` : "Matched action-related keywords."
  };
}

function extractRetryDelayMs(details, attempt) {
  try {
    const parsed = JSON.parse(details);
    const retryInfo = parsed?.error?.details?.find((item) => item?.["@type"]?.includes("RetryInfo"));
    const delay = retryInfo?.retryDelay;
    if (typeof delay === "string") {
      const seconds = Number(delay.replace(/s$/i, ""));
      if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000) + 1000;
    }
  } catch {
    // Fall back to exponential backoff below.
  }
  return Math.min(60000, 5000 * 2 ** attempt);
}

function friendlyGeminiError(status, details) {
  if (status === 429) {
    const error = new Error(
      "Gemini's request limit was reached. CampusCopilot kept your existing tasks unchanged. Wait about one minute, then sync again."
    );
    error.statusCode = 429;
    error.code = "GEMINI_RATE_LIMIT";
    error.details = details;
    return error;
  }
  const error = new Error(`Gemini API request failed (${status}). Please try again.`);
  error.statusCode = status >= 400 && status < 600 ? status : 500;
  error.details = details;
  return error;
}

async function callGemini(prompt) {
  assertAIConfigured();
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash";
  const maxAttempts = 4;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.1 }
        })
      }
    );

    if (res.ok) {
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts
        ?.filter((part) => !part.thought && typeof part.text === "string")
        .map((part) => part.text)
        .join("\n")
        .trim();

      if (!text) throw new Error("Gemini returned an empty response.");
      return text;
    }

    const details = await res.text();
    const retryable = res.status === 429 || res.status === 503;
    if (retryable && attempt < maxAttempts - 1) {
      const delayMs = extractRetryDelayMs(details, attempt);
      console.warn(`Gemini ${res.status}; retrying in ${Math.ceil(delayMs / 1000)}s (attempt ${attempt + 2}/${maxAttempts}).`);
      await sleep(delayMs);
      continue;
    }

    throw friendlyGeminiError(res.status, details);
  }

  throw new Error("Gemini request failed after retries.");
}

async function callOpenAI(prompt) {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  if (!apiKey) throw new Error("OPENAI_API_KEY is missing");

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: "system", content: "You are a helpful AI assistant." },
        { role: "user", content: prompt }
      ]
    })
  });

  if (!res.ok) throw new Error(`OpenAI API error: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || "";
}

async function callLLM(prompt) {
  if (PROVIDER === "gemini") return callGemini(prompt);
  if (PROVIDER === "openai") return callOpenAI(prompt);
  return null;
}

export async function analyzeEmail(input) {
  if (PROVIDER === "mock") return mockAnalyzeEmail(input);

  try {
    const prompt = buildEmailExtractionPrompt(input);
    const text = await callLLM(prompt);
    return normalizeExtraction(parseJson(text));
  } catch (error) {
    if (FALLBACK_TO_MOCK) {
      console.warn("AI extraction failed, falling back to mock analyzer:", error.message);
      return mockAnalyzeEmail(input);
    }
    throw error;
  }
}

export async function analyzeEmailBatch(inputs) {
  if (!Array.isArray(inputs) || inputs.length === 0) return [];
  if (PROVIDER === "mock") {
    return inputs.map((input) => ({ sourceId: input.sourceId, analysis: mockAnalyzeEmail(input) }));
  }

  const configuredBatchSize = Number(process.env.AI_EMAIL_BATCH_SIZE || 15);
  const batchSize = Math.max(1, Math.min(15, Number.isFinite(configuredBatchSize) ? configuredBatchSize : 15));
  const results = [];

  try {
    // Treat AI_BATCH_DELAY_MS as the minimum interval between request starts,
    // rather than an extra wait after each response. The model's own response
    // time now counts toward the rate-limit interval, reducing total sync time
    // while remaining safe for the Gemini free-tier RPM limit.
    const configuredInterval = Number(process.env.AI_BATCH_DELAY_MS || (PROVIDER === "gemini" ? 12500 : 0));
    const minBatchStartIntervalMs = Math.max(0, Number.isFinite(configuredInterval) ? configuredInterval : 0);

    for (let start = 0; start < inputs.length; start += batchSize) {
      const chunk = inputs.slice(start, start + batchSize);
      const prompt = buildEmailBatchExtractionPrompt(chunk);
      const requestStartedAt = Date.now();
      const text = await callLLM(prompt);
      const parsed = parseJson(text);
      if (!Array.isArray(parsed)) throw new Error("Gemini batch response was not a JSON array.");

      const bySourceId = new Map(parsed.map((item) => [String(item.source_id ?? item.sourceId), item]));
      for (const input of chunk) {
        const raw = bySourceId.get(String(input.sourceId));
        if (!raw) throw new Error(`Gemini omitted analysis for email ${input.sourceId}.`);
        results.push({ sourceId: input.sourceId, analysis: normalizeExtraction(raw) });
      }

      const hasAnotherBatch = start + batchSize < inputs.length;
      if (hasAnotherBatch && minBatchStartIntervalMs > 0) {
        const elapsedMs = Date.now() - requestStartedAt;
        const remainingMs = Math.max(0, minBatchStartIntervalMs - elapsedMs);
        if (remainingMs > 0) await sleep(remainingMs);
      }
    }
    return results;
  } catch (error) {
    if (FALLBACK_TO_MOCK) {
      console.warn("AI batch extraction failed, falling back to mock analyzer:", error.message);
      return inputs.map((input) => ({ sourceId: input.sourceId, analysis: mockAnalyzeEmail(input) }));
    }
    throw error;
  }
}

function mockChatWithTasks(question, tasks) {
  const q = question.toLowerCase();
  let filtered = tasks;

  if (q.includes("high")) filtered = tasks.filter((t) => t.priority === "high");
  if (q.includes("academic")) filtered = tasks.filter((t) => t.category === "academics");
  if (q.includes("placement") || q.includes("career")) filtered = tasks.filter((t) => t.category === "career_growth");
  if (q.includes("admin")) filtered = tasks.filter((t) => t.category === "admin");
  if (q.includes("today")) {
    const today = new Date().toISOString().slice(0, 10);
    filtered = tasks.filter((t) => t.deadline?.slice(0, 10) === today);
  }
  if (q.includes("week")) {
    const now = new Date();
    const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    filtered = tasks.filter((t) => {
      if (!t.deadline) return false;
      const d = new Date(t.deadline);
      return d >= now && d <= weekEnd;
    });
  }

  if (!filtered.length) return "I could not find matching pending tasks from the extracted data.";
  return `Here are the matching pending tasks:\n\n${filtered
    .slice(0, 8)
    .map(
      (t, i) =>
        `${i + 1}. ${t.title}${t.deadline ? ` — deadline: ${new Date(t.deadline).toLocaleString()}` : " — no deadline found"} (${t.priority}, ${t.category})\n   Next: ${t.nextAction}`
    )
    .join("\n")}`;
}

export async function chatWithTasks(question, tasks, history = []) {
  if (!tasks.length) {
    return "I do not see any extracted pending tasks yet. Connect Gmail and sync emails, or use Manual Analyze first.";
  }

  if (PROVIDER === "mock") return mockChatWithTasks(question, tasks);

  try {
    const prompt = buildChatPrompt({ question, tasks, history });
    return await callLLM(prompt);
  } catch (error) {
    if (FALLBACK_TO_MOCK) {
      console.warn("AI chat failed, falling back to mock chat:", error.message);
      return mockChatWithTasks(question, tasks);
    }
    throw error;
  }
}
