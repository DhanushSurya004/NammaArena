const RESEND_ENDPOINT = 'https://api.resend.com/emails'
const MAILJET_ENDPOINT = 'https://api.mailjet.com/v3.1/send'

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

function getSender() {
  const configured = process.env.EMAIL_FROM
  if (!configured) throw new Error('EMAIL_FROM is not configured.')
  const match = configured.match(/^\s*(.*?)\s*<([^<>]+)>\s*$/)
  const email = (match?.[2] || configured).trim()
  const name = (match?.[1] || 'NammaArena').trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('EMAIL_FROM must contain a valid sender email address.')
  return { email, name }
}

async function sendWithMailjet({ to, subject, html, text }, sender) {
  const credentials = Buffer.from(`${process.env.MAILJET_API_KEY}:${process.env.MAILJET_SECRET_KEY}`).toString('base64')
  const response = await fetch(MAILJET_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      Messages: [{
        From: { Email: sender.email, Name: sender.name },
        To: [{ Email: to }],
        Subject: subject,
        HTMLPart: html,
        TextPart: text || '',
      }],
    }),
  })
  const responseBody = await response.text()
  let result = {}
  try {
    result = responseBody ? JSON.parse(responseBody) : {}
  } catch {
    result = { ErrorMessage: responseBody.slice(0, 500) }
  }
  const message = result.Messages?.[0]
  if (!response.ok || message?.Status === 'error') {
    const detail = [
      ...(message?.Errors || []).map((error) => error.ErrorMessage),
      result.ErrorMessage,
      result.message,
      typeof result.error === 'string' ? result.error : result.error?.message,
    ].filter(Boolean).join('; ')
    const hint = response.status === 401
      ? ' Check that MAILJET_API_KEY is the Public API Key and MAILJET_SECRET_KEY is its matching Private API Key.'
      : ''
    throw new Error(`Mailjet rejected the email (${response.status}): ${detail || 'no error detail returned.'}${hint}`)
  }
  return result
}

export async function sendEmail({ to, subject, html, text }) {
  const sender = getSender()
  if (process.env.MAILJET_API_KEY && process.env.MAILJET_SECRET_KEY) {
    return sendWithMailjet({ to, subject, html, text }, sender)
  }
  if (!process.env.RESEND_API_KEY) {
    throw new Error('Set MAILJET_API_KEY and MAILJET_SECRET_KEY, or configure RESEND_API_KEY.')
  }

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
