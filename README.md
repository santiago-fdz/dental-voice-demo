# Demo voz dental — Vercel serverless

Clínica ficticia **Clínica Dental Sonrisa Clara** (Satélite, Naucalpan).
Recepcionista telefónica en español es-MX para Twilio: informa precios,
agenda automáticamente y confirma por voz. No diagnostica ni receta;
urgencias se derivan al 911.

## Estructura

- `api/voice.js` — webhook Twilio. `POST` form-urlencoded con
  `CallSid`/`SpeechResult`, responde TwiML `<Say language="es-MX"
  voice="Polly.Mia">` + `<Gather input="speech" language="es-MX">`.
  Sin base de datos ni credenciales: el estado de la sesión viaja
  codificado en base64url en la URL de acción del Gather
  (`/api/voice?s=...`), así que funciona en serverless sin memoria.
- `lib/agent.js` — núcleo de diálogo determinista y servicios/precios
  ficticios en MXN.
- `vercel.json` — reescribe `/voice` a `/api/voice`.
- `index.html` — página mínima de la demo.
- `test.js` — pruebas locales simulando Twilio siguiendo la URL de acción.
- `scripts/local-server.js` — servidor local para probar con curl.

## Probar local

```bash
npm test
npm run dev   # http://localhost:8790
curl -s -X POST localhost:8790/api/voice -d 'CallSid=CA-test'
curl -s -X POST localhost:8790/api/voice \
  --data-urlencode 'CallSid=CA-test' \
  --data-urlencode 'SpeechResult=quiero una cita para limpieza'
```

## Desplegar en Vercel

1. Subir esta carpeta como repo y importarla en Vercel, o correr
   `vercel deploy` dentro de la carpeta. Sin variables de entorno.
2. Webhook resultante: `https://<proyecto>.vercel.app/api/voice`
   (también responde en `/voice`).
3. En Twilio, número demo → Voice → Receive a call → Custom →
   Webhook URL = esa URL, método POST.
4. Llamar al número: tras el aviso en inglés de la cuenta gratuita,
   la clínica contesta en español y agenda.

## Límites de la demo

- Agenda ficticia: confirma por voz pero no guarda en calendario real
  ni manda confirmación por mensaje.
- No valida la firma `X-Twilio-Signature`. Antes de pacientes reales:
  validar firma, agenda real con bloqueo de horarios, aviso de
  grabación y datos mínimos según privacidad.

## Agenda, firma y WhatsApp (2026-12-29)
- Agenda sin empalmes con candados por bloque de 15 min, reagenda y cancela por celular. Persistente si en Vercel hay `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` (o `KV_REST_API_URL`/`KV_REST_API_TOKEN`); sin eso usa memoria del proceso, suficiente para demo en una instancia caliente, no para producción.
- Sesión por CallSid en servidor: nombre/teléfono ya no viajan en la URL. Resumen por id de cita.
- Firma Twilio: se valida `X-Twilio-Signature` si `TWILIO_AUTH_TOKEN` está en env de Vercel. Sin token no se puede validar.
- SMS al paciente capturado y resumen a `CLINIC_SMS_NUMBER`. WhatsApp solo si `WHATSAPP_FROM` (sender verificado) + `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` están en env; si no, cae a SMS y no se promete WhatsApp.
- `GET /api/voice` reporta agendaPersistent, signatureValidation y whatsappConfigured.
