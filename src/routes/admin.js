import { doctors, transactions, messages, usersCol, oid, resolveDoctor, requireAuth, asyncH } from "../core.js";
import { seedIfEmpty } from "../seedData.js";

/** Admin: verification queue, user roles, transaction audit, support inbox, catalogue seed. */
export function adminRoutes(app) {
  app.get("/api/admin/doctors", requireAuth(["admin"]), asyncH(async (_req, res) => {
    res.json(await doctors.find({}).sort({ createdAt: -1 }).toArray());
  }));

  app.patch("/api/admin/doctors/:id", requireAuth(["admin"]), asyncH(async (req, res) => {
    const doctor = await resolveDoctor(req.params.id);
    if (!doctor) return res.status(404).json({ error: "Doctor not found" });
    const set = { updatedAt: new Date() };
    if (req.body.verified !== undefined) {
      set.verified = Boolean(req.body.verified);
      if (set.verified && doctor.status === "pending") set.status = "approved";
    }
    if (req.body.status && ["pending", "approved", "rejected", "suspended"].includes(req.body.status)) {
      set.status = req.body.status;
      if (req.body.status === "suspended" || req.body.status === "rejected") set.verified = false;
    }
    await doctors.updateOne({ _id: doctor._id }, { $set: set });
    res.json({ ok: true, doctor: await doctors.findOne({ _id: doctor._id }) });
  }));

  app.get("/api/admin/users", requireAuth(["admin"]), asyncH(async (_req, res) => {
    const list = await usersCol.find({}, { projection: { hashedPassword: 0 } }).sort({ createdAt: -1 }).limit(300).toArray().catch(() => []);
    res.json(list);
  }));

  app.patch("/api/admin/users/:id", requireAuth(["admin"]), asyncH(async (req, res) => {
    if (!oid(req.params.id) || !["patient", "operator", "admin"].includes(req.body.role)) {
      return res.status(400).json({ error: "Invalid id or role" });
    }
    const r = await usersCol.updateOne({ _id: oid(req.params.id) }, { $set: { role: req.body.role, updatedAt: new Date() } });
    if (!r.matchedCount) return res.status(404).json({ error: "User not found in the shared database. Make sure client and server use the same MongoDB (Atlas) database." });
    res.json({ ok: true });
  }));

  app.get("/api/admin/transactions", requireAuth(["admin"]), asyncH(async (_req, res) => {
    res.json(await transactions.find({}).sort({ createdAt: -1 }).limit(200).toArray());
  }));

  app.get("/api/admin/messages", requireAuth(["admin"]), asyncH(async (_req, res) => {
    res.json(await messages.find({}).sort({ createdAt: -1 }).limit(200).toArray());
  }));

  app.post("/api/admin/seed", asyncH(async (_req, res) => {
    res.json(await seedIfEmpty());
  }));
}
