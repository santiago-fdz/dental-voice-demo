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
  assert.doesNotMatch(action, /\?s=/); // estado fuera de URL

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
  assert.match(xml, /Te confirmo los datos/);
  assert.match(xml, /55 12 34 56 78/);
  action = actionOf(xml);
  xml = await post(action, { CallSid: 'CA-test', SpeechResult: 'sí, correcto' });
  assert.match(xml, /quedó agendada/);
  assert.match(xml, /<Sms to="\+525512345678"/);
  assert.doesNotMatch(xml, /whatsapp:/);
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
  assert.match(xml, /Te confirmo los datos/);
  assert.match(xml, /16:00/);
  action = actionOf(xml);
  xml = await post(action, { CallSid: 'CA-2', SpeechResult: 'sí' });
  assert.match(xml, /quedó agendada/);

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

    // 7. Invalid slots are re-asked, never booked.
  xml = await post('/api/voice', { CallSid: 'CA-6', SpeechResult: 'quiero limpieza, me llamo Ana López, mi teléfono es 5512345678, el domingo a las 11 de la mañana' });
  assert.match(xml, /domingo no atendemos/);
  assert.doesNotMatch(xml, /quedó agendada/);
  xml = await post('/api/voice', { CallSid: 'CA-7', SpeechResult: 'quiero limpieza, me llamo Ana López, mi teléfono es 5512345678, el viernes a las 8 de la noche' });
  assert.match(xml, /fuera de horario/);
  assert.doesNotMatch(xml, /quedó agendada/);


  // 8. Empalme: segunda reserva mismo horario recibe alternativas.
  xml = await post('/api/voice', { CallSid: 'CA-8', SpeechResult: 'quiero limpieza, me llamo Beto Ruiz, mi teléfono es 5500001111, el viernes a las 11 de la mañana' });
  assert.match(xml, /Te confirmo los datos/);
  xml = await post('/api/voice', { CallSid: 'CA-8', SpeechResult: 'sí' });
  assert.match(xml, /ya está ocupado/);
  assert.doesNotMatch(xml, /quedó agendada/);
  // elige alternativa ofrecida (11:30 o 10:30 segun disponibilidad)
  const alt = xml.match(/libre a las (\d{2}:\d{2})/)[1];
  const [ah, am] = alt.split(':');
  xml = await post('/api/voice', { CallSid: 'CA-8', SpeechResult: `a las ${Number(ah) > 12 ? Number(ah)-12 : Number(ah)}:${am} ${Number(ah) >= 12 ? 'de la tarde' : 'de la mañana'}` });
  assert.match(xml, /Te confirmo los datos/);
  xml = await post('/api/voice', { CallSid: 'CA-8', SpeechResult: 'sí' });
  assert.match(xml, /quedó agendada/);

  // 9. Reagenda por teléfono.
  xml = await post('/api/voice', { CallSid: 'CA-9', SpeechResult: 'quiero reagendar mi cita' });
  assert.match(xml, /celular/);
  xml = await post('/api/voice', { CallSid: 'CA-9', SpeechResult: 'mi celular es 55 1234 5678' });
  assert.match(xml, /cita actual/);
  xml = await post('/api/voice', { CallSid: 'CA-9', SpeechResult: 'el sábado' });
  assert.match(xml, /hora/);
  xml = await post('/api/voice', { CallSid: 'CA-9', SpeechResult: 'a las 10 de la mañana' });
  assert.match(xml, /Te confirmo el cambio/);
  xml = await post('/api/voice', { CallSid: 'CA-9', SpeechResult: 'sí' });
  assert.match(xml, /reagendé tu cita/);

  // 10. Cancela por teléfono y libera el hueco.
  xml = await post('/api/voice', { CallSid: 'CA-10', SpeechResult: 'quiero cancelar mi cita, mi celular es 5512345678' });
  assert.match(xml, /Confirmas que la cancelo/);
  xml = await post('/api/voice', { CallSid: 'CA-10', SpeechResult: 'sí' });
  assert.match(xml, /cancelé tu cita/);
  xml = await post('/api/voice', { CallSid: 'CA-11', SpeechResult: 'quiero cancelar mi cita, mi celular es 5599990000' });
  assert.match(xml, /No encontré una cita/);

  // 11. Firma Twilio: válida pasa, inválida no (con token en env).
  process.env.TWILIO_AUTH_TOKEN = 'test-token';
  delete require.cache[require.resolve('./api/voice')];
  const h2 = require('./api/voice');
  const crypto = require('crypto');
  const params = { CallSid: 'CA-sig', SpeechResult: 'hola' };
  const data = 'https://dental-voice-demo-ten.vercel.app/api/voice' + Object.keys(params).sort().map(k => k + params[k]).join('');
  const sig = crypto.createHmac('sha1', 'test-token').update(Buffer.from(data, 'utf-8')).digest('base64');
  assert.strictEqual(h2.validSignature({ url: '/api/voice', headers: { 'x-twilio-signature': sig } }, params), true);
  assert.strictEqual(h2.validSignature({ url: '/api/voice', headers: { 'x-twilio-signature': 'bad' } }, params), false);
  delete process.env.TWILIO_AUTH_TOKEN;

  console.log('12/12 PASS');
})().catch((e) => { console.error(e); process.exit(1); });
