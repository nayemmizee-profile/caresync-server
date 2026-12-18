import { doctors, asyncH } from "../core.js";

const TRIAGE_RULES = [
  { dept: "Kardiologie", keys: ["chest pain", "heart", "palpitation", "cardiac", "blood pressure", "cholesterol", "breathless", "shortness of breath", "ecg", "brustschmerz", "herz", "bluthochdruck", "atemnot"] },
  { dept: "Neurologie", keys: ["headache", "migraine", "seizure", "numbness", "tingling", "stroke", "tremor", "memory", "dizziness", "vertigo", "epilepsy", "kopfschmerz", "schwindel", "taubheitsgefühl", "krampf"] },
  { dept: "Pädiatrie", keys: ["child", "baby", "infant", "toddler", "my son", "my daughter", "pediatric", "vaccin", "kind", "baby", "säugling", "kleinkind", "impfung"] },
  { dept: "Dermatologie", keys: ["skin", "rash", "acne", "eczema", "hair fall", "allergy", "itch", "psoriasis", "mole", "fungal", "haut", "ausschlag", "juckreiz", "haarausfall"] },
  { dept: "Orthopädie", keys: ["joint", "knee", "back pain", "fracture", "bone", "sprain", "arthritis", "shoulder", "neck pain", "osteo", "gelenk", "knie", "rückenschmerz", "knochenbruch"] },
  { dept: "Allgemeinmedizin", keys: ["fever", "cough", "cold", "stomach", "diarrhea", "vomiting", "weakness", "infection", "flu", "head cold", "digest", "fieber", "husten", "durchfall", "erkältung"] },
];
const EMERGENCY_KEYS = ["chest pain", "cannot breathe", "can't breathe", "severe bleeding", "unconscious", "stroke", "suicid", "seizure", "heart attack", "brustschmerz", "atemnot", "bewusstlos", "schlaganfall", "herzinfarkt", "starke blutung"];
const DISCLAIMER = {
  en: "Live Doctor AI gives general information only and does not replace professional medical advice, diagnosis or treatment. If your symptoms are severe or sudden, go to the nearest emergency department (Notaufnahme) or call 112.",
  de: "Live Doctor KI liefert nur allgemeine Informationen und ersetzt keine professionelle medizinische Beratung, Diagnose oder Behandlung. Bei starken oder plötzlichen Symptomen gehen Sie in die nächste Notaufnahme oder rufen Sie 112 an.",
};
const URGENCY = {
  en: { urgent: "Urgent — seek emergency care now", routine: "Routine — book a consultation" },
  de: { urgent: "Dringend — jetzt Notaufnahme aufsuchen", routine: "Normal — Beratung buchen" },
};
function fallbackReply(locale, triage) {
  if (locale === "de") {
    return triage.urgencyKey === "urgent"
      ? `Aufgrund Ihrer Beschreibung ist dies dringend — bitte gehen Sie sofort in die nächste Notaufnahme oder rufen Sie 112 an. Nach der Notfallversorgung kann ein ${triage.department}-Facharzt bei der Nachsorge helfen.`
      : `Basierend auf Ihren Symptomen ist ein ${triage.department}-Facharzt der sinnvolle nächste Schritt. Ein Arzt kann Sie untersuchen, Tests anordnen und die Ursache bestätigen. Durchsuchen Sie unten geprüfte ${triage.department}-Fachärzte oder buchen Sie einen Termin.`;
  }
  return triage.urgencyKey === "urgent"
    ? `Based on what you described, this needs urgent attention — please go to the nearest emergency department (Notaufnahme) or call 112 now. After emergency care, a ${triage.department} specialist can help with follow-up.`
    : `Based on your symptoms, consulting a ${triage.department} specialist is a sensible next step. A doctor can examine you, order any tests, and confirm the cause. Browse verified ${triage.department} specialists below or book a slot when ready.`;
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

/** AI Health Assistant: Gemini when GEMINI_API_KEY is set, rule-based triage + real specialist suggestions always. */
export function aiRoutes(app) {
  app.post("/api/ai/chat", asyncH(async (req, res) => {
    const message = String(req.body?.message || "").slice(0, 1000).trim();
    if (!message) return res.status(400).json({ error: "Please describe your symptoms or health question" });
    const locale = req.body?.locale === "de" ? "de" : "en";
    const triage = ruleTriage(message);
    let reply = null;
    if (process.env.GEMINI_API_KEY) {
      try {
        const prompt = locale === "de"
          ? `Du bist der KI-Gesundheitsassistent von Live Doctor. Antworte auf Deutsch. Gib vorsichtige allgemeine Triage-Informationen (keine Diagnose), schlage einen wahrscheinlichen Fachbereich vor und sage, wann dringende Hilfe nötig ist. Maximal 130 Wörter. Nutzer: "${message}"`
          : `You are Live Doctor's AI health assistant. Give cautious, general triage information (not a diagnosis), suggest a likely department, and advise when to seek urgent care. Keep it under 130 words. User: "${message}"`;
        for (const model of ["gemini-2.0-flash", "gemini-1.5-flash"]) {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
            signal: AbortSignal.timeout(15000),
          });
          const data = await r.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) { reply = text; break; }
        }
      } catch { /* fall through to rule-based reply */ }
    }
    if (!reply) reply = fallbackReply(locale, triage);
    const suggested = await doctors.find({ specialty: triage.department, verified: true, status: { $ne: "suspended" } })
      .sort({ rating: -1 }).limit(3)
      .project({ name: 1, specialty: 1, location: 1, fee: 1, rating: 1, slug: 1, image: 1 }).toArray();
    res.json({ reply, department: triage.department, urgency: URGENCY[locale][triage.urgencyKey], doctors: suggested, disclaimer: DISCLAIMER[locale] });
  }));
}
