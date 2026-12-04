
'use server';

import { getSubscriptionInfo } from '@/lib/subscription/status';
import { adminDb, admin } from '@/lib/firebase-admin';
import { storage } from '@/lib/storage/storage';
import { getStorageStats, clearStorageStatsCache } from '@/lib/storage/stats';
import { incrementStorageCounter } from '@/lib/storage/counters';
import type { MultipartCompletedPart } from '@/lib/storage/storage';

const R2_PUBLIC_URL =
  'https://cdn.hafash.pk';

const LEGACY_R2_HOST = 'pub-e2f68400ff8d4c72ae59bfb07178b8a2.r2.dev';

function getPublicUrl(key: string | null | undefined): string {
  if (!key) return '';

  if (key.startsWith('http://') || key.startsWith('https://')) {
    try {
      const url = new URL(key);
      if (url.hostname === LEGACY_R2_HOST) {
        url.protocol = 'https:';
        url.host = 'cdn.hafash.pk';
      }
      return url.toString();
    } catch {
      return key;
    }
  }

  return `${R2_PUBLIC_URL}/${key}`;
}

// Signed URL cache (6 din tak)
const signedUrlCache = new Map<string, { url: string; expires: number }>();
const CACHE_TTL = 6 * 24 * 60 * 60 * 1000;

/**
 * Upload permission check.
 */
async function checkUploadPermission(
  userId: string,
  fileSize: number,
  galleryId?: string
) {
  if (!adminDb || !admin) {
    return {
      success: false as const,
      error: 'Database infrastructure offline.',
    };
  }

  if (!userId || !Number.isFinite(fileSize) || fileSize <= 0) {
    return { success: false as const, error: 'Invalid upload details.' };
  }

  // Portfolio uploads bypass
  if (galleryId === 'portfolio') {
    return { success: true as const };
  }

  const userRef = adminDb.collection('users').doc(userId);
  const userSnap = await userRef.get();

  if (!userSnap.exists) {
    return { success: false as const, error: 'User profile not found.' };
  }

  const rawData = userSnap.data() || {};

  if (rawData.isSuspended === true) {
    return {
      success: false as const,
      error:
        'Your account has been suspended due to a terms violation. Please contact support.',
    };
  }

  const subscriptionStatus =
    rawData.subscriptionStatus ||
    (rawData.subscriptionNextRenewal &&
    new Date(rawData.subscriptionNextRenewal) > new Date()
      ? 'active'
      : rawData.subscriptionStatus);

  const userData = {
    ...rawData,
    email: rawData.email || null,
    userEmail: rawData.userEmail || null,
    photographerEmail: rawData.photographerEmail || null,
    subscriptionStatus,
  };

  const subscription = getSubscriptionInfo(userData);
  const isLocationOwner = rawData.role === 'location-owner';
  const hasCustomStorage =
    rawData.customStorageLimitGb !== undefined &&
    rawData.customStorageLimitGb !== null;

  if (!isLocationOwner && !hasCustomStorage && subscription.state !== 'active') {
    return {
      success: false as const,
      error:
        subscription.state === 'grace'
          ? 'Your subscription has expired. Please renew your plan.'
          : 'Your subscription is inactive. Please complete payment.',
    };
  }

  if (!isLocationOwner) {
    const stats = await getStorageStats(userId);
    const incomingSizeGb = fileSize / (1024 * 1024 * 1024);

    if (stats.usedGb + incomingSizeGb > stats.totalGb) {
      return {
        success: false as const,
        error: `Storage quota exceeded. Your ${stats.planName} plan limit is ${stats.totalGb}GB.`,
      };
    }
  }

  return { success: true as const };
}

function validateMultipartKey(
  userId: string,
  galleryId: string,
  key: string
): boolean {
  if (!userId || !galleryId || !key) return false;

  const expectedPrefix = `uploads/${userId}/${galleryId}/`;

  return (
    key.startsWith(expectedPrefix) &&
    !key.includes('..') &&
    !key.startsWith('/') &&
    !key.includes('\\')
  );
}

/**
 * Internal URL generator.
 */
async function generateUploadUrl(
  userId: string,
  galleryId: string,
  fileName: string,
  contentType: string
): Promise<{ uploadUrl: string; key: string }> {
  const fileId = crypto.randomUUID();
  const extension = fileName.split('.').pop() || 'bin';

  const safeExtension = /^[a-zA-Z0-9]{1,10}$/.test(extension)
    ? extension
    : 'bin';

  const key = `uploads/${userId}/${galleryId}/${fileId}.${safeExtension}`;
  const uploadUrl = await storage.getSignedUploadUrl(key, contentType, 300);

  return { uploadUrl, key };
}

