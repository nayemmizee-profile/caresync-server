import "dotenv/config";
import * as core from "./src/core.js";

console.log("\n=== ALL SLOTS ===");
const slots = await core.slots.find({}).sort({ date: 1, startTime: 1 }).toArray();
for (const s of slots) {
  const cap = core.slotCapacity(s);
  const booked = await core.countSlotBookings(s._id.toString());
  const byStatus = await core.appointments.aggregate([
    { $match: { slotId: s._id.toString() } },
    { $group: { _id: "$status", n: { $sum: 1 } } },
  ]).toArray();
  console.log(JSON.stringify({
    slotId: s._id.toString(), doctor: s.doctorName, date: s.date, time: `${s.startTime}-${s.endTime}`, mode: s.mode,
    capacityField: s.capacity ?? null, maxPatientsField: s.maxPatients ?? null, effectiveCap: cap,
    active: s.active, bookingOpen: s.bookingOpen, bookingPaused: s.bookingPaused ?? null,
    queueCounter: s.queueCounter ?? null, bookedActive: booked, seatsLeft: Math.max(0, cap - booked),
    byStatus: Object.fromEntries(byStatus.map(x => [x._id, x.n])),
  }));
}
console.log("\n=== ALL APPOINTMENTS (slotId / orphaned?) ===");
const appts = await core.appointments.find({}).sort({ createdAt: -1 }).toArray();
const slotIds = new Set(slots.map(s => s._id.toString()));
for (const a of appts) {
  console.log(JSON.stringify({
    appt: a._id.toString(), slotId: a.slotId, slotExists: slotIds.has(String(a.slotId)),
    queueNo: a.queueNo ?? null, status: a.status, payment: a.paymentStatus, patient: a.patientName,
    date: a.date, time: `${a.startTime}-${a.endTime}`, doctorId: a.doctorId, doctorName: a.doctorName,
  }));
}
console.log("\n=== DOCTORS ===");
const docs = await core.doctors.find({}, { projection: { name: 1, specialty: 1, location: 1 } }).toArray();
for (const d of docs) console.log(d._id.toString(), d.name, "|", d.specialty, "|", d.location);
process.exit(0);
