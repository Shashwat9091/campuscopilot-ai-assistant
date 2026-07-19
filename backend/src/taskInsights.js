const TIME_ZONE = process.env.APP_TIMEZONE || "Asia/Kolkata";

export const PRESET_INTENTS = Object.freeze({
  THIS_WEEK: "this_week",
  PREVIOUS_WEEK: "previous_week",
  HIGH_PRIORITY: "high_priority",
  TODAY: "today"
});

export const PRESET_LABELS = Object.freeze({
  [PRESET_INTENTS.THIS_WEEK]: "What deadlines do I have this week?",
  [PRESET_INTENTS.PREVIOUS_WEEK]: "What deadlines ended the previous week?",
  [PRESET_INTENTS.HIGH_PRIORITY]: "Which tasks are high priority, and why?",
  [PRESET_INTENTS.TODAY]: "What should I do today?"
});

function zonedParts(value = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  const parts = Object.fromEntries(
    formatter
      .formatToParts(value)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day)
  };
}

function calendarDate({ year, month, day }) {
  return new Date(Date.UTC(year, month - 1, day));
}

function calendarKey(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addCalendarDays(date, days) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function dateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return calendarKey(calendarDate(zonedParts(date)));
}

function weekRanges(now) {
  const todayCalendar = calendarDate(zonedParts(now));
  const currentWeekStart = addCalendarDays(todayCalendar, -todayCalendar.getUTCDay());
  const currentWeekEnd = addCalendarDays(currentWeekStart, 6);
  const previousWeekStart = addCalendarDays(currentWeekStart, -7);
  const previousWeekEnd = addCalendarDays(currentWeekStart, -1);
  return {
    todayKey: calendarKey(todayCalendar),
    currentWeekStartKey: calendarKey(currentWeekStart),
    currentWeekEndKey: calendarKey(currentWeekEnd),
    previousWeekStartKey: calendarKey(previousWeekStart),
    previousWeekEndKey: calendarKey(previousWeekEnd)
  };
}

