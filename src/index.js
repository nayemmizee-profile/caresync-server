import "dotenv/config";
import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import Stripe from "stripe";

const app = express();
app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:3000", credentials: true }));
app.use(express.json());

let memoryServer;
let mongoUri = process.env.MONGODB_URI;
if (!mongoUri) {
  memoryServer = await MongoMemoryServer.create({ instance: { port: 27017, dbName: "caresync" } });
  mongoUri = memoryServer.getUri();
  console.log("No MONGODB_URI configured; using an ephemeral local MongoDB.");
}
const client = new MongoClient(mongoUri);
await client.connect();
const db = client.db();
const doctors = db.collection("doctors");
const slots = db.collection("slots");
const appointments = db.collection("appointments");
const transactions = db.collection("transactions");

async function sessionFor(req) {
  const cookie = req.headers.cookie;
  if (!cookie) return null;
  const response = await fetch(`${process.env.NEXT_AUTH_URL || "http://localhost:3000"}/api/auth/get-session`, {
    headers: { cookie }
  });
  if (!response.ok) return null;
  const data = await response.json();
  return data?.session ? data : null;
}

function requireAuth(roles) {
  return async (req, res, next) => {
    try {
      const session = await sessionFor(req);
      if (!session) return res.status(401).json({ error: "Authentication required" });
      const role = session.user?.role || "patient";
      if (roles && !roles.includes(role)) return res.status(403).json({ error: "Insufficient role" });
      req.session = session;
      next();
    } catch {
      res.status(401).json({ error: "Invalid session" });
    }
  };
}

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.get("/api/doctors", async (req, res) => {
  const { specialty, location, minFee, maxFee, page = 1, limit = 12, sort = "rating" } = req.query;
  const query = { verified: true };
  if (specialty) query.specialty = { $regex: specialty, $options: "i" };
  if (location) query.location = { $regex: location, $options: "i" };
  if (minFee || maxFee) query.fee = { ...(minFee ? { $gte: Number(minFee) } : {}), ...(maxFee ? { $lte: Number(maxFee) } : {}) };
  const pageNumber = Math.max(1, Number(page));
  const pageSize = Math.min(50, Math.max(1, Number(limit)));
  const sortValue = sort === "fee" ? { fee: 1 } : { rating: -1 };
  const [items, total] = await Promise.all([
    doctors.find(query).sort(sortValue).skip((pageNumber - 1) * pageSize).limit(pageSize).toArray(),
    doctors.countDocuments(query)
  ]);
  res.json({ items, total, page: pageNumber, pages: Math.ceil(total / pageSize) });
});

app.get("/api/doctors/:id", async (req, res) => {
  let doctor;
  try { doctor = await doctors.findOne({ _id: new ObjectId(req.params.id) }); }
  catch { doctor = await doctors.findOne({ slug: req.params.id }); }
  if (!doctor) return res.status(404).json({ error: "Doctor not found" });
  res.json(doctor);
});

app.get("/api/slots", async (req, res) => {
  const query = {};
  if (req.query.doctorId) query.doctorId = req.query.doctorId;
  res.json(await slots.find(query).sort({ date: 1, startTime: 1 }).toArray());
});

app.post("/api/slots", requireAuth(["operator", "admin"]), async (req, res) => {
  const { date, startTime, endTime, fee, mode } = req.body;
  if (!date || !startTime || !endTime || !fee || !mode) return res.status(400).json({ error: "All slot fields are required" });
  if (startTime >= endTime) return res.status(400).json({ error: "End time must be after start time" });
  const doctorId = req.session.user.id;
  const duplicate = await slots.findOne({ doctorId, date, startTime, endTime });
  if (duplicate) return res.status(409).json({ error: "This slot already exists" });
  const result = await slots.insertOne({ doctorId, doctorName: req.session.user.name, date, startTime, endTime, fee: Number(fee), mode, active: true });
  res.status(201).json({ _id: result.insertedId, doctorId, doctorName: req.session.user.name, date, startTime, endTime, fee: Number(fee), mode });
});

app.delete("/api/slots/:id", requireAuth(["operator", "admin"]), async (req, res) => {
  await slots.deleteOne({ _id: new ObjectId(req.params.id), doctorId: req.session.user.id });
  res.status(204).end();
});

app.post("/api/appointments", requireAuth(["patient", "operator", "admin"]), async (req, res) => {
  const { doctorId, slotId, date, startTime, endTime, mode } = req.body;
  const collision = await appointments.findOne({ doctorId, date, startTime, endTime, status: { $ne: "Cancelled" } });
  if (collision) return res.status(409).json({ error: "This slot has already been booked" });
  const appointment = {
    doctorId, slotId, date, startTime, endTime, mode,
    patientId: req.session.user.id,
    patientName: req.session.user.name,
    status: "Pending",
    paymentStatus: "Unpaid",
    createdAt: new Date()
  };
  const result = await appointments.insertOne(appointment);
  res.status(201).json({ _id: result.insertedId, ...appointment });
});

app.get("/api/appointments", requireAuth(["patient", "operator", "admin"]), async (req, res) => {
  const role = req.session.user.role || "patient";
  const filter = role === "admin" ? {} : role === "operator" ? { doctorId: req.session.user.id } : { patientId: req.session.user.id };
  res.json(await appointments.find(filter).sort({ createdAt: -1 }).toArray());
});