/**
 * Request a normal single-request upload URL.
 */
export async function requestUploadUrl({
  userId,
  galleryId,
  fileName,
  contentType,
  fileSize,
}: {
  userId: string;
  galleryId: string;
  fileName: string;
  contentType: string;
  fileSize: number;
}) {
  if (!adminDb) {
    return { success: false, error: 'Database infrastructure offline.' };
  }

  try {
    const permission = await checkUploadPermission(userId, fileSize, galleryId);
    if (!permission.success) return permission;

    if (contentType && contentType.startsWith('video/')) {
      const userSnap = await adminDb.collection('users').doc(userId).get();
      const userData = userSnap.data();

      if (userData?.featureOverrides?.allowVideoUpload === false) {
        return {
          success: false,
          error: 'Video uploads are disabled for this account by the admin.',
        };
      }
    }

    const { uploadUrl, key } = await generateUploadUrl(
      userId,
      galleryId,
      fileName,
      contentType
    );

    return { success: true, uploadUrl, key };
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Internal error.';

    console.error('[DEBUG] Upload auth failure:', error);

    return { success: false, error: message };
  }
}

/**
 * Request upload URLs for multiple files.
 */
export async function requestUploadUrls({
  userId,
  galleryId,
  files,
}: {
  userId: string;
  galleryId: string;
  files: Array<{
    id?: string;
    fileName?: string;
    contentType?: string;
    fileSize?: number;
    name?: string;
    type?: string;
    size?: number;
  }>;
}) {
  if (!Array.isArray(files) || files.length === 0 || files.length > 100) {
    return {
      success: false,
      error: 'Invalid file list. Maximum 100 files per request.',
      results: [],
    };
  }

  const normalized = files.map((f) => ({
    id: f.id || '',
    fileName: f.fileName || f.name || '',
    contentType: f.contentType || f.type || 'application/octet-stream',
    fileSize: f.fileSize ?? f.size ?? 0,
  }));

  const totalSize = normalized.reduce((sum, f) => sum + f.fileSize, 0);

  const permission = await checkUploadPermission(
    userId,
    totalSize,
    galleryId
  );

  if (!permission.success) {
    return {
      success: false,
      error: permission.error,
      results: normalized.map((f) => ({
        id: f.id,
        success: false,
        error: permission.error,
      })),
    };
  }

  const hasVideo = normalized.some((f) =>
    f.contentType.startsWith('video/')
  );

  if (hasVideo && adminDb) {
    const userSnap = await adminDb.collection('users').doc(userId).get();
    const userData = userSnap.data();

    if (userData?.featureOverrides?.allowVideoUpload === false) {
      return {
        success: false,
        error: 'Video uploads are disabled for this account by the admin.',
        results: normalized.map((f) => ({
          id: f.id,
          success: false,
          error: 'Video uploads disabled.',
        })),
      };
    }
  }

  const results = await Promise.all(
    normalized.map(async (file) => {
      try {
        const { uploadUrl, key } = await generateUploadUrl(
          userId,
          galleryId,
          file.fileName,
          file.contentType
        );

        return { id: file.id, success: true, uploadUrl, key };
      } catch (error: unknown) {
        return {
          id: file.id,
          success: false,
          error:
            error instanceof Error
              ? error.message
              : 'Upload URL request failed.',
        };
      }
    })
  );

  const failed = results.some((r) => !r.success);

  return {
    success: !failed,
    results,
    error: failed
      ? 'One or more upload URLs could not be generated.'
      : undefined,
  };
}

/**
 * Start a multipart upload for a large original file.
 */
