import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { MongoClient } from "mongodb";

/**
 * Better Auth — runs in THIS Express API server (mounted at /api/auth via
 * toNodeHandler in index.js). Authentication is checked here only:
 * the Next.js client is just an auth *client* talking to these endpoints,
 * and core.js validates sessions with auth.api.getSession() directly.
 * No auth code runs in Next.js anymore.
 */
const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/CareSync";
const client = new MongoClient(uri);
const db = client.db(process.env.MONGODB_DB || "CareSync");

// Per the official MongoDB adapter docs: pass `client` so transactions are
// enabled on replica sets / sharded clusters (MongoDB Atlas). A standalone
// local mongod does not support transactions, so omit it there.
const isReplicaSet =
  uri.startsWith("mongodb+srv://") ||
  uri.includes("replicaSet=") ||
  /^mongodb:\/\/[^/]*,[^/]*/.test(uri);

const baseURL = process.env.BETTER_AUTH_URL || "http://localhost:4000";
const isHttps = baseURL.startsWith("https://");

if (!process.env.BETTER_AUTH_SECRET) {
  console.warn("[warn] BETTER_AUTH_SECRET not set in server/.env — using insecure dev fallback. Set a random 32+ char secret (required in production).");
}

const trustedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",").map((s) => s.trim()).filter(Boolean);

// Vercel preview deployments get a fresh *.vercel.app hostname per deploy.
// Trust the whole vercel.app scope so preview links can sign in too
// (BetterAuth supports "*" subdomain wildcard origins).
if (trustedOrigins.some((o) => o.includes(".vercel.app"))) {
  trustedOrigins.push("https://*.vercel.app");
}

// Public-suffix-aware registrable domain (vercel.app / onrender.com are
// public suffixes — "caresync.vercel.app" itself IS the registrable domain,
// so a cookie Domain of "vercel.app" is rejected by browsers).
const PUBLIC_SUFFIXES = new Set([
  "vercel.app", "onrender.com", "railway.app", "fly.dev", "netlify.app",
  "pages.dev", "workers.dev", "herokuapp.com", "azurewebsites.net",
  "appspot.com", "glitch.me", "replit.dev", "deno.dev", "uk", "co.uk",
]);
function registrableHost(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    const parts = h.split(".");
    if (parts.length < 2) return h;
    const lastTwo = parts.slice(-2).join(".");
    if (PUBLIC_SUFFIXES.has(lastTwo)) return parts.slice(-3).join(".");
    return lastTwo;
  } catch { return null; }
}
function sharedCookieDomain() {
  const override = (process.env.AUTH_COOKIE_DOMAIN || "").trim().replace(/^\./, "");
  if (override) return override;
  const apiFull = (() => { try { return new URL(baseURL).hostname.toLowerCase(); } catch { return null; } })();
  if (!apiFull || apiFull === "localhost" || PUBLIC_SUFFIXES.has(apiFull)) return null;
  const apiHost = registrableHost(baseURL);
  const clientHosts = trustedOrigins.map(registrableHost).filter(Boolean);
  return clientHosts.includes(apiHost) ? apiHost : null;
}
const cookieDomain = sharedCookieDomain();

/**
 * Shared session-cookie scope (advanced.crossSubDomainCookies).
 *
 * Deployment shapes:
 *  - Same registrable domain (client app.example.com + api api.example.com):
 *    set the cookie on the parent domain (".example.com") so the browser
 *    sends it on EVERY request to both subdomains.
 *  - Different registrable domains (client *.vercel.app + api *.onrender.com):
 *    a shared Domain is impossible — cookies stay host-only on the API and
 *    the client must fetch sessions with credentials:"include" (it does,
 *    with SameSite=None; Secure below). Public suffixes (vercel.app etc.)
 *    are NEVER used as cookie domains — browsers reject them, which drops
 *    the session cookie entirely (the "session could not be loaded" loop).
 * AUTH_COOKIE_DOMAIN overrides the auto-detection when needed.
 */
if (isHttps && !process.env.BETTER_AUTH_URL) {
  console.warn("[warn] BETTER_AUTH_URL is not set — defaulting to http://localhost:4000. In production set it to this API's public origin.");
}
if (process.env.GOOGLE_CLIENT_ID && !process.env.GOOGLE_CLIENT_SECRET) {
  console.warn("[warn] GOOGLE_CLIENT_ID is set but GOOGLE_CLIENT_SECRET is missing — Google sign-in is disabled.");
}
if (!process.env.GOOGLE_CLIENT_ID && !process.env.GOOGLE_CLIENT_SECRET) {
  console.warn("[warn] Google sign-in is NOT configured (no GOOGLE_CLIENT_ID/SECRET in server/.env) — the Google button will fail. Set them in the API server's env (they used to live on the Next.js client; BetterAuth now runs here).");
}

export const auth = betterAuth({
  database: mongodbAdapter(db, isReplicaSet ? { client } : {}),
  secret: process.env.BETTER_AUTH_SECRET || "development-only-secret-change-before-production",
  baseURL,
  trustedOrigins,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    requireEmailVerification: false,
  },
  user: {
    additionalFields: {
      role: { type: "string", required: false, defaultValue: "patient", input: true },
      phone: { type: "string", required: false, input: true },
      bio: { type: "string", required: false, input: true },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          // Never let anyone self-register as admin — admins are promoted from MongoDB/the seed script.
          if (!user.role || user.role === "admin") user.role = "patient";
          if (!["patient", "operator"].includes(user.role)) user.role = "patient";
          return { data: user };
        },
      },
    },
  },
  // Google sign-in only when credentials are provided (server-side secrets).
  ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? {
        socialProviders: {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        },
      }
    : {}),
  advanced: {
    // Shared parent-domain cookie when client+API are subdomains of one
    // registrable domain — this is what stops the login redirect loop there.
    ...(cookieDomain ? { crossSubDomainCookies: { enabled: true, domain: cookieDomain } } : {}),
    defaultCookieAttributes: isHttps
      // Split-domain deploys (client on one registrable domain, API on
      // another): the browser only attaches the API's session cookie to
      // credentialed cross-site fetches, which requires SameSite=None; Secure.
      ? { sameSite: "none", secure: true }
      : { sameSite: "lax" },
  },
});
