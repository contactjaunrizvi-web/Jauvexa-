import admin from "firebase-admin";

function initializeFirebaseAdmin() {
  if (admin.apps.length) return admin;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (raw) {
    let serviceAccount;
    try {
      serviceAccount = JSON.parse(raw);
    } catch {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.");
    }
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
    return admin;
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    admin.initializeApp({
      credential: admin.credential.applicationDefault()
    });
    return admin;
  }

  // On supported cloud platforms, Application Default Credentials may be available.
  try {
    admin.initializeApp({ credential: admin.credential.applicationDefault() });
    return admin;
  } catch {
    throw new Error(
      "Firebase Admin credentials missing. Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS in server/.env."
    );
  }
}

const firebaseAdmin = initializeFirebaseAdmin();
export const authAdmin = firebaseAdmin.auth();
export const db = firebaseAdmin.firestore();
export const FieldValue = firebaseAdmin.firestore.FieldValue;
