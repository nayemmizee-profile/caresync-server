import { GoogleGenAI } from "@google/genai";
import { doctors, asyncH } from "../core.js";

/** Dr. Cure — the AI health assistant. Powered by Google Gemini (Google AI)
 *  when GOOGLE_AI_API_KEY (or its legacy alias GEMINI_API_KEY) is set in
 *  server/.env; otherwise a deterministic rule-based triage engine answers.
 *  Gemini failures NEVER surface as HTTP 500 — Dr. Cure always falls back
 *  to the rule-based reply, so the chat endpoint stays up. */
export const DR_CURE_NAME = "Dr.Cure";

const TRIAGE_RULES = [
  { dept: "Kardiologie", keys: ["chest pain", "heart", "palpitation", "cardiac", "blood pressure", "cholesterol", "breathless", "shortness of breath", "ecg", "brustschmerz", "herz", "bluthochdruck", "atemnot"] },
  { dept: "Neurologie", keys: ["headache", "migraine", "seizure", "numbness", "tingling", "stroke", "tremor", "memory", "dizziness", "vertigo", "epilepsy", "kopfschmerz", "schwindel", "taubheitsgefühl", "krampf"] },
  { dept: "Pädiatrie", keys: ["child", "baby", "infant", "toddler", "my son", "my daughter", "pediatric", "vaccin", "kind", "säugling", "kleinkind", "impfung"] },
  { dept: "Dermatologie", keys: ["skin", "rash", "acne", "eczema", "hair fall", "allergy", "itch", "psoriasis", "mole", "fungal", "haut", "ausschlag", "juckreiz", "haarausfall"] },
  { dept: "Orthopädie", keys: ["joint", "knee", "back pain", "fracture", "bone", "sprain", "arthritis", "shoulder", "neck pain", "osteo", "gelenk", "knie", "rückenschmerz", "knochenbruch"] },
  { dept: "Allgemeinmedizin", keys: ["fever", "cough", "cold", "stomach", "diarrhea", "vomiting", "weakness", "infection", "flu", "head cold", "digest", "fieber", "husten", "durchfall", "erkältung"] },
];
const EMERGENCY_KEYS = ["chest pain", "cannot breathe", "can't breathe", "severe bleeding", "unconscious", "stroke", "suicid", "seizure", "heart attack", "brustschmerz", "atemnot", "bewusstlos", "schlaganfall", "herzinfarkt", "starke blutung"];
const DISCLAIMER = {
  en: "Dr. Cure gives general information only and does not replace professional medical advice, diagnosis or treatment. If your symptoms are severe or sudden, go to the nearest emergency department (Notaufnahme) or call 112.",
  de: "Dr. Cure liefert nur allgemeine Informationen und ersetzt keine professionelle medizinische Beratung, Diagnose oder Behandlung. Bei starken oder plötzlichen Symptomen gehen Sie in die nächste Notaufnahme oder rufen Sie 112 an.",
  bn: "Dr. Cure শুধুমাত্র সাধারণ তথ্য দেয় এবং পেশাদার চিকিৎসা পরামর্শ, রোগ নির্ণয় বা চিকিৎসার বিকল্প নয়। গুরুতর বা হঠাৎ উপসর্গ হলে নিকটতম জরুরি বিভাগে (Notaufnahme) যান অথবা 112-এ কল করুন।",
};
const URGENCY = {
  en: { urgent: "Urgent — seek emergency care now", routine: "Routine — book a consultation" },
  de: { urgent: "Dringend — jetzt Notaufnahme aufsuchen", routine: "Normal — Beratung buchen" },
  bn: { urgent: "জরুরি — এখনই জরুরি সেবা নিন", routine: "সাধারণ — পরামর্শ বুক করুন" },
};
const EMERGENCY_LEAD = {
  en: "These symptoms may need emergency care now — please go to the nearest emergency department (Notaufnahme) or call 112 right away. ",
  de: "Diese Symptome können eine sofortige Notfallversorgung erfordern — bitte gehen Sie in die nächste Notaufnahme oder rufen Sie jetzt 112 an. ",
  bn: "এই উপসর্গগুলোর জন্য এখনই জরুরি সেবা প্রয়োজন হতে পারে — অনুগ্রহ করে নিকটতম জরুরি বিভাগে (Notaufnahme) যান অথবা এখনই 112-এ কল করুন। ",
};

