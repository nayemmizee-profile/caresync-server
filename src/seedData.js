import { slugify, doctors, slots } from "./core.js";

const SEED_DOCTORS = [
  { name: "Dr. Maya Rahman", specialty: "Cardiology", location: "Dhaka", fee: 1500, rating: 4.9, reviews: 214, experience: "12 years", experienceYears: 12, clinic: "Square Hospital, Panthapath", license: "BMDC A-48213", bio: "Interventional cardiologist specialising in hypertension, heart failure and preventive cardiac care. Fellow of the Bangladesh Cardiac Society.", image: "https://randomuser.me/api/portraits/women/44.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Tanvir Ahmed", specialty: "Cardiology", location: "Chattogram", fee: 1200, rating: 4.8, reviews: 167, experience: "9 years", experienceYears: 9, clinic: "Chattogram Medical Centre", license: "BMDC A-39104", bio: "Expert in echocardiography, ECG stress testing and long-term cardiac risk management for adults and elderly patients.", image: "https://randomuser.me/api/portraits/men/32.jpg", languages: ["English", "Bangla", "Chittagonian"] },
  { name: "Dr. Arif Hasan", specialty: "Neurology", location: "Dhaka", fee: 1600, rating: 4.8, reviews: 189, experience: "15 years", experienceYears: 15, clinic: "Popular Diagnostics, Dhanmondi", license: "BMDC A-27458", bio: "Neurologist treating migraine, epilepsy, stroke recovery and movement disorders with evidence-based neuroimaging plans.", image: "https://randomuser.me/api/portraits/men/54.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Sharmin Akter", specialty: "Neurology", location: "Sylhet", fee: 1100, rating: 4.7, reviews: 98, experience: "8 years", experienceYears: 8, clinic: "Sylhet Women's Medical College Hospital", license: "BMDC A-51930", bio: "Focuses on headache disorders, vertigo and pediatric neurology referrals, with careful medicine reconciliation.", image: "https://randomuser.me/api/portraits/women/68.jpg", languages: ["English", "Bangla", "Sylheti"] },
  { name: "Dr. Nabila Karim", specialty: "Pediatrics", location: "Dhaka", fee: 900, rating: 4.9, reviews: 241, experience: "10 years", experienceYears: 10, clinic: "Bangladesh Specialised Hospital", license: "BMDC A-44217", bio: "Pediatrician for newborn care, vaccination schedules, nutrition and common childhood infections. Gentle, parent-friendly consultations.", image: "https://randomuser.me/api/portraits/women/33.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Imran Chowdhury", specialty: "Pediatrics", location: "Rajshahi", fee: 800, rating: 4.6, reviews: 112, experience: "7 years", experienceYears: 7, clinic: "Rajshahi Medical College Hospital", license: "BMDC A-61052", bio: "Child health specialist covering growth monitoring, asthma management and adolescent health checks.", image: "https://randomuser.me/api/portraits/men/75.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Farhana Islam", specialty: "Dermatology", location: "Dhaka", fee: 1000, rating: 4.8, reviews: 176, experience: "11 years", experienceYears: 11, clinic: "Ibn Sina Diagnostics, Uttara", license: "BMDC A-33781", bio: "Dermatologist for acne, eczema, fungal infections and skin allergy care, including patch-testing guidance.", image: "https://randomuser.me/api/portraits/women/21.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Kamrul Hasan", specialty: "Dermatology", location: "Khulna", fee: 850, rating: 4.5, reviews: 87, experience: "6 years", experienceYears: 6, clinic: "Khulna City Medical Hospital", license: "BMDC A-58744", bio: "Treats hair-loss disorders, pigmentation issues and chronic skin conditions with staged treatment plans.", image: "https://randomuser.me/api/portraits/men/22.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Rezaul Karim", specialty: "Orthopedics", location: "Dhaka", fee: 1400, rating: 4.7, reviews: 154, experience: "14 years", experienceYears: 14, clinic: "National Institute of Traumatology & Orthopedics", license: "BMDC A-22906", bio: "Orthopedic surgeon for joint pain, sports injuries and fracture management, with physiotherapy-led rehabilitation plans.", image: "https://randomuser.me/api/portraits/men/85.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Tasnimul Haque", specialty: "Orthopedics", location: "Barishal", fee: 1000, rating: 4.6, reviews: 73, experience: "8 years", experienceYears: 8, clinic: "Barishal General Hospital", license: "BMDC A-49382", bio: "Specialises in knee and shoulder pain, osteoporosis screening and post-fracture follow-up care.", image: "https://randomuser.me/api/portraits/men/41.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Shamsul Alam", specialty: "General Medicine", location: "Dhaka", fee: 700, rating: 4.7, reviews: 268, experience: "16 years", experienceYears: 16, clinic: "Labaid Diagnostic Centre, Mirpur", license: "BMDC A-18039", bio: "Family physician managing fever, diabetes follow-up, hypertension and gastrointestinal complaints for all ages.", image: "https://randomuser.me/api/portraits/men/52.jpg", languages: ["English", "Bangla"] },
  { name: "Dr. Nusrat Jahan", specialty: "General Medicine", location: "Chattogram", fee: 650, rating: 4.8, reviews: 203, experience: "9 years", experienceYears: 9, clinic: "CSCR Hospital, Chattogram", license: "BMDC A-45621", bio: "Internist focused on preventive health screening, thyroid care and lifestyle-linked chronic disease management.", image: "https://randomuser.me/api/portraits/women/56.jpg", languages: ["English", "Bangla"] },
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
    { name: "Dr. Rashed Mahmud", slug: "dr-rashed-mahmud", specialty: "Cardiology", location: "Dhaka", fee: 1300, rating: 0, reviews: 0, experience: "5 years", experienceYears: 5, clinic: "Evercare Hospital", license: "BMDC A-70215", bio: "New applicant — awaiting credential review.", image: "", languages: ["English", "Bangla"], ownerId: null, verified: false, status: "pending", createdAt: new Date() },
    { name: "Dr. Priya Sarker", slug: "dr-priya-sarker", specialty: "General Medicine", location: "Cumilla", fee: 600, rating: 0, reviews: 0, experience: "4 years", experienceYears: 4, clinic: "Cumilla Medical Centre", license: "BMDC A-73390", bio: "New applicant — awaiting credential review.", image: "", languages: ["English", "Bangla"], ownerId: null, verified: false, status: "pending", createdAt: new Date() },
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
