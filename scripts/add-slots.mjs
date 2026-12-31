/**
 * Adds available consultation slots for every doctor.
 *
 * Generates slots for the next N days (default 7, starting tomorrow) at
 * four 30-minute times (10:00–10:30, 11:00–11:30, 17:00–17:30, 18:00–18:30),
 * alternating Online / In-Person, skipping any
 * time that overlaps an existing active slot for that doctor. Idempotent:
 * re-running only adds what's missing, so it's safe to run whenever the
 * upcoming slots start running out.
 *
 * Usage (from repo root or server/):
 *   node server/scripts/add-slots.mjs [--days=7] [--dry-run]
 */
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const serverDir = join(dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: join(serverDir, ".env") });

const { doctors, slots, overlaps, todayStr, DEFAULT_SLOT_CAPACITY } = await import("../src/core.js");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const daysArg = args.find((a) => a.startsWith("--days="));
const DAYS = Math.max(1, Math.min(30, Number(daysArg?.split("=")[1]) || 7));
const TIMES = [["10:00", "10:30"], ["11:00", "11:30"], ["17:00", "17:30"], ["18:00", "18:30"]];

function datePlus(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const startDate = datePlus(1);
const endDate = datePlus(DAYS);
const dates = Array.from({ length: DAYS }, (_, i) => datePlus(i + 1));

const allDoctors = await doctors.find({ status: { $nin: ["suspended", "rejected"] } }).toArray();
if (!allDoctors.length) {
  console.log("No doctors found in the database — seed the catalogue first (npm run seed:users).");
  process.exit(1);
}

// Existing active slots in the target window, keyed by doctorId.
const existing = await slots.find({
  active: { $ne: false },
  date: { $gte: startDate, $lte: endDate },
}).toArray();
const byDoctor = new Map();
for (const s of existing) {
  const key = String(s.doctorId);
  if (!byDoctor.has(key)) byDoctor.set(key, []);
  byDoctor.get(key).push(s);
}

let totalPlanned = 0;
let totalSkipped = 0;
const plan = [];

for (const [docIdx, doctor] of allDoctors.entries()) {
  const doctorId = doctor._id.toString();
  const taken = [...(byDoctor.get(doctorId) || [])];
  const toInsert = [];

  dates.forEach((date, dayIdx) => {
    TIMES.forEach(([startTime, endTime], timeIdx) => {
      const clash = taken.some(
        (s) => s.date === date && overlaps(startTime, endTime, s.startTime, s.endTime),
      );
      if (clash) { totalSkipped++; return; }
      const doc = {
        doctorId, ownerId: doctor.ownerId || null,
        doctorName: doctor.name, specialty: doctor.specialty,
        date, startTime, endTime, fee: Number(doctor.fee) || 0,
        mode: (docIdx + dayIdx + timeIdx) % 2 ? "Online" : "In-Person",
        capacity: DEFAULT_SLOT_CAPACITY, maxPatients: DEFAULT_SLOT_CAPACITY,
        active: true, bookingOpen: true, bookedCount: 0, queueCounter: 0,
        createdAt: new Date(),
      };
      toInsert.push(doc);
      taken.push(doc); // avoid clashes within this run too
    });
  });

  plan.push({ doctor, added: toInsert.length, existingInWindow: (byDoctor.get(doctorId) || []).length });
  totalPlanned += toInsert.length;

  if (!dryRun && toInsert.length) {
    const r = await slots.insertMany(toInsert);
    console.log(`  ${doctor.name} (${doctor.specialty}): inserted ${r.insertedCount} slot(s)`);
  }
}

console.log(`\nWindow: ${startDate} → ${endDate} (${DAYS} day(s), ${TIMES.length} times/day) · today is ${todayStr()}`);
for (const { doctor, added, existingInWindow } of plan) {
  console.log(`  ${doctor.name} [${doctor.specialty}]${doctor.verified ? "" : " (not verified — slots stay hidden until approval)"}: ${existingInWindow} existing, ${added} ${dryRun ? "to add" : "added"}`);
}
console.log(`\n${dryRun ? "[dry-run] Would add" : "Added"} ${totalPlanned} slot(s) for ${allDoctors.length} doctor(s); skipped ${totalSkipped} overlapping time(s).`);
process.exit(0);
