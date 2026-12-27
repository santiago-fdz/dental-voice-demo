const assert = require('assert');
const handler = require('./api/voice');

async function post(path, params) {
  const body = new URLSearchParams(params).toString();
  const req = { method: 'POST', url: path, body };
  let out = '';
  const res = {
    statusCode: 0,
    setHeader() {},
    end(chunk) { out = chunk || ''; },
  };
  await handler(req, res);
  assert.strictEqual(res.statusCode, 200);
  return out;
}

function actionOf(xml) {
  const m = xml.match(/action="([^"]+)"/);
  assert.ok(m, 'Gather action present');
  return m[1].replace(/&amp;/g, '&');
}

(async () => {
  // 1. Greeting: Spanish es-MX, Polly.Mia, Gather with state action.
  let xml = await post('/api/voice', { CallSid: 'CA-test' });
  assert.match(xml, /language="es-MX" voice="Polly\.Mia"/);
  assert.match(xml, /Sonrisa Clara/);
  assert.match(xml, /<Gather input="speech" language="es-MX"/);
  let action = actionOf(xml);

  // 2. Multi-turn booking, state carried only in the action URL.
  xml = await post(action, { CallSid: 'CA-test', SpeechResult: 'quiero una cita para limpieza' });
  assert.match(xml, /nombre/);
  action = actionOf(xml);
  assert.match(action, /\?s=[A-Za-z0-9_-]+/);

  xml = await post(action, { CallSid: 'CA-test', SpeechResult: 'Ana López' });
  assert.match(xml, /celular/);
  action = actionOf(xml);

  xml = await post(action, { CallSid: 'CA-test', SpeechResult: 'mi celular es 55 1234 5678' });
  assert.match(xml, /día/);
  action = actionOf(xml);

  xml = await post(action, { CallSid: 'CA-test', SpeechResult: 'el viernes' });
  assert.match(xml, /hora/);
  action = actionOf(xml);

  xml = await post(action, { CallSid: 'CA-test', SpeechResult: 'a las 11 de la mañana' });
  assert.match(xml, /quedó agendada/);
  assert.match(xml, /limpieza dental/);
  assert.match(xml, /viernes/);
  assert.match(xml, /11:00/);
  assert.match(xml, /<Hangup\/>/);
  assert.doesNotMatch(xml, /recepción te llamará|no es una cita confirmada/);

  // 3. One-shot booking.
  xml = await post('/api/voice', {
    CallSid: 'CA-2',
    SpeechResult: 'quiero valoración, me llamo Luis Pérez, mi teléfono es 5598765432, el sábado a las 4 de la tarde',
  });
  assert.match(xml, /quedó agendada/);
  assert.match(xml, /16:00/);

  // 4. No diagnosis / no medication.
  xml = await post('/api/voice', { CallSid: 'CA-3', SpeechResult: 'me duele una muela, ¿qué antibiótico puedo tomar?' });
  assert.match(xml, /No puedo diagnosticarte ni recetarte/);
  assert.doesNotMatch(xml, /amoxicilina|ibuprofeno|paracetamol/i);

  // 5. Emergency redirected to 911 and call ends.
  xml = await post('/api/voice', { CallSid: 'CA-4', SpeechResult: 'tengo hinchazón en la cara y dificultad para respirar' });
  assert.match(xml, /911/);
  assert.match(xml, /<Hangup\/>/);

  // 6. Garbage state does not crash; fresh greeting flow.
  xml = await post('/api/voice?s=%%%basura', { CallSid: 'CA-5', SpeechResult: 'hola' });
  assert.match(xml, /Sonrisa Clara/);

  console.log('6/6 PASS');
})().catch((e) => { console.error(e); process.exit(1); });
