import { bookmarks, messages, testimonials, doctors, resolveDoctor, requireAuth, asyncH } from "../core.js";

/** Saved specialists (wishlist), contact/support tickets, and dynamic testimonials. */

const SEED_TESTIMONIALS = [
  { text: "Booked a cardiologist in Berlin at 9pm, paid online, and saw the doctor on video the next morning. The report summary arrived in my dashboard right after.", name: "Hannah Schneider", role: "Patient · Berlin", initials: "HS", rating: 5 },
  { text: "As a new shopkeeper in Hamburg, clinic queues cost me a full day's income. With Live Doctor I pick a slot during lunch and reach exactly on time.", name: "Lukas Weber", role: "Patient · Hamburg", initials: "LW", rating: 5 },
  { text: "The AI assistant pointed me to the right department when my daughter had a recurring rash. Two weeks of guessing ended in one evening.", name: "Familie Yılmaz", role: "Patient · Köln", initials: "FY", rating: 5 },
  { text: "Our practice schedules used to be a paper register. Now patients book ahead, I see their notes before the visit, and payments settle automatically.", name: "Dr. med. Thomas Richter", role: "Allgemeinmedizin · München", initials: "TR", rating: 5 },
];

function initialsOf(name) {
  return String(name || "U").trim().split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "U";
}

async function seedTestimonialsIfEmpty() {
  const count = await testimonials.countDocuments();
  if (count) return;
  await testimonials.insertMany(SEED_TESTIMONIALS.map((t, i) => ({
    ...t, source: "seed", approved: true, createdAt: new Date(Date.now() - (SEED_TESTIMONIALS.length - i) * 86400000),
  })));
}
export function miscRoutes(app) {
  app.get("/api/bookmarks", requireAuth(["patient"]), asyncH(async (req, res) => {
    const mine = await bookmarks.find({ userId: req.user.id }).toArray();
    const docs = await Promise.all(mine.map((b) => resolveDoctor(b.doctorId)));
    res.json(docs.filter(Boolean));
  }));

  app.post("/api/bookmarks", requireAuth(["patient"]), asyncH(async (req, res) => {
    const doctor = await resolveDoctor(req.body?.doctorId);
    if (!doctor) return res.status(404).json({ error: "Doctor not found" });
    await bookmarks.updateOne(
      { userId: req.user.id, doctorId: doctor._id.toString() },
      { $setOnInsert: { userId: req.user.id, doctorId: doctor._id.toString(), createdAt: new Date() } },
      { upsert: true },
    );
    res.status(201).json({ ok: true });
  }));

  app.delete("/api/bookmarks/:doctorId", requireAuth(["patient"]), asyncH(async (req, res) => {
    const doctor = await resolveDoctor(req.params.doctorId);
    const id = doctor ? doctor._id.toString() : req.params.doctorId;
    await bookmarks.deleteOne({ userId: req.user.id, doctorId: id });
    res.status(204).end();
  }));

  app.get("/api/bookmarks/check/:doctorId", requireAuth(["patient"]), asyncH(async (req, res) => {
    const doctor = await resolveDoctor(req.params.doctorId);
    if (!doctor) return res.json({ saved: false });
    const found = await bookmarks.findOne({ userId: req.user.id, doctorId: doctor._id.toString() });
    res.json({ saved: Boolean(found) });
  }));

  // ── Dynamic testimonials ──
  app.get("/api/testimonials", asyncH(async (_req, res) => {
    await seedTestimonialsIfEmpty();
    const items = await testimonials.find({ approved: true }).sort({ createdAt: -1 }).limit(24).toArray();
    res.json({ items, total: items.length });
  }));

  app.post("/api/testimonials", requireAuth(), asyncH(async (req, res) => {
    const rating = Number(req.body?.rating);
    const text = String(req.body?.text || req.body?.comment || "").trim().slice(0, 1000);
    if (!rating || rating < 1 || rating > 5) return res.status(400).json({ error: "Please choose a star rating (1–5)." });
    if (text.length < 3) return res.status(400).json({ error: "Please write a short comment about your experience." });
    const role = req.user.role || "patient";
    let roleLabel = role === "operator" ? "Doctor / Operator" : role === "admin" ? "Admin" : "Patient";
    if (role === "operator") {
      const mine = await doctors.findOne({ ownerId: req.user.id }).catch(() => null);
      if (mine) roleLabel = `${mine.specialty || "Doctor"} · ${mine.location || ""}`.replace(/ · $/, "");
    }
    const doc = {
      text,
      rating,
      name: String(req.user.name || "Live Doctor user").slice(0, 80),
      role: roleLabel,
      initials: initialsOf(req.user.name),
      userId: req.user.id,
      userRole: role,
      approved: true,
      source: "user",
      createdAt: new Date(),
    };
    const result = await testimonials.insertOne(doc);
    res.status(201).json({ _id: result.insertedId, ...doc });
  }));

  app.post("/api/contact", asyncH(async (req, res) => {
    const { name, email, subject, message } = req.body || {};
    if (!name || !email || !subject || !message) return res.status(400).json({ error: "Name, email, subject and message are required" });
    await messages.insertOne({ name, email, subject, message: String(message).slice(0, 3000), createdAt: new Date(), read: false });
    res.status(201).json({ ok: true, message: "Thank you — our support team will reply within one working day." });
  }));
}
