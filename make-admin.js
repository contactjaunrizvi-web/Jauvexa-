import "dotenv/config";
import { authAdmin } from "../src/firebase-admin.js";

const uid = process.argv[2];
if (!uid) {
  console.error("Usage: npm run make-admin -- FIREBASE_AUTH_UID");
  process.exit(1);
}

try {
  const user = await authAdmin.getUser(uid);
  await authAdmin.setCustomUserClaims(uid, {
    ...(user.customClaims || {}),
    admin: true
  });
  console.log(`Admin claim assigned to ${uid}. Sign out and sign in again.`);
  process.exit(0);
} catch (error) {
  console.error("Could not assign admin claim:", error.message);
  process.exit(1);
}
