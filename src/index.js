import "dotenv/config";
import express from "express";
import cors from "cors";
import "./core.js"; // connects MongoDB Atlas (MONGODB_URI) before routes register queries
import { doctorRoutes } from "./routes/doctors.js";
import { slotRoutes } from "./routes/slots.js";
import { appointmentRoutes } from "./routes/appointments.js";
import { paymentWebhook, paymentRoutes } from "./routes/payments.js";
import { miscRoutes } from "./routes/misc.js";
import { analyticsRoutes } from "./routes/analytics.js";
import { adminRoutes } from "./routes/admin.js";
import { aiRoutes } from "./routes/ai.js";
import { jwtAuthRoutes } from "./routes/jwtAuth.js";
import { auth } from "./auth.js";
import { toNodeHandler } from "better-auth/node";
import { expireStaleBookings } from "./core.js";

const app = express();
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",").map((s) => s.trim()).filter(Boolean);
app.use(cors({
  origin(origin, cb) {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error("Origin not allowed by CORS"));
  },
  credentials: true,
}));

// Stripe webhook needs the raw body — registered before the JSON parser.
paymentWebhook(app);
// JWT exchange routes (/api/auth/token, /api/auth/me) must register BEFORE
// the BetterAuth catch-all below; they read only headers, so no body parser needed.
jwtAuthRoutes(app);
// BetterAuth itself — the single auth server for the whole platform.
// Mounted before express.json() because the handler reads the raw body.
app.use("/api/auth", toNodeHandler(auth));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "caresync-api", time: new Date().toISOString() }));

doctorRoutes(app);
slotRoutes(app);
appointmentRoutes(app);
paymentRoutes(app);
miscRoutes(app);
analyticsRoutes(app);
adminRoutes(app);
aiRoutes(app);

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Internal server error" });
});
app.use((_req, res) => res.status(404).json({ error: "API route not found" }));

// Release slots from unpaid bookings older than the payment window (default 10 min).
setInterval(async () => {
  try {
    const n = await expireStaleBookings();
    if (n) console.log(`Expired ${n} unpaid booking(s); slot(s) released.`);
  } catch (e) {
    console.error("Booking expiry sweep failed:", e.message);
  }
}, 60000);

const port = process.env.PORT || 4000;
app.listen(port, () => console.log(`Live Doctor API running on http://localhost:${port}`));