export async function startMultipartUpload({
  userId,
  galleryId,
  fileName,
  contentType,
  fileSize,
}: {
  userId: string;
  galleryId: string;
  fileName: string;
  contentType: string;
  fileSize: number;
}) {
  if (!adminDb) {
    return { success: false, error: 'Database infrastructure offline.' };
  }

  try {
    if (
      !galleryId ||
      !fileName ||
      !contentType ||
      !Number.isFinite(fileSize) ||
      fileSize <= 0
    ) {
      return { success: false, error: 'Invalid multipart upload details.' };
    }

    const permission = await checkUploadPermission(userId, fileSize, galleryId);
    if (!permission.success) return permission;

    if (contentType && contentType.startsWith('video/')) {
      const userSnap = await adminDb.collection('users').doc(userId).get();
      const userData = userSnap.data();

      if (userData?.featureOverrides?.allowVideoUpload === false) {
        return {
          success: false,
          error: 'Video uploads are disabled for this account by the admin.',
        };
      }
    }

    const extension = fileName.split('.').pop() || 'bin';

    const safeExtension = /^[a-zA-Z0-9]{1,10}$/.test(extension)
      ? extension
      : 'bin';

    const key = `uploads/${userId}/${galleryId}/${crypto.randomUUID()}.${safeExtension}`;
    const uploadId = await storage.createMultipartUpload(key, contentType);

    return { success: true, key, uploadId };
  } catch (error: unknown) {
    console.error('[MULTIPART_START] Failed:', error);

    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not start multipart upload.',
    };
  }
}

/**
 * Get a presigned URL for one multipart chunk.
 */
export async function getMultipartPartUrl({
  userId,
  galleryId,
  key,
  uploadId,
  partNumber,
}: {
  userId: string;
  galleryId: string;
  key: string;
  uploadId: string;
  partNumber: number;
}) {
  try {
    if (!validateMultipartKey(userId, galleryId, key) || !uploadId) {
      return { success: false, error: 'Invalid multipart upload details.' };
    }

    if (
      !Number.isInteger(partNumber) ||
      partNumber < 1 ||
      partNumber > 10000
    ) {
      return { success: false, error: 'Invalid part number.' };
    }

    const url = await storage.getSignedUploadPartUrl(
      key,
      uploadId,
      partNumber,
      900
    );

    return { success: true, url };
  } catch (error: unknown) {
    console.error('[MULTIPART_PART_URL] Failed:', error);

    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Could not create part URL.',
    };
  }
}

/**
 * Complete a multipart upload after all parts are uploaded.
 */
export async function finishMultipartUpload({
  userId,
  galleryId,
  key,
  uploadId,
  parts,
}: {
  userId: string;
  galleryId: string;
  key: string;
  uploadId: string;
  parts: MultipartCompletedPart[];
}) {
  try {
    if (!validateMultipartKey(userId, galleryId, key) || !uploadId) {
      return { success: false, error: 'Invalid multipart upload details.' };
    }

    if (
      !Array.isArray(parts) ||
      parts.length === 0 ||
      parts.length > 10000 ||
      parts.some(
        (part) =>
          !part ||
          !Number.isInteger(part.PartNumber) ||
          part.PartNumber < 1 ||
          part.PartNumber > 10000 ||
          typeof part.ETag !== 'string' ||
          part.ETag.length === 0 ||
          part.ETag.length > 256
      )
    ) {
      return { success: false, error: 'Invalid multipart parts.' };
    }

    await storage.completeMultipartUpload(key, uploadId, parts);

    const exists = await storage.fileExists(key);

    if (!exists) {
      return {
        success: false,
        error:
          'Multipart upload completed, but the object could not be verified.',
      };
    }

    return { success: true, key };
  } catch (error: unknown) {
    console.error('[MULTIPART_COMPLETE] Failed:', error);

    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not complete multipart upload.',
    };
  }
}

/**
 * Abort an unfinished multipart upload.
 */
export async function abortMultipartUpload({
  userId,
  galleryId,
  key,
  uploadId,
}: {
  userId: string;
  galleryId: string;
  key: string;
  uploadId: string;
}) {
  try {
    if (!validateMultipartKey(userId, galleryId, key) || !uploadId) {
      return { success: false, error: 'Invalid multipart upload details.' };
    }

    await storage.abortMultipartUpload(key, uploadId);

    return { success: true };
  } catch (error: unknown) {
    console.error('[MULTIPART_ABORT] Failed:', error);

    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not abort multipart upload.',
    };
  }
}

/**
 * BATCH COMPLETE UPLOAD
 *
 * FIX:
 * 1. Transaction ki saari reads pehle hoti hain.
 * 2. Uske baad hi writes hoti hain.
 * 3. Existing photos dobara count nahi hoti.
 * 4. User storage counter sirf new photos ke liye update hota hai.
 * 5. Gallery photoCount sirf new photos se increase hota hai.
 */
