function isFilled(value, placeholderFragments = []) {
  if (!value || !String(value).trim()) return false;
  const normalized = String(value).toLowerCase();
  return !placeholderFragments.some((fragment) => normalized.includes(fragment));
}

export function getConfigStatus() {
  const aiProvider = (process.env.AI_PROVIDER || "mock").toLowerCase();
  const googleClientIdConfigured = isFilled(process.env.GOOGLE_CLIENT_ID, ["your-google-client-id"]);
  const googleClientSecretConfigured = isFilled(process.env.GOOGLE_CLIENT_SECRET, ["your-google-client-secret"]);
  const geminiConfigured = isFilled(process.env.GEMINI_API_KEY, ["your-gemini-api-key", "your_api_key"]);
  const openAIConfigured = isFilled(process.env.OPENAI_API_KEY, ["your-openai-api-key", "your_api_key"]);
  const databaseConfigured = isFilled(process.env.DATABASE_URL || process.env.POSTGRES_URL, ["your-postgres", "username:password"]);
  const tokenEncryptionConfigured = isFilled(process.env.TOKEN_ENCRYPTION_KEY || process.env.SESSION_SECRET, ["change-me"]);

  return {
    aiProvider,
    aiConfigured:
      aiProvider === "mock" ||
      (aiProvider === "gemini" && geminiConfigured) ||
      (aiProvider === "openai" && openAIConfigured),
    geminiConfigured,
    googleOAuthConfigured: googleClientIdConfigured && googleClientSecretConfigured,
    databaseConfigured,
    tokenEncryptionConfigured,
    storage: "postgresql",
    authMode: "bearer-session",
    frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
    backendUrl: process.env.BACKEND_URL || "http://localhost:5000",
    geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash"
  };
}

export function assertGoogleOAuthConfigured() {
  const status = getConfigStatus();
  if (!status.googleOAuthConfigured) {
    throw new Error(
      "Google OAuth is not configured. Run setup-windows.ps1 or add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to backend/.env."
    );
  }
}

export function assertAIConfigured() {
  const status = getConfigStatus();
  if (!status.aiConfigured) {
    if (status.aiProvider === "gemini") {
      throw new Error(
        "Gemini is selected but GEMINI_API_KEY is missing. Run setup-windows.ps1 or add the key to backend/.env."
      );
    }
    if (status.aiProvider === "openai") {
      throw new Error("OpenAI is selected but OPENAI_API_KEY is missing in backend/.env.");
    }
    throw new Error(`Unsupported AI_PROVIDER: ${status.aiProvider}`);
  }
}
