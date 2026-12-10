import { getAuth, signInWithCustomToken } from 'firebase/auth';

export async function impersonateUser(targetUserId: string, adminId: string) {
  try {
    const auth = getAuth();
    const currentUser = auth.currentUser;

    if (!currentUser || currentUser.uid !== adminId) {
      throw new Error('Admin session not found');
    }

    const originalToken = await currentUser.getIdToken(true);

    const res = await fetch('/api/admin/impersonate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${originalToken}`,
      },
      body: JSON.stringify({ targetUserId, action: 'start' }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Failed to generate token');
    }

    sessionStorage.setItem('impersonating', 'true');
    sessionStorage.setItem('adminId', currentUser.uid);
    sessionStorage.setItem('adminOriginalToken', originalToken);

    await signInWithCustomToken(auth, data.token);

    window.location.href = '/dashboard';
  } catch (error) {
    console.error('Impersonation failed:', error);
    throw error;
  }
}

export async function stopImpersonating() {
  try {
    const adminId = sessionStorage.getItem('adminId');
    const originalToken = sessionStorage.getItem('adminOriginalToken');

    if (!adminId || !originalToken) {
      throw new Error('Original admin session not found');
    }

    const res = await fetch('/api/admin/impersonate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${originalToken}`,
      },
      body: JSON.stringify({ targetUserId: adminId, action: 'stop' }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Failed to restore admin');
    }

    const auth = getAuth();
    await signInWithCustomToken(auth, data.token);

    sessionStorage.removeItem('impersonating');
    sessionStorage.removeItem('adminId');
    sessionStorage.removeItem('adminOriginalToken');

    window.location.href = '/admin/users';
  } catch (error) {
    console.error('Stop impersonation failed:', error);
    alert('Admin session restore nahi ho saka. Dobara admin login karein.');
  }
}
