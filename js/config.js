// Where the shared universe lives. These values are public by design (they
// appear in every Firebase web page); the database rules decide what anyone
// can read or write.
//
// VR_DB_URL     Voidreach's own Realtime Database (NOT Genesis Isles' or Firstlight's),
//               e.g. "https://voidreach-universe.europe-west1.firebasedatabase.app"
// FIREBASE      the Firebase web app settings (Project settings → General → Your apps)
//
// Leave VR_DB_URL empty to play the solo sandbox in this browser instead.
export const VR_DB_URL = 'https://voidreach-universe.europe-west1.firebasedatabase.app';
export const FIREBASE = {
  apiKey: 'AIzaSyB_Rp6tpf868dY22wiHar4v2bs7yFqjmLU', // the genesis-isles project's public web key
  authDomain: 'genesis-isles.firebaseapp.com',
  projectId: 'genesis-isles',
};
