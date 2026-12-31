# CareSync — API Server

Express + MongoDB (Atlas) API for CareSync: **Better Auth authentication** (`src/auth.js`, mounted at `/api/auth/*` — the only place auth is checked), doctors (compound search + pagination), slots with overlap prevention, appointments with double-booking guard, Stripe Checkout + webhook, aggregation analytics, admin verification/users/audit, bookmarks, support tickets and the AI triage endpoint.

See the repository-root `README.md` for full setup, test credentials and deployment documentation.

## Quick start
```bash
cp .env.example .env         # MONGODB_URI, BETTER_AUTH_SECRET, BETTER_AUTH_URL, CLIENT_URL, optional keys
npm install
npm run dev                  # http://localhost:4000  (node --watch)
npm start
```

## Demo data
With the API server running:
```bash
npm run seed:users           # from repo root — seeds catalogue doctors/slots + demo accounts
# or just the catalogue:
curl -X POST http://localhost:4000/api/admin/seed
```

## Key routes
- `GET /api/doctors` — compound filters (specialty, location, fee range, keyword), sort, `skip/limit` pagination
- `POST/PATCH/DELETE /api/slots` — operator slots, overlap → `409`
- `POST /api/appointments` — double-booking guard → `409`; `PATCH …/cancel`, `…/status` (prescriptions), `POST …/rating`
- `POST /api/payments/checkout|mock`, `GET /api/payments/verify|mine`, `POST /api/payments/webhook` (Stripe)
- `GET /api/analytics/operator` / `GET /api/analytics/admin` — `$match/$group/$project` pipelines
- `POST /api/ai/chat` — Dr. Cure triage (Google Gemini via `@google/genai` when `GOOGLE_AI_API_KEY`/`GEMINI_API_KEY` is set, rule-based fallback otherwise; AI errors never 500) → `{ doctorName, reply, department, urgency, urgencyKey, doctors, disclaimer, source, model }`
- `POST /api/ai/chat/stream` — same, as SSE: `token` events stream the reply chunk-by-chunk, then a `meta` event carries the full triage payload above
- `GET /api/ai/status` — Dr. Cure provider/model status (no key material)
- `/api/admin/*` — verification queue, users, transactions, messages (admin role required)