export function validDeadline(task) {
  if (!task?.deadline) return null;
  const date = new Date(task.deadline);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function isPending(task) {
  return (task?.status || "pending") === "pending";
}

export function isUpcomingTask(task, now = new Date()) {
  if (!isPending(task)) return false;
  const deadline = validDeadline(task);
  return !deadline || deadline >= now;
}

function compareTasks(a, b) {
  const ad = validDeadline(a);
  const bd = validDeadline(b);
  if (ad && bd) return ad - bd;
  if (ad) return -1;
  if (bd) return 1;
  const priorityRank = { high: 0, medium: 1, low: 2 };
  return (priorityRank[a.priority] ?? 1) - (priorityRank[b.priority] ?? 1);
}

function itemFromTask(task, extras = {}) {
  return {
    id: task.id,
    title: task.title || "Untitled action item",
    summary: task.summary || "",
    deadline: task.deadline || null,
    priority: task.priority || "medium",
    category: task.category || "other",
    nextAction: task.nextAction || "Review the source email.",
    status: task.status || "pending",
    sourceSubject: task.sourceSubject || "",
    ...extras
  };
}

export function getTaskTiming(task, now = new Date()) {
  const deadline = validDeadline(task);
  if (!deadline) {
    return {
      status: "pending",
      label: "Pending",
      hoursUntilDeadline: null,
      dueWithin24Hours: false,
      overdue: false
    };
  }

  const milliseconds = deadline.getTime() - now.getTime();
  const hoursUntilDeadline = milliseconds / 3_600_000;
  const overdue = milliseconds < 0;
  return {
    status: overdue ? "overdue" : "pending",
    label: overdue ? "Overdue" : "Pending",
    hoursUntilDeadline,
    dueWithin24Hours: !overdue && hoursUntilDeadline <= 24,
    overdue
  };
}

export function getPriorityReasons(task, now = new Date()) {
  const reasons = [];
  const timing = getTaskTiming(task, now);
  const deadline = validDeadline(task);

  if (timing.overdue) {
    reasons.push("The deadline has passed while the task is still pending.");
  } else if (timing.dueWithin24Hours) {
    reasons.push("The deadline is less than 24 hours away.");
  } else if (deadline && timing.hoursUntilDeadline <= 72) {
    reasons.push(`The deadline is about ${Math.max(1, Math.ceil(timing.hoursUntilDeadline / 24))} day(s) away.`);
  } else if (deadline && timing.hoursUntilDeadline <= 168) {
    reasons.push("The task is due within the next seven days.");
  } else if (!deadline) {
    reasons.push("The email requires action but does not state a firm deadline.");
  } else if (task.priority === "low") {
    reasons.push("The deadline is not close, so the immediate urgency is lower.");
  } else {
    reasons.push("The task has a clear action, but it is not in the most urgent deadline window.");
  }

  if (task.category === "career_growth") {
    reasons.push("It may affect an internship, placement, application, or recruitment opportunity.");
  } else if (task.category === "academics") {
    reasons.push("It is connected to an academic submission, assessment, or course requirement.");
  } else if (task.category === "admin") {
    reasons.push("It is an official administrative requirement that may affect eligibility or access.");
  } else if (task.category === "campus_life") {
    reasons.push("It is related to a campus activity or participation requirement.");
  }

  const evidence = `${task.title || ""} ${task.summary || ""} ${task.sourceEvidence || ""}`.toLowerCase();
  if (/mandatory|urgent|final reminder|last date|late submissions? will not|action required/i.test(evidence)) {
    reasons.push("The source email uses urgent, mandatory, or final-deadline language.");
  }

  if (task.priority === "high" && reasons.length < 2) {
    reasons.push("It was classified as high priority because of its urgency and likely impact.");
  } else if (task.priority === "medium" && reasons.length < 2) {
    reasons.push("It needs attention, but it is not currently in the highest urgency tier.");
  } else if (task.priority === "low" && reasons.length < 2) {
    reasons.push("It can be planned after more urgent pending work.");
  }

  return [...new Set(reasons)].slice(0, 3);
}

function formatRange(startKey, endKey) {
  const format = (key) => {
    const [year, month, day] = key.split("-").map(Number);
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      year: "numeric"
    }).format(new Date(Date.UTC(year, month - 1, day)));
  };
  return `${format(startKey)} – ${format(endKey)}`;
}

function buildThisWeek(tasks, now, ranges) {
  const matching = tasks
    .filter((task) => {
      if (!isPending(task)) return false;
      const deadline = validDeadline(task);
      const key = dateKey(task.deadline);
      return deadline && deadline >= now && key >= ranges.todayKey && key <= ranges.currentWeekEndKey;
    })
    .sort(compareTasks);

  return {
    intent: PRESET_INTENTS.THIS_WEEK,
    title: "Deadlines for this week",
    subtitle: formatRange(ranges.currentWeekStartKey, ranges.currentWeekEndKey),
    emptyMessage: "You have no upcoming deadlines remaining this week.",
    sections: [
      {
        id: "this-week",
        label: `${matching.length} upcoming deadline${matching.length === 1 ? "" : "s"}`,
        tone: "primary",
        items: matching.map((task) => itemFromTask(task))
      }
    ]
  };
}

function buildPreviousWeek(tasks, ranges) {
  const matching = tasks
    .filter((task) => {
      const key = dateKey(task.deadline);
      return key && key >= ranges.previousWeekStartKey && key <= ranges.previousWeekEndKey;
    })
    .sort(compareTasks);

  return {
    intent: PRESET_INTENTS.PREVIOUS_WEEK,
    title: "Deadlines that ended last week",
    subtitle: formatRange(ranges.previousWeekStartKey, ranges.previousWeekEndKey),
    emptyMessage: "No extracted task deadlines ended during the previous week.",
    sections: [
      {
        id: "previous-week",
        label: `${matching.length} past deadline${matching.length === 1 ? "" : "s"}`,
        tone: "history",
        items: matching.map((task) => itemFromTask(task, {
          statusNote: ["completed", "done"].includes(task.status) ? "Completed" : task.status === "ignored" ? "Ignored" : "Still pending"
        }))
      }
    ]
  };
}

