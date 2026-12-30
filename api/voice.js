// Twilio Voice webhook. Sesión por CallSid (sin datos en URL), agenda sin
// empalmes, firma X-Twilio-Signature si TWILIO_AUTH_TOKEN está en env,
// SMS por TwiML y WhatsApp por API solo si hay sender verificado en env
// (WHATSAPP_FROM + TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN).
const crypto = require('crypto');
const { reply, emptyState, CLINIC } = require('../lib/agent');
const agenda = require('../lib/agenda');
const CLINIC_SMS = process.env.CLINIC_SMS_NUMBER || '+525542754631';
const FROM_SMS = process.env.TWILIO_SMS_FROM || '+17372508034';
const BASE = process.env.PUBLIC_BASE_URL || 'https://dental-voice-demo-ten.vercel.app';
const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

function validSignature(req, params) {
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!token) return true; // demo sin token: no se puede validar, ver README
  const sig = req.headers && (req.headers['x-twilio-signature'] || req.headers['X-Twilio-Signature']);
  if (!sig) return false;
  const url = BASE + (req.url || '/api/voice').split('?')[0];
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf-8')).digest('base64');
  try { return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig)); } catch { return false; }
}
function twiml(say, { gather = true, sms = null } = {}) {
  const sayXml = `<Say language="es-MX" voice="Polly.Mia">${esc(say)}</Say>`;
  const action = `${BASE}/api/voice`;
  const inner = gather
    ? `<Gather input="speech" language="es-MX" speechTimeout="auto" action="${action}" method="POST">${sayXml}</Gather><Say language="es-MX" voice="Polly.Mia">No te escuché. ¿Me repites, por favor?</Say><Redirect method="POST">${action}</Redirect>`
    : (sms ? sms.map(m => `<Sms to="${esc(m.to)}" from="${esc(FROM_SMS)}">${esc(m.body)}</Sms>`).join('') : '') + sayXml + '<Hangup/>';
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
}
async function sendWhatsApp(to, body) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, WHATSAPP_FROM: from } = process.env;
  if (!sid || !token || !from) return false;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ From: `whatsapp:${from}`, To: `whatsapp:${to}`, Body: body }),
  });
  return r.ok;
}
async function handleVoice(params) {
  const speech = String(params.SpeechResult || '').trim();
  const callSid = params.CallSid || 'anon';
  let state = await agenda.getSession(callSid) || emptyState();
  if (!speech) {
    await agenda.setSession(callSid, state);
    return twiml(`Hola, gracias por llamar a ${CLINIC.name}, clínica de demostración. Esta llamada puede registrarse para agendar tu cita. Puedo informarte precios, agendar, reagendar o cancelar automáticamente. ¿Qué necesitas?`);
  }
  const out = await reply(speech, state, agenda);
  await agenda.setSession(callSid, out.state);
  if (out.summary) {
    const patient = '+52' + String(out.state.appointment.phone || '').replace(/\D/g, '').slice(-10);
    const verb = out.action === 'cancel' ? 'Cita cancelada' : out.action === 'reschedule' ? 'Cita reagendada' : 'Cita confirmada';
    const body = `${verb} en ${CLINIC.name}. ${out.summary.service}, ${out.summary.preferredDay} ${out.summary.preferredTime}, precio informado $${out.summary.priceMxn} MXN. Para reagendar o cancelar llama a la clínica.`;
    const summaryUrl = out.appt ? `${BASE}/api/summary?id=${out.appt.id}` : BASE;
    const clinicBody = `${verb} voz IA. Paciente ${out.state.appointment.patientName}, ${out.summary.service}, ${out.summary.preferredDay} ${out.summary.preferredTime}, tel ${out.summary.phone}. Resumen ${summaryUrl}`;
    // WhatsApp solo con sender verificado; si no, SMS (no prometer WhatsApp).
    const wa = await sendWhatsApp(patient, body).catch(() => false);
    const sms = wa ? [{ to: CLINIC_SMS, body: clinicBody }] : [{ to: patient, body }, { to: CLINIC_SMS, body: clinicBody }];
    return twiml(out.say, { gather: false, sms });
  }
  if (/911/.test(out.say) && /urgencia/i.test(out.say)) return twiml(out.say, { gather: false });
  return twiml(out.say);
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) return Object.fromEntries(new URLSearchParams(req.body));
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? Object.fromEntries(new URLSearchParams(raw)) : {};
}
module.exports = async function handler(req, res) {
  if (req.method === 'GET') { res.statusCode = 200; res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ ok: true, clinic: CLINIC.name, demo: true, agendaPersistent: agenda.persistent(), signatureValidation: Boolean(process.env.TWILIO_AUTH_TOKEN), whatsappConfigured: Boolean(process.env.WHATSAPP_FROM) })); }
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('method not allowed'); }
  const params = await readBody(req).catch(() => ({}));
  if (!validSignature(req, params)) { res.statusCode = 403; return res.end('invalid signature'); }
  const xml = await handleVoice(params);
  res.statusCode = 200; res.setHeader('content-type', 'text/xml; charset=utf-8'); res.setHeader('cache-control', 'no-store');
  return res.end(xml);
};
module.exports.handleVoice = handleVoice;
module.exports.validSignature = validSignature;
