import {
  appointments,
  asyncH,
  doctors,
  expireStaleBookings,
  oid,
  requireAuth,
  resolveDoctor,
  slots,
  todayStr,
  SLOT_BLOCKING_STATUSES,
  slotCapacity,
  slotBookingOpen,
} from "../core.js";

const BLOCKING_STATUSES = SLOT_BLOCKING_STATUSES;

function cleanPrescriptionDetails(input) {
  if (!input || typeof input !== "object") return null;
  const str = (v, max) => String(v ?? "").trim().slice(0, max);
  const medicines = Array.isArray(input.medicines)
    ? input.medicines.slice(0, 12).map((m) => ({
        name: str(m?.name, 120),
        strength: str(m?.strength, 60),
        form: str(m?.form, 60),
        dosage: str(m?.dosage, 80),
        frequency: str(m?.frequency, 80),
        duration: str(m?.duration, 80),
        instructions: str(m?.instructions, 200),
      })).filter((m) => m.name)
    : [];
  const details = {
    diagnosis: str(input.diagnosis, 1000),
    medicines,
    advice: str(input.advice, 2000),
    followUp: str(input.followUp, 500),
    issuedAt: new Date(),
  };
  return details.diagnosis || medicines.length || details.advice || details.followUp ? details : null;
}

function prescriptionToText(details) {
  if (!details) return "";
  const lines = [];
  if (details.diagnosis) lines.push(`Diagnosis: ${details.diagnosis}`);
  if (details.medicines?.length) {
    lines.push("Medication (Rp):");
    details.medicines.forEach((m, i) => {
      const parts = [m.name, m.strength, m.form].filter(Boolean).join(" ");
      const dose = [m.dosage, m.frequency, m.duration].filter(Boolean).join(" · ");
      lines.push(`${i + 1}. ${parts}${dose ? ` — ${dose}` : ""}${m.instructions ? ` (${m.instructions})` : ""}`);
    });
  }
  if (details.advice) lines.push(`Advice: ${details.advice}`);
  if (details.followUp) lines.push(`Follow-up: ${details.followUp}`);
  return lines.join("\n").slice(0, 5000);
}

