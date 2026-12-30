// Inbound WhatsApp webhook for Twilio sandbox/sender and Meta Cloud API.
// Twilio: set Sandbox/Sender "When a message comes in" to POST this URL.
// Meta: set webhook callback to this URL, verify token =
// META_WHATSAPP_VERIFY_TOKEN, subscribe to messages.
// Patient commands: CONFIRMAR, CANCELAR (two-step), REAGENDAR, HOLA.
const agenda = require('../lib/agenda');
const wa = require('../lib/whatsapp');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const last10 = n => String(n || '').replace(/\D/g, '').slice(-10);

function replyText(text, appt) {
  const t = String(text || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (!appt) return 'Hola, soy la recepción automática de Clínica Dental Sonrisa Clara, clínica de demostración. No encontré una cita con este celular. Para agendar llama al +1 737-250-8034.';
  const detail = `${appt.serviceName} el ${appt.dayLabel} a las ${appt.time}`;
  if (t.includes('confirm')) return `Perfecto, tu cita sigue confirmada: ${detail}. Precio informado $${appt.priceMxn} MXN.`;
  if (t.includes('reagend') || t.includes('cambiar')) return `Tu cita actual es ${detail}. Para reagendarla llama al +1 737-250-8034 y di reagendar.`;
  if (t.includes('cancel')) return `Tu cita actual es ${detail}. Si de verdad quieres cancelarla responde CANCELAR SI.`;
  return `Hola, tu cita es ${detail}. Responde CONFIRMAR para confirmar, REAGENDAR para cambiarla por llamada o CANCELAR para iniciar cancelación.`;
}

async function handleInbound(fromRaw, text) {
  const phone = last10(fromRaw);
  const t = String(text || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const appt = phone ? await agenda.findByPhone(phone) : null;
  if (appt && /^cancelar\s+si\b/.test(t)) {
    const gone = await agenda.cancel(phone);
    return gone ? `Listo, cancelé tu cita de ${gone.serviceName} del ${gone.dayLabel} a las ${gone.time}.` : 'No encontré una cita con este celular, así que no cancelé nada.';
  }
  return replyText(text, appt);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) {
    try { return JSON.parse(req.body); } catch { return Object.fromEntries(new URLSearchParams(req.body)); }
  }
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return Object.fromEntries(new URLSearchParams(raw)); }
}

module.exports = async function handler(req, res) {
  const url = new URL(req.url || '/api/whatsapp', 'https://dental-voice-demo-ten.vercel.app');
  if (req.method === 'GET') {
    // Meta webhook verification.
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    if (mode === 'subscribe' && process.env.META_WHATSAPP_VERIFY_TOKEN && token === process.env.META_WHATSAPP_VERIFY_TOKEN) {
      res.statusCode = 200; return res.end(challenge || '');
    }
    res.statusCode = 200; res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ ok: true, whatsappConfigured: wa.configured(), whatsappProvider: wa.provider(), whatsappMode: wa.mode(), inbound: true }));
  }
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('method not allowed'); }
  const body = await readBody(req).catch(() => ({}));
  // Meta payload.
  const metaMsg = body.entry && body.entry[0] && body.entry[0].changes && body.entry[0].changes[0] && body.entry[0].changes[0].value && body.entry[0].changes[0].value.messages && body.entry[0].changes[0].value.messages[0];
  if (metaMsg) {
    const text = metaMsg.text ? metaMsg.text.body : '';
    const answer = await handleInbound(metaMsg.from, text);
    await wa.sendWhatsApp('+' + String(metaMsg.from).replace(/\D/g, ''), answer).catch(() => null);
    res.statusCode = 200; res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ ok: true }));
  }
  // Twilio form payload: From=whatsapp:+52..., Body=...
  const answer = await handleInbound(body.From || body.from || '', body.Body || body.body || '');
  res.statusCode = 200; res.setHeader('content-type', 'text/xml; charset=utf-8'); res.setHeader('cache-control', 'no-store');
  return res.end(`<?xml version="1.0" encoding="UTF-8"?><Response><Message>${esc(answer)}</Message></Response>`);
};
module.exports.handleInbound = handleInbound;
module.exports.replyText = replyText;
