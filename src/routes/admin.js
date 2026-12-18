import { doctors, slots, appointments, transactions, messages, usersCol, oid, todayStr, resolveDoctor, requireAuth, asyncH, expireStaleBookings } from "../core.js";
import { seedIfEmpty } from "../seedData.js";

/** Admin: verification queue, live status, slot bookings, payment audit, users, support inbox, catalogue seed. */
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
    if (req.body.live !== undefined) {
      set.live = Boolean(req.body.live);
      set.liveSince = set.live ? new Date() : null;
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

  // Enriched audit: which patient paid which doctor for which slot.
  app.get("/api/admin/transactions", requireAuth(["admin"]), asyncH(async (_req, res) => {
    const txs = await transactions.find({}).sort({ createdAt: -1 }).limit(200).toArray();
    const enriched = await Promise.all(txs.map(async (tx) => {
      const appt = tx.appointmentId && oid(tx.appointmentId)
        ? await appointments.findOne(
            { _id: oid(tx.appointmentId) },
            { projection: { patientName: 1, doctorName: 1, specialty: 1, date: 1, startTime: 1, endTime: 1, mode: 1, fee: 1, status: 1, paymentStatus: 1 } },
          )
        : null;
      let doctorName = appt?.doctorName || null;
      let specialty = appt?.specialty || null;
      if ((!doctorName || !specialty) && tx.doctorId && oid(tx.doctorId)) {
        const d = await doctors.findOne({ _id: oid(tx.doctorId) }, { projection: { name: 1, specialty: 1 } });
        doctorName = doctorName || d?.name || null;
        specialty = specialty || d?.specialty || null;
      }
      return { ...tx, appointment: appt, doctorName, specialty };
    }));
    res.json(enriched);
  }));

  // Per-doctor slot occupancy for the next N days: booked (with patient) vs free.
  app.get("/api/admin/slots-overview", requireAuth(["admin"]), asyncH(async (req, res) => {
    await expireStaleBookings();
    const days = Math.min(60, Math.max(1, Number(req.query.days) || 14));
    const from = todayStr();
    const to = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const [docList, slotList, appts] = await Promise.all([
      doctors.find({}).sort({ live: -1, name: 1 }).toArray(),
      slots.find({ date: { $gte: from, $lte: to }, active: { $ne: false } }).sort({ date: 1, startTime: 1 }).toArray(),
      appointments.find({
        date: { $gte: from, $lte: to },
        status: { $in: ["Pending", "AwaitingPayment", "Confirmed", "In-Progress", "Completed"] },
      }).toArray(),
    ]);
    const apptBySlot = new Map(appts.map((a) => [a.slotId, a]));
    const byDoctor = new Map();
    for (const s of slotList) {
      const a = apptBySlot.get(s._id.toString());
      const entry = {
        _id: s._id, date: s.date, startTime: s.startTime, endTime: s.endTime, mode: s.mode, fee: s.fee,
        booked: Boolean(a),
        patientName: a?.patientName || null,
        appointmentStatus: a?.status || null,
        paymentStatus: a?.paymentStatus || null,
        appointmentId: a?._id?.toString() || null,
      };
      if (!byDoctor.has(s.doctorId)) byDoctor.set(s.doctorId, []);
      byDoctor.get(s.doctorId).push(entry);
    }
    res.json(docList.map((d) => {
      const list = byDoctor.get(d._id.toString()) || [];
      return {
        doctor: {
          _id: d._id, name: d.name, specialty: d.specialty, location: d.location,
          live: Boolean(d.live), liveSince: d.liveSince || null,
          verified: d.verified, status: d.status,
        },
        slots: list,
        bookedCount: list.filter((s) => s.booked).length,
        freeCount: list.filter((s) => !s.booked).length,
      };
    }));
  }));

  app.get("/api/admin/messages", requireAuth(["admin"]), asyncH(async (_req, res) => {
    res.json(await messages.find({}).sort({ createdAt: -1 }).limit(200).toArray());
  }));

  app.post("/api/admin/seed", asyncH(async (_req, res) => {
    res.json(await seedIfEmpty());
  }));
}