function fallbackReply(locale, triage) {
  if (locale === "bn") {
    return triage.urgencyKey === "urgent"
      ? `আমি Dr. Cure — আপনার বর্ণনা অনুযায়ী এটি তাৎক্ষণিক মনোযোগ প্রয়োজন, অনুগ্রহ করে নিকটতম জরুরি বিভাগে (Notaufnahme) যান অথবা এখনই 112-এ কল করুন। জরুরি সেবার পর একজন ${triage.department} বিশেষজ্ঞ ফলো-আপে সাহায্য করতে পারেন।`
      : `আমি Dr. Cure — আপনার উপসর্গ অনুযায়ী ${triage.department} বিশেষজ্ঞের সাথে পরামর্শ করা বুদ্ধিমানের পরের ধাপ। একজন ডাক্তার আপনাকে পরীক্ষা করে, প্রয়োজনীয় পরীক্ষা দিয়ে কারণ নিশ্চিত করতে পারেন। নিচে যাচাইকৃত ${triage.department} বিশেষজ্ঞ দেখুন অথবা স্লট বুক করুন।`;
  }
  if (locale === "de") {
    return triage.urgencyKey === "urgent"
      ? `Ich bin Dr. Cure — aufgrund Ihrer Beschreibung ist dies dringend: Bitte gehen Sie sofort in die nächste Notaufnahme oder rufen Sie 112 an. Nach der Notfallversorgung kann ein ${triage.department}-Facharzt bei der Nachsorge helfen.`
      : `Ich bin Dr. Cure — basierend auf Ihren Symptomen ist ein ${triage.department}-Facharzt der sinnvolle nächste Schritt. Ein Arzt kann Sie untersuchen, Tests anordnen und die Ursache bestätigen. Durchsuchen Sie unten geprüfte ${triage.department}-Fachärzte oder buchen Sie einen Termin.`;
  }
  return triage.urgencyKey === "urgent"
    ? `I'm Dr. Cure — based on what you described, this needs urgent attention: please go to the nearest emergency department (Notaufnahme) or call 112 now. After emergency care, a ${triage.department} specialist can help with follow-up.`
    : `I'm Dr. Cure — based on your symptoms, consulting a ${triage.department} specialist is a sensible next step. A doctor can examine you, order any tests, and confirm the cause. Browse verified ${triage.department} specialists below or book a slot when ready.`;
}

function ruleTriage(text) {
  const t = text.toLowerCase();
  let best = null, bestScore = 0;
  for (const rule of TRIAGE_RULES) {
    const score = rule.keys.filter((k) => t.includes(k)).length;
    if (score > bestScore) { bestScore = score; best = rule; }
  }
  const urgent = EMERGENCY_KEYS.some((k) => t.includes(k));
  return {
    department: best && bestScore > 0 ? best.dept : "Allgemeinmedizin",
    urgencyKey: urgent ? "urgent" : "routine",
  };
}

/** Safety net: an urgent case must always carry an emergency lead, whatever the model said. */
function ensureEmergencyLead(locale, reply, triage) {
  if (triage.urgencyKey !== "urgent") return reply;
  if (/112|notaufnahme|emergency|notfall/i.test(reply)) return reply;
  return EMERGENCY_LEAD[locale] + reply;
}

/* ---------- Google Gemini (Google AI) ---------- */
function googleApiKey() {
  return (process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY || "").trim();
}

/** Ordered model candidates: the configured model first (GEMINI_MODEL /
 *  GOOGLE_AI_MODEL), then known-available fallbacks. Older names such as
 *  gemini-2.5-flash / gemini-2.0-flash were retired by Google and now
 *  return 404, so they are only tried last. */