/** Booking with double-booking prevention (Challenge 2, part 2), queue flow, prescriptions, ratings. */
export function appointmentRoutes(app) {
  app.post(
    "/api/appointments",
    requireAuth(["patient", "operator", "admin"]),
    asyncH(async (req, res) => {
      await expireStaleBookings(); // free slots whose payment window has passed
      const b = req.body || {};
      let slot =
        b.slotId && oid(b.slotId)
          ? await slots.findOne({ _id: oid(b.slotId) })
          : null;
      if (!slot) {
        const d = b.doctorId ? await resolveDoctor(b.doctorId) : null;
        slot = await slots.findOne({
          doctorId: d ? d._id.toString() : b.doctorId,
          date: b.date,
          startTime: b.startTime,
          endTime: b.endTime,
          active: { $ne: false },
        });
      }
      if (!slot)
        return res
          .status(404)
          .json({ error: "Slot not found or no longer available" });
      if (slot.date < todayStr())
        return res.status(400).json({ error: "This slot is in the past" });

      const doctor = await doctors.findOne({ _id: oid(slot.doctorId) });

      // Capacity + booking-open checks (doctor may pause booking at any time).
      const capacity = slotCapacity(slot);
      if (!slotBookingOpen(slot)) {
        return res.status(409).json({ error: "Booking is currently paused for this slot. Please choose another time." });
      }
      const activeCount = await appointments.countDocuments({
        slotId: slot._id.toString(),
        status: { $in: BLOCKING_STATUSES },
      });
      if (activeCount >= capacity) {
        return res.status(409).json({
          error: `This slot is fully booked (${capacity} patient${capacity === 1 ? "" : "s"}). Please choose another time.`,
          code: "SLOT_FULL",
          capacity,
          bookedCount: activeCount,
        });
      }

      // Atomically allocate the next queue number for this slot. Queue numbers are
      // never reused, so cancellations/expiries do not renumber later patients.
      let queueNo = null;
      let reserved = false;
      for (let attempt = 0; attempt < 3 && !reserved; attempt++) {
        const fresh = await slots.findOne({ _id: slot._id });
        if (!fresh || !slotBookingOpen(fresh)) break;
        const next = (Number(fresh.queueCounter) || 0) + 1;
        const claim = await slots.findOneAndUpdate(
          { _id: fresh._id, queueCounter: Number(fresh.queueCounter) || 0 },
          { $set: { queueCounter: next, updatedAt: new Date() } },
          { returnDocument: "after" },
        );
        if (claim) {
          if (next > slotCapacity(claim) && (await appointments.countDocuments({ slotId: slot._id.toString(), status: { $in: BLOCKING_STATUSES } })) >= slotCapacity(claim)) {
            break;
          }
          queueNo = next;
          slot = claim;
          reserved = true;
        }
      }
      if (!reserved) {
        return res.status(409).json({ error: "This slot just filled up. Please choose another time.", code: "SLOT_FULL" });
      }

      const appointment = {
        slotId: slot._id.toString(),
        doctorId: slot.doctorId,
        doctorName: slot.doctorName || doctor?.name || "Specialist",
        specialty: slot.specialty || doctor?.specialty || "",
        doctorLicense: doctor?.license || "",
        doctorClinic: doctor?.clinic || "",
        doctorImage: doctor?.image || "",
        patientId: req.user.id,
        patientName: req.user.name,
        patientEmail: req.user.email,
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        mode: slot.mode,
        fee: slot.fee,
        queueNo,
        slotCapacity: slotCapacity(slot),
        reason: String(b.reason || b.symptoms || "").slice(0, 2000),
        status: "AwaitingPayment",
        paymentStatus: "Unpaid",
        expiresAt: new Date(Date.now() + 10 * 60000),
        prescription: "",
        prescriptionDetails: null,
        notes: "",
        rating: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const result = await appointments.insertOne(appointment);
      res.status(201).json({ _id: result.insertedId, ...appointment });
    }),
  );

  async function scopedAppointmentFilter(req, id) {
    const base = id ? { _id: oid(id) } : {};
    if (req.user.role === "admin") return base;
    if (req.user.role === "operator") {
      const mine = await doctors.findOne({ ownerId: req.user.id });
      const ids = [mine?._id.toString()].filter(Boolean);
      return {
        ...base,
        $or: [{ doctorId: { $in: ids } }, { doctorId: req.user.id }],
      };
    }
    return { ...base, patientId: req.user.id };
  }

  app.get(
    "/api/appointments",
    requireAuth(["patient", "operator", "admin"]),
    asyncH(async (req, res) => {
      await expireStaleBookings();
      const filter = await scopedAppointmentFilter(req);
      if (req.user.role === "admin" && req.query.doctorId) {
        const d = await resolveDoctor(req.query.doctorId);
        filter.doctorId = d ? d._id.toString() : req.query.doctorId;
      }
      if (req.query.status) filter.status = req.query.status;
      res.json(
        await appointments
          .find(filter)
          .sort({ date: -1, startTime: -1, createdAt: -1 })
          .limit(300)
          .toArray(),
      );
    }),
  );

  app.get(
    "/api/appointments/:id",
    requireAuth(["patient", "operator", "admin"]),
    asyncH(async (req, res) => {
      if (!oid(req.params.id))
        return res.status(400).json({ error: "Invalid appointment id" });
      const appt = await appointments.findOne(
        await scopedAppointmentFilter(req, req.params.id),
      );
      if (!appt)
        return res.status(404).json({ error: "Appointment not found" });
      res.json(appt);
    }),
  );

  app.patch(
    "/api/appointments/:id/cancel",
    requireAuth(["patient", "operator", "admin"]),
    asyncH(async (req, res) => {
      if (!oid(req.params.id))
        return res.status(400).json({ error: "Invalid appointment id" });
      const appt = await appointments.findOne(
        await scopedAppointmentFilter(req, req.params.id),
      );
      if (!appt)
        return res.status(404).json({ error: "Appointment not found" });
      if (appt.status === "Completed")
        return res
          .status(400)
          .json({ error: "A completed appointment cannot be cancelled" });
      await appointments.updateOne(
        { _id: appt._id },
        { $set: { status: "Cancelled", updatedAt: new Date() } },
      );
      res.json({ ok: true });
    }),
  );

  app.patch(
    "/api/appointments/:id/status",
    requireAuth(["operator", "admin"]),
    asyncH(async (req, res) => {
      if (!oid(req.params.id))
        return res.status(400).json({ error: "Invalid appointment id" });
      const allowed = [
        "Pending",
        "Confirmed",
        "In-Progress",
        "Completed",
        "Cancelled",
      ];
      const appt = await appointments.findOne(
        await scopedAppointmentFilter(req, req.params.id),
      );
      if (!appt)
        return res.status(404).json({ error: "Appointment not found" });
      // Payment is mandatory: operators/admins cannot manually confirm/progress/complete an unpaid booking.
      if (req.body.status && ["Confirmed", "In-Progress", "Completed"].includes(req.body.status) && appt.paymentStatus !== "Paid") {
        return res.status(402).json({ error: "Payment required: this slot cannot be confirmed until the patient has paid." });
      }
      const set = { updatedAt: new Date() };
      if (req.body.status) {
        if (!allowed.includes(req.body.status))
          return res.status(400).json({ error: "Invalid status" });
        set.status = req.body.status;
      }
      if (req.body.prescriptionDetails !== undefined) {
        const details = cleanPrescriptionDetails(req.body.prescriptionDetails);
        set.prescriptionDetails = details;
        set.prescription = prescriptionToText(details) || String(req.body.prescription || "").slice(0, 5000);
        if (details) set.prescriptionIssuedAt = details.issuedAt;
      } else if (req.body.prescription !== undefined) {
        set.prescription = String(req.body.prescription).slice(0, 5000);
        set.prescriptionDetails = null;
      }
      if (req.body.notes !== undefined)
        set.notes = String(req.body.notes).slice(0, 5000);
      if (req.body.attended !== undefined)
        set.attended = Boolean(req.body.attended);
      await appointments.updateOne({ _id: appt._id }, { $set: set });
      res.json({
        ok: true,
        appointment: await appointments.findOne({ _id: appt._id }),
      });
    }),
  );

  app.post(
    "/api/appointments/:id/rating",
    requireAuth(["patient"]),
    asyncH(async (req, res) => {
      if (!oid(req.params.id))
        return res.status(400).json({ error: "Invalid appointment id" });
      const rating = Number(req.body.rating);
      if (!rating || rating < 1 || rating > 5)
        return res
          .status(400)
          .json({ error: "Rating must be between 1 and 5" });
      const appt = await appointments.findOne({
        _id: oid(req.params.id),
        patientId: req.user.id,
      });
      if (!appt)
        return res.status(404).json({ error: "Appointment not found" });
      if (appt.status !== "Completed")
        return res
          .status(400)
          .json({ error: "You can rate after the consultation is completed" });
      const comment = String(req.body.comment || "").trim().slice(0, 500);
      await appointments.updateOne(
        { _id: appt._id },
        { $set: { rating, ratingComment: comment, ratedAt: new Date(), updatedAt: new Date() } },
      );
      const [agg] = await appointments
        .aggregate([
          { $match: { doctorId: appt.doctorId, rating: { $ne: null } } },
          { $group: { _id: null, avg: { $avg: "$rating" }, n: { $sum: 1 } } },
        ])
        .toArray();
      if (agg && oid(appt.doctorId)) {
        await doctors.updateOne(
          { _id: oid(appt.doctorId) },
          { $set: { rating: Math.round(agg.avg * 10) / 10, reviews: agg.n } },
        );
      }
      res.json({ ok: true });
    }),
  );

  // Public reviews for a doctor (rated completed appointments, newest first).
  app.get(
    "/api/doctors/:id/reviews",
    asyncH(async (req, res) => {
      const doctor = await resolveDoctor(req.params.id);
      if (!doctor) return res.status(404).json({ error: "Doctor not found" });
      const items = await appointments
        .find(
          { doctorId: doctor._id.toString(), rating: { $ne: null }, status: "Completed" },
          { projection: { patientName: 1, rating: 1, ratingComment: 1, ratedAt: 1, date: 1, mode: 1 } },
        )
        .sort({ ratedAt: -1, date: -1 })
        .limit(50)
        .toArray();
      const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const r of items) distribution[r.rating] = (distribution[r.rating] || 0) + 1;
      res.json({ items, total: items.length, average: doctor.rating || 0, distribution });
    }),
  );
}
