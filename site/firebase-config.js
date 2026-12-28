// Firebase Web App configuration for dbcard.page (Project: dbcard-page)
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCQFoKez8Vmyu_YyVlo2g72-MTGX8nPTPI",
  authDomain: "dbcard-page.firebaseapp.com",
  projectId: "dbcard-page",
  storageBucket: "dbcard-page.firebasestorage.app",
  messagingSenderId: "239110593584",
  appId: "1:239110593584:web:8b909c0c29635bbb07a1f5",
};

// Admin emails authorized to manage all cards & production queue at dbcard.page/admin
// IMPORTANT: Keep in sync with isAdmin() in firestore.rules
export const ADMIN_EMAIL = "jackson@multi-jack.tech";
export const ADMIN_EMAILS = ["jackson@multi-jack.tech", "sal.paradise12583@gmail.com"];

export function isAdminEmail(email) {
  if (!email) return false;
  return ADMIN_EMAILS.includes(String(email).trim().toLowerCase());
}

export function isFirebaseConfigured() {
  return Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId && FIREBASE_CONFIG.authDomain);
}