export function aiModelCandidates() {
  const configured = (process.env.GEMINI_MODEL || process.env.GOOGLE_AI_MODEL || "").trim();
  return [...new Set([configured, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash"].filter(Boolean))];
}

let cachedClient = null;
let cachedKey = null;
function getAiClient() {
  const key = googleApiKey();
  if (!key) return null;
  if (!cachedClient || cachedKey !== key) {
    cachedClient = new GoogleGenAI({ apiKey: key });
    cachedKey = key;
  }
  return cachedClient;
}

function systemInstruction(locale, triage, { leadShown = false } = {}) {
  const lang = locale === "bn"
    ? "Reply in Bengali (বাংলা)."
    : locale === "de"
      ? "Reply in German (Deutsch)."
      : "Reply in English.";
  return [
    `You are ${DR_CURE_NAME}, the AI health assistant of the Live Doctor telehealth platform. You are an AI assistant, not a licensed physician — never claim otherwise.`,
    lang,
    "Give cautious, general triage information only: do NOT give a definite diagnosis, do NOT prescribe medication or dosages, and do NOT replace professional medical advice.",
    `Our rule-based triage suggests the department "${triage.department}" and urgency "${triage.urgencyKey}". Align your guidance with this: suggest that department as the sensible next step when appropriate, and ${triage.urgencyKey === "urgent" ? "clearly and immediately advise emergency care (Notaufnahme) or calling 112" : "mention when urgent care would be needed instead"}.`,
    leadShown && triage.urgencyKey === "urgent"
      ? "An emergency-care lead has already been shown to the user before your reply, so do not repeat emergency instructions at length — focus on what to do after emergency care and the follow-up with the suggested department."
      : null,
    "Be empathetic and concise (max ~140 words). End by suggesting the patient books a verified specialist on this platform if symptoms persist.",
    "Use light Markdown only: **bold** for key terms and short bullet lists with '- ' when helpful. No headings or tables.",
  ].filter(Boolean).join(" ");
}

function buildContents(message, history) {
  return [
    ...(history || []).map((h) => ({
      role: h.from === "ai" ? "model" : "user",
      parts: [{ text: h.text }],
    })),
    { role: "user", parts: [{ text: message }] },
  ];
}

/** Ask Dr. Cure (Gemini). Returns { text, model } or null — any provider
 *  error (bad key, retired/overloaded model, timeout, quota) is logged
 *  server-side (never the API key) and swallowed so the caller can fall back. */
async function askDrCure({ message, locale, history, triage }) {
  const ai = getAiClient();
  if (!ai) return null;
  const contents = buildContents(message, history);
  for (const model of aiModelCandidates()) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction: systemInstruction(locale, triage),
          temperature: 0.4,
          maxOutputTokens: 700,
          abortSignal: AbortSignal.timeout(20000),
        },
      });
      const text = (response?.text || "").trim();
      if (text) return { text, model };
      console.warn(`[Dr.Cure] model ${model} returned an empty reply; trying next.`);
    } catch (err) {
      const status = err?.status || err?.code || "error";
      console.warn(`[Dr.Cure] model ${model} failed (${status}): ${String(err?.message || err).slice(0, 220)}`);
    }
  }
  return null;
}

/**
 * Stream a Dr. Cure reply token-by-token via onToken(chunk). Tries each
 * model in order; a failure BEFORE any token was emitted falls through to
 * the next model, a failure mid-stream returns the partial text (already
 * shown to the user) instead of restarting and duplicating content.
 * Returns { text, model } or null when no model produced anything. */
async function streamDrCure({ message, locale, history, triage, onToken, signal }) {
  const ai = getAiClient();
  if (!ai) return null;
  const contents = buildContents(message, history);
  for (const model of aiModelCandidates()) {
    let acc = "";
    let emitted = false;
    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction: systemInstruction(locale, triage, { leadShown: true }),
          temperature: 0.4,
          maxOutputTokens: 700,
          abortSignal: signal,
        },
      });
      for await (const chunk of stream) {
        if (signal?.aborted) return acc ? { text: acc, model } : null;
        const text = chunk?.text || "";
        if (!text) continue;
        acc += text;
        emitted = true;
        onToken(text);
      }
      if (acc.trim()) return { text: acc, model };
      console.warn(`[Dr.Cure] stream model ${model} produced no text; trying next.`);
    } catch (err) {
      if (signal?.aborted) return acc ? { text: acc, model } : null;
      const status = err?.status || err?.code || "error";
      console.warn(`[Dr.Cure] stream model ${model} failed (${status}): ${String(err?.message || err).slice(0, 220)}`);
      if (emitted) return { text: acc, model };
    }
  }
  return null;
}

async function fetchSuggestedDoctors(department) {
  try {
    return await doctors.find({
      specialty: department,
      verified: true,
      status: { $nin: ["suspended", "pending", "rejected"] },
    })
      .sort({ rating: -1 }).limit(3)
      .project({ name: 1, specialty: 1, location: 1, fee: 1, rating: 1, slug: 1, image: 1 }).toArray();
  } catch (err) {
    console.warn(`[Dr.Cure] specialist lookup failed: ${String(err?.message || err).slice(0, 220)}`);
    return [];
  }
}

function sanitizeHistory(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(-10)
    .map((h) => ({
      from: h?.from === "ai" ? "ai" : "user",
      text: String(h?.text || "").slice(0, 1000).trim(),
    }))
    .filter((h) => h.text);
}

