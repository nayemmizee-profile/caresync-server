import { signToken, JWT_EXPIRES_IN, requireAuth, asyncH } from "../core.js";

/**
 * JWT issuing endpoints.
 * POST /api/auth/token — exchange a valid BetterAuth session (cookie) for a
 *   signed JWT the client can send as `Authorization: Bearer <token>`.
 * GET  /api/auth/me — current identity from cookie session or JWT.
 * All other protected routes accept either auth method (see core.sessionFor).
 */
export function jwtAuthRoutes(app) {
  app.post("/api/auth/token", requireAuth(), asyncH(async (req, res) => {
    const token = signToken(req.user);
    res.json({
      token,
      tokenType: "Bearer",
      expiresIn: JWT_EXPIRES_IN,
      user: { id: req.user.id, email: req.user.email, name: req.user.name, role: req.user.role },
    });
  }));

  app.get("/api/auth/me", requireAuth(), asyncH(async (req, res) => {
    res.json({ user: { id: req.user.id, email: req.user.email, name: req.user.name, role: req.user.role } });
  }));
}