export async function completeUploadBatch({
  userId,
  galleryId,
  photos,
}: {
  userId: string;
  galleryId: string;
  photos: Array<{
    id: string;
    key: string;
    thumbKey?: string;
    originalKey?: string | null;
    originalReady?: boolean;
    file: { name: string; size: number; type: string };
  }>;
}) {
  if (!adminDb || !admin) {
    return { success: false, error: 'Database offline.' };
  }

  if (!userId || !galleryId || !Array.isArray(photos)) {
    return { success: false, error: 'Invalid upload batch details.' };
  }

  if (photos.length === 0) {
    return { success: true };
  }

  try {
    // Duplicate IDs ko ek hi dafa process karo.
    const uniquePhotos = Array.from(
      new Map(
        photos
          .filter((p) => p && p.id && p.key && p.file)
          .map((p) => [p.id, p])
      ).values()
    );

    if (uniquePhotos.length === 0) {
      return { success: false, error: 'No valid photos in upload batch.' };
    }

    const galleryRef = adminDb.collection('galleries').doc(galleryId);
    const userRef = adminDb.collection('users').doc(userId);

    await adminDb.runTransaction(async (transaction) => {
      // STEP 1: Pehle gallery aur user read karo.
      const gallerySnap = await transaction.get(galleryRef);
      const userSnap = await transaction.get(userRef);

      if (!gallerySnap.exists) {
        throw new Error('Gallery not found.');
      }

      if (!userSnap.exists) {
        throw new Error('User profile not found.');
      }

      // STEP 2: Saare photo documents read karo.
      // IMPORTANT: Is point tak transaction mein koi write nahi hui.
      const photoRefs = uniquePhotos.map((p) =>
        galleryRef.collection('photos').doc(p.id)
      );

      const photoSnaps = await Promise.all(
        photoRefs.map((photoRef) => transaction.get(photoRef))
      );

      // STEP 3: Sirf naye photos select karo.
      const newPhotos = uniquePhotos.filter(
        (_, index) => !photoSnaps[index].exists
      );

      // Agar sab photos pehle se maujood hain to counter update nahi hoga.
      if (newPhotos.length === 0) {
        return;
      }

      const newBytes = newPhotos.reduce(
        (total, photo) => total + Math.max(0, Number(photo.file.size) || 0),
        0
      );

      const newFiles = newPhotos.length;

      // STEP 4: Ab saari reads complete hain. Ab writes shuru karo.
      for (const p of newPhotos) {
        const photoRef = galleryRef.collection('photos').doc(p.id);

        const assetUrl = getPublicUrl(p.key);
        const thumbUrl = p.thumbKey
          ? getPublicUrl(p.thumbKey)
          : assetUrl;

        const originalUrl =
          p.originalKey && p.originalReady
            ? getPublicUrl(p.originalKey)
            : null;

        transaction.set(photoRef, {
          id: p.id,
          url: assetUrl,
          masterUrl: assetUrl,
          thumbUrl,
          thumbKey: p.thumbKey || null,
          storageKey: p.key,
          previewKey: p.key,
          originalKey: p.originalKey || null,
          originalUrl,
          originalReady: p.originalReady || false,
          fileName: p.file.name,
          fileSize: p.file.size,
          contentType: p.file.type,
          isFavorite: false,
          order: Date.now(),
          uploadedAt: new Date().toISOString(),
        });
      }

      // User storage counters: sirf naye photos ka size/count.
      transaction.update(userRef, {
        storageUsedBytes: admin.firestore.FieldValue.increment(newBytes),
        storageFileCount: admin.firestore.FieldValue.increment(newFiles),
      });

      // Gallery count: sirf naye photos.
      const currentCount = Number(gallerySnap.data()?.photoCount) || 0;

      transaction.update(galleryRef, {
        photoCount: currentCount + newFiles,
        updatedAt: new Date().toISOString(),
      });
    });

    // Upload ke baad cached storage stats refresh hon.
    clearStorageStatsCache(userId);

    return { success: true };
  } catch (error: unknown) {
    console.error('[BATCH_COMPLETE_ERROR]', error);

    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : 'Could not complete upload batch.',
    };
  }
}

/**
 * Refresh photo URLs — signed URLs + cache.
 */
