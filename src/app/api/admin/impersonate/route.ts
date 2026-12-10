import { NextResponse } from 'next/server';
import { admin, adminDb } from '@/lib/firebase-admin';
import { isAdmin } from '@/lib/admin';

export async function POST(request: Request) {
  try {
    if (!admin) {
      return NextResponse.json({ error: 'Server unavailable' }, { status: 500 });
    }

    const authHeader = request.headers.get('authorization');
    const idToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';

    if (!idToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const caller = await admin.auth().verifyIdToken(idToken, true);

    if (caller.email_verified !== true || !isAdmin(caller.email)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json();
    const { targetUserId, action } = body;

    if (
      typeof targetUserId !== 'string' ||
      !targetUserId.trim() ||
      !['start', 'stop'].includes(action)
    ) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

    if (action === 'start') {
      if (targetUserId === caller.uid) {
        return NextResponse.json({ error: 'Invalid target' }, { status: 400 });
      }

      const targetDoc = await adminDb.collection('users').doc(targetUserId).get();

      if (!targetDoc.exists) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 });
      }

      if (isAdmin(targetDoc.data()?.email)) {
        return NextResponse.json({ error: 'Cannot impersonate an admin' }, { status: 403 });
      }
    }

    if (action === 'stop' && targetUserId !== caller.uid) {
      return NextResponse.json({ error: 'Invalid target' }, { status: 403 });
    }

    const customToken = await admin.auth().createCustomToken(targetUserId);

    return NextResponse.json({ token: customToken });
  } catch (error) {
    console.error('Impersonation error:', error);
    return NextResponse.json({ error: 'Authentication failed' }, { status: 401 });
  }
}
