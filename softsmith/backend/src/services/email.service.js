export async function sendEmail({ to, subject, html, text }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM || 'SoftSmith <onboarding@resend.dev>';
  if (!apiKey || !to) {
    return { sent: false, reason: 'RESEND_API_KEY or recipient missing' };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: Array.isArray(to) ? to : [to], subject, html, text }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error('Resend error:', res.status, body);
      return { sent: false, reason: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return { sent: true, id: data.id };
  } catch (err) {
    console.error('Resend request failed:', err.message);
    return { sent: false, reason: err.message };
  }
}
