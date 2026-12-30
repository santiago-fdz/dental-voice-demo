// Agenda sin empalmes. Producción: Upstash/Vercel KV REST (env
// UPSTASH_REDIS_REST_URL/TOKEN o KV_REST_API_URL/TOKEN) con candados
// SET NX por bloque de 15 min. Sin env: memoria del proceso (demo,
// una instancia caliente). Interfaz async en ambos casos.
const crypto = require('crypto');
const mem = global.__dentalAgenda || (global.__dentalAgenda = { appts: new Map(), slots: new Map(), sessions: new Map() });
const RURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const RTOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
async function redis(...cmd) {
  const r = await fetch(RURL, { method: 'POST', headers: { authorization: `Bearer ${RTOK}`, 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error('redis ' + r.status);
  return (await r.json()).result;
}
const useRedis = () => Boolean(RURL && RTOK);
function slotKeys(dateISO, time, dur) {
  const [h, m] = time.split(':').map(Number); const keys = [];
  for (let t = h * 60 + m; t < h * 60 + m + dur; t += 15) keys.push(`slot:${dateISO}:${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  return keys;
}
async function acquire(keys, id) {
  if (!useRedis()) { if (keys.some(k => mem.slots.has(k) && mem.slots.get(k) !== id)) return false; keys.forEach(k => mem.slots.set(k, id)); return true; }
  const got = [];
  for (const k of keys) { const ok = await redis('SET', k, id, 'NX', 'EX', 60 * 60 * 24 * 90); if (!ok) { for (const g of got) await redis('DEL', g); return false; } got.push(k); }
  return true;
}
async function release(keys, id) {
  if (!useRedis()) { keys.forEach(k => { if (mem.slots.get(k) === id) mem.slots.delete(k); }); return; }
  for (const k of keys) { if (await redis('GET', k) === id) await redis('DEL', k); }
}
async function saveAppt(a) {
  if (!useRedis()) { mem.appts.set(a.phone, a); return; }
  await redis('SET', `appt:${a.phone}`, JSON.stringify(a), 'EX', 60 * 60 * 24 * 90);
  await redis('SET', `appt:id:${a.id}`, JSON.stringify(a), 'EX', 60 * 60 * 24 * 90);
}
async function findByPhone(phone) {
  if (!useRedis()) return mem.appts.get(phone) || null;
  const v = await redis('GET', `appt:${phone}`); return v ? JSON.parse(v) : null;
}
async function findById(id) {
  if (!useRedis()) return [...mem.appts.values()].find(a => a.id === id) || null;
  const v = await redis('GET', `appt:id:${id}`); return v ? JSON.parse(v) : null;
}
async function deleteAppt(a) {
  await release(slotKeys(a.dateISO, a.time, a.durationMin), a.id);
  if (!useRedis()) { mem.appts.delete(a.phone); return; }
  await redis('DEL', `appt:${a.phone}`); await redis('DEL', `appt:id:${a.id}`);
}
// book -> {ok, appt} | {ok:false, conflict:true}
async function book({ phone, patientName, serviceId, serviceName, priceMxn, durationMin, dateISO, dayLabel, time }) {
  const existing = await findByPhone(phone);
  if (existing && existing.dateISO === dateISO && existing.time === time) return { ok: true, appt: existing, duplicate: true };
  const appt = { id: crypto.randomUUID(), phone, patientName, serviceId, serviceName, priceMxn, durationMin, dateISO, dayLabel, time, createdAt: new Date().toISOString() };
  if (!await acquire(slotKeys(dateISO, time, durationMin), appt.id)) return { ok: false, conflict: true };
  if (existing) await deleteAppt(existing);
  await saveAppt(appt);
  return { ok: true, appt };
}
async function cancel(phone) { const a = await findByPhone(phone); if (!a) return null; await deleteAppt(a); return a; }
async function reschedule(phone, dateISO, dayLabel, time) {
  const a = await findByPhone(phone); if (!a) return { ok: false, notFound: true };
  const keys = slotKeys(dateISO, time, a.durationMin);
  if (!await acquire(keys, a.id)) return { ok: false, conflict: true, appt: a };
  await release(slotKeys(a.dateISO, a.time, a.durationMin).filter(k => !keys.includes(k)), a.id);
  a.dateISO = dateISO; a.dayLabel = dayLabel; a.time = time;
  await saveAppt(a);
  return { ok: true, appt: a };
}
async function isFree(dateISO, time, dur) {
  const keys = slotKeys(dateISO, time, dur);
  if (!useRedis()) return !keys.some(k => mem.slots.has(k));
  for (const k of keys) if (await redis('GET', k)) return false;
  return true;
}
async function alternatives(dateISO, time, dur) {
  const [h, m] = time.split(':').map(Number); const out = [];
  for (let d = 30; d <= 240 && out.length < 2; d += 30) {
    for (const t of [h * 60 + m + d, h * 60 + m - d]) {
      if (t < 9 * 60 || t + dur > 19 * 60) continue;
      const s = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      if (await isFree(dateISO, s, dur) && !out.includes(s)) out.push(s);
      if (out.length >= 2) break;
    }
  }
  return out;
}
// Sesiones por CallSid: el estado ya no viaja en la URL.
async function getSession(id) {
  if (!id) return null;
  if (!useRedis()) return mem.sessions.get(id) || null;
  const v = await redis('GET', `sess:${id}`); return v ? JSON.parse(v) : null;
}
async function setSession(id, state) {
  if (!id) return;
  if (!useRedis()) { mem.sessions.set(id, state); return; }
  await redis('SET', `sess:${id}`, JSON.stringify(state), 'EX', 3600);
}
module.exports = { book, cancel, reschedule, findByPhone, findById, alternatives, getSession, setSession, persistent: useRedis, _mem: mem };
