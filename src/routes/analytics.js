import { appointments, transactions, doctors, usersCol, resolveDoctor, requireAuth, asyncH } from "../core.js";

/** Aggregation analytics (Challenge 1): $match → $group → $project pipelines. */
export function analyticsRoutes(app) {
  app.get("/api/analytics/operator", requireAuth(["operator", "admin"]), asyncH(async (req, res) => {
    let doctor;
    if (req.user.role === "admin" && req.query.doctorId) doctor = await resolveDoctor(req.query.doctorId);
    else doctor = await doctors.findOne({ ownerId: req.user.id });
    const doctorId = doctor?._id.toString();
    const empty = { totalAppointments: 0, completed: 0, upcoming: 0, revenue: 0, averageRating: 0, monthly: [] };
    if (!doctorId) {
      const legacy = await appointments.countDocuments({ doctorId: req.user.id });
      return res.json(legacy ? { ...empty, totalAppointments: legacy } : empty);
    }
    const matchDoc = { doctorId };
    const [byMonth, totals, byStatus, revenueByMonth] = await Promise.all([
      appointments.aggregate([
        { $match: matchDoc },
        { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } },
        { $project: { _id: 0, month: "$_id", count: 1 } },
        { $sort: { month: 1 } },
        { $limit: 12 },
      ]).toArray(),
      appointments.aggregate([
        { $match: matchDoc },
        { $group: { _id: null, totalAppointments: { $sum: 1 }, averageRating: { $avg: "$rating" } } },
        { $project: { _id: 0, totalAppointments: 1, averageRating: { $ifNull: ["$averageRating", 0] } } },
      ]).toArray(),
      appointments.aggregate([
        { $match: matchDoc },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
      ]).toArray(),
      transactions.aggregate([
        { $match: { doctorId, status: "Paid" } },
        { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, revenue: { $sum: "$amount" } } },
        { $project: { _id: 0, month: "$_id", revenue: 1 } },
        { $sort: { month: 1 } },
        { $limit: 12 },
      ]).toArray(),
    ]);
    const revenueMap = Object.fromEntries(revenueByMonth.map((r) => [r.month, r.revenue]));
    const monthly = byMonth.map((m) => ({ month: m.month, appointments: m.count, revenue: revenueMap[m.month] || 0 }));
    const statusMap = Object.fromEntries(byStatus.map((s) => [s.status, s.count]));
    const [rev] = await transactions.aggregate([
      { $match: { doctorId, status: "Paid" } },
      { $group: { _id: null, revenue: { $sum: "$amount" } } },
      { $project: { _id: 0, revenue: 1 } },
    ]).toArray();
    res.json({
      doctor: { _id: doctor._id, name: doctor.name, specialty: doctor.specialty, verified: doctor.verified, status: doctor.status },
      totalAppointments: totals[0]?.totalAppointments || 0,
      averageRating: Math.round((totals[0]?.averageRating || 0) * 10) / 10,
      completed: statusMap["Completed"] || 0,
      upcoming: (statusMap["Pending"] || 0) + (statusMap["AwaitingPayment"] || 0) + (statusMap["Confirmed"] || 0) + (statusMap["In-Progress"] || 0),
      cancelled: statusMap["Cancelled"] || 0,
      revenue: rev?.revenue || 0,
      monthly,
    });
  }));

  app.get("/api/analytics/admin", requireAuth(["admin"]), asyncH(async (req, res) => {
    const [rev, apptByStatus, topSpecialties, monthlyRevenue, totalUsers, totalDoctors, totalAppointments] = await Promise.all([
      transactions.aggregate([
        { $match: { status: "Paid" } },
        { $group: { _id: null, revenue: { $sum: "$amount" }, count: { $sum: 1 } } },
        { $project: { _id: 0, revenue: 1, count: 1 } },
      ]).toArray(),
      appointments.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
      ]).toArray(),
      doctors.aggregate([
        { $match: { verified: true } },
        { $group: { _id: "$specialty", count: { $sum: 1 }, avgRating: { $avg: "$rating" } } },
        { $project: { _id: 0, specialty: "$_id", count: 1, avgRating: { $round: [{ $ifNull: ["$avgRating", 0] }, 1] } } },
        { $sort: { count: -1 } },
        { $limit: 6 },
      ]).toArray(),
      transactions.aggregate([
        { $match: { status: "Paid" } },
        { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, revenue: { $sum: "$amount" } } },
        { $project: { _id: 0, month: "$_id", revenue: 1 } },
        { $sort: { month: 1 } },
        { $limit: 12 },
      ]).toArray(),
      usersCol.countDocuments().catch(() => 0),
      doctors.countDocuments(),
      appointments.countDocuments(),
    ]);
    res.json({
      totalRevenue: rev[0]?.revenue || 0,
      totalTransactions: rev[0]?.count || 0,
      totalUsers, totalDoctors, totalAppointments,
      appointmentsByStatus: Object.fromEntries(apptByStatus.map((s) => [s.status, s.count])),
      topSpecialties, monthlyRevenue,
    });
  }));
}
