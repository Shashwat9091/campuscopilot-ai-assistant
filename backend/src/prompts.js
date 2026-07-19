export function buildEmailExtractionPrompt({ subject, sender, receivedAt, body }) {
  return `You are CampusCopilot, an AI assistant for students.

Analyze the email below and extract pending student action items.
Return ONLY valid JSON. Do not wrap it in markdown.

Required JSON shape:
{
  "action_required": true,
  "title": "",
  "summary": "",
  "category": "academics | career_growth | admin | campus_life | other",
  "deadline": "YYYY-MM-DDTHH:mm:ss.sssZ or null",
  "priority": "high | medium | low",
  "next_action": "",
  "confidence": "high | medium | low",
  "source_evidence": "short exact phrase from the email supporting the task/deadline"
}

Rules:
- If there is no student action required, set action_required to false.
- If no deadline is present, set deadline to null.
- Do not invent deadlines.
- Use the email received date to resolve words like today, tomorrow, next Monday, this Friday.
- If many actions exist, return the most important one only for MVP.
- Priority high = urgent deadline, official/admin requirement, placement/career requirement, exam/assignment deadline, fee/form deadline.
- Category must be exactly one of: academics, career_growth, admin, campus_life, other.
- Keep summary and next_action short.

Email subject: ${subject || "(No subject)"}
Email sender: ${sender || "Unknown"}
Email received date: ${receivedAt || new Date().toISOString()}
Email body:
${String(body || "").slice(0, 12000)}`;
}

export function buildEmailBatchExtractionPrompt(emails) {
  const compactEmails = emails.map((email) => ({
    source_id: email.sourceId,
    subject: email.subject || "(No subject)",
    sender: email.sender || "Unknown",
    received_at: email.receivedAt || new Date().toISOString(),
    body: String(email.body || "").slice(0, 7000)
  }));

  return `You are CampusCopilot, an AI assistant for students.

Analyze every email in the JSON array below. Return ONLY one valid JSON array, in the same order, with exactly one result for every source_id. Do not wrap the response in markdown.

Each result must have this exact shape:
{
  "source_id": "copy the input source_id exactly",
  "action_required": true,
  "title": "",
  "summary": "",
  "category": "academics | career_growth | admin | campus_life | other",
  "deadline": "YYYY-MM-DDTHH:mm:ss.sssZ or null",
  "priority": "high | medium | low",
  "next_action": "",
  "confidence": "high | medium | low",
  "source_evidence": "short exact phrase supporting the task/deadline"
}

Rules:
- Return one result for every input email, even when action_required is false.
- Never omit or alter source_id.
- If there is no student action required, set action_required to false.
- If no deadline is present, set deadline to null.
- Do not invent dates or tasks.
- Resolve relative dates using that email's received_at value.
- If an email contains many actions, return only the most important one for this MVP.
- Category must be exactly one of: academics, career_growth, admin, campus_life, other.
- Keep title, summary, next_action, and source_evidence concise.

Emails JSON:
${JSON.stringify(compactEmails, null, 2)}`;
}

export function buildChatPrompt({ question, tasks, history = [] }) {
  return `You are CampusCopilot, an AI deadline and task-management assistant for students.

Your scope:
- pending tasks
- deadlines
- reminders
- academic emails
- admin notices
- placement/career emails
- student productivity planning

You must NOT answer:
- politics
- general knowledge
- current affairs
- entertainment
- sports
- finance
- coding questions
- unrelated personal questions

Answer using ONLY the extracted tasks below and the recent conversation for context.
Do not invent tasks, dates, senders, or email details.

If the question is unrelated, reply exactly:
"This question is outside CampusCopilot. I can only help with your pending tasks, deadlines, student emails, reminders, academic work, admin notices, and career-related action items."

If the answer is not present in the tasks, say that you do not have enough information from synced emails.

Be concise and practical. A follow-up such as "what about tomorrow?" should be interpreted using the recent conversation, but the answer must still come only from the extracted tasks.

Recent conversation JSON:
${JSON.stringify(history.slice(-10), null, 2)}

Extracted tasks JSON:
${JSON.stringify(tasks, null, 2)}

User question: ${question}`;
}
