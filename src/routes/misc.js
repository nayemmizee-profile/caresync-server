import { bookmarks, messages, resolveDoctor, requireAuth, asyncH } from "../core.js";

/** Saved specialists (wishlist) and contact/support tickets. */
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

  app.post("/api/contact", asyncH(async (req, res) => {
    const { name, email, subject, message } = req.body || {};
    if (!name || !email || !subject || !message) return res.status(400).json({ error: "Name, email, subject and message are required" });
    await messages.insertOne({ name, email, subject, message: String(message).slice(0, 3000), createdAt: new Date(), read: false });
    res.status(201).json({ ok: true, message: "Thank you — our support team will reply within one working day." });
  }));
}
