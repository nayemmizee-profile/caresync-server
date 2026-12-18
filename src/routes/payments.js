import express from "express";
import Stripe from "stripe";
import { appointments, transactions, oid, clientUrl, getStripe, markSessionPaid, confirmPaidBooking, markTransactionPaid, requireAuth, asyncH, expireStaleBookings, BOOKING_TTL_MINUTES } from "../core.js";

/** Stripe webhook — must be registered BEFORE express.json() (needs raw body). */
export function paymentWebhook(app) {
  app.post("/api/payments/webhook", express.raw({ type: "application/json" }), async (req, res) => {
    const sig = req.headers["stripe-signature"];
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    let event = req.body;
    if (secret && sig) {
      try {
        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
        event = stripe.webhooks.constructEvent(req.body, sig, secret);
      } catch {
        return res.status(400).json({ error: "Invalid webhook signature" });
      }
    } else {
      try { event = JSON.parse(req.body.toString()); } catch { /* keep raw */ }
    }
    const sessionId = event?.data?.object?.id;
    const paymentStatus = event?.data?.object?.payment_status;
    if (event?.type === "checkout.session.completed" && sessionId) {
      await markSessionPaid(sessionId);
    } else if (event?.type === "payment_intent.succeeded") {
      const pi = event.data?.object || {};
      const txId = pi.metadata?.transactionId;
      const apptId = pi.metadata?.appointmentId;
      if (txId && apptId) await markTransactionPaid(txId, apptId, { paymentIntentId: pi.id });
      else if (sessionId && paymentStatus === "paid") await markSessionPaid(sessionId);
    } else if (sessionId && paymentStatus === "paid") {
      await markSessionPaid(sessionId);
    }
    res.json({ received: true });
  });
}

