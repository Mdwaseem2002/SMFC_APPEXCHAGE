import { NextResponse } from 'next/server';
import { fetchAudienceContacts, upsertAudienceContact } from '@/lib/sfmcDE';

function parseContactInput(body: Record<string, any>) {
  const contactKey = String(
    body.contactKey || body.ContactKey || body.Id || body.id || body.name || body.Name || ''
  ).trim();
  const phoneNumber = String(
    body.phoneNumber || body.MobilePhone || body.Phone || body.phone || ''
  ).trim();
  return { contactKey, phoneNumber };
}

export async function GET() {
  try {
    const contacts = await fetchAudienceContacts();
    return NextResponse.json({ success: true, contacts, count: contacts.length });
  } catch (err: any) {
    console.error('Error in GET /api/sfmc/contacts:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to fetch contacts from SFMC', contacts: [] },
      { status: 500 }
    );
  }
}

async function handleUpsert(request: Request) {
  try {
    const body = await request.json();
    const { contactKey, phoneNumber } = parseContactInput(body);

    if (!contactKey || !phoneNumber) {
      return NextResponse.json(
        { error: 'ContactKey/Name and MobilePhone/Phone are required' },
        { status: 400 }
      );
    }

    await upsertAudienceContact({ contactKey, phoneNumber });
    return NextResponse.json({ success: true, contactKey, phoneNumber });
  } catch (err: any) {
    console.error('Error in /api/sfmc/contacts:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'SFMC write failed' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  return handleUpsert(request);
}

export async function PUT(request: Request) {
  return handleUpsert(request);
}
