import { slots, doctors, oid, todayStr, resolveDoctor, slotClash, requireAuth, asyncH, enrichSlot, enrichSlots, slotCapacity, MAX_SLOT_CAPACITY, DEFAULT_SLOT_CAPACITY } from "../core.js";

/** Consultation slots with true time-overlap prevention (Challenge 2, part 1) + patient capacity. */
export function slotRoutes(app) {
  function parseCapacity(v, fallback = 1) {
    if (v === undefined || v === null || v === "") return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 1) return null;
    return Math.min(MAX_SLOT_CAPACITY, Math.floor(n));
  }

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
    const list = await slots.find({ doctorId }).sort({ date: 1, startTime: 1 }).toArray();
    res.json(await enrichSlots(list));
  }));

  app.get("/api/slots", asyncH(async (req, res) => {
    const query = { active: { $ne: false } };
    if (req.query.doctorId) {
      const d = await resolveDoctor(req.query.doctorId);
      query.doctorId = d ? d._id.toString() : req.query.doctorId;
    }
    if (req.query.from || !req.query.all) query.date = { $gte: req.query.from || todayStr() };
    const list = await slots.find(query).sort({ date: 1, startTime: 1 }).limit(200).toArray();
    res.json(await enrichSlots(list));
  }));

  app.post("/api/slots", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const { date, startTime, endTime, mode } = req.body || {};
    let fee = Number(req.body?.fee);
    const capacity = parseCapacity(req.body?.capacity ?? req.body?.maxPatients, DEFAULT_SLOT_CAPACITY);
    if (capacity === null) return res.status(400).json({ error: `Patient limit must be between 1 and ${MAX_SLOT_CAPACITY}` });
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
      date, startTime, endTime, fee: Number(fee), mode,
      capacity, maxPatients: capacity,
      active: true, bookingOpen: req.body.bookingOpen !== false,
      bookedCount: 0, queueCounter: 0,
      createdAt: new Date(),
    };
    const result = await slots.insertOne(slot);
    res.status(201).json(await enrichSlot({ _id: result.insertedId, ...slot }));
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

    let capacity = slotCapacity(slot);
    if (req.body.capacity !== undefined || req.body.maxPatients !== undefined) {
      const parsed = parseCapacity(req.body.capacity ?? req.body.maxPatients, capacity);
      if (parsed === null) return res.status(400).json({ error: `Patient limit must be between 1 and ${MAX_SLOT_CAPACITY}` });
      capacity = parsed;
      set.capacity = capacity;
      set.maxPatients = capacity;
    }

    if (req.body.bookingOpen !== undefined) set.bookingOpen = Boolean(req.body.bookingOpen);
    if (req.body.bookingPaused !== undefined) set.bookingOpen = !Boolean(req.body.bookingPaused);
    if (req.body.active !== undefined) {
      set.active = Boolean(req.body.active);
      if (!set.active) set.bookingOpen = false;
    }
    if (set.bookingOpen === true) set.active = true;

    await slots.updateOne({ _id: slot._id }, { $set: set });
    res.json({ ok: true, slot: await enrichSlot(await slots.findOne({ _id: slot._id })) });
  }));

  app.delete("/api/slots/:id", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const slot = oid(req.params.id) ? await slots.findOne({ _id: oid(req.params.id) }) : null;
    if (!slot) return res.status(404).json({ error: "Slot not found" });
    if (req.user.role !== "admin" && slot.ownerId !== req.user.id) return res.status(403).json({ error: "Not your slot" });
    await slots.deleteOne({ _id: slot._id });
    res.status(204).end();
  }));
}
