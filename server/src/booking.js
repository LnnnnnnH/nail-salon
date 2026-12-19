const { db, getStore } = require('./db');

const OCCUPYING = ['pending', 'confirmed'];

function isDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
}

function isTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
}

function toMinutes(hhmm) {
  if (!isTime(hhmm)) return NaN;
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
}

function fromMinutes(total) {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function weekdayOf(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  return new Date(y, mo - 1, d).getDay();
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function occupiedSlotStarts(startTime, durationMinutes, slotMinutes) {
  const start = toMinutes(startTime);
  const end = start + durationMinutes;
  const slots = [];
  for (let t = start; t < end; t += slotMinutes) {
    slots.push(fromMinutes(t));
  }
  return slots;
}

function listStartTimes(openTime, closeTime, slotMinutes) {
  const open = toMinutes(openTime);
  const close = toMinutes(closeTime);
  const starts = [];
  for (let t = open; t + slotMinutes <= close; t += slotMinutes) {
    starts.push(fromMinutes(t));
  }
  return starts;
}

async function getSettings(storeId) {
  return db.prepare('SELECT * FROM business_settings WHERE store_id = ?').get(storeId);
}

async function getDayHours(storeId, dateStr) {
  const holiday = await db
    .prepare('SELECT * FROM holidays WHERE store_id = ? AND date = ?')
    .get(storeId, dateStr);
  if (holiday) {
    return { closed: true, reason: holiday.reason || '休息日', holiday: true };
  }
  const weekday = weekdayOf(dateStr);
  const hours = await db
    .prepare('SELECT * FROM business_hours WHERE store_id = ? AND weekday = ?')
    .get(storeId, weekday);
  if (!hours || hours.is_closed) {
    return { closed: true, reason: '休息日', holiday: false };
  }
  return {
    closed: false,
    open_time: hours.open_time,
    close_time: hours.close_time,
  };
}

async function occupyingAppointments(storeId, dateStr, excludeId) {
  const rows = await db
    .prepare(
      `SELECT * FROM appointments
       WHERE store_id = ? AND date = ? AND status IN ('pending', 'confirmed')`
    )
    .all(storeId, dateStr);
  if (!excludeId) return rows;
  return rows.filter((row) => row.id !== Number(excludeId));
}

function appointmentOccupiesSlot(appt, slotStart, slotMinutes) {
  const slotFrom = toMinutes(slotStart);
  const slotTo = slotFrom + slotMinutes;
  return rangesOverlap(toMinutes(appt.start_time), toMinutes(appt.end_time), slotFrom, slotTo);
}

function technicianBusyOnSlot(appointments, technicianId, slotStart, slotMinutes) {
  return appointments.some(
    (appt) =>
      appt.technician_id === Number(technicianId) &&
      appointmentOccupiesSlot(appt, slotStart, slotMinutes)
  );
}

function storeCountOnSlot(appointments, slotStart, slotMinutes) {
  return appointments.filter((appt) => appointmentOccupiesSlot(appt, slotStart, slotMinutes)).length;
}

async function inspectStart({
  storeId,
  date,
  startTime,
  durationMinutes,
  technicianId,
  excludeAppointmentId,
}) {
  if (!isDate(date) || !isTime(startTime)) {
    return {
      ok: false,
      code: 'invalid_time',
      error: '请选择有效的预约日期和时间',
      slots: [],
      end_time: '',
    };
  }
  const settings = await getSettings(storeId);
  const hours = await getDayHours(storeId, date);
  const slotMinutes = settings.slot_minutes;
  const duration = Number(durationMinutes);
  const start = toMinutes(startTime);
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) {
    return {
      ok: false,
      code: 'invalid_time',
      error: '请选择有效的预约日期和时间',
      slots: [],
      end_time: '',
    };
  }
  const end = start + duration;
  const endTime = fromMinutes(end);
  const slots = occupiedSlotStarts(startTime, duration, slotMinutes);
  const appointments = await occupyingAppointments(storeId, date, excludeAppointmentId);

  if (hours.closed) {
    return {
      ok: false,
      code: 'closed',
      error: hours.reason === '休息日' ? '当天休息，不能预约' : `当天休息：${hours.reason}`,
      slots,
      end_time: endTime,
    };
  }

  if (start < toMinutes(hours.open_time) || end > toMinutes(hours.close_time)) {
    return {
      ok: false,
      code: 'hours',
      error: '该开始时间会超出营业时间',
      slots,
      end_time: endTime,
    };
  }

  for (const slot of slots) {
    const slotEnd = toMinutes(slot) + slotMinutes;
    if (toMinutes(slot) < toMinutes(hours.open_time) || slotEnd > toMinutes(hours.close_time)) {
      return {
        ok: false,
        code: 'hours',
        error: '该开始时间占用的时段超出营业时间',
        slots,
        end_time: endTime,
      };
    }
  }

  if (!technicianId) {
    return {
      ok: false,
      code: 'technician_required',
      error: '请选择美甲师',
      slots,
      end_time: endTime,
    };
  }

  const technician = await db
    .prepare('SELECT * FROM technicians WHERE id = ? AND store_id = ? AND enabled = 1')
    .get(Number(technicianId), storeId);
  if (!technician) {
    return {
      ok: false,
      code: 'technician_missing',
      error: '美甲师不存在或已停用',
      slots,
      end_time: endTime,
    };
  }

  for (const slot of slots) {
    if (technicianBusyOnSlot(appointments, technicianId, slot, slotMinutes)) {
      return {
        ok: false,
        code: 'technician_busy',
        error: '这位美甲师在该时段不可预约',
        slots,
        end_time: endTime,
      };
    }
  }

  for (const slot of slots) {
    if (storeCountOnSlot(appointments, slot, slotMinutes) >= settings.capacity_per_slot) {
      return {
        ok: false,
        code: 'capacity',
        error: '该时段门店接待已满',
        slots,
        end_time: endTime,
        full_slot: slot,
      };
    }
  }

  return { ok: true, slots, end_time: endTime, hours, settings };
}

async function technicianFreeStarts({ storeId, date, durationMinutes, technicianId, excludeAppointmentId }) {
  const settings = await getSettings(storeId);
  const hours = await getDayHours(storeId, date);
  if (hours.closed) return [];
  const starts = listStartTimes(hours.open_time, hours.close_time, settings.slot_minutes);
  const free = [];
  for (const start of starts) {
    const result = await inspectStart({
      storeId,
      date,
      startTime: start,
      durationMinutes,
      technicianId,
      excludeAppointmentId,
    });
    if (result.ok) free.push(start);
  }
  return free;
}

async function availability({ storeId, date, service, technicianId, excludeAppointmentId }) {
  if (!technicianId) {
    return { error: '请选择美甲师', code: 'technician_required' };
  }
  const settings = await getSettings(storeId);
  const hours = await getDayHours(storeId, date);
  if (hours.closed) {
    return {
      date,
      closed: true,
      reason: hours.reason,
      slots: [],
      technician_free_starts: [],
    };
  }
  const starts = listStartTimes(hours.open_time, hours.close_time, settings.slot_minutes);
  const slots = [];
  for (const start of starts) {
    const result = await inspectStart({
      storeId,
      date,
      startTime: start,
      durationMinutes: service.duration_minutes,
      technicianId,
      excludeAppointmentId,
    });
    slots.push({
      start,
      end: result.end_time,
      available: result.ok,
      reason: result.ok ? '' : result.error,
      code: result.ok ? '' : result.code,
    });
  }
  return {
    date,
    closed: false,
    open_time: hours.open_time,
    close_time: hours.close_time,
    slot_minutes: settings.slot_minutes,
    capacity_per_slot: settings.capacity_per_slot,
    duration_minutes: service.duration_minutes,
    slots,
    technician_free_starts: slots.filter((s) => s.available).map((s) => s.start),
  };
}

async function currentStoreId() {
  const store = await getStore();
  return store ? store.id : null;
}

module.exports = {
  OCCUPYING,
  toMinutes,
  fromMinutes,
  occupiedSlotStarts,
  isDate,
  isTime,
  inspectStart,
  technicianFreeStarts,
  availability,
  getDayHours,
  getSettings,
  currentStoreId,
};
