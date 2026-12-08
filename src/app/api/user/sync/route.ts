import { NextRequest, NextResponse } from 'next/server';
import connectMongoDB from '@/lib/mongodb';
import { fetchAudienceContacts } from '@/lib/sfmcDE';
import UserProfile from '@/models/UserProfile';
import User from '@/models/User';
import Workspace from '@/models/Workspace';
import WorkspaceContact from '@/models/WorkspaceContact';
import FastReply from '@/models/FastReply';

// Default SFMC user ID — used when auth is bypassed
const SFMC_USER_ID = 'sfmc-default-user';

function normalizePhone(phone: string | undefined | null): string {
  return String(phone || '').replace(/[^0-9]/g, '');
}

export async function GET(request: NextRequest) {
  try {
    const userId = SFMC_USER_ID;

    let profileData = null;
    let workspaces: any[] = [];
    let mongoContacts: any[] = [];
    let sfmcContacts: any[] = [];
    let fastReplies: any[] = [];
    let sfmcError: string | null = null;

    // 1. Always fetch contacts from SFMC WhatsApp_Test_Audience Data Extension
    const sfmcPromise = fetchAudienceContacts().catch((err: any) => {
      sfmcError = err?.message || 'SFMC sync failed';
      console.error('[User Sync] SFMC WhatsApp_Test_Audience fetch failed:', sfmcError);
      return [];
    });

    // 2. Fetch MongoDB data if available
    const mongoPromise = (async () => {
      await connectMongoDB();
      const [profile, user, ws, c, fr] = await Promise.all([
        UserProfile.findOne({ userId }).lean(),
        User.findById(userId).lean().catch(() => null),
        Workspace.find({ userId }).sort({ createdAt: 1 }).lean(),
        WorkspaceContact.find({ userId }).sort({ createdAt: -1 }).lean(),
        FastReply.find({ userId }).sort({ shortcut: 1 }).lean(),
      ]);

      const formatDocs = (docs: any[]) =>
        docs.map((doc) => ({ ...doc, id: doc._id.toString(), _id: undefined, __v: undefined }));

      workspaces = formatDocs(ws);
      mongoContacts = formatDocs(c);
      fastReplies = formatDocs(fr);

      if (profile) {
        profileData = { ...profile, id: (profile as any)._id?.toString(), _id: undefined, __v: undefined };
        if (user) {
          if (!profileData.email) profileData.email = (user as any).email || '';
          if (!profileData.name) profileData.name = (user as any).name || '';
        }
      }
    })().catch((dbError) => {
      console.warn('[User Sync] MongoDB unavailable, using SFMC-only mode:', dbError?.message || dbError);
    });

    const [fetchedSfmc] = await Promise.all([sfmcPromise, mongoPromise]);
    sfmcContacts = fetchedSfmc;

    // 3. Merge SFMC contacts (source of truth for DE) with MongoDB contacts (deduped by key/phone)
    const defaultWorkspaceId = workspaces[0]?.id || 'default-ws';
    const mergedContacts = [...sfmcContacts.map((c) => ({ ...c, workspaceId: defaultWorkspaceId }))];
    const seenKeys = new Set(mergedContacts.map((c) => c.contactKey.toLowerCase()));
    const seenPhones = new Set(mergedContacts.map((c) => normalizePhone(c.phoneNumber)).filter(Boolean));

    for (const mc of mongoContacts) {
      const key = String(mc.contactKey || mc.name || '').toLowerCase();
      const phone = normalizePhone(mc.phoneNumber);
      if ((key && seenKeys.has(key)) || (phone && seenPhones.has(phone))) continue;
      mergedContacts.push(mc);
    }

    return NextResponse.json({
      success: true,
      ...(sfmcError ? { sfmcError } : {}),
      data: {
        profile: profileData,
        workspaces,
        contacts: mergedContacts,
        fastReplies,
      },
    });
  } catch (error: any) {
    console.error('[User Sync] Error:', error);
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}