function buildHighPriority(tasks, now) {
  const matching = tasks
    .filter((task) => isPending(task) && task.priority === "high")
    .sort(compareTasks);

  return {
    intent: PRESET_INTENTS.HIGH_PRIORITY,
    title: "High-priority tasks",
    subtitle: "Ranked using deadline proximity, email urgency, and likely academic or career impact.",
    emptyMessage: "There are no pending tasks currently marked high priority.",
    sections: [
      {
        id: "high-priority",
        label: `${matching.length} high-priority task${matching.length === 1 ? "" : "s"}`,
        tone: "danger",
        items: matching.map((task) => itemFromTask(task, { reasons: getPriorityReasons(task, now) }))
      }
    ]
  };
}

function buildToday(tasks, now, ranges) {
  const pending = tasks.filter(isPending);
  const overdue = pending
    .filter((task) => {
      const deadline = validDeadline(task);
      return deadline && deadline < now && dateKey(task.deadline) < ranges.todayKey;
    })
    .sort(compareTasks);

  const dueToday = pending
    .filter((task) => dateKey(task.deadline) === ranges.todayKey)
    .sort(compareTasks);

  const includedIds = new Set([...overdue, ...dueToday].map((task) => task.id));
  const prepareNext = pending
    .filter((task) => !includedIds.has(task.id) && isUpcomingTask(task, now))
    .sort((a, b) => {
      const priorityRank = { high: 0, medium: 1, low: 2 };
      const priorityDiff = (priorityRank[a.priority] ?? 1) - (priorityRank[b.priority] ?? 1);
      return priorityDiff || compareTasks(a, b);
    })
    .slice(0, 3);

  const sections = [];
  if (overdue.length) {
    sections.push({
      id: "overdue",
      label: "Catch up first",
      tone: "danger",
      items: overdue.map((task) => itemFromTask(task, { statusNote: "Overdue" }))
    });
  }
  if (dueToday.length) {
    sections.push({
      id: "due-today",
      label: "Due today",
      tone: "primary",
      items: dueToday.map((task) => itemFromTask(task))
    });
  }
  if (prepareNext.length) {
    sections.push({
      id: "prepare-next",
      label: "Prepare next",
      tone: "calm",
      items: prepareNext.map((task) => itemFromTask(task))
    });
  }

  return {
    intent: PRESET_INTENTS.TODAY,
    title: "Your plan for today",
    subtitle: "Finish overdue work first, handle anything due today, then prepare the nearest important task.",
    emptyMessage: "Nothing urgent was found for today. You are clear based on the extracted tasks.",
    sections
  };
}

export function buildPresetResponse(intent, tasks, now = new Date()) {
  const ranges = weekRanges(now);
  let response;

  if (intent === PRESET_INTENTS.THIS_WEEK) response = buildThisWeek(tasks, now, ranges);
  else if (intent === PRESET_INTENTS.PREVIOUS_WEEK) response = buildPreviousWeek(tasks, ranges);
  else if (intent === PRESET_INTENTS.HIGH_PRIORITY) response = buildHighPriority(tasks, now);
  else if (intent === PRESET_INTENTS.TODAY) response = buildToday(tasks, now, ranges);
  else throw new Error("Unknown chat option.");

  return {
    ...response,
    generatedAt: now.toISOString(),
    timeZone: TIME_ZONE,
    totalItems: response.sections.reduce((count, section) => count + section.items.length, 0)
  };
}

export function presetResponseToText(response) {
  const lines = [response.title, response.subtitle].filter(Boolean);
  const sectionsWithItems = response.sections.filter((section) => section.items.length);
  if (!sectionsWithItems.length) return [...lines, response.emptyMessage].join("\n\n");

  for (const section of sectionsWithItems) {
    lines.push("", section.label);
    for (const item of section.items) {
      const deadline = item.deadline ? new Date(item.deadline).toLocaleString("en-IN", { timeZone: TIME_ZONE }) : "No deadline stated";
      lines.push(`- ${item.title} — ${deadline}`);
      if (item.nextAction) lines.push(`  Next action: ${item.nextAction}`);
      if (item.statusNote) lines.push(`  Status: ${item.statusNote}`);
      for (const reason of item.reasons || []) lines.push(`  Reason: ${reason}`);
    }
  }
  return lines.join("\n");
}
