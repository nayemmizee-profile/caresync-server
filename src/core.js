import { MongoClient, ObjectId } from "mongodb";
import Stripe from "stripe";
import { auth } from "./auth.js";

/* ---------- database connection (MongoDB Atlas via MONGODB_URI) ---------- */
let client;
let db;
try {
  client = new MongoClient(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/CareSync", { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  db = client.db(process.env.MONGODB_DB || "CareSync");
  console.log(`Connected to MongoDB (${db.databaseName})`);
} catch (err) {
  console.error("FAILED to connect to MongoDB. Set MONGODB_URI (Atlas) in server/.env — details:", err.message);
  process.exit(1);
}

export const doctors = db.collection("doctors");
export const slots = db.collection("slots");
export const appointments = db.collection("appointments");
export const transactions = db.collection("transactions");
export const bookmarks = db.collection("bookmarks");
export const messages = db.collection("messages");
export const testimonials = db.collection("testimonials");
export const usersCol = db.collection("user");

await bookmarks.createIndex({ userId: 1, doctorId: 1 }, { unique: true }).catch(() => {});
await appointments.createIndex({ slotId: 1, queueNo: 1 }, { unique: true, partialFilterExpression: { queueNo: { $type: "number" } } }).catch(() => {});

/* ---------- helpers ---------- */
export const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const isOid = (s) => (typeof s === "string" && /^[0-9a-fA-F]{24}$/.test(s)) || s instanceof ObjectId;
export const oid = (s) => {
  if (s instanceof ObjectId) return s;
  return isOid(s) ? new ObjectId(s) : null;
};
export const slugify = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
export const todayStr = () => new Date().toISOString().slice(0, 10);
export const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const clientUrl = () => (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim();

export async function resolveDoctor(ref) {
  if (!ref) return null;
  if (isOid(ref)) {
    const byId = await doctors.findOne({ _id: new ObjectId(ref) });
    if (byId) return byId;
  }
  return doctors.findOne({ $or: [{ slug: ref }, { ownerId: ref }] });
}

/* ---------- JWT (Bearer tokens) + BetterAuth sessions in-process (Challenge 3) ---------- */
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET || "dev-only-jwt-secret-change-before-production";
if (!process.env.JWT_SECRET) console.warn("[warn] JWT_SECRET not set in server/.env — using insecure dev fallback. Set a random 32+ char secret.");
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "7d";

export function signToken(user) {
  return jwt.sign(
    { sub: user.id || user._id?.toString(), email: user.email, name: user.name, role: user.role || "patient" },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN },
  );
}

export function verifyToken(token) {
  const p = jwt.verify(token, JWT_SECRET);
  return { user: { id: p.sub, email: p.email, name: p.name, role: p.role || "patient" }, via: "jwt" };
}

export async function sessionFor(req) {
  // 1) JWT Bearer token (stateless) — tried first; invalid/expired falls through to cookie.
  const authHeader = req.headers.authorization || "";
  if (authHeader.startsWith("Bearer ")) {
    try {
      return verifyToken(authHeader.slice(7).trim());
    } catch { /* fall through to BetterAuth cookie */ }
  }
  // 2) BetterAuth session cookie — checked directly with Better Auth's own
  //    server API (same process; BetterAuth runs in this Express server).
  if (!req.headers.cookie) return null;
  try {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((item) => headers.append(k, item));
      else if (v !== undefined) headers.set(k, v);
    }
    const session = await auth.api.getSession({ headers });
    return session?.user ? session : null;
  } catch {
    return null;
  }
}

export function requireAuth(roles) {
  return async (req, res, next) => {
    try {
      const session = await sessionFor(req);
      if (!session?.user) return res.status(401).json({ error: "Authentication required. Please log in." });
      const role = session.user.role || "patient";
      if (roles && !roles.includes(role)) {
        return res.status(403).json({ error: `This action requires role: ${roles.join(" or ")}` });
      }
      req.session = session;
      req.user = session.user;
      req.user.role = role;
      next();
    } catch {
      res.status(401).json({ error: "Invalid or expired session" });
    }
  };
}

/* ---------- slot overlap (Challenge 2, part 1) ---------- */
export function overlaps(aStart, aEnd, bStart, bEnd) { return aStart < bEnd && bStart < aEnd; }

export async function slotClash(doctorProfileId, date, startTime, endTime, excludeId) {
  const daySlots = await slots.find({
    doctorId: doctorProfileId, date, active: { $ne: false },
    ...(excludeId ? { _id: { $ne: oid(excludeId) } } : {}),
  }).toArray();
  return daySlots.some((s) => overlaps(startTime, endTime, s.startTime, s.endTime));
}

/* ---------- slot capacity + queue numbers ---------- */
export const SLOT_BLOCKING_STATUSES = ["Pending", "AwaitingPayment", "Confirmed", "In-Progress"];
export const MAX_SLOT_CAPACITY = 50;
export const DEFAULT_SLOT_CAPACITY = 10;

