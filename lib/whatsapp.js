// WhatsApp confirmations with two official routes and SMS fallback handled
// by caller. Never report success unless provider accepts the message.
//
// Route A (Twilio): sandbox sender whatsapp:+14155238886 for testing after
// tester sends "join <code>" to +1 415 523 8886, or a registered sender for
// production. Env: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, WHATSAPP_FROM.
// Optional template outside 24h window: WHATSAPP_CONTENT_SID and
// WHATSAPP_CONTENT_VARIABLES (JSON with {{1}}.. placeholders filled by caller
// variables if provided).
//
// Route B (Meta Cloud API direct): test number or registered number.
// Env: WHATSAPP_PROVIDER=meta, META_WHATSAPP_TOKEN,
// META_WHATSAPP_PHONE_NUMBER_ID. Optional approved utility template:
// META_WHATSAPP_TEMPLATE + META_WHATSAPP_TEMPLATE_LANG (default es_MX).
// Without template, free-form text only works inside 24h service window.
function provider() {
  const p = String(process.env.WHATSAPP_PROVIDER || '').toLowerCase();
  if (p === 'meta' || p === 'twilio') return p;
  if (process.env.META_WHATSAPP_TOKEN && process.env.META_WHATSAPP_PHONE_NUMBER_ID) return 'meta';
  return 'twilio';
}
function configured() {
  return provider() === 'meta'
    ? Boolean(process.env.META_WHATSAPP_TOKEN && process.env.META_WHATSAPP_PHONE_NUMBER_ID)
    : Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.WHATSAPP_FROM);
}
function mode() {
  if (!configured()) return 'not-configured';
  if (provider() === 'meta') return process.env.META_WHATSAPP_TEMPLATE ? 'meta-template' : 'meta-freeform-24h';
  const from = String(process.env.WHATSAPP_FROM || '').replace(/\D/g, '');
  if (from.endsWith('14155238886')) return 'twilio-sandbox';
  return process.env.WHATSAPP_CONTENT_SID ? 'twilio-sender-template' : 'twilio-sender-freeform-24h';
}
const digits = n => String(n || '').replace(/\D/g, '');
const e164 = n => '+' + digits(n);

async function sendTwilio(to, body, variables) {
  const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN;
  const from = e164(process.env.WHATSAPP_FROM);
  const params = { From: `whatsapp:${from}`, To: `whatsapp:${e164(to)}` };
  if (process.env.WHATSAPP_CONTENT_SID) {
    params.ContentSid = process.env.WHATSAPP_CONTENT_SID;
    const vars = variables && Object.keys(variables).length ? variables : null;
    if (vars) params.ContentVariables = JSON.stringify(vars);
  } else {
    params.Body = body;
  }
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok && !data.error_code, provider: 'twilio', mode: mode(), id: data.sid || null, status: data.status || null, error: data.error_code || data.code || null };
}

async function sendMeta(to, body, variables) {
  const token = process.env.META_WHATSAPP_TOKEN;
  const phoneId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
  const version = process.env.META_GRAPH_VERSION || 'v23.0';
  let payload;
  if (process.env.META_WHATSAPP_TEMPLATE) {
    const vals = variables ? Object.keys(variables).sort((a, b) => Number(a) - Number(b)).map(k => ({ type: 'text', text: String(variables[k]) })) : [];
    payload = {
      messaging_product: 'whatsapp', to: digits(to), type: 'template',
      template: { name: process.env.META_WHATSAPP_TEMPLATE, language: { code: process.env.META_WHATSAPP_TEMPLATE_LANG || 'es_MX' }, ...(vals.length ? { components: [{ type: 'body', parameters: vals }] } : {}) },
    };
  } else {
    payload = { messaging_product: 'whatsapp', to: digits(to), type: 'text', text: { body } };
  }
  const r = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok && Boolean(data.messages && data.messages[0]), provider: 'meta', mode: mode(), id: data.messages && data.messages[0] ? data.messages[0].id : null, error: data.error ? data.error.code : null };
}

// variables: {"1": patient, "2": service, "3": day, "4": time, "5": price}
async function sendWhatsApp(to, body, variables) {
  if (!configured() || !digits(to)) return { ok: false, provider: provider(), mode: mode(), error: 'not-configured' };
  try { return provider() === 'meta' ? await sendMeta(to, body, variables) : await sendTwilio(to, body, variables); }
  catch { return { ok: false, provider: provider(), mode: mode(), error: 'network' }; }
}
module.exports = { sendWhatsApp, configured, provider, mode };
