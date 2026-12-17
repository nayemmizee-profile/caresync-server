import { slugify, doctors, slots } from "./core.js";

// German specialist catalogue — fees in EUR, Approbation (medical licence) via the Ärztekammer.
const SEED_DOCTORS = [
  { name: "Dr. med. Lena Fischer", specialty: "Kardiologie", location: "Berlin", fee: 180, rating: 4.9, reviews: 214, experience: "12 years", experienceYears: 12, clinic: "Charité – Universitätsmedizin Berlin", license: "Approbation · Ärztekammer Berlin", bio: "Interventional cardiologist specialising in hypertension, heart failure and preventive cardiac care. Fellow of the German Cardiac Society (DGK).", image: "https://randomuser.me/api/portraits/women/44.jpg", languages: ["Deutsch", "English"], live: true, liveSince: new Date() },
  { name: "Dr. med. Maximilian Braun", specialty: "Kardiologie", location: "München", fee: 150, rating: 4.8, reviews: 167, experience: "9 years", experienceYears: 9, clinic: "Helios Klinikum München", license: "Approbation · Bayerische Landesärztekammer", bio: "Expert in echocardiography, ECG stress testing and long-term cardiac risk management for adults and elderly patients.", image: "https://randomuser.me/api/portraits/men/32.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Sophie Schneider", specialty: "Neurologie", location: "Berlin", fee: 170, rating: 4.8, reviews: 189, experience: "15 years", experienceYears: 15, clinic: "Vivantes Klinikum Neukölln", license: "Approbation · Ärztekammer Berlin", bio: "Neurologist treating migraine, epilepsy, stroke recovery and movement disorders with evidence-based neuroimaging plans.", image: "https://randomuser.me/api/portraits/women/68.jpg", languages: ["Deutsch", "English"], live: true, liveSince: new Date() },
  { name: "Dr. med. Lukas Weber", specialty: "Neurologie", location: "Hamburg", fee: 140, rating: 4.7, reviews: 98, experience: "8 years", experienceYears: 8, clinic: "Asklepios Klinik Hamburg-Altona", license: "Approbation · Ärztekammer Hamburg", bio: "Focuses on headache disorders, vertigo and movement-disorder follow-up, with careful medicine reconciliation.", image: "https://randomuser.me/api/portraits/men/54.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Mia Hoffmann", specialty: "Pädiatrie", location: "Köln", fee: 95, rating: 4.9, reviews: 241, experience: "10 years", experienceYears: 10, clinic: "Uniklinik Köln", license: "Approbation · Ärztekammer Nordrhein", bio: "Pediatrician for newborn care, vaccination schedules (U-Untersuchungen), nutrition and common childhood infections. Gentle, parent-friendly consultations.", image: "https://randomuser.me/api/portraits/women/33.jpg", languages: ["Deutsch", "English"], live: true, liveSince: new Date() },
  { name: "Dr. med. Jonas Richter", specialty: "Pädiatrie", location: "Stuttgart", fee: 85, rating: 4.6, reviews: 112, experience: "7 years", experienceYears: 7, clinic: "Diakonie Klinikum Stuttgart", license: "Approbation · Landesärztekammer Baden-Württemberg", bio: "Child health specialist covering growth monitoring, asthma management and adolescent health checks.", image: "https://randomuser.me/api/portraits/men/75.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Anna Klein", specialty: "Dermatologie", location: "München", fee: 110, rating: 4.8, reviews: 176, experience: "11 years", experienceYears: 11, clinic: "Helios Klinikum München", license: "Approbation · Bayerische Landesärztekammer", bio: "Dermatologist for acne, eczema, fungal infections and skin allergy care, including patch-testing guidance.", image: "https://randomuser.me/api/portraits/women/21.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Paul Wolf", specialty: "Dermatologie", location: "Leipzig", fee: 90, rating: 4.5, reviews: 87, experience: "6 years", experienceYears: 6, clinic: "Universitätsklinikum Leipzig", license: "Approbation · Sächsische Landesärztekammer", bio: "Treats hair-loss disorders, pigmentation issues and chronic skin conditions with staged treatment plans.", image: "https://randomuser.me/api/portraits/men/22.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Laura Neumann", specialty: "Orthopädie", location: "Frankfurt am Main", fee: 160, rating: 4.7, reviews: 154, experience: "14 years", experienceYears: 14, clinic: "Universitätsklinikum Frankfurt", license: "Approbation · Landesärztekammer Hessen", bio: "Orthopedic surgeon for joint pain, sports injuries and fracture management, with physiotherapy-led rehabilitation plans.", image: "https://randomuser.me/api/portraits/women/56.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Tim Schwarz", specialty: "Orthopädie", location: "Düsseldorf", fee: 130, rating: 4.6, reviews: 73, experience: "8 years", experienceYears: 8, clinic: "Universitätsklinikum Düsseldorf", license: "Approbation · Ärztekammer Nordrhein", bio: "Specialises in knee and shoulder pain, osteoporosis screening and post-fracture follow-up care.", image: "https://randomuser.me/api/portraits/men/41.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Julia Zimmermann", specialty: "Allgemeinmedizin", location: "Berlin", fee: 75, rating: 4.7, reviews: 268, experience: "16 years", experienceYears: 16, clinic: "Vivantes MVZ Berlin", license: "Approbation · Ärztekammer Berlin", bio: "Family physician (Hausärztin) managing fever, diabetes follow-up, hypertension and gastrointestinal complaints for all ages.", image: "https://randomuser.me/api/portraits/women/65.jpg", languages: ["Deutsch", "English"] },
  { name: "Dr. med. Felix Krüger", specialty: "Allgemeinmedizin", location: "Hamburg", fee: 70, rating: 4.8, reviews: 203, experience: "9 years", experienceYears: 9, clinic: "Asklepios MVZ Hamburg-Eppendorf", license: "Approbation · Ärztekammer Hamburg", bio: "Internist focused on preventive health screening (Check-up 35), thyroid care and lifestyle-linked chronic disease management.", image: "https://randomuser.me/api/portraits/men/52.jpg", languages: ["Deutsch", "English"], live: true, liveSince: new Date() },
];

