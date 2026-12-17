import { slots, doctors, oid, todayStr, resolveDoctor, slotClash, requireAuth, asyncH } from "../core.js";

/** Consultation slots with true time-overlap prevention (Challenge 2, part 1). */
export function slotRoutes(app) {
  app.get("/api/slots/mine", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    let doctorId = null;
    if (req.user.role === "admin" && req.query.doctorId) {
      const d = await resolveDoctor(req.query.doctorId);
      doctorId = d?._id.toString();
    } else {
      const d = await doctors.findOne({ ownerId: req.user.id });
      doctorId = d?._id.toString();
    }
    if (!doctorId) return res.json([]);
    res.json(await slots.find({ doctorId }).sort({ date: 1, startTime: 1 }).toArray());
  }));

  app.get("/api/slots", asyncH(async (req, res) => {
    const query = { active: { $ne: false } };
    if (req.query.doctorId) {
      const d = await resolveDoctor(req.query.doctorId);
      query.doctorId = d ? d._id.toString() : req.query.doctorId;
    }
    if (req.query.from || !req.query.all) query.date = { $gte: req.query.from || todayStr() };
    res.json(await slots.find(query).sort({ date: 1, startTime: 1 }).limit(200).toArray());
  }));

  app.post("/api/slots", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const { date, startTime, endTime, mode } = req.body || {};
    let fee = Number(req.body?.fee);
    if (!date || !startTime || !endTime || !mode) return res.status(400).json({ error: "Date, start time, end time and mode are required" });
    if (startTime >= endTime) return res.status(400).json({ error: "End time must be after start time" });
    if (date < todayStr()) return res.status(400).json({ error: "Cannot create a slot in the past" });

    let doctor = req.body.doctorId ? await resolveDoctor(req.body.doctorId) : null;
    if (!doctor) doctor = await doctors.findOne({ ownerId: req.user.id });
    if (!doctor) return res.status(400).json({ error: "Create your specialist profile first, then add slots." });
    if (req.user.role !== "admin" && doctor.ownerId !== req.user.id) {
      return res.status(403).json({ error: "You can only create slots for your own profile" });
    }
    if (!fee) fee = doctor.fee;
    const doctorProfileId = doctor._id.toString();
    if (await slotClash(doctorProfileId, date, startTime, endTime)) {
      return res.status(409).json({ error: "This time overlaps an existing slot. Pick a different time." });
    }
    const slot = {
      doctorId: doctorProfileId, ownerId: doctor.ownerId || req.user.id,
      doctorName: doctor.name, specialty: doctor.specialty,
      date, startTime, endTime, fee: Number(fee), mode, active: true, createdAt: new Date(),
    };
    const result = await slots.insertOne(slot);
    res.status(201).json({ _id: result.insertedId, ...slot });
  }));

  app.patch("/api/slots/:id", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const slot = oid(req.params.id) ? await slots.findOne({ _id: oid(req.params.id) }) : null;
    if (!slot) return res.status(404).json({ error: "Slot not found" });
    if (req.user.role !== "admin" && slot.ownerId !== req.user.id) return res.status(403).json({ error: "Not your slot" });
    const { date, startTime, endTime, fee, mode } = req.body || {};
    const nd = date || slot.date, ns = startTime || slot.startTime, ne = endTime || slot.endTime;
    if (ns >= ne) return res.status(400).json({ error: "End time must be after start time" });
    if (await slotClash(slot.doctorId, nd, ns, ne, slot._id.toString())) {
      return res.status(409).json({ error: "This time overlaps an existing slot" });
    }
    const set = { date: nd, startTime: ns, endTime: ne, updatedAt: new Date() };
    if (fee !== undefined) set.fee = Number(fee);
    if (mode) set.mode = mode;
    if (req.body.active !== undefined) set.active = Boolean(req.body.active);
    await slots.updateOne({ _id: slot._id }, { $set: set });
    res.json({ ok: true, slot: await slots.findOne({ _id: slot._id }) });
  }));

  app.delete("/api/slots/:id", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const slot = oid(req.params.id) ? await slots.findOne({ _id: oid(req.params.id) }) : null;
    if (!slot) return res.status(404).json({ error: "Slot not found" });
    if (req.user.role !== "admin" && slot.ownerId !== req.user.id) return res.status(403).json({ error: "Not your slot" });
    await slots.deleteOne({ _id: slot._id });
    res.status(204).end();
  }));
}