export function slotCapacity(slot) {
  const n = Number(slot?.capacity ?? slot?.maxPatients ?? DEFAULT_SLOT_CAPACITY);
  return Number.isFinite(n) && n >= 1 ? Math.min(MAX_SLOT_CAPACITY, Math.floor(n)) : DEFAULT_SLOT_CAPACITY;
}
export function slotBookingOpen(slot) {
  return slot?.active !== false && slot?.bookingOpen !== false && slot?.bookingPaused !== true;
}
export async function countSlotBookings(slotId) {
  return appointments.countDocuments({ slotId: String(slotId), status: { $in: SLOT_BLOCKING_STATUSES } });
}
export async function enrichSlot(slot) {
  const capacity = slotCapacity(slot);
  const bookedCount = await countSlotBookings(slot._id.toString());
  return {
    ...slot,
    capacity,
    maxPatients: capacity,
    bookedCount,
    seatsLeft: Math.max(0, capacity - bookedCount),
    bookingOpen: slotBookingOpen(slot),
    fullyBooked: bookedCount >= capacity,
    isFull: bookedCount >= capacity,
  };
}
export async function enrichSlots(list) {
  return Promise.all((list || []).map(enrichSlot));
}

/* ---------- Stripe ---------- */
export function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

/** Booking payment window: unpaid Pending bookings expire after this many minutes. */
const parsedTtl = Number(process.env.BOOKING_TTL_MINUTES);
export const BOOKING_TTL_MINUTES = Number.isFinite(parsedTtl) && parsedTtl >= 0 ? parsedTtl : 10;

/**
 * Expire stale unpaid bookings so their slots become bookable again.
 * Runs on booking/payment/admin requests and on a 60s interval (see index.js).
 * Returns how many bookings expired.
 */
export async function expireStaleBookings() {
  const now = new Date();
  const cutoff = new Date(now.getTime() - BOOKING_TTL_MINUTES * 60000);
  const stale = await appointments.find({
    paymentStatus: "Unpaid",
    status: { $in: ["Pending", "AwaitingPayment"] },
  }, { projection: { status: 1, createdAt: 1, expiresAt: 1 } }).toArray();
  const ids = stale
    .filter((a) => {
      const expiry = a.expiresAt instanceof Date ? a.expiresAt : a.expiresAt ? new Date(a.expiresAt) : null;
      if (expiry && !Number.isNaN(expiry.getTime())) return expiry < now;
      return a.createdAt instanceof Date ? a.createdAt < cutoff : new Date(a.createdAt) < cutoff;
    })
    .map((a) => a._id);
  if (!ids.length) return 0;
  const r = await appointments.updateMany(
    { _id: { $in: ids } },
    { $set: { status: "Expired", expiredAt: new Date(), updatedAt: new Date() } },
  );
  return r.modifiedCount || 0;
}

export async function markSessionPaid(sessionId) {
  const tx = await transactions.findOne({ stripeSessionId: sessionId });
  if (!tx || tx.status === "Paid") return tx;
  await transactions.updateOne({ _id: tx._id }, { $set: { status: "Paid", paidAt: new Date() } });
  if (tx.appointmentId && oid(tx.appointmentId)) {
    await appointments.updateOne(
      { _id: oid(tx.appointmentId), status: "Pending" },
      { $set: { paymentStatus: "Paid", status: "Confirmed", transactionId: tx.transactionId, updatedAt: new Date() } },
    );
  }
  return tx;
}

/**
 * Confirm a paid booking after its Stripe Checkout session has been verified.
 * Returns:
 *  - { ok:true, granted:true }  newly confirmed
 *  - { ok:true, granted:false } already paid
 *  - { ok:false, code:"BOOKING_EXPIRED" } payment window closed; needs refund/rebook
 *  - { ok:false, code:"NOT_FOUND" } appointment missing
 */
export async function confirmPaidBooking(appointmentId, txId) {
  const id = oid(appointmentId);
  if (!id) return { ok: false, code: "NOT_FOUND", appointment: null };
  const appointment = await appointments.findOne({ _id: id });
  if (!appointment) return { ok: false, code: "NOT_FOUND", appointment: null };
  if (appointment.paymentStatus === "Paid") return { ok: true, granted: false, appointment };
  if (["Pending", "AwaitingPayment"].includes(appointment.status)) {
    const result = await appointments.updateOne(
      { _id: appointment._id, status: { $in: ["Pending", "AwaitingPayment"] }, paymentStatus: "Unpaid" },
      { $set: { paymentStatus: "Paid", status: "Confirmed", transactionId: txId, paidAt: new Date(), updatedAt: new Date() } },
    );
    if (result.modifiedCount === 1) {
      const updated = await appointments.findOne({ _id: appointment._id });
      return { ok: true, granted: true, appointment: updated };
    }
    const latest = await appointments.findOne({ _id: appointment._id });
    if (latest?.paymentStatus === "Paid") return { ok: true, granted: false, appointment: latest };
  }
  return { ok: false, code: "BOOKING_EXPIRED", appointment };
}

export async function markTransactionPaid(transactionId, appointmentId, patch = {}) {
  const filter = String(transactionId).startsWith("cs_live_")
    ? { transactionId }
    : { transactionId, status: { $in: ["Pending", "Unpaid"] } };
  const txDoc = await transactions.findOne(filter);
  if (!txDoc) return null;
  if (txDoc.status === "Paid") return txDoc;
  const set = { status: "Paid", paidAt: new Date(), ...patch };
  const updated = await transactions.findOneAndUpdate(
    { _id: txDoc._id },
    { $set: set },
    { returnDocument: "after" },
  );
  const confirm = await confirmPaidBooking(appointmentId || txDoc.appointmentId, txDoc.transactionId);
  return { ...updated, _confirm: confirm };
}