export async function seedIfEmpty() {
  const count = await doctors.countDocuments();
  if (count) return { seeded: false, doctors: count, slots: 0 };
  const docs = SEED_DOCTORS.map((d) => ({
    ...d, slug: slugify(d.name), ownerId: null,
    verified: true, status: "approved", createdAt: new Date(),
  }));
  // two pending applications so the Admin verification queue has real work
  docs.push(
    { name: "Dr. med. Sarah Wagner", slug: "dr-med-sarah-wagner", specialty: "Kardiologie", location: "Berlin", fee: 165, rating: 0, reviews: 0, experience: "5 years", experienceYears: 5, clinic: "Deutsches Herzzentrum Berlin", license: "Approbation · Ärztekammer Berlin", bio: "New applicant — awaiting credential review.", image: "", languages: ["Deutsch", "English"], ownerId: null, verified: false, status: "pending", createdAt: new Date() },
    { name: "Dr. med. David Lehmann", slug: "dr-med-david-lehmann", specialty: "Allgemeinmedizin", location: "Hannover", fee: 65, rating: 0, reviews: 0, experience: "4 years", experienceYears: 4, clinic: "Medizinische Hochschule Hannover (extern)", license: "Approbation · Ärztekammer Niedersachsen", bio: "New applicant — awaiting credential review.", image: "", languages: ["Deutsch", "English"], ownerId: null, verified: false, status: "pending", createdAt: new Date() },
  );
  const inserted = await doctors.insertMany(docs);
  // demo slots for the next three days so booking works immediately
  const slotDocs = [];
  const times = [["10:00", "10:30"], ["11:00", "11:30"], ["17:00", "17:30"], ["18:00", "18:30"]];
  Object.values(inserted.insertedIds).slice(0, 12).forEach((id, i) => {
    const d = docs[i];
    for (let day = 1; day <= 3; day++) {
      const date = new Date(Date.now() + day * 86400000).toISOString().slice(0, 10);
      const [s, e] = times[(i + day) % times.length];
      slotDocs.push({
        doctorId: id.toString(), ownerId: null, doctorName: d.name, specialty: d.specialty,
        date, startTime: s, endTime: e, fee: d.fee, mode: (i + day) % 2 ? "Online" : "In-Person",
        active: true, createdAt: new Date(),
      });
    }
  });
  if (slotDocs.length) await slots.insertMany(slotDocs);
  return { seeded: true, doctors: docs.length, slots: slotDocs.length };
}
