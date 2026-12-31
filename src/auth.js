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

/**
 * Shared session-cookie scope (advanced.crossSubDomainCookies).
 *
 * Deployment shapes:
 *  - Same registrable domain (client app.example.com + api api.example.com):
 *    set the cookie on the parent domain (".example.com") so the browser
 *    sends it on EVERY request to both subdomains. Without it the cookie is
 *    host-only on the API domain, useSession() never sees it from the
 *    client origin, and AuthGuard loops /login ↔ dashboard forever.
 *  - Different registrable domains (client *.vercel.app + api *.onrender.com):
 *    a shared Domain is impossible — cookies stay host-only on the API and
 *    the client must fetch sessions with credentials:"include" (it does).
 *    SameSite=None; Secure (below) is what makes those cross-site calls work.
 * AUTH_COOKIE_DOMAIN overrides the auto-detection when needed.
 */
function registrableHost(url) {
  try {
    const h = new URL(url).hostname;
    const parts = h.split(".");
    // Heuristic: last two labels = registrable domain (foo.co.uk style
    // domains need AUTH_COOKIE_DOMAIN — documented in README).
    return parts.length >= 2 ? parts.slice(-2).join(".") : h;
  } catch { return null; }
}
function sharedCookieDomain() {
  const override = (process.env.AUTH_COOKIE_DOMAIN || "").trim().replace(/^\./, "");
  if (override) return override;
  const apiHost = registrableHost(baseURL);
  const clientHosts = trustedOrigins.map(registrableHost).filter(Boolean);
  if (!apiHost || apiHost === "localhost") return null;
  return clientHosts.includes(apiHost) ? apiHost : null;
}
const cookieDomain = sharedCookieDomain();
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
