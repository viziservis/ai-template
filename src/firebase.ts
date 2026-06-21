import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";

const firebaseConfig = {
  apiKey: "AIzaSyCmtVz7_7bTQ9XjGpLINKDO3GAUjL90uHA",
  authDomain: "meddestek-c1929.firebaseapp.com",
  projectId: "meddestek-c1929",
  storageBucket: "meddestek-c1929.firebasestorage.app",
  messagingSenderId: "898947292200",
  appId: "1:898947292200:web:285f488497fbf73c19691d",
  measurementId: "G-8TT0NNGPDV"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
