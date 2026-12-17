import { doctors, esc, slugify, resolveDoctor, requireAuth, asyncH } from "../core.js";

const DOCTOR_FIELDS = ["name", "specialty", "location", "fee", "bio", "clinic", "license", "experience", "image", "languages"];

/** Doctor catalogue: compound search + pagination (Challenge 4), profiles, verification-aware reads. */
export function doctorRoutes(app) {
  app.get("/api/doctors/mine", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const mine = req.user.role === "admin" && req.query.doctorId
      ? await resolveDoctor(req.query.doctorId)
      : await doctors.findOne({ ownerId: req.user.id });
    res.json(mine || null);
  }));

  app.get("/api/doctors", asyncH(async (req, res) => {
    const q = req.query;
    const query = { verified: true, status: { $ne: "suspended" } };
    if (q.live === "true" || q.live === "1") query.live = true;
    const specialty = q.specialty || q.department;
    if (specialty) query.specialty = { $regex: esc(specialty), $options: "i" };
    if (q.location || q.city) query.location = { $regex: esc(q.location || q.city), $options: "i" };
    if (q.search || q.q) {
      const re = { $regex: esc(q.search || q.q), $options: "i" };
      query.$or = [{ name: re }, { specialty: re }, { location: re }, { clinic: re }];
    }
    if (q.minFee || q.maxFee) {
      query.fee = {};
      if (q.minFee) query.fee.$gte = Number(q.minFee);
      if (q.maxFee) query.fee.$lte = Number(q.maxFee);
    }
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(q.limit) || 12));
    const sorts = {
      rating: { rating: -1, reviews: -1 },
      "fee-asc": { fee: 1 },
      "fee-desc": { fee: -1 },
      fee: { fee: 1 },
      experience: { experienceYears: -1 },
      newest: { createdAt: -1 },
    };
    const sort = sorts[q.sort] || sorts.rating;
    const [items, total] = await Promise.all([
      doctors.find(query).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
      doctors.countDocuments(query),
    ]);
    res.json({ items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
  }));

  app.get("/api/doctors/:id", asyncH(async (req, res) => {
    const doctor = await resolveDoctor(req.params.id);
    if (!doctor) return res.status(404).json({ error: "Doctor not found" });
    res.json(doctor);
  }));

  app.post("/api/doctors", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const b = req.body || {};
    if (!b.name || !b.specialty || !b.location || !b.fee) {
      return res.status(400).json({ error: "Name, specialty, location and consultation fee are required" });
    }
    const existing = await doctors.findOne({ ownerId: req.user.id });
    if (existing) return res.status(409).json({ error: "You already have a specialist profile. Edit it instead.", doctor: existing });
    const doc = {
      ownerId: req.user.id,
      name: b.name, slug: slugify(b.name) + "-" + String(Date.now()).slice(-4),
      specialty: b.specialty, location: b.location,
      fee: Number(b.fee),
      rating: 0, reviews: 0,
      verified: req.user.role === "admin",
      status: req.user.role === "admin" ? "approved" : "pending",
      experience: b.experience || "", experienceYears: Number(b.experienceYears) || 0,
      bio: b.bio || "", clinic: b.clinic || "", license: b.license || "",
      image: b.image || "", languages: Array.isArray(b.languages) ? b.languages : ["Deutsch", "English"],
      createdAt: new Date(),
    };
    const result = await doctors.insertOne(doc);
    res.status(201).json({ _id: result.insertedId, ...doc });
  }));

  app.patch("/api/doctors/:id", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    const doctor = await resolveDoctor(req.params.id);
    if (!doctor) return res.status(404).json({ error: "Doctor not found" });
    if (req.user.role !== "admin" && doctor.ownerId !== req.user.id) {
      return res.status(403).json({ error: "You can only edit your own profile" });
    }
    const set = { updatedAt: new Date() };
    for (const f of DOCTOR_FIELDS) if (req.body[f] !== undefined) set[f] = f === "fee" ? Number(req.body[f]) : req.body[f];
    if (req.body.live !== undefined) {
      set.live = Boolean(req.body.live);
      set.liveSince = set.live ? new Date() : null;
    }
    if (req.user.role === "admin") {
      if (req.body.verified !== undefined) set.verified = Boolean(req.body.verified);
      if (req.body.status) set.status = req.body.status;
    }
    await doctors.updateOne({ _id: doctor._id }, { $set: set });
    res.json({ ok: true, doctor: await doctors.findOne({ _id: doctor._id }) });
  }));
}
