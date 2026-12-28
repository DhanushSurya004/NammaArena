export async function sendWhatsAppTemplate({ to, templateName, parameters }) {
  const { WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_API_VERSION } = process.env
  if (!WHATSAPP_ACCESS_TOKEN || !WHATSAPP_PHONE_NUMBER_ID || !templateName || !to) return { skipped: true }

  const response = await fetch(`https://graph.facebook.com/${WHATSAPP_API_VERSION || 'v23.0'}/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: to.replace(/^\+/, ''),
      type: 'template',
      template: {
        name: templateName,
        language: { code: 'en_US' },
        components: [{
          type: 'body',
          parameters: parameters.map((text) => ({ type: 'text', text: String(text) })),
        }],
      },
    }),
  })
  if (!response.ok) {
    const details = await response.json().catch(() => ({}))
    throw new Error(`WhatsApp message failed (${response.status}): ${details.error?.message || 'unknown error'}`)
  }
  return response.json()
}
