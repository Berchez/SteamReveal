import { Resend } from 'resend';

function escapeHtml(unsafe: string) {
  return unsafe
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

async function sendFeedbackEmail(payload: {
  message: string;
  type: string;
  page: string;
  language: string;
  userAgent: string;
}) {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? '';
  if (!apiKey) {
    throw new Error('Missing RESEND_API_KEY env var');
  }

  const feedbackResendEmail = process.env.FEEDBACK_RESEND_EMAIL?.trim() ?? '';
  if (!feedbackResendEmail) {
    throw new Error('Missing FEEDBACK_RESEND_EMAIL env var');
  }

  const resend = new Resend(apiKey);

  // Sanitize
  const safeMessage = escapeHtml(payload.message);

  const html = `
    <p><strong>Message:</strong></p>
    <pre style="white-space:pre-wrap">${safeMessage}</pre>
    <hr />
    <p>Page: ${escapeHtml(payload.page)}</p>
    <p>Language: ${escapeHtml(payload.language)}</p>
    <p>User Agent: ${escapeHtml(payload.userAgent)}</p>
  `;

  const text = [
    `Message:\n${payload.message}`,
    `Page: ${payload.page}`,
    `Language: ${payload.language}`,
    `User Agent: ${payload.userAgent}`,
  ].join('\n\n');

  try {
    const { data, error } = await resend.emails.send({
      from: 'SteamReveal <onboarding@resend.dev>',
      to: feedbackResendEmail,
      subject: `[Feedback][${payload.type}] SteamReveal`,
      html,
      text,
    });

    if (error || !data?.id) {
      throw new Error(
        error?.message
          ? `Resend failed: ${error.message}`
          : 'Resend failed to return an email id.',
      );
    }
  } catch (err) {
    // Log error message without ever touching or exposing RESEND_API_KEY.
    console.error(
      'sendFeedbackEmail error:',
      err instanceof Error ? err.message : String(err),
    );
    throw err; // let the caller handle HTTP response
  }
}

export default sendFeedbackEmail;
