import { NextRequest, NextResponse } from 'next/server';
import connectMongoDB from '@/lib/mongodb';
import { fetchAudienceContacts, upsertAudienceContact } from '@/lib/sfmcDE';
import WorkspaceContact from '@/models/WorkspaceContact';

// Default SFMC user ID — used when auth is bypassed
const SFMC_USER_ID = 'sfmc-default-user';
const MONGO_ID_REGEX = /^[a-f0-9]{24}$/i;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const workspaceId = searchParams.get('workspaceId') || 'default-ws';

    let sfmcContacts: any[] = [];
    let mongoContacts: any[] = [];
    let sfmcError: string | null = null;

    try {
      sfmcContacts = await fetchAudienceContacts();
    } catch (err: any) {
      sfmcError = err?.message || 'SFMC fetch failed';
      console.error('[User Contacts] SFMC fetch failed:', sfmcError);
    }

    try {
      await connectMongoDB();
      const filter: any = { userId: SFMC_USER_ID };
      if (workspaceId && workspaceId !== 'default-ws') filter.workspaceId = workspaceId;
      const docs = await WorkspaceContact.find(filter).sort({ createdAt: -1 }).lean();
      mongoContacts = docs.map((doc: any) => ({
        ...doc,
        id: doc._id.toString(),
        _id: undefined,
        __v: undefined,
      }));
    } catch (dbErr) {
      console.warn('[User Contacts] MongoDB unavailable:', dbErr);
    }

    const merged = [...sfmcContacts.map((c) => ({ ...c, workspaceId }))];
    const seenKeys = new Set(merged.map((c) => c.contactKey.toLowerCase()));
    for (const mc of mongoContacts) {
      const key = String(mc.contactKey || mc.name || '').toLowerCase();
      if (!key || !seenKeys.has(key)) merged.push(mc);
    }

    return NextResponse.json({
      success: true,
      ...(sfmcError ? { sfmcError } : {}),
      data: merged,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const contactKey = String(body.contactKey || body.name || '').trim();
    const phoneNumber = String(body.phoneNumber || '').trim();

    if (!contactKey || !phoneNumber) {
      return NextResponse.json({ error: 'Name/ContactKey and phoneNumber are required' }, { status: 400 });
    }

    // Always sync new contact to SFMC WhatsApp_Test_Audience Data Extension
    await upsertAudienceContact({ contactKey, phoneNumber });

    // Also persist to MongoDB if available
    try {
      await connectMongoDB();
      const contact = await WorkspaceContact.create({
        userId: SFMC_USER_ID,
        workspaceId: body.workspaceId || 'default-ws',
        name: body.name || contactKey,
        phoneNumber,
        company: body.company,
        email: body.email,
        tags: body.tags || [],
      });
      const doc = contact.toObject() as any;
      return NextResponse.json({
        success: true,
        data: { ...doc, id: doc._id.toString(), contactKey, _id: undefined, __v: undefined },
      });
    } catch {
      return NextResponse.json({
        success: true,
        data: {
          id: contactKey,
          contactKey,
          name: body.name || contactKey,
          phoneNumber,
          workspaceId: body.workspaceId || 'default-ws',
          tags: body.tags || [],
          company: body.company || '',
          email: body.email || '',
        },
      });
    }
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

    if (MONGO_ID_REGEX.test(id)) {
      try {
        await connectMongoDB();
        await WorkspaceContact.findOneAndDelete({ _id: id, userId: SFMC_USER_ID });
      } catch (dbError) {
        console.warn('[User Contacts] MongoDB delete skipped:', dbError);
      }
    }
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, ...updates } = body;
    if (!id) return NextResponse.json({ error: 'Missing ID' }, { status: 400 });

    // Resolve ContactKey: prefer explicit contactKey, else non-Mongo ID (the DE ContactKey), else name
    const contactKey = String(
      updates.contactKey || (!MONGO_ID_REGEX.test(String(id)) ? id : '') || updates.name || ''
    ).trim();
    const phoneNumber = String(updates.phoneNumber || '').trim();

    if (contactKey && phoneNumber) {
      await upsertAudienceContact({ contactKey, phoneNumber });
    }

    if (MONGO_ID_REGEX.test(String(id))) {
      try {
        await connectMongoDB();
        const updatedContact = await WorkspaceContact.findOneAndUpdate(
          { _id: id, userId: SFMC_USER_ID },
          { $set: updates },
          { new: true }
        );
        if (updatedContact) {
          const doc = updatedContact.toObject() as any;
          return NextResponse.json({
            success: true,
            data: { ...doc, id: doc._id.toString(), _id: undefined, __v: undefined },
          });
        }
      } catch (dbError) {
        console.warn('[User Contacts] MongoDB update skipped:', dbError);
      }
    }

    return NextResponse.json({
      success: true,
      data: { id, ...(contactKey ? { contactKey } : {}), ...updates },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}
