// Clínica Dental Sonrisa Clara (ficticia) - deterministic voice core
// Adapted from Sandy & Santy Voice Desk. No Twilio credentials, no diagnosis,
// no prescriptions. Fictional demo: booking is confirmed automatically.

const services = [
  {
    id: 'valoracion',
    name: 'valoración dental',
    priceMxn: 500,
    durationMin: 30,
    aliases: ['valoracion', 'valoración', 'revision', 'revisión', 'chequeo', 'primera cita'],
  },
  {
    id: 'limpieza',
    name: 'limpieza dental',
    priceMxn: 800,
    durationMin: 45,
    aliases: ['limpieza', 'profilaxis', 'sarro'],
  },
  {
    id: 'blanqueamiento',
    name: 'blanqueamiento dental',
    priceMxn: 2500,
    durationMin: 60,
    aliases: ['blanqueamiento', 'blanquear', 'dientes blancos'],
  },
  {
    id: 'ortodoncia',
    name: 'valoración de ortodoncia',
    priceMxn: 600,
    durationMin: 30,
    aliases: ['ortodoncia', 'brackets', 'alineadores', 'frenos'],
  },
  {
    id: 'resina',
    name: 'valoración para resina',
    priceMxn: 500,
    durationMin: 30,
    aliases: ['resina', 'caries', 'empaste', 'muela picada'],
  },
];

const CLINIC = {
  name: 'Clínica Dental Sonrisa Clara',
  fictional: true,
  hours: 'lunes a sábado de 9 de la mañana a 7 de la noche',
  location: 'Satélite, Naucalpan (dirección ficticia de demostración)',
};

function norm(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function emptyState() {
  return {
    appointment: {
      serviceId: null,
      patientName: null,
      phone: null,
      preferredDay: null,
      preferredTime: null,
      reason: null,
    },
    status: 'collecting', intent: 'book', // book|cancel|reschedule
    receptionSummary: null,
  };
}

function findService(t) {
  return services.find((s) => s.aliases.some((a) => t.includes(norm(a))));
}

function serviceById(id) {
  return services.find((s) => s.id === id) || null;
}

function extractPhone(text) {
  // Find a 10-digit Mexican number (optionally prefixed with 52) without
  // swallowing unrelated digits elsewhere in the sentence, like the hour.
  const candidates = (text || '').match(/\+?\d[\d\s-]{8,}\d/g) || [];
  for (const candidate of candidates) {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length === 10) return digits;
    if (digits.length === 12 && digits.startsWith('52')) return digits.slice(2);
  }
  return null;
}

function extractName(text) {
  const m = (text || '').match(
    /(?:me llamo|mi nombre es|soy)\s+([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+){0,2})/i
  );
  if (!m) return null;
  const stop = new Set(['de', 'la', 'el', 'para', 'quiero', 'busco']);
  const words = m[1].trim().split(/\s+/).filter((w) => !stop.has(norm(w)));
  return words.length ? words.join(' ') : null;
}

function extractDay(t) {
  const days = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
  const found = days.find((d) => new RegExp(`\\b${d}\\b`).test(t));
  if (found) return found === 'miercoles' ? 'miércoles' : found === 'sabado' ? 'sábado' : found;
  if (/\bhoy\b/.test(t)) return 'hoy';
  // "mañana" as a day, not "de la mañana" / "en la mañana" (time of day).
  if (/(?<!de la |en la |por la )\bmanana\b/.test(t)) return 'mañana';
  return null;
}