/** Stripe Checkout, session verification, demo fallback, payment history, gateway callbacks. */
export function paymentRoutes(app) {
  // Tells the UI whether real Stripe is configured (never exposes keys).
  app.get("/api/payments/config", (_req, res) => {
    res.json({ stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY) });
  });
  app.post("/api/payments/checkout", requireAuth(["patient"]), asyncH(async (req, res) => {
    await expireStaleBookings();
    const stripe = getStripe();
    const { appointmentId } = req.body || {};
    if (!oid(appointmentId)) return res.status(400).json({ error: "A valid appointmentId is required" });
    const appt = await appointments.findOne({ _id: oid(appointmentId), patientId: req.user.id });
    if (!appt) return res.status(404).json({ error: "Appointment not found" });
    if (appt.status === "Expired") return res.status(400).json({ error: `This booking expired after ${BOOKING_TTL_MINUTES} minutes without payment. The slot has been released — please book a new slot.` });
    if (appt.status === "Cancelled") return res.status(400).json({ error: "This appointment was cancelled" });
    if (appt.paymentStatus === "Paid") return res.status(409).json({ error: "This appointment is already paid" });
    if (!stripe) {
      return res.status(503).json({ error: "Stripe is not configured on the server yet. Use demo payment or add STRIPE_SECRET_KEY.", code: "STRIPE_NOT_CONFIGURED" });
    }
    const transactionId = `CS-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    try {
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        success_url: `${clientUrl()}/dashboard/patient?payment=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${clientUrl()}/dashboard/patient?payment=cancel`,
        line_items: [{
          quantity: 1,
          price_data: {
            currency: "eur",
            unit_amount: Math.round(Number(appt.fee) * 100),
            product_data: { name: `Live Doctor consultation — ${appt.doctorName}` },
          },
        }],
        metadata: { appointmentId: String(appt._id), doctorId: String(appt.doctorId), transactionId },
      });
      await transactions.insertOne({
        transactionId, stripeSessionId: session.id, appointmentId: String(appt._id),
        doctorId: appt.doctorId, patientId: req.user.id, patientName: req.user.name,
        amount: Number(appt.fee), currency: "EUR", status: "Pending", gateway: "stripe",
        createdAt: new Date(),
      });
      res.json({ url: session.url, sessionId: session.id, transactionId });
    } catch (error) {
      res.status(502).json({ error: "Stripe checkout could not be created", detail: error.message });
    }
  }));

  app.get("/api/payments/verify", requireAuth(["patient"]), asyncH(async (req, res) => {
    await expireStaleBookings();
    const stripe = getStripe();
    const sessionId = req.query.session_id;
    if (!sessionId) return res.status(400).json({ error: "session_id is required" });
    if (!stripe) return res.status(503).json({ error: "Stripe is not configured", code: "STRIPE_NOT_CONFIGURED" });
    let session;
    try {
      session = await stripe.checkout.sessions.retrieve(sessionId);
    } catch {
      return res.status(404).json({ error: "Checkout session not found" });
    }
    if (session.payment_status !== "paid") return res.json({ status: session.payment_status || "unpaid" });
    const appointmentId = session.metadata?.appointmentId;
    const txId = session.metadata?.transactionId;
    let tx = await markSessionPaid(session.id);
    const confirm = appointmentId ? await confirmPaidBooking(appointmentId, txId || tx?.transactionId) : null;
    if (confirm && !confirm.ok) {
      return res.status(409).json({ status: "PaidButExpired", code: "BOOKING_EXPIRED", error: "Payment was received after the booking expired. Please rebook and contact support for a refund.", transactionId: txId || tx?.transactionId });
    }
    return res.json({ status: "Paid", transactionId: txId || tx?.transactionId || session.metadata?.transactionId });
  }));

  app.post("/api/payments/mock", requireAuth(["patient"]), asyncH(async (req, res) => {
    await expireStaleBookings();
    const { appointmentId } = req.body || {};
    if (!oid(appointmentId)) return res.status(400).json({ error: "A valid appointmentId is required" });
    const appt = await appointments.findOne({ _id: oid(appointmentId), patientId: req.user.id });
    if (!appt) return res.status(404).json({ error: "Appointment not found" });
    if (appt.status === "Expired") return res.status(400).json({ error: `This booking expired after ${BOOKING_TTL_MINUTES} minutes without payment. The slot has been released — please book a new slot.` });
    if (appt.paymentStatus === "Paid") return res.status(409).json({ error: "Already paid" });
    const transactionId = `CS-DEMO-${Date.now()}`;
    await transactions.insertOne({
      transactionId, appointmentId: String(appt._id), doctorId: appt.doctorId,
      patientId: req.user.id, patientName: req.user.name,
      amount: Number(appt.fee), currency: "EUR", status: "Paid", gateway: "demo",
      createdAt: new Date(), paidAt: new Date(),
    });
    const confirm = await confirmPaidBooking(appt._id, transactionId);
    if (!confirm.ok) return res.status(409).json({ error: `This booking expired after ${BOOKING_TTL_MINUTES} minutes without payment. The slot has been released — please book a new slot.`, code: "BOOKING_EXPIRED" });
    res.json({ status: "Paid", transactionId, gateway: "demo" });
  }));

  app.get("/api/payments/mine", requireAuth(["patient", "admin"]), asyncH(async (req, res) => {
    const filter = req.user.role === "admin" ? {} : { patientId: req.user.id };
    const txs = await transactions.find(filter).sort({ createdAt: -1 }).limit(200).toArray();
    const withAppt = await Promise.all(txs.map(async (tx) => {
      const appt = tx.appointmentId && oid(tx.appointmentId)
        ? await appointments.findOne({ _id: oid(tx.appointmentId) }, { projection: { doctorName: 1, specialty: 1, date: 1, startTime: 1, mode: 1, doctorLicense: 1 } })
        : null;
      return { ...tx, appointment: appt };
    }));
    res.json(withAppt);
  }));

  app.get("/api/payments/callback/:status", (req, res) => {
    const status = ["success", "fail", "cancel"].includes(req.params.status) ? req.params.status : "cancel";
    res.redirect(`${clientUrl()}/dashboard/patient?payment=${status}`);
  });
}