/** Dr. Cure chat: Gemini when a Google AI key is configured, rule-based
 *  triage + real specialist suggestions always. Never 500s on AI errors. */
export function aiRoutes(app) {
  app.get("/api/ai/status", (_req, res) => {
    const configured = Boolean(googleApiKey());
    res.json({
      doctorName: DR_CURE_NAME,
      provider: "Google Gemini",
      configured,
      model: configured ? aiModelCandidates()[0] : null,
      source: configured ? "gemini" : "fallback",
    });
  });

  app.post("/api/ai/chat", asyncH(async (req, res) => {
    const message = String(req.body?.message || "").slice(0, 1000).trim();
    if (!message) return res.status(400).json({ error: "Please describe your symptoms or health question" });
    const locale = ["de", "bn"].includes(req.body?.locale) ? req.body.locale : "en";
    const triage = ruleTriage(message);

    let reply = null;
    let source = "fallback";
    let model = null;
    try {
      const live = await askDrCure({ message, locale, history: sanitizeHistory(req.body?.history), triage });
      if (live) { reply = live.text; source = "gemini"; model = live.model; }
    } catch (err) {
      console.warn(`[Dr.Cure] live reply failed, using rule-based fallback: ${String(err?.message || err).slice(0, 220)}`);
    }
    if (!reply) reply = fallbackReply(locale, triage);
    reply = ensureEmergencyLead(locale, reply, triage);

    const suggested = await fetchSuggestedDoctors(triage.department);

    res.json({
      doctorName: DR_CURE_NAME,
      reply,
      department: triage.department,
      urgency: URGENCY[locale][triage.urgencyKey],
      urgencyKey: triage.urgencyKey,
      doctors: suggested,
      disclaimer: DISCLAIMER[locale],
      source,
      model,
    });
  }));

  /** Streaming chat (SSE): `token` events carry reply chunks as they are
   *  generated, then a final `meta` event carries the same payload as
   *  POST /api/ai/chat (department, doctors, source, …) plus the full reply.
   *  Falls back to the rule-based reply (still streamed as one chunk) when
   *  Gemini is unavailable — never a 500 once streaming has begun. */
  app.post("/api/ai/chat/stream", async (req, res) => {
    const message = String(req.body?.message || "").slice(0, 1000).trim();
    if (!message) return res.status(400).json({ error: "Please describe your symptoms or health question" });
    const locale = ["de", "bn"].includes(req.body?.locale) ? req.body.locale : "en";
    const triage = ruleTriage(message);

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const send = (event, data) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    // NOTE: listen on res, not req — IncomingMessage 'close' fires as soon
    // as the request body is consumed, which would abort generation instantly.
    const onClose = () => controller.abort();
    res.on("close", onClose);

    let reply = "";
    let source = "fallback";
    let model = null;
    try {
      const live = await streamDrCure({
        message, locale, triage,
        history: sanitizeHistory(req.body?.history),
        signal: controller.signal,
        onToken: (chunk) => {
          if (triage.urgencyKey === "urgent" && !reply) {
            reply += EMERGENCY_LEAD[locale];
            send("token", { text: EMERGENCY_LEAD[locale] });
          }
          reply += chunk;
          send("token", { text: chunk });
        },
      });
      if (live?.text?.trim()) {
        // `reply` already holds exactly what was streamed (incl. any lead).
        reply = reply.trim() ? reply : live.text;
        source = "gemini";
        model = live.model;
      }
    } catch (err) {
      console.warn(`[Dr.Cure] streaming failed, using rule-based fallback: ${String(err?.message || err).slice(0, 220)}`);
    }
    clearTimeout(timer);
    res.off("close", onClose);

    if (!reply.trim()) {
      reply = ensureEmergencyLead(locale, fallbackReply(locale, triage), triage);
      send("token", { text: reply });
    } else {
      reply = ensureEmergencyLead(locale, reply, triage);
    }

    const suggested = controller.signal.aborted ? [] : await fetchSuggestedDoctors(triage.department);
    send("meta", {
      doctorName: DR_CURE_NAME,
      reply,
      department: triage.department,
      urgency: URGENCY[locale][triage.urgencyKey],
      urgencyKey: triage.urgencyKey,
      doctors: suggested,
      disclaimer: DISCLAIMER[locale],
      source,
      model,
      streamed: source === "gemini",
    });
    send("done", {});
    res.end();
  });
}
