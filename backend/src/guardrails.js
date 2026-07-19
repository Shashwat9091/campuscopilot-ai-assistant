const IN_SCOPE_KEYWORDS = [
  "task",
  "tasks",
  "deadline",
  "deadlines",
  "pending",
  "due",
  "urgent",
  "important",
  "complete",
  "finish",
  "need to do",
  "to do",
  "todo",
  "action",
  "actions",
  "next",
  "upcoming",
  "overdue",
  "work",
  "today",
  "tomorrow",
  "this week",
  "next week",
  "assignment",
  "assignments",
  "exam",
  "exams",
  "quiz",
  "quizzes",
  "form",
  "forms",
  "submit",
  "submission",
  "registration",
  "placement",
  "placements",
  "internship",
  "internships",
  "career",
  "resume",
  "admin",
  "fee",
  "fees",
  "notice",
  "notices",
  "email",
  "emails",
  "mail",
  "reminder",
  "reminders",
  "priority",
  "schedule",
  "what should i do",
  "action item",
  "action items",
  "action required",
  "high priority",
  "low priority",
  "academic",
  "college",
  "campus"
];

const OUT_OF_SCOPE_KEYWORDS = [
  "president",
  "prime minister",
  "capital of",
  "weather",
  "movie",
  "song",
  "sports score",
  "cricket score",
  "stock price",
  "bitcoin",
  "write code",
  "solve this math",
  "history of",
  "news",
  "politics",
  "recipe",
  "joke",
  "lyrics"
];

export const IRRELEVANT_RESPONSE =
  "This question is outside CampusCopilot. I can only help with your pending tasks, deadlines, student emails, reminders, academic work, admin notices, and career-related action items.";

export function isStudentTaskQuestion(message, hasConversationHistory = false) {
  const text = String(message || "").toLowerCase().trim();

  if (!text) return false;

  const hasOutOfScopeKeyword = OUT_OF_SCOPE_KEYWORDS.some((keyword) =>
    text.includes(keyword)
  );

  const hasInScopeKeyword = IN_SCOPE_KEYWORDS.some((keyword) =>
    text.includes(keyword)
  );

  // If it clearly asks a general-knowledge/unrelated question and has no
  // student-task context, block it before it reaches the LLM.
  if (hasOutOfScopeKeyword && !hasInScopeKeyword) {
    return false;
  }

  // Allow questions related to tasks, deadlines, emails, reminders, academics,
  // admin notices, placements, internships, and student productivity.
  if (hasInScopeKeyword) {
    return true;
  }

  // Allow short follow-up questions only when an in-scope conversation already exists.
  if (hasConversationHistory) {
    const followUpPatterns = [
      "what about",
      "and tomorrow",
      "and today",
      "those",
      "them",
      "the first",
      "the second",
      "which one",
      "show more",
      "explain that",
      "when is it",
      "what next"
    ];
    if (followUpPatterns.some((pattern) => text.includes(pattern))) return true;
  }

  // Strict mode: unclear questions are treated as irrelevant.
  return false;
}
