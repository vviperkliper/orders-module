/** Reads the local Mailpit inbox through its HTTP API (the "simulated" email provider). */
const MAILPIT = `http://localhost:${process.env.MAILPIT_UI_PORT ?? 8025}/api/v1`;

interface MailpitSummary {
  ID: string;
  MessageID: string;
  Subject: string;
  To: { Address: string }[];
}

export async function messagesWithId(messageId: string): Promise<MailpitSummary[]> {
  const res = await fetch(`${MAILPIT}/messages?limit=500`);
  const body = (await res.json()) as { messages: MailpitSummary[] };
  return body.messages.filter((m) => m.MessageID === messageId);
}

export async function messageText(id: string): Promise<string> {
  const res = await fetch(`${MAILPIT}/message/${id}`);
  return ((await res.json()) as { Text: string }).Text;
}
