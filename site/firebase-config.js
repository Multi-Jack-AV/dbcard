// Firebase Web App configuration for dbcard.page
// Paste your Firebase project's web app config from Firebase Console -> Project Settings -> Your Apps
export const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: "",
};

// Admin email authorized to create, edit, and delete any client card at dbcard.page/admin
// IMPORTANT: Must match the admin email in firestore.rules
export const ADMIN_EMAIL = "jackson@multi-jack.tech";

export function isFirebaseConfigured() {
  return Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId && FIREBASE_CONFIG.authDomain);
}
