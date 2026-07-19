import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  AlertCircle,
  Archive,
  Bot,
  BriefcaseBusiness,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileSearch,
  Flame,
  History,
  Inbox,
  ListTodo,
  LoaderCircle,
  LogOut,
  Mail,
  MessageSquareText,
  RefreshCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud
} from "lucide-react";
import "./styles.css";

const API_URL = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");
const APP_VERSION = "1.8.0";
const AUTH_TOKEN_KEY = "campuscopilot.authToken";

function getAuthToken() {
  try { return localStorage.getItem(AUTH_TOKEN_KEY) || ""; } catch { return ""; }
}

function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token);
    else localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // Ignore restricted browser storage modes.
  }
}

function consumeOAuthTokenFromHash() {
  const hash = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
  const params = new URLSearchParams(hash);
  const token = params.get("session_token");
  if (!token) return false;
  setAuthToken(token);
  window.history.replaceState({}, "", `${window.location.pathname}${window.location.search}`);
  return true;
}

consumeOAuthTokenFromHash();

const CHAT_OPTIONS = [
  {
    intent: "this_week",
    label: "What deadlines do I have this week?",
    description: "See every remaining deadline before this week ends.",
    icon: CalendarDays,
    tone: "indigo"
  },
  {
    intent: "previous_week",
    label: "What deadlines ended the previous week?",
    description: "Review deadlines that passed during the last calendar week.",
    icon: History,
    tone: "slate"
  },
  {
    intent: "high_priority",
    label: "Which tasks are high priority, and why?",
    description: "Understand urgency using deadlines and likely impact.",
    icon: Flame,
    tone: "rose"
  },
  {
    intent: "today",
    label: "What should I do today?",
    description: "Get a practical order for overdue, due-today, and next tasks.",
    icon: ListTodo,
    tone: "emerald"
  }
];

function chatStorageKey(userKey) {
  return `campuscopilot.chat.v3:${userKey || "demo"}`;
}

