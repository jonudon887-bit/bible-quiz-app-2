import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db } from '@/firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface CloudConversationSummary {
  conversationId: string;
  ownerId: string;
  title: string;
  bookId: string;
  messageCount: number;
  lastMessagePreview: string;
  updatedAtIso: string;
}

export interface CloudChatMessageRecord {
  messageId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  provider?: string;
  model?: string;
  createdAtIso: string;
}

function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  return cleaned.length >= 3 ? cleaned : `id_${Date.now()}`;
}

function timestampToIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function listUserConversations(uid: string): Promise<CloudConversationSummary[]> {
  const path = `users/${uid}/conversations`;
  try {
    const colRef = collection(db, 'users', uid, 'conversations');
    const q = query(colRef, where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    const items: CloudConversationSummary[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        conversationId: String(data.conversationId || d.id),
        ownerId: String(data.ownerId || uid),
        title: String(data.title || 'Bible Study'),
        bookId: String(data.bookId || ''),
        messageCount: Number(data.messageCount || 0),
        lastMessagePreview: String(data.lastMessagePreview || ''),
        updatedAtIso: timestampToIso(data.updatedAt),
      };
    });
    return items.sort(
      (a, b) => new Date(b.updatedAtIso).getTime() - new Date(a.updatedAtIso).getTime()
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadConversationMessages(
  uid: string,
  conversationId: string
): Promise<CloudChatMessageRecord[]> {
  const safeConvId = sanitizeFirestoreId(conversationId);
  const path = `users/${uid}/conversations/${safeConvId}/messages`;
  try {
    const msgColRef = collection(db, 'users', uid, 'conversations', safeConvId, 'messages');
    const q = query(msgColRef, where('ownerId', '==', uid), limit(200));
    const snap = await getDocs(q);
    const rows: CloudChatMessageRecord[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        messageId: String(data.messageId || d.id),
        ownerId: String(data.ownerId || uid),
        role: data.role === 'user' ? 'user' : 'assistant',
        content: String(data.content || ''),
        provider: typeof data.provider === 'string' ? data.provider : undefined,
        model: typeof data.model === 'string' ? data.model : undefined,
        createdAtIso: timestampToIso(data.createdAt),
      };
    });
    return rows.sort(
      (a, b) => new Date(a.createdAtIso).getTime() - new Date(b.createdAtIso).getTime()
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveConversationTurn(params: {
  uid: string;
  conversationId: string;
  isNewConversation: boolean;
  title: string;
  bookId: string;
  totalMessageCount: number;
  userMessage: { id: string; content: string };
  assistantMessage: { id: string; content: string; provider: string; model: string };
}): Promise<void> {
  const safeConvId = sanitizeFirestoreId(params.conversationId);
  const convPath = `users/${params.uid}/conversations/${safeConvId}`;
  const convRef = doc(db, 'users', params.uid, 'conversations', safeConvId);

  const cleanTitle = (params.title || 'Bible Study').trim().slice(0, 120) || 'Bible Study';
  const cleanBookId = (params.bookId || '').trim().slice(0, 64);
  const preview = params.assistantMessage.content.trim().slice(0, 240);

  if (params.isNewConversation) {
    try {
      await setDoc(convRef, {
        conversationId: safeConvId,
        ownerId: params.uid,
        title: cleanTitle,
        bookId: cleanBookId,
        messageCount: Math.min(1000, Math.max(1, params.totalMessageCount)),
        lastMessagePreview: preview,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, convPath);
    }
  } else {
    try {
      await updateDoc(convRef, {
        title: cleanTitle,
        bookId: cleanBookId,
        messageCount: Math.min(1000, Math.max(1, params.totalMessageCount)),
        lastMessagePreview: preview,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, convPath);
    }
  }

  const userMsgId = sanitizeFirestoreId(params.userMessage.id);
  const userMsgPath = `${convPath}/messages/${userMsgId}`;
  try {
    await setDoc(
      doc(db, 'users', params.uid, 'conversations', safeConvId, 'messages', userMsgId),
      {
        messageId: userMsgId,
        ownerId: params.uid,
        role: 'user',
        content: params.userMessage.content.trim().slice(0, 16000),
        createdAt: serverTimestamp(),
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, userMsgPath);
  }

  const aiMsgId = sanitizeFirestoreId(params.assistantMessage.id);
  const aiMsgPath = `${convPath}/messages/${aiMsgId}`;
  try {
    await setDoc(
      doc(db, 'users', params.uid, 'conversations', safeConvId, 'messages', aiMsgId),
      {
        messageId: aiMsgId,
        ownerId: params.uid,
        role: 'assistant',
        content: params.assistantMessage.content.trim().slice(0, 16000),
        provider: params.assistantMessage.provider.slice(0, 32),
        model: params.assistantMessage.model.slice(0, 128),
        createdAt: serverTimestamp(),
      }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, aiMsgPath);
  }
}

export async function deleteUserConversation(
  uid: string,
  conversationId: string
): Promise<void> {
  const safeConvId = sanitizeFirestoreId(conversationId);
  const convPath = `users/${uid}/conversations/${safeConvId}`;
  try {
    const msgColRef = collection(db, 'users', uid, 'conversations', safeConvId, 'messages');
    const q = query(msgColRef, where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
    await deleteDoc(doc(db, 'users', uid, 'conversations', safeConvId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convPath);
  }
}
