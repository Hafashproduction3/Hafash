import { NextRequest, NextResponse } from 'next/server';
import { createCipheriv, randomBytes } from 'crypto';
import { adminDb, admin } from '@/lib/firebase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MODEL_VERSION = 'human-3.3.5-v1';
const MAX_PHOTOS_PER_REQUEST = 40;
const MAX_FACES_PER_PHOTO = 20;
const MAX_EMBEDDING_LENGTH = 2048;
const MAX_COORDINATE = 100000;

type FaceInput = {
  id: string;
  embedding: number[];
  box: [number, number, number, number];
  detectionScore: number;
};

type PhotoInput = {
  photoId: string;
  faces: FaceInput[];
};

function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, error: message }, { status });
}

function getEncryptionKey(): Buffer {
  const encoded = process.env.FACE_INDEX_ENCRYPTION_KEY;
  if (!encoded) throw new Error('FACE_INDEX_ENCRYPTION_KEY is not configured.');
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32) {
    throw new Error('FACE_INDEX_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return key;
}

function encryptJson(value: unknown, key: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return {
    algorithm: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function validatePhoto(input: unknown): input is PhotoInput {
  if (!input || typeof input !== 'object') return false;
  const photo = input as PhotoInput;
  if (typeof photo.photoId !== 'string' || !/^[\w-]{1,180}$/.test(photo.photoId)) return false;
  if (!Array.isArray(photo.faces) || photo.faces.length > MAX_FACES_PER_PHOTO) return false;

  return photo.faces.every((face) =>
    !!face &&
    typeof face.id === 'string' && face.id.length > 0 && face.id.length <= 100 &&
    Array.isArray(face.embedding) &&
    face.embedding.length > 0 && face.embedding.length <= MAX_EMBEDDING_LENGTH &&
    face.embedding.every((n) => Number.isFinite(n) && Math.abs(n) <= 10) &&
    Array.isArray(face.box) && face.box.length === 4 &&
    face.box.every((n) => Number.isFinite(n) && n >= 0 && n <= MAX_COORDINATE) &&
    Number.isFinite(face.detectionScore) && face.detectionScore >= 0 && face.detectionScore <= 1
  );
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!adminDb) return jsonError('Database is unavailable.', 503);

    const authorization = request.headers.get('authorization') || '';
    const token = authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    if (!token) return jsonError('Authentication required.', 401);

    let decoded: admin.auth.DecodedIdToken;
    try {
      decoded = await admin.auth().verifyIdToken(token);
    } catch {
      return jsonError('Your session is invalid. Please sign in again.', 401);
    }

    const { id: galleryId } = await context.params;
    if (!galleryId || galleryId.length > 180) return jsonError('Invalid gallery ID.', 400);

    const galleryRef = adminDb.collection('galleries').doc(galleryId);
    const gallerySnap = await galleryRef.get();
    if (!gallerySnap.exists) return jsonError('Gallery not found.', 404);

    const gallery = gallerySnap.data()!;
    if (gallery.userId !== decoded.uid) {
      return jsonError('Only the gallery owner can create its face index.', 403);
    }

    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.photos) || body.photos.length === 0) {
      return jsonError('A non-empty photos array is required.', 400);
    }
    if (body.photos.length > MAX_PHOTOS_PER_REQUEST) {
      return jsonError(`Send no more than ${MAX_PHOTOS_PER_REQUEST} photos per batch.`, 413);
    }
    if (!body.photos.every(validatePhoto)) {
      return jsonError('Invalid face-index batch payload.', 400);
    }

    const photos = body.photos as PhotoInput[];
    const uniquePhotoIds = new Set(photos.map((photo) => photo.photoId));
    if (uniquePhotoIds.size !== photos.length) {
      return jsonError('Duplicate photo IDs in one batch are not allowed.', 400);
    }

    // Verify every photo belongs to this gallery before accepting its descriptors.
    const photoRefs = photos.map((photo) => galleryRef.collection('photos').doc(photo.photoId));
    const photoSnaps = await adminDb.getAll(...photoRefs);
    if (photoSnaps.some((snap) => !snap.exists)) {
      return jsonError('One or more photos do not belong to this gallery.', 400);
    }

    const encryptionKey = getEncryptionKey();
    const batch = adminDb.batch();
    const now = admin.firestore.FieldValue.serverTimestamp();

    for (const photo of photos) {
      const faceRef = galleryRef.collection('faceIndexes').doc(photo.photoId);
      const encrypted = encryptJson(
        {
          modelVersion: MODEL_VERSION,
          faces: photo.faces.map((face) => ({
            id: face.id,
            embedding: face.embedding,
            box: face.box,
            detectionScore: face.detectionScore,
          })),
        },
        encryptionKey
      );

      batch.set(faceRef, {
        photoId: photo.photoId,
        modelVersion: MODEL_VERSION,
        faceCount: photo.faces.length,
        encrypted,
        updatedAt: now,
      });
    }

    batch.set(
      galleryRef.collection('faceIndexes').doc('_meta'),
      {
        modelVersion: MODEL_VERSION,
        status: 'processing',
        lastBatchAt: now,
        updatedAt: now,
        ownerId: decoded.uid,
      },
      { merge: true }
    );

    await batch.commit();

    return NextResponse.json({
      success: true,
      savedPhotos: photos.length,
      savedFaces: photos.reduce((total, photo) => total + photo.faces.length, 0),
      modelVersion: MODEL_VERSION,
    });
  } catch (error) {
    console.error('[FACE_INDEX_WRITE]', error);
    const message = error instanceof Error ? error.message : 'Face indexing failed.';
    if (message.includes('FACE_INDEX_ENCRYPTION_KEY')) {
      return jsonError('Face-index encryption is not configured on the server.', 500);
    }
    return jsonError('Could not save this face-index batch.', 500);
  }
}
