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
    status: 'collecting', // collecting | booked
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
  return /(no puedo respirar|dificultad para respirar|hinchazon.*(cara|cuello)|sangrado que no para|golpe.*(cara|boca|diente)|diente.*(se salio|arrancado)|fiebre.*hinch)/.test(t);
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

function reply(text, state = emptyState()) {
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

  // All fields captured: fictional demo agenda confirms automatically.
  state.status = 'booked';
  state.receptionSummary = buildReceptionSummary(state);
  const svc = serviceById(a.serviceId);
  return {
    say: `Listo, ${a.patientName}. Tu cita de ${svc.name}, de ${svc.priceMxn} pesos, quedó agendada para el ${resolveAppointmentDate(a.preferredDay, a.preferredTime)} a las ${a.preferredTime}. Te llegará la confirmación al ${phonePairs(a.phone)}. Esto es una demostración ficticia. Gracias por llamar.`,
    state,
    summary: state.receptionSummary,
  };
}

module.exports = { reply, services, CLINIC, emptyState, buildReceptionSummary };
