// Twilio Voice webhook (Vercel serverless) - fictional dental demo.
// POST /api/voice  application/x-www-form-urlencoded (Twilio)
// Stateless: session state travels base64url-encoded in the Gather action URL,
// so no DB/credentials are needed. Demo data only; do not use for real patients
// without validating X-Twilio-Signature and adding a real agenda/privacy layer.
const { reply, emptyState, CLINIC } = require('../lib/agent');

const MAX_STATE_CHARS = 1200;
const FIELDS = ['serviceId', 'patientName', 'phone', 'preferredDay', 'preferredTime', 'reason'];

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function encodeState(state) {
  const a = state.appointment || {};
  const compact = {};
  for (const f of FIELDS) if (a[f]) compact[f] = String(a[f]).slice(0, 80);
  return Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url');
}

function decodeState(raw) {
  const state = emptyState();
  if (!raw || typeof raw !== 'string' || raw.length > MAX_STATE_CHARS) return state;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    for (const f of FIELDS) {
      if (typeof parsed[f] === 'string' && parsed[f]) {
        state.appointment[f] = parsed[f].slice(0, 80);
      }
    }
  } catch (_) {
    return emptyState();
  }
  return state;
}

function twiml(say, { gather = true, state = null, sms = null } = {}) {
  const sayXml = `<Say language="es-MX" voice="Polly.Mia">${esc(say)}</Say>`;
  let inner;
  if (gather) {
    const action = state ? `https://dental-voice-demo-ten.vercel.app/api/voice?s=${encodeState(state)}` : 'https://dental-voice-demo-ten.vercel.app/api/voice';
    inner =
      `<Gather input="speech" language="es-MX" speechTimeout="auto" action="${esc(action)}" method="POST">${sayXml}</Gather>` +
      `<Say language="es-MX" voice="Polly.Mia">No te escuché. ¿Me repites, por favor?</Say>` +
      `<Redirect method="POST">${esc(action)}</Redirect>`;
  } else {
    inner = (sms ? sms.map(m=>`<Sms to="+525542754631" from="+17372508034">${esc(m)}</Sms><Sms to="whatsapp:+525542754631" from="whatsapp:+17372508034">${esc(m)}</Sms>`).join('') : '') + sayXml + '<Hangup/>';
  }
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
}

function handleVoice(params, stateRaw) {
  const speech = String(params.SpeechResult || '').trim();
  const state = decodeState(stateRaw);

  if (!speech) {
    return twiml(
      `Hola, gracias por llamar a ${CLINIC.name}, clínica de demostración. ` +
        'Puedo informarte precios y agendar tu cita automáticamente. ¿Qué servicio buscas?',
      { state }
    );
  }

  const out = reply(speech, state);

  if (out.summary) {
    // Agenda automática ficticia: confirm and end the call.
    const summaryUrl = `https://dental-voice-demo-ten.vercel.app/api/summary?s=${encodeState(out.state)}`; return twiml(out.say, { gather: false, sms: [`✅ *Cita confirmada*\n\n${out.say}`, `🦷 *Nueva cita para la clínica*\n\nPaciente: ${out.state.appointment.patientName}\nServicio: ${out.summary.service}\nPrecio informado: $${out.summary.priceMxn} MXN\nDía: ${out.summary.preferredDay}\nHora: ${out.summary.preferredTime}\nTeléfono: ${out.summary.phone}\n\nResumen completo: ${summaryUrl}`] });
  }
  if (/911/.test(out.say) && /urgencia/i.test(out.say)) {
    return twiml(out.say, { gather: false });
  }
  return twiml(out.say, { state: out.state });
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body) {
    return Object.fromEntries(new URLSearchParams(req.body));
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? Object.fromEntries(new URLSearchParams(raw)) : {};
}

module.exports = async function handler(req, res) {
  const url = new URL(req.url || '/api/voice', 'http://localhost');
  if (req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ ok: true, clinic: CLINIC.name, demo: true, webhook: 'POST /api/voice' }));
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end('method not allowed');
  }
  let params = {};
  try {
    params = await readBody(req);
  } catch (_) {
    params = {};
  }
  const xml = handleVoice(params, url.searchParams.get('s'));
  res.statusCode = 200;
  res.setHeader('content-type', 'text/xml; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  return res.end(xml);
};

module.exports.handleVoice = handleVoice;
module.exports.encodeState = encodeState;
module.exports.decodeState = decodeState;