app.patch("/api/appointments/:id/cancel", requireAuth(["patient", "admin"]), async (req, res) => {
  const filter = { _id: new ObjectId(req.params.id) };
  if (req.session.user.role !== "admin") filter.patientId = req.session.user.id;
  const result = await appointments.updateOne(filter, { $set: { status: "Cancelled", updatedAt: new Date() } });
  if (!result.matchedCount) return res.status(404).json({ error: "Appointment not found" });
  res.json({ ok: true });
});

app.get("/api/analytics/operator", requireAuth(["operator", "admin"]), async (req, res) => {
  const doctorId = req.session.user.role === "admin" && req.query.doctorId ? req.query.doctorId : req.session.user.id;
  const [overview] = await appointments.aggregate([
    { $match: { doctorId } },
    { $group: { _id: null, totalAppointments: { $sum: 1 }, monthly: { $push: "$createdAt" }, averageRating: { $avg: "$rating" } } },
    { $project: { _id: 0, totalAppointments: 1, averageRating: { $ifNull: ["$averageRating", 0] }, monthlyAppointments: { $size: "$monthly" } } }
  ]).toArray();
  const paid = await transactions.aggregate([
    { $match: { doctorId, status: "Paid" } },
    { $group: { _id: null, revenue: { $sum: "$amount" } } }
  ]).toArray();
  res.json({ ...(overview || { totalAppointments: 0, averageRating: 0, monthlyAppointments: 0 }), revenue: paid[0]?.revenue || 0 });
});

app.post("/api/payments/mock", requireAuth(["patient"]), async (req, res) => {
  const { appointmentId, amount, doctorId } = req.body;
  const transactionId = `CS-${Date.now()}`;
  await transactions.insertOne({ transactionId, appointmentId, doctorId, amount: Number(amount), status: "Paid", createdAt: new Date() });
  await appointments.updateOne({ _id: new ObjectId(appointmentId) }, { $set: { paymentStatus: "Paid", status: "Confirmed" } });
  res.json({ status: "Paid", transactionId });
});

app.post("/api/payments/checkout", requireAuth(["patient"]), async (req, res) => {
  if (!process.env.STRIPE_SECRET_KEY) {
    return res.status(503).json({ error: "Stripe is not configured", code: "STRIPE_NOT_CONFIGURED" });
  }
  const { appointmentId, amount, doctorId } = req.body;
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      success_url: `${process.env.CLIENT_URL || "http://localhost:3000"}/dashboard/patient?payment=success`,
      cancel_url: `${process.env.CLIENT_URL || "http://localhost:3000"}/dashboard/patient?payment=cancel`,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "bdt",
          unit_amount: Math.round(Number(amount) * 100),
          product_data: { name: "CareSync specialist consultation" }
        }
      }],
      metadata: { appointmentId: String(appointmentId), doctorId: String(doctorId) }
    });
    res.json({ url: session.url, sessionId: session.id });
  } catch (error) {
    res.status(502).json({ error: "Stripe checkout could not be created", detail: error.message });
  }
});

app.get("/api/payments/callback/:status", (req, res) => res.redirect(`${process.env.CLIENT_URL || "http://localhost:3000"}/dashboard/patient?payment=${req.params.status}`));

app.post("/api/ai/chat", async (req, res) => {
  const message = String(req.body.message || "").slice(0, 1000);
  if (!message) return res.status(400).json({ error: "Message is required" });
  let reply;
  if (process.env.GEMINI_API_KEY) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: `Medical triage assistant. Give cautious guidance and recommend a specialty. Add emergency advice. User: ${message}` }] }] })
    });
    const data = await response.json();
    reply = data.candidates?.[0]?.content?.parts?.[0]?.text;
  }
  reply ||= "Based on your description, I recommend discussing this with a General Medicine specialist. If symptoms are severe or sudden, seek urgent medical care. This guidance is not a diagnosis or substitute for professional advice.";
  res.json({ reply });
});

app.post("/api/admin/seed", async (_req, res) => {
  const count = await doctors.countDocuments();
  if (count) return res.json({ seeded: false });
  await doctors.insertMany([
    { name: "Dr. Maya Rahman", specialty: "Cardiology", location: "Dhaka", fee: 1200, rating: 4.9, verified: true, image: "", experience: "12 years", slug: "maya-rahman" },
    { name: "Dr. Arif Hasan", specialty: "Neurology", location: "Chattogram", fee: 1500, rating: 4.8, verified: true, image: "", experience: "15 years", slug: "arif-hasan" },
    { name: "Dr. Nabila Karim", specialty: "Pediatrics", location: "Dhaka", fee: 900, rating: 4.9, verified: true, image: "", experience: "10 years", slug: "nabila-karim" },
    { name: "Dr. Imran Chowdhury", specialty: "Orthopedics", location: "Sylhet", fee: 1100, rating: 4.7, verified: true, image: "", experience: "11 years", slug: "imran-chowdhury" }
  ]);
  res.json({ seeded: true });
});

const port = process.env.PORT || 4000;
app.listen(port, () => console.log(`CareSync API running on ${port}`));
