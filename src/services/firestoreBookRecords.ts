import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { db } from '../firebase.ts';
import { handleFirestoreError, OperationType } from './firestoreConversations.ts';

export interface CloudUnlockedBookRecord {
  bookId: string;
  ownerId: string;
  unlockMethod: 'free_default' | 'admob_rewarded' | 'admin_free';
  rewardVerificationId: string;
  adUnitId: string;
  rewardItem: string;
  rewardAmount: number;
  ssvVerified: boolean;
  unlockedAtIso: string;
}

export interface CloudDownloadedBookRecord {
  bookId: string;
  ownerId: string;
  contentVersion: number;
  fileChecksum: string;
  downloadedAtIso: string;
  updatedAtIso: string;
}

function sanitizeBookId(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 64);
}

function timestampToIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function loadUserBookRecords(uid: string): Promise<{
  unlockedBookIds: string[];
  downloadedBooks: CloudDownloadedBookRecord[];
}> {
  const unlockedPath = `users/${uid}/unlockedBooks`;
  const downloadedPath = `users/${uid}/downloadedBooks`;

  let unlockedBookIds: string[] = [];
  let downloadedBooks: CloudDownloadedBookRecord[] = [];

  try {
    const unlockedSnap = await getDocs(
      query(collection(db, 'users', uid, 'unlockedBooks'), where('ownerId', '==', uid), limit(100))
    );
    unlockedBookIds = unlockedSnap.docs.map((d) => String(d.data().bookId || d.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, unlockedPath);
  }

  try {
    const downloadedSnap = await getDocs(
      query(collection(db, 'users', uid, 'downloadedBooks'), where('ownerId', '==', uid), limit(100))
    );
    downloadedBooks = downloadedSnap.docs.map((d) => {
      const data = d.data();
      return {
        bookId: String(data.bookId || d.id),
        ownerId: String(data.ownerId || uid),
        contentVersion: Number(data.contentVersion || 1),
        fileChecksum: String(data.fileChecksum || ''),
        downloadedAtIso: timestampToIso(data.downloadedAt),
        updatedAtIso: timestampToIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, downloadedPath);
  }

  return { unlockedBookIds, downloadedBooks };
}

export async function saveBookUnlockToFirestore(params: {
  uid: string;
  bookId: string;
  unlockMethod: 'free_default' | 'admob_rewarded' | 'admin_free';
  rewardVerificationId: string;
  adUnitId: string;
  rewardItem: string;
  rewardAmount: number;
  ssvVerified: boolean;
}): Promise<void> {
  const safeBookId = sanitizeBookId(params.bookId);
  if (!safeBookId) return;

  const docPath = `users/${params.uid}/unlockedBooks/${safeBookId}`;
  const docRef = doc(db, 'users', params.uid, 'unlockedBooks', safeBookId);

  try {
    const existing = await getDoc(docRef);
    if (existing.exists()) {
      return; // unlockedBooks records are immutable once granted
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  try {
    await setDoc(docRef, {
      bookId: safeBookId,
      ownerId: params.uid,
      unlockMethod: params.unlockMethod,
      rewardVerificationId: params.rewardVerificationId.slice(0, 128) || 'verified_reward',
      adUnitId: params.adUnitId.slice(0, 64),
      rewardItem: params.rewardItem.slice(0, 64) || 'book_unlock',
      rewardAmount: Math.max(0, Math.min(10000, Math.round(params.rewardAmount))),
      ssvVerified: Boolean(params.ssvVerified),
      unlockedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function saveBookDownloadToFirestore(params: {
  uid: string;
  bookId: string;
  contentVersion: number;
  fileChecksum: string;
  isFreeBook?: boolean;
}): Promise<void> {
  const safeBookId = sanitizeBookId(params.bookId);
  if (!safeBookId) return;

  // Ensure Firestore security rule precondition: Genesis or an existing unlockedBooks record
  if (safeBookId !== 'genesis' && params.isFreeBook) {
    await saveBookUnlockToFirestore({
      uid: params.uid,
      bookId: safeBookId,
      unlockMethod: 'admin_free',
      rewardVerificationId: `admin_free_${safeBookId}`,
      adUnitId: '',
      rewardItem: 'free_book',
      rewardAmount: 0,
      ssvVerified: false,
    });
  }

  const docPath = `users/${params.uid}/downloadedBooks/${safeBookId}`;
  const docRef = doc(db, 'users', params.uid, 'downloadedBooks', safeBookId);

  let alreadyExists = false;
  try {
    const snap = await getDoc(docRef);
    alreadyExists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }

  const safeVersion = Math.max(1, Math.min(100000, Math.round(params.contentVersion)));
  const safeChecksum = (params.fileChecksum || 'checksum_verified').slice(0, 128);

  if (alreadyExists) {
    try {
      await updateDoc(docRef, {
        contentVersion: safeVersion,
        fileChecksum: safeChecksum,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
  } else {
    try {
      await setDoc(docRef, {
        bookId: safeBookId,
        ownerId: params.uid,
        contentVersion: safeVersion,
        fileChecksum: safeChecksum,
        downloadedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }
  }
}