export async function refreshPhotoUrls(keys: string[]): Promise<{
  success: boolean;
  urls: Record<string, string>;
  error?: string;
}> {
  try {
    if (!keys || keys.length === 0) {
      return { success: true, urls: {} };
    }

    if (keys.length > 300) {
      return { success: false, urls: {}, error: 'Too many keys (max 300)' };
    }

    const urlMap: Record<string, string> = {};
    const uniqueKeys = [...new Set(keys.filter(Boolean))];
    const now = Date.now();
    const keysToFetch: string[] = [];

    for (const key of uniqueKeys) {
      const cached = signedUrlCache.get(key);

      if (cached && cached.expires > now) {
        urlMap[key] = cached.url;
      } else {
        keysToFetch.push(key);
      }
    }

    if (keysToFetch.length > 0) {
      await Promise.all(
        keysToFetch.map(async (key) => {
          try {
            const signedUrl = await storage.getSignedUrl(key, 604800);

            urlMap[key] = signedUrl;

            signedUrlCache.set(key, {
              url: signedUrl,
              expires: now + CACHE_TTL,
            });
          } catch (err: unknown) {
            console.warn(
              `[SIGNED_URL_FAIL] ${key}`,
              err instanceof Error ? err.message : err
            );

            urlMap[key] = getPublicUrl(key);
          }
        })
      );
    }

    return { success: true, urls: urlMap };
  } catch (error: unknown) {
    return {
      success: false,
      urls: {},
      error: error instanceof Error ? error.message : 'Could not refresh URLs.',
    };
  }
}

export async function deleteGalleryFiles(storageKeys: string[]) {
  try {
    if (!storageKeys || storageKeys.length === 0) {
      return { success: true };
    }

    const results = await Promise.allSettled(
      storageKeys.map(async (key) => {
        if (!key) return;

        try {
          const deletePromise = storage.deleteFile(key);

          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), 5000)
          );

          await Promise.race([deletePromise, timeoutPromise]);
        } catch (error: unknown) {
          console.error(
            `[SERVER_DELETE] Failed: ${key}`,
            error instanceof Error ? error.message : error
          );

          throw error;
        }
      })
    );

    const failures = results.filter((r) => r.status === 'rejected');

    return {
      success: failures.length === 0,
      error:
        failures.length > 0
          ? `${failures.length} assets failed.`
          : undefined,
    };
  } catch (error: unknown) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Delete failed.',
    };
  }
}

/**
 * Delete photo — decrement sharded counters.
 */
export async function deletePhoto({
  galleryId,
  photoId,
  storageKeys,
  userId,
}: {
  galleryId: string;
  photoId: string;
  storageKeys: string[];
  userId?: string;
}) {
  try {
    if (!adminDb) {
      return { success: false, error: 'DB offline' };
    }

    const photoDocRef = adminDb
      .collection('galleries')
      .doc(galleryId)
      .collection('photos')
      .doc(photoId);

    // Pehle size padho, phir delete karo.
    const photoSnap = await photoDocRef.get();
    const photoData = photoSnap.data();

    const deleteBytes =
      Number(photoData?.originalSize) ||
      Number(photoData?.fileSize) ||
      0;

    const photoExists = photoSnap.exists;

    await photoDocRef.delete();

    const galleryRef = adminDb.collection('galleries').doc(galleryId);

    await galleryRef.update({
      photoCount: admin.firestore.FieldValue.increment(
        photoExists ? -1 : 0
      ),
      updatedAt: new Date().toISOString(),
    });

    // Sharded counter decrement.
    if (userId && photoExists) {
      await incrementStorageCounter(userId, -deleteBytes, -1);
    }

    if (storageKeys.length > 0) {
      await deleteGalleryFiles(storageKeys.filter(Boolean));
    }

    if (userId) {
      clearStorageStatsCache(userId);
    }

    return { success: true };
  } catch (error: unknown) {
    console.error('[DELETE_PHOTO] Error:', error);

    return {
      success: false,
      error: error instanceof Error ? error.message : 'Delete failed.',
    };
  }
}

export async function getMusicSignedUrl(key: string) {
  try {
    if (!key) return { success: false, error: 'Missing key' };

    const url = await storage.getSignedUrl(key, 604800);

    return { success: true, url };
  } catch (error: unknown) {
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Could not sign URL.',
    };
  }
}

export async function getFreshMusicUrl(storageKey: string) {
  try {
    if (!storageKey) return { success: false, error: 'Missing key' };

    const url = await storage.getSignedUrl(storageKey, 604800);

    return { success: true, url };
  } catch (error: unknown) {
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Could not sign URL.',
    };
  }
}

export async function getOriginalDownloadUrl(originalKey: string) {
  try {
    if (!originalKey) return { success: false, error: 'Missing key' };

    const url = await storage.getSignedUrl(originalKey, 604800);

    return { success: true, url };
  } catch (error: unknown) {
    return {
      success: false,
      error:
        error instanceof Error ? error.message : 'Could not sign URL.',
    };
  }
}
