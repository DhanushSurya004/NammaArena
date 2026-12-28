const RESEND_ENDPOINT = 'https://api.resend.com/emails'

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

export function emailHtml(title, paragraphs, action) {
  const body = paragraphs.map((paragraph) => `<p style="margin:0 0 14px;color:#42526b;line-height:1.6">${escapeHtml(paragraph)}</p>`).join('')
  const button = action ? `<p><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#173a70;color:#fff;text-decoration:none;font-weight:700">${escapeHtml(action.label)}</a></p>` : ''
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:32px auto;padding:28px;border:1px solid #e4e9f0;border-radius:14px"><p style="color:#b28c2c;font-weight:800">NAMMAARENA</p><h1 style="color:#172a4d;font-size:24px">${escapeHtml(title)}</h1>${body}${button}</div>`
}

export async function sendEmail({ to, subject, html, text }) {
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not configured.')
  if (!process.env.EMAIL_FROM) throw new Error('EMAIL_FROM is not configured.')

  const response = await fetch(RESEND_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, text }),
  })
  if (!response.ok) {
    const details = await response.json().catch(() => ({}))
    throw new Error(`Resend rejected the email (${response.status}): ${details.message || 'unknown error'}`)
  }
  return response.json()
}