function readCachedChat(userKey) {
  try {
    const parsed = JSON.parse(localStorage.getItem(chatStorageKey(userKey)) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCachedChat(userKey, messages) {
  try {
    const persistable = (messages || []).filter((message) =>
      message && message.id !== "welcome" && !String(message.id || "").startsWith("error-")
    );
    localStorage.setItem(chatStorageKey(userKey), JSON.stringify(persistable));
  } catch {
    // Browser storage may be unavailable in private/restricted modes.
  }
}

function clearCachedChat(userKey) {
  try {
    localStorage.removeItem(chatStorageKey(userKey));
  } catch {
    // Ignore storage cleanup failures.
  }
}

async function api(path, options = {}) {
  const token = getAuthToken();
  const response = await fetch(`${API_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    },
    ...options
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

function formatDate(value) {
  if (!value) return "No deadline stated";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function priorityClass(priority) {
  if (priority === "high") return "pill danger";
  if (priority === "low") return "pill calm";
  return "pill warn";
}

function cleanLegacyText(value) {
  return String(value || "")
    .replace(/\*\*/g, "")
    .replace(/^\s*\*\s+/gm, "• ")
    .replace(/^\s*-\s+/gm, "• ")
    .trim();
}

function navTo(path) {
  window.history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function App() {
  const [path, setPath] = useState(window.location.pathname);
  const [me, setMe] = useState({ connected: false, user: null });
  const [tasks, setTasks] = useState([]);
  const [config, setConfig] = useState(null);
  const [loadingMe, setLoadingMe] = useState(true);
  const [syncState, setSyncState] = useState({ syncing: false, result: null, error: null });
  const taskRequestId = useRef(0);
  const syncPromiseRef = useRef(null);

  async function loadMe() {
    setLoadingMe(true);
    try {
      const data = await api("/api/me");
      if (!data.connected && getAuthToken()) setAuthToken("");
      setMe(data);
    } catch {
      setMe({ connected: false, user: null });
    } finally {
      setLoadingMe(false);
    }
  }

  async function loadTasks() {
    const requestId = ++taskRequestId.current;
    const data = await api("/api/tasks?status=pending");
    if (requestId === taskRequestId.current) setTasks(data.tasks || []);
    return data;
  }

  async function loadConfig() {
    const data = await api("/api/config/status");
    setConfig(data);
  }

  async function syncGmail() {
    if (syncPromiseRef.current) return syncPromiseRef.current;

    const promise = (async () => {
      setSyncState({ syncing: true, result: null, error: null });
      try {
        const result = await api("/api/gmail/sync", { method: "POST" });
        await loadTasks();
        setSyncState({ syncing: false, result, error: null });
        return result;
      } catch (error) {
        await loadTasks().catch(() => {});
        setSyncState({ syncing: false, result: null, error: error.message });
        throw error;
      } finally {
        syncPromiseRef.current = null;
      }
    })();

    syncPromiseRef.current = promise;
    return promise;
  }

  useEffect(() => {
    const updatePath = () => setPath(window.location.pathname);
    window.addEventListener("popstate", updatePath);
    loadMe();
    loadTasks().catch(() => {});
    loadConfig().catch(() => {});
    return () => window.removeEventListener("popstate", updatePath);
  }, []);

  const page = path === "/chat"
    ? "chat"
    : path === "/manual"
      ? "manual"
      : path === "/resume"
        ? "resume"
        : path === "/login"
          ? "login"
          : "dashboard";

  const userKey = me.connected && me.user?.id ? `user:${me.user.id}` : "demo";

  return (
    <div className="app-shell">
      <Sidebar
        me={me}
        loadingMe={loadingMe}
        version={APP_VERSION}
        syncing={syncState.syncing}
        onLogout={async () => {
          await api("/api/logout", { method: "POST" }).catch(() => {});
          setAuthToken("");
          setMe({ connected: false, user: null });
          navTo("/login");
        }}
      />
      <main className="main-panel">
        {page === "login" && <Login me={me} config={config} />}
        {page === "dashboard" && (
          <Dashboard
            me={me}
            tasks={tasks}
            setTasks={setTasks}
            syncState={syncState}
            syncGmail={syncGmail}
          />
        )}
        {page === "manual" && <ManualAnalyze onTaskCreated={loadTasks} />}
        {page === "chat" && (
          <Chat
            tasks={tasks}
            loadTasks={loadTasks}
            userKey={userKey}
            me={me}
            syncState={syncState}
            syncGmail={syncGmail}
          />
        )}
        {page === "resume" && <ResumeComingSoon />}
      </main>
    </div>
  );
}

function Sidebar({ me, loadingMe, version, syncing, onLogout }) {
  return (
    <aside className="sidebar">
      <div className="brand" onClick={() => navTo("/dashboard")}>
        <div className="brand-mark"><Sparkles size={22} /></div>
        <div>
          <h1>CampusCopilot</h1>
          <p>AI Gmail deadline assistant</p>
          <span className="version-badge">v{version}</span>
        </div>
      </div>

      <nav className="nav">
        <button onClick={() => navTo("/dashboard")}><CalendarClock size={18} /> Dashboard</button>
        <button onClick={() => navTo("/chat")}><MessageSquareText size={18} /> Task Assistant</button>
        <button onClick={() => navTo("/manual")}><UploadCloud size={18} /> Manual Analyze</button>
        <button onClick={() => navTo("/resume")}><FileSearch size={18} /> Resume Analyzer</button>
        <button onClick={() => navTo("/login")}><Mail size={18} /> Gmail Connect</button>
      </nav>

      {syncing && (
        <div className="sidebar-sync" role="status">
          <RefreshCcw size={18} className="spin" />
          <div><b>Syncing Gmail</b><span>You can switch sections safely.</span></div>
        </div>
      )}

      <div className="privacy-card">
        <ShieldCheck size={20} />
        <div>
          <b>Privacy-safe MVP</b>
          <p>Read-only Gmail scope. Stores extracted tasks, not full inbox content.</p>
        </div>
      </div>

      <div className="user-card">
        {loadingMe ? (
          <span>Checking Gmail connection...</span>
        ) : me.connected ? (
          <>
            <div className="avatar">{me.user?.name?.[0] || "U"}</div>
            <div className="user-meta">
              <b>{me.user?.name}</b>
              <span>{me.user?.email}</span>
            </div>
            <button className="icon-button" onClick={onLogout} title="Logout"><LogOut size={16} /></button>
          </>
        ) : (
          <button className="connect-small" onClick={() => navTo("/login")}>Connect Gmail</button>
        )}
      </div>
    </aside>
  );
}

function Login({ me, config }) {
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");

  return (
    <section className="hero-card">
      <div className="eyebrow"><Bot size={18} /> Hackathon MVP</div>
      <h2>Turn Gmail into an accurate student action dashboard.</h2>
      <p>
        CampusCopilot connects to Gmail, extracts actionable student tasks, keeps upcoming work organised,
        and provides focused answers through four reliable task-planning options.
      </p>

      {error && <div className="alert"><AlertCircle size={18} /> {error}</div>}
      {config && !config.googleOAuthConfigured && (
        <div className="alert"><AlertCircle size={18} /> Google OAuth is not configured. Run setup-windows.ps1 from the project folder.</div>
      )}
      {config && !config.aiConfigured && (
        <div className="alert"><AlertCircle size={18} /> Gemini is not configured. Run setup-windows.ps1 and enter your Gemini API key.</div>
      )}
      {config?.googleOAuthConfigured && config?.aiConfigured && (
        <div className="success"><CheckCircle2 size={18} /> Gmail OAuth and {config.aiProvider} are configured.</div>
      )}

      <div className="hero-actions">
        <a className="primary-link" href={`${API_URL}/auth/google`}>
          <Mail size={18} /> {me.connected ? "Reconnect Gmail" : "Connect Gmail"}
        </a>
        <button className="secondary-button" onClick={() => navTo("/manual")}>Try Manual Paste Mode</button>
      </div>

      <div className="feature-grid">
        <div><b>1. Read-only Gmail</b><span>No sending, deleting, or modifying emails.</span></div>
        <div><b>2. AI Extraction</b><span>Deadlines, categories, priorities, and next actions.</span></div>
        <div><b>3. Focused Assistant</b><span>Four task-management questions with consistent answers.</span></div>
      </div>
    </section>
  );
}

function SyncButton({ me, syncState, syncGmail, compact = false }) {
  async function handleSync() {
    try {
      await syncGmail();
    } catch {
      // Error is shown through the shared sync state.
    }
  }

  return (
    <button
      className={compact ? "sync-button compact" : "primary-button sync-button"}
      onClick={handleSync}
      disabled={syncState.syncing || !me.connected}
    >
      <RefreshCcw size={18} className={syncState.syncing ? "spin" : ""} />
      {syncState.syncing ? "Syncing Gmail..." : "Sync Gmail"}
    </button>
  );
}

function SharedSyncFeedback({ syncState }) {
  if (syncState.error) {
    return <div className="alert"><AlertCircle size={18} /> {syncState.error}</div>;
  }
  if (!syncState.result) return null;
  const result = syncState.result;
  return (
    <div className="success">
      <CheckCircle2 size={18} />
      Sync complete: all {result.fetched} emails found in the last 15 days were checked across {result.pagesFetched || 1} Gmail page{(result.pagesFetched || 1) === 1 ? "" : "s"}. Only {result.downloaded ?? result.fetched} new or unfinished emails needed full download; {result.analyzed} were newly analysed, {result.skippedAlreadyAnalyzed || 0} reused stored analysis, and {result.pendingTaskCount} pending or overdue tasks remain on the dashboard.
    </div>
  );
}

function Dashboard({ me, tasks, setTasks, syncState, syncGmail }) {
  const stats = useMemo(() => {
    const high = tasks.filter((task) => task.priority === "high").length;
    const overdue = tasks.filter((task) => task.overdue || task.timingStatus === "overdue").length;
    const dueWithin24Hours = tasks.filter((task) => task.dueWithin24Hours).length;
    return { total: tasks.length, high, overdue, dueWithin24Hours };
  }, [tasks]);

  async function markTask(id, status) {
    const data = await api(`/api/tasks/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });
    setTasks((previous) => previous.filter((task) => task.id !== data.task.id));
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <div className="eyebrow"><Inbox size={18} /> Pending Task Dashboard</div>
          <h2>Your pending Gmail action items</h2>
          <p>Tasks stay here until you choose Completed or Ignore. Missed deadlines remain visible as overdue.</p>
        </div>
        <SyncButton me={me} syncState={syncState} syncGmail={syncGmail} />
      </header>

      {!me.connected && (
        <div className="alert"><AlertCircle size={18} /> Gmail is not connected. Use Manual Analyze or connect Gmail from the login page.</div>
      )}
      <SharedSyncFeedback syncState={syncState} />

      <div className="stats-grid">
        <Stat label="Pending" value={stats.total} />
        <Stat label="High Priority" value={stats.high} />
        <Stat label="Due Under 24h" value={stats.dueWithin24Hours} />
        <Stat label="Overdue" value={stats.overdue} />
      </div>

      <div className="task-list">
        {tasks.length === 0 ? (
          <div className="empty-state">
            <CalendarClock size={44} />
            <h3>No pending tasks</h3>
            <p>Connect Gmail and sync, or paste a sample notice in Manual Analyze.</p>
          </div>
        ) : (
          tasks.map((task) => {
            const overdue = task.overdue || task.timingStatus === "overdue";
            const urgent = Boolean(task.dueWithin24Hours);
            const cardClass = overdue ? "task-card overdue-card" : urgent ? "task-card urgent-card" : "task-card";
            return (
              <article className={cardClass} key={task.id}>
                <div className="task-card-layout">
                  <div className="task-main-content">
                    <div className="task-topline">
                      <div>
                        <h3>{task.title}</h3>
                        <p>{task.summary}</p>
                      </div>
                      <div className="task-badges">
                        <span className={priorityClass(task.priority)}>{task.priority}</span>
                        <span className={`status-pill ${overdue ? "status-overdue" : "status-pending"}`}>
                          {overdue ? "Overdue" : "Pending"}
                        </span>
                      </div>
                    </div>
                    <div className="task-meta">
                      <span>Deadline: <b>{formatDate(task.deadline)}</b></span>
                      <span>Category: <b>{String(task.category || "other").replace("_", " ")}</b></span>
                      <span>Confidence: <b>{task.confidence}</b></span>
                      {urgent && <span className="urgent-meta">Less than 24 hours left</span>}
                    </div>
                    <div className="next-action">Next: {task.nextAction}</div>
                    {task.sourceEvidence && <blockquote>Evidence: “{task.sourceEvidence}”</blockquote>}
                    <div className="source-line">Source: {task.sourceSubject || "Unknown subject"} — {task.sourceSender || "Unknown sender"}</div>
                    <div className="task-actions">
                      <button className="complete-action" onClick={() => markTask(task.id, "completed")}><CheckCircle2 size={17} /> Completed</button>
                      <button className="ignore-action" onClick={() => markTask(task.id, "ignored")}><Archive size={17} /> Ignore</button>
                    </div>
                  </div>

                  <aside className="priority-reason-panel">
                    <div className="priority-reason-heading"><Sparkles size={17} /><b>Why this priority?</b></div>
                    {(task.priorityReasons?.length ? task.priorityReasons : ["Priority was assigned from the extracted deadline, urgency, and likely impact."]).map((reason, index) => (
                      <p key={`${task.id}-dashboard-reason-${index}`}>{reason}</p>
                    ))}
                  </aside>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}

function Stat({ label, value }) {
  return <div className="stat-card"><span>{label}</span><b>{value}</b></div>;
}

function ManualAnalyze({ onTaskCreated }) {
  const [subject, setSubject] = useState("Internship Preference Form Submission");
  const [body, setBody] = useState("Dear students,\n\nAll students interested in summer internship opportunities must fill the internship preference form. The last date to submit the form is July 30, 2026 at 5 PM. Late submissions will not be accepted.\n\nRegards,\nPlacement Cell");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  async function analyze() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await api("/api/manual-analyze", {
        method: "POST",
        body: JSON.stringify({ subject, body, sender: "Manual Input" })
      });
      setResult(data);
      await onTaskCreated?.();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <div className="eyebrow"><UploadCloud size={18} /> Backup Demo Mode</div>
          <h2>Paste any college email or notice</h2>
          <p>This works even if Gmail OAuth is unavailable during the hackathon demo.</p>
        </div>
      </header>

      <div className="manual-grid">
        <div className="input-card">
          <label>Subject</label>
          <input value={subject} onChange={(event) => setSubject(event.target.value)} />
          <label>Email / Notice Body</label>
          <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={13} />
          <button className="primary-button" onClick={analyze} disabled={loading}>
            <Sparkles size={18} /> {loading ? "Analysing..." : "Analyse Notice"}
          </button>
        </div>

        <div className="result-card">
          {error && <div className="alert"><AlertCircle size={18} /> {error}</div>}
          {!result ? (
            <div className="empty-state small"><Sparkles size={40} /><p>AI extraction result will appear here.</p></div>
          ) : (
            <>
              <h3>Extraction Result</h3>
              <div className="result-row"><span>Action Required</span><b>{result.analysis.actionRequired ? "Yes" : "No"}</b></div>
              <div className="result-row"><span>Title</span><b>{result.analysis.title}</b></div>
              <div className="result-row"><span>Deadline</span><b>{formatDate(result.analysis.deadline)}</b></div>
              <div className="result-row"><span>Priority</span><b>{result.analysis.priority}</b></div>
              <div className="result-row"><span>Category</span><b>{result.analysis.category}</b></div>
              <div className="next-action">Next: {result.analysis.nextAction}</div>
              {result.task && <button className="secondary-button" onClick={() => navTo("/dashboard")}>View in Dashboard</button>}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Chat({ tasks, loadTasks, userKey, me, syncState, syncGmail }) {
  const welcomeMessage = {
    id: "welcome",
    role: "assistant",
    content: "Select one of the four options above. CampusCopilot will answer only from your extracted task data.",
    createdAt: null
  };

  const [messages, setMessages] = useState(() => {
    const cached = readCachedChat(userKey);
    return cached.length ? cached : [welcomeMessage];
  });
  const [loadingIntent, setLoadingIntent] = useState(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const endRef = useRef(null);
  const historyRequestId = useRef(0);

  async function loadHistory(activeUserKey = userKey) {
    const requestId = ++historyRequestId.current;
    const cached = readCachedChat(activeUserKey);
    setMessages(cached.length ? cached : [welcomeMessage]);
    setLoadingHistory(cached.length === 0);
    setHistoryError(null);

    try {
      const data = await api("/api/chat/history?limit=100");
      if (requestId !== historyRequestId.current) return;

      const restored = (data.chats || []).flatMap((chat) => [
        {
          id: `${chat.id}-user`,
          role: "user",
          content: chat.message,
          intent: chat.intent || null,
          createdAt: chat.createdAt
        },
        {
          id: `${chat.id}-assistant`,
          role: "assistant",
          content: chat.answer,
          responseData: chat.responseData || null,
          intent: chat.intent || null,
          createdAt: chat.createdAt
        }
      ]);

      const authoritative = restored.length ? restored : cached;
      setMessages(authoritative.length ? authoritative : [welcomeMessage]);
      writeCachedChat(activeUserKey, authoritative);
    } catch (error) {
      if (requestId !== historyRequestId.current) return;
      setHistoryError(error.message);
      setMessages(cached.length ? cached : [welcomeMessage]);
    } finally {
      if (requestId === historyRequestId.current) setLoadingHistory(false);
    }
  }

  useEffect(() => {
    loadTasks?.();
  }, []);

  useEffect(() => {
    loadHistory(userKey);
    return () => { historyRequestId.current += 1; };
  }, [userKey]);

  useEffect(() => {
    if (!loadingHistory) writeCachedChat(userKey, messages);
  }, [messages, loadingHistory, userKey]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loadingIntent]);

  async function clearHistory() {
    const confirmed = window.confirm("Clear the saved CampusCopilot task-assistant history?");
    if (!confirmed) return;
    try {
      await api("/api/chat/history", { method: "DELETE" });
      clearCachedChat(userKey);
      setMessages([welcomeMessage]);
      setHistoryError(null);
    } catch (error) {
      setHistoryError(error.message);
    }
  }

  async function selectOption(option) {
    if (loadingIntent || loadingHistory) return;
    const createdAt = new Date().toISOString();
    const optimistic = {
      id: `temp-user-${Date.now()}`,
      role: "user",
      content: option.label,
      intent: option.intent,
      createdAt
    };

    setMessages((previous) => [
      ...previous.filter((message) => message.id !== "welcome"),
      optimistic
    ]);
    setLoadingIntent(option.intent);

    try {
      const data = await api("/api/chat/preset", {
        method: "POST",
        body: JSON.stringify({ intent: option.intent })
      });
      setMessages((previous) => [
        ...previous,
        {
          id: `${data.chat?.id || Date.now()}-assistant`,
          role: "assistant",
          content: data.answer,
          responseData: data.responseData,
          intent: data.intent,
          createdAt: data.chat?.createdAt || new Date().toISOString()
        }
      ]);
    } catch (error) {
      setMessages((previous) => [
        ...previous,
        {
          id: `error-${Date.now()}`,
          role: "assistant",
          content: `CampusCopilot could not prepare that answer: ${error.message}`,
          createdAt: new Date().toISOString()
        }
      ]);
    } finally {
      setLoadingIntent(null);
    }
  }

  return (
    <section className="chat-page">
      <header className="page-header chat-header">
        <div>
          <div className="eyebrow"><MessageSquareText size={18} /> Focused Task Assistant</div>
          <h2>Choose what you need to know</h2>
          <p>Fixed options keep answers relevant, accurate, and grounded in your extracted tasks.</p>
        </div>
        <div className="chat-header-actions">
          <SyncButton me={me} syncState={syncState} syncGmail={syncGmail} compact />
          <div className="task-counter">{tasks.length} pending tasks</div>
          <button className="clear-chat-button" onClick={clearHistory} disabled={loadingHistory || Boolean(loadingIntent)}>
            <Trash2 size={17} /> Clear history
          </button>
        </div>
      </header>

      {!me.connected && <div className="alert"><AlertCircle size={18} /> Connect Gmail to sync live email tasks. Existing manual tasks can still be used.</div>}
      <SharedSyncFeedback syncState={syncState} />
      {historyError && <div className="alert"><AlertCircle size={18} /> Backend history could not be loaded; showing the locally saved conversation. {historyError}</div>}

      <div className="quick-actions-grid" aria-label="Task assistant options">
        {CHAT_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = loadingIntent === option.intent;
          return (
            <button
              key={option.intent}
              className={`quick-action ${option.tone}`}
              onClick={() => selectOption(option)}
              disabled={loadingHistory || Boolean(loadingIntent)}
            >
              <span className="quick-action-icon">{active ? <LoaderCircle size={22} className="spin" /> : <Icon size={22} />}</span>
              <span className="quick-action-copy"><b>{option.label}</b><small>{option.description}</small></span>
              <ChevronRight size={19} className="quick-action-arrow" />
            </button>
          );
        })}
      </div>

      <div className="chat-window focused-chat-window">
        {loadingHistory ? (
          <div className="chat-loading"><LoaderCircle size={22} className="spin" /> Loading saved conversation...</div>
        ) : (
          messages.map((message) => <ChatMessage key={message.id} message={message} />)
        )}
        {loadingIntent && (
          <div className="message assistant">
            <div className="assistant-shell thinking-card"><LoaderCircle size={20} className="spin" /><span>Preparing a task-based answer...</span></div>
          </div>
        )}
        <div ref={endRef} />
      </div>
    </section>
  );
}

function ChatMessage({ message }) {
  if (message.role === "user") {
    return (
      <div className="message user">
        <div>
          <div className="message-bubble user-choice">{cleanLegacyText(message.content)}</div>
          {message.createdAt && <div className="message-time">{formatTime(message.createdAt)}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="message assistant">
      <div className="assistant-message-wrap">
        {message.responseData
          ? <StructuredAssistantResponse response={message.responseData} />
          : <div className="assistant-shell legacy-answer"><Bot size={19} /><p>{cleanLegacyText(message.content)}</p></div>}
        {message.createdAt && <div className="message-time">{formatTime(message.createdAt)}</div>}
      </div>
    </div>
  );
}

function StructuredAssistantResponse({ response }) {
  const sections = (response.sections || []).filter((section) => section.items?.length);
  return (
    <article className="assistant-shell structured-answer">
      <div className="assistant-answer-header">
        <div className="assistant-avatar"><Sparkles size={19} /></div>
        <div>
          <h3>{response.title}</h3>
          {response.subtitle && <p>{response.subtitle}</p>}
        </div>
      </div>

      {sections.length === 0 ? (
        <div className="answer-empty"><CheckCircle2 size={21} /><span>{response.emptyMessage}</span></div>
      ) : (
        <div className="answer-sections">
          {sections.map((section) => (
            <section className={`answer-section ${section.tone || "primary"}`} key={section.id}>
              <div className="answer-section-title">
                {section.tone === "danger" ? <CircleAlert size={18} /> : section.tone === "history" ? <Archive size={18} /> : <Clock3 size={18} />}
                <b>{section.label}</b>
              </div>
              <div className="answer-task-list">
                {section.items.map((item) => <AnswerTaskItem key={`${section.id}-${item.id}`} item={item} />)}
              </div>
            </section>
          ))}
        </div>
      )}
    </article>
  );
}

function AnswerTaskItem({ item }) {
  return (
    <div className="answer-task-item">
      <div className="answer-task-top">
        <div>
          <h4>{item.title}</h4>
          {item.summary && <p>{item.summary}</p>}
        </div>
        <span className={priorityClass(item.priority)}>{item.priority}</span>
      </div>
      <div className="answer-task-chips">
        <span><CalendarClock size={14} /> {formatDate(item.deadline)}</span>
        <span><BriefcaseBusiness size={14} /> {String(item.category || "other").replace("_", " ")}</span>
        {item.statusNote && <span className="status-note">{item.statusNote}</span>}
      </div>
      {item.nextAction && <div className="answer-next"><ChevronRight size={16} /><span>{item.nextAction}</span></div>}
      {item.reasons?.length > 0 && (
        <div className="reason-box">
          <b>Why it is high priority</b>
          {item.reasons.map((reason, index) => <p key={`${item.id}-reason-${index}`}>{reason}</p>)}
        </div>
      )}
    </div>
  );
}

function ResumeComingSoon() {
  return (
    <section className="page coming-soon-page">
      <div className="coming-soon-card">
        <div className="coming-soon-icon"><FileSearch size={44} /></div>
        <div className="coming-soon-badge"><Sparkles aria-hidden="true" /><span>Coming soon</span><Sparkles aria-hidden="true" /></div>
        <h2>Resume Analyzer</h2>
        <p>
          This section will analyse resumes for ATS readiness, role fit, missing skills, weak bullet points,
          and practical improvements. It is intentionally disabled until the Gmail task assistant is fully stable.
        </p>
        <div className="coming-soon-preview">
          <span>ATS score</span><span>Role match</span><span>Bullet improvements</span><span>Missing skills</span>
        </div>
      </div>
    </section>
  );
}

createRoot(document.getElementById("root")).render(<App />);