function extractTime(t) {
  const m = t.match(/\b(?:a las|las)?\s*(1[0-2]|[1-9])(?::([0-5]\d))?\s*(am|pm|de la manana|de la tarde|de la noche)?\b/);
  if (!m || !/(a las|las|:|am|pm|manana|tarde|noche)/.test(m[0])) return null;
  let hour = Number(m[1]);
  const minutes = m[2] || '00';
  const meridiem = m[3] || '';
  if ((meridiem === 'pm' || meridiem.includes('tarde') || meridiem.includes('noche')) && hour < 12) hour += 12;
  if ((meridiem === 'am' || meridiem.includes('manana')) && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${minutes}`;
}

function isEmergency(t) {
  return /(no puedo respirar|dificultad para respirar|hinchazon.*(cara|cuello)|sangrado que no para|sangrando mucho|golpe.*(cara|boca|diente)|diente.*(se salio|arrancado|quebrado|roto)|muela quebrada|fiebre.*(hinch|dolor|muela)|dolor (muy )?fuerte|no aguanto el dolor)/.test(t);
}

function asksDiagnosisOrMedication(t) {
  return /(que tengo|diagnostico|diagnosticame|es infeccion|necesito antibiotico|que (medicina|medicamento|pastilla|antibiotico)|recetame|receta|puedo tomar|dosis)/.test(t);
}

function phonePairs(phone) {
  return (phone || '').replace(/\D/g, '').replace(/(\d{2})(?=\d)/g, '$1 ');
}

function resolveAppointmentDate(dayName, time) {
  const days = { domingo:0, lunes:1, martes:2, miercoles:3, jueves:4, viernes:5, sabado:6 };
  const key = norm(dayName || '');
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }));
  let date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (key === 'manana') date.setDate(date.getDate() + 1);
  else if (key in days) {
    let add = (days[key] - date.getDay() + 7) % 7;
    if (add === 0 && time) {
      const [h,m] = time.split(':').map(Number);
      if (h < now.getHours() || (h === now.getHours() && m <= now.getMinutes())) add = 7;
    }
    date.setDate(date.getDate() + add);
  }
  const months = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const weekdays = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
  return `${weekdays[date.getDay()]} ${date.getDate()} de ${months[date.getMonth()]}`;
}


function resolveDateISO(dayName, time) {
  const days = { domingo:0, lunes:1, martes:2, miercoles:3, jueves:4, viernes:5, sabado:6 };
  const key = norm(dayName || '');
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }));
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (key === 'manana') date.setDate(date.getDate() + 1);
  else if (key in days) {
    let add = (days[key] - date.getDay() + 7) % 7;
    if (add === 0 && time) { const [h,m]=time.split(':').map(Number); if (h*60+m <= now.getHours()*60+now.getMinutes()) add = 7; }
    date.setDate(date.getDate() + add);
  }
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function validateSlot(state) {
  const a = state.appointment;
  const svc = serviceById(a.serviceId);
  if (a.preferredDay && norm(a.preferredDay) === 'domingo') {
    a.preferredDay = null;
    return 'El domingo no atendemos. Atendemos de lunes a sábado. ¿Te queda el lunes o el sábado?';
  }
  if (a.preferredTime) {
    const [h, m] = a.preferredTime.split(':').map(Number);
    const start = h * 60 + m;
    const dur = svc ? svc.durationMin : 30;
    if (start < 9 * 60 || start + dur > 19 * 60) {
      a.preferredTime = null;
      return 'Esa hora queda fuera de horario. Atendemos de 9 de la mañana a 7 de la noche. ¿Te queda a las 11 de la mañana o a las 4 de la tarde?';
    }
    if (a.preferredDay && norm(a.preferredDay) === 'hoy') {
      const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Mexico_City' }));
      if (start <= now.getHours() * 60 + now.getMinutes()) {
        a.preferredTime = null;
        return 'Esa hora de hoy ya pasó. ¿Te queda hoy más tarde dentro de horario o mañana a las 11 de la mañana?';
      }
    }
  }
  return null;
}

function buildReceptionSummary(state) {
  const a = state.appointment;
  const service = serviceById(a.serviceId);
  return {
    clinic: CLINIC.name,
    fictionalDemo: true,
    patientName: a.patientName,
    phone: a.phone,
    service: service ? service.name : null,
    priceMxn: service ? service.priceMxn : null,
    durationMin: service ? service.durationMin : null,
    preferredDay: a.preferredDay,
    preferredTime: a.preferredTime,
    reason: a.reason,
    status: 'CONFIRMADA (demo ficticia, agenda automática)',
    safetyNote: 'Sin diagnóstico ni receta. El asistente solo capturó datos de cita.',
  };
}

function nextQuestion(state) {
  const a = state.appointment;
  if (!a.serviceId) {
    return '¿Para qué servicio quieres la cita? Tenemos valoración, limpieza, blanqueamiento, ortodoncia y valoración para resina.';
  }
  if (!a.patientName) return 'Perfecto. ¿A nombre de quién agendo la cita?';
  if (!a.phone) return '¿A qué número de celular de 10 dígitos te mando la confirmación?';
  if (!a.preferredDay) return '¿Qué día prefieres? Atendemos de lunes a sábado.';
  if (!a.preferredTime) return '¿A qué hora prefieres, entre 9 de la mañana y 7 de la noche?';
  return null;
}

async function reply(text, state = emptyState(), agenda = require('./agenda')) {
  const t = norm(text);
  const a = state.appointment;

  if (isEmergency(t)) {
    return {
      say: 'Eso puede ser una urgencia. No puedo diagnosticarte por teléfono. Si te cuesta respirar o la hinchazón crece, acude de inmediato a urgencias o llama al 911.',
      state,
      summary: null,
    };
  }

  if (asksDiagnosisOrMedication(t)) {
    return {
      say: 'No puedo diagnosticarte ni recetarte medicamentos. Lo que sí puedo hacer es agendarte una valoración para que el dentista te revise en persona. ¿Quieres que te agende una cita?',
      state,
      summary: null,
    };
  }


  if (state.status === 'confirming') {
    if (/\b(si|correcto|confirmo|confirmada|esta bien|asi esta bien)\b/.test(t)) {
      const svc = serviceById(a.serviceId);
      if (state.intent === 'cancel') {
        const gone = await agenda.cancel(a.phone);
        state.status = 'booked';
        return { say: gone ? `Listo, cancelé tu cita de ${gone.serviceName} del ${gone.dayLabel} a las ${gone.time}. Te llegará la confirmación por SMS. Gracias por llamar.` : 'No encontré una cita con ese celular, así que no cancelé nada. Si necesitas ayuda, la clínica te puede atender en horario de lunes a sábado.', state, summary: gone ? { ...buildReceptionSummary(state), service: gone.serviceName, priceMxn: gone.priceMxn, preferredDay: gone.dayLabel, preferredTime: gone.time, status: 'CANCELADA' } : null, action: 'cancel' };
      }
      if (state.intent === 'reschedule') {
        const r = await agenda.reschedule(a.phone, resolveDateISO(a.preferredDay, a.preferredTime), resolveAppointmentDate(a.preferredDay, a.preferredTime), a.preferredTime);
        if (!r.ok && r.conflict) { const alts = await agenda.alternatives(resolveDateISO(a.preferredDay, a.preferredTime), a.preferredTime, r.appt.durationMin); state.status='collecting'; a.preferredTime=null; return { say: `Ese horario ya está ocupado y tu cita original sigue intacta. ¿Te queda a las ${alts.join(' o a las ')}?`, state, summary: null }; }
        if (!r.ok) { state.status='collecting'; return { say: 'No encontré una cita con ese celular para reagendar. ¿Quieres agendar una cita nueva?', state, summary: null }; }
        state.status = 'booked'; state.receptionSummary = buildReceptionSummary(state);
        return { say: `Listo, reagendé tu cita de ${r.appt.serviceName} para el ${r.appt.dayLabel} a las ${r.appt.time}. Te llegará la confirmación por SMS al ${phonePairs(a.phone)}. Gracias por llamar.`, state, summary: state.receptionSummary, action: 'reschedule', appt: r.appt };
      }
      const dateISO = resolveDateISO(a.preferredDay, a.preferredTime);
      const dayLabel = resolveAppointmentDate(a.preferredDay, a.preferredTime);
      const r = await agenda.book({ phone: a.phone, patientName: a.patientName, serviceId: svc.id, serviceName: svc.name, priceMxn: svc.priceMxn, durationMin: svc.durationMin, dateISO, dayLabel, time: a.preferredTime });
      if (!r.ok) {
        const alts = await agenda.alternatives(dateISO, a.preferredTime, svc.durationMin);
        state.status = 'collecting'; a.preferredTime = null;
        return { say: `Ese horario ya está ocupado, no te empalmo la cita. El ${dayLabel} tengo libre a las ${alts.join(' y a las ')}. ¿Cuál te queda?`, state, summary: null };
      }
      state.status = 'booked'; state.receptionSummary = buildReceptionSummary(state);
      return { say: `Listo, ${a.patientName}. Tu cita de ${svc.name}, de ${svc.priceMxn} pesos, quedó agendada y bloqueada en la agenda para el ${dayLabel} a las ${a.preferredTime}. Te llegará la confirmación por SMS al ${phonePairs(a.phone)}. El precio final de cualquier tratamiento se define tras la valoración en persona. Esto es una demostración ficticia. Gracias por llamar.`, state, summary: state.receptionSummary, action: 'book', appt: r.appt };
    }
    if (/\b(no|corregir|cambiar|esta mal)\b/.test(t) && state.intent === 'book') {
      state.status = 'collecting';
      if (/(dia|fecha)/.test(t) && !extractDay(t)) a.preferredDay = null;
      if (/hora/.test(t) && !extractTime(t)) a.preferredTime = null;
      if (/nombre/.test(t) && !extractName(text)) a.patientName = null;
      if (/(telefono|celular|numero)/.test(t) && !extractPhone(text)) a.phone = null;
    } else if (/\bno\b/.test(t)) {
      state.status = 'collecting'; state.intent = 'book';
      return { say: 'Va, no hago ningún cambio. ¿En qué más te ayudo?', state, summary: null };
    }
  }

  // Intenciones cancelar / reagendar
  if (/(cancelar|cancela|anular)/.test(t)) state.intent = 'cancel';
  else if (/(reagendar|reagenda|cambiar mi cita|mover mi cita|cambiar la cita)/.test(t)) state.intent = 'reschedule';

  if (/^(hola|buenas|buenos dias|buenas tardes|hello)\b/.test(t) && !findService(t)) {
    return {
      say: `Hola, gracias por llamar a ${CLINIC.name}, clínica de demostración. Puedo informarte precios, horarios y agendar tu cita automáticamente. ¿Qué servicio buscas?`,
      state,
      summary: null,
    };
  }

  if (/(horario|a que hora abren|cuando abren|ubicacion|donde estan|direccion)/.test(t) && !findService(t)) {
    return {
      say: `Atendemos ${CLINIC.hours} en ${CLINIC.location}. ¿Quieres que te agende una cita?`,
      state,
      summary: null,
    };
  }

  const service = findService(t);
  if (service) a.serviceId = service.id;

  let name = extractName(text);
  if (!name && a.serviceId && !a.patientName) {
    const bare = (text || '').trim().replace(/[.!?]+$/, '');
    if (/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+){0,2}$/.test(bare) && !findService(norm(bare))) name = bare;
  }
  if (name) a.patientName = name;
  const phone = extractPhone(text);
  if (phone) a.phone = phone;
  const day = extractDay(t);
  if (day) a.preferredDay = day;
  const time = extractTime(t);
  if (time) a.preferredTime = time;

  const slotError = validateSlot(state);
  if (slotError) return { say: slotError, state, summary: null };

  if (state.intent === 'cancel' || state.intent === 'reschedule') {
    if (!a.phone) return { say: state.intent === 'cancel' ? 'Claro, te cancelo la cita. ¿A qué celular de 10 dígitos quedó agendada?' : 'Claro, te reagendo la cita. ¿A qué celular de 10 dígitos quedó agendada?', state, summary: null };
    const existing = await agenda.findByPhone(a.phone);
    if (!existing) { state.intent='book'; return { say: 'No encontré una cita con ese celular. Revisa el número o dime si quieres agendar una cita nueva.', state, summary: null }; }
    a.serviceId = existing.serviceId; a.patientName = existing.patientName;
    if (state.intent === 'cancel') {
      state.status = 'confirming';
      return { say: `Encontré tu cita de ${existing.serviceName} el ${existing.dayLabel} a las ${existing.time}. ¿Confirmas que la cancelo? Di sí o no.`, state, summary: null };
    }
    if (!a.preferredDay) return { say: `Tu cita actual es el ${existing.dayLabel} a las ${existing.time}. ¿Para qué día la muevo? Atendemos de lunes a sábado.`, state, summary: null };
    if (!a.preferredTime) return { say: '¿A qué hora la muevo, entre 9 de la mañana y 7 de la noche?', state, summary: null };
    state.status = 'confirming';
    return { say: `Te confirmo el cambio. Tu cita de ${existing.serviceName} pasaría al ${resolveAppointmentDate(a.preferredDay, a.preferredTime)} a las ${a.preferredTime}. ¿Está correcto? Di sí para reagendar o no para dejarla como está.`, state, summary: null };
  }
  const wantsBooking = /(cita|agendar|reservar|quiero|apartar|me llamo|mi nombre|telefono|celular)/.test(t) || phone || name;
  const asksPrice = /(precio|cuesta|costo|cuanto|vale)/.test(t);

  if (service && asksPrice && !wantsBooking) {
    return {
      say: `La ${service.name} cuesta ${service.priceMxn} pesos y dura aproximadamente ${service.durationMin} minutos. El precio final de cualquier tratamiento solo se define tras la valoración en persona. ¿Quieres que te agende?`,
      state,
      summary: null,
    };
  }

  const missing = nextQuestion(state);
  if (missing) {
    const prefix = service ? `Claro. La ${service.name} cuesta ${service.priceMxn} pesos y dura aproximadamente ${service.durationMin} minutos. ` : '';
    return { say: prefix + missing, state, summary: null };
  }

  // All fields captured: spoken confirmation before closing, so a
  // recognition error can be corrected without restarting.
  state.status = 'confirming';
  const svc = serviceById(a.serviceId);
  return {
    say: `Te confirmo los datos. ${a.patientName}, cita de ${svc.name} de ${svc.priceMxn} pesos, el ${resolveAppointmentDate(a.preferredDay, a.preferredTime)} a las ${a.preferredTime}, celular ${phonePairs(a.phone)}. ¿Está correcto? Di sí para agendar o dime qué corrijo.`,
    state,
    summary: null,
  };
}

module.exports = { reply, services, CLINIC, emptyState, buildReceptionSummary, resolveDateISO, resolveAppointmentDate };
