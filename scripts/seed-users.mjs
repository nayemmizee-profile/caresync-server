/**
 * Creates the three demo accounts required by the assignment brief and seeds
 * demo specialists/slots. BetterAuth runs in the API server, so only the
 * API needs to be running (the Next.js client is not involved in seeding):
 *
 *   npm run dev            (in repo root, or start the API on its own)
 *   npm run seed:users     (in repo root)
 *
 * Accounts:
 *   admin@caresync.com   / Admin@1234    (role promoted to admin in MongoDB)
 *   doctor@caresync.com  / Doctor@123    (operator + approved specialist profile)
 *   patient@caresync.com / Patient@123   (patient)
 *
 * Env overrides: API_URL, AUTH_URL (defaults to API_URL), MONGODB_URI, MONGODB_DB
 */
import "dotenv/config";
import { MongoClient } from "mongodb";

const API_URL = (process.env.API_URL || "http://localhost:4000").replace(/\/$/, "");
const AUTH_URL = (process.env.AUTH_URL || API_URL).replace(/\/$/, "");
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/CareSync";
const DB_NAME = process.env.MONGODB_DB || "CareSync";

const ACCOUNTS = [
  { name: "CareSync Admin", email: "admin@caresync.com", password: "Admin@1234", role: "patient" },
  { name: "Dr. med. David Berger", email: "doctor@caresync.com", password: "Doctor@123", role: "operator" },
  { name: "Demo Patient", email: "patient@caresync.com", password: "Patient@123", role: "patient" },
];

function cookiesFrom(res) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return raw.map((c) => c.split(";")[0]).join("; ");
}

async function signUpOrIn(account) {
  const up = await fetch(`${AUTH_URL}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: NEXT_URL },
    body: JSON.stringify(account),
    redirect: "manual",
  });
  if (up.ok) return { cookie: cookiesFrom(up), created: true };
  const text = await up.text();
  console.log(`  sign-up for ${account.email} not ok (${up.status}) ${text.slice(0, 120)} — trying sign-in…`);
  const inn = await fetch(`${AUTH_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: NEXT_URL },
    body: JSON.stringify({ email: account.email, password: account.password }),
    redirect: "manual",
  });
  if (!inn.ok) throw new Error(`Could not create/sign-in ${account.email}: ${await inn.text()}`);
  return { cookie: cookiesFrom(inn), created: false };
}

async function api(path, { method = "GET", cookie = "", body } = {}) {
  const r = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

async function main() {
  console.log(`Seeding demo data → Auth ${AUTH_URL} · API ${API_URL}`);

  // 1) public specialist catalogue + slots (idempotent)
  const seed = await api("/api/admin/seed", { method: "POST" });
  console.log("  catalogue seed:", JSON.stringify(seed.data));

  // 2) accounts
  const sessions = {};
  for (const account of ACCOUNTS) {
    const s = await signUpOrIn(account);
    sessions[account.email] = s.cookie;
    console.log(`  ${account.email}: ${s.created ? "created" : "already existed"}`);
  }

  // 3) promote admin in the shared MongoDB (same DB BetterAuth uses)
  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  const db = client.db(DB_NAME);
  const promoted = await db.collection("user").updateOne(
    { email: "admin@caresync.com" },
    { $set: { role: "admin", updatedAt: new Date() } },
  );
  console.log(`  admin promotion matched=${promoted.matchedCount}`);
  await client.close();
  if (!promoted.matchedCount) {
    throw new Error("Admin user not found in MongoDB. Is the client MONGODB_URI the same database as this script? Set MONGODB_URI/MONGODB_DB accordingly.");
  }

  // 4) doctor profile + admin approval
  const doctorCookie = sessions["doctor@caresync.com"];
  const adminCookie = sessions["admin@caresync.com"];
  const mine = await api("/api/doctors/mine", { cookie: doctorCookie });
  let doctor = mine.data;
  if (!doctor?._id) {
    const created = await api("/api/doctors", {
      method: "POST",
      cookie: doctorCookie,
      body: {
        name: "Dr. med. David Berger", specialty: "Kardiologie", location: "Berlin",
        fee: 150, clinic: "Vivantes Klinikum Berlin", license: "Approbation · Ärztekammer Berlin, Nr. 90001",
        experience: "10 years", bio: "Demo operator account created by the seed script. Kardiologie consultations in-person and online.",
        image: "", languages: ["Deutsch", "English"],
      },
    });
    doctor = created.data;
    console.log("  doctor profile:", created.status, doctor?.name || doctor?.error || "");
  } else {
    console.log("  doctor profile already exists:", doctor.name);
  }
  if (doctor?._id) {
    const approve = await api(`/api/admin/doctors/${doctor._id}`, {
      method: "PATCH", cookie: adminCookie, body: { verified: true, status: "approved" },
    });
    console.log("  doctor approved:", approve.status === 200 ? "yes" : JSON.stringify(approve.data));
  }

  console.log("\nDone. Demo credentials:");
  for (const a of ACCOUNTS) console.log(`  ${a.email} / ${a.password}`);
}

main().catch((err) => {
  console.error("\nSeed failed:", err.message);
  console.error("Make sure both apps are running (npm run dev at repo root) and .env Mongo URIs match.");
  process.exit(1);
});
