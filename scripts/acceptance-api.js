const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:3000';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD
  || (fs.existsSync(path.join(process.cwd(), '.local-admin-password'))
    ? fs.readFileSync(path.join(process.cwd(), '.local-admin-password'), 'utf8').trim()
    : '');

async function req(path, options = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
  const res = await fetch(BASE + path, Object.assign({}, options, { headers }));
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function nextOpenDate(items) {
  const open = items.find((d) => !d.closed);
  if (!open) throw new Error('没有可预约日期');
  return open.date;
}

async function main() {
  const health = await req('/api/health');
  assert(health.data.ok, 'health failed');

  const adminLogin = await req('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: ADMIN_PASSWORD }),
  });
  assert(adminLogin.status === 200, 'admin login failed');
  const adminAuth = { Authorization: `Bearer ${adminLogin.data.token}` };

  const badLogin = await req('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'wrong' }),
  });
  assert(badLogin.status === 401, 'wrong password should fail');

  const userA = await req('/api/auth/mock-login', {
    method: 'POST',
    body: JSON.stringify({ nickname: '顾客甲', phone: '13800000001', openid: 'mock-a' }),
  });
  const userB = await req('/api/auth/mock-login', {
    method: 'POST',
    body: JSON.stringify({ nickname: '顾客乙', phone: '13800000002', openid: 'mock-b' }),
  });
  const userC = await req('/api/auth/mock-login', {
    method: 'POST',
    body: JSON.stringify({ nickname: '顾客丙', phone: '13800000003', openid: 'mock-c' }),
  });
  assert(userA.data.simulated === true, 'login should be simulated');

  const calendar = await req('/api/calendar?days=14');
  const date = nextOpenDate(calendar.data.items);

  const noTechAvail = await req(`/api/availability?service_id=3&date=${date}`);
  assert(noTechAvail.status === 400 && noTechAvail.data.code === 'technician_required', 'availability must require technician');

  const noTechBook = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userA.data.token}` },
    body: JSON.stringify({ service_id: 3, date, start_time: '10:00' }),
  });
  assert(noTechBook.status === 400 && noTechBook.data.code === 'technician_required', 'booking must require technician');

  const french = await req('/api/services/3');
  assert(french.data.item.duration_minutes === 90, 'french duration should be 90');

  const bookLong = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userA.data.token}` },
    body: JSON.stringify({ service_id: 3, technician_id: 1, date, start_time: '10:00' }),
  });
  assert(bookLong.status === 200, `long booking failed: ${JSON.stringify(bookLong.data)}`);
  assert(bookLong.data.item.end_time === '11:30', '90 min from 10:00 should end 11:30');

  const conflict = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userB.data.token}` },
    body: JSON.stringify({ service_id: 1, technician_id: 1, date, start_time: '10:30' }),
  });
  assert(conflict.status === 409 && conflict.data.code === 'technician_busy', 'technician conflict should fail');
  assert(Array.isArray(conflict.data.technician_free_starts), 'should return technician free starts');
  assert(!conflict.data.technician_free_starts.includes('10:00'), '10:00 should not be free for technician 1');
  assert(!conflict.data.technician_free_starts.includes('10:30'), '10:30 should not be free for technician 1');
  assert(conflict.data.technician_free_starts.includes('11:30'), '11:30 should be free after 90 min service');

  const avail = await req(`/api/availability?service_id=1&technician_id=1&date=${date}`);
  const slot1030 = avail.data.slots.find((s) => s.start === '10:30');
  assert(slot1030 && slot1030.available === false, '10:30 should be unavailable for busy technician');

  const late = await req(`/api/availability?service_id=6&technician_id=2&date=${date}`);
  const slot1900 = late.data.slots.find((s) => s.start === '19:00');
  assert(slot1900 && slot1900.available === false, '120 min starting 19:00 should exceed 20:00 close');

  await req('/api/admin/settings', {
    method: 'PUT',
    headers: adminAuth,
    body: JSON.stringify({ slot_minutes: 30, capacity_per_slot: 2 }),
  });

  const capDate = calendar.data.items.filter((d) => !d.closed)[1].date;
  const cap1 = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userA.data.token}` },
    body: JSON.stringify({ service_id: 5, technician_id: 1, date: capDate, start_time: '15:00' }),
  });
  const cap2 = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userB.data.token}` },
    body: JSON.stringify({ service_id: 5, technician_id: 2, date: capDate, start_time: '15:00' }),
  });
  assert(cap1.status === 200 && cap2.status === 200, 'two guests should fill capacity 2');

  const cap3 = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userC.data.token}` },
    body: JSON.stringify({ service_id: 5, technician_id: 3, date: capDate, start_time: '15:00' }),
  });
  assert(cap3.status === 409 && cap3.data.code === 'capacity', 'third guest should hit store capacity');

  const spanDate = calendar.data.items.filter((d) => !d.closed)[2].date;
  const fillLater1 = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userA.data.token}` },
    body: JSON.stringify({ service_id: 5, technician_id: 2, date: spanDate, start_time: '16:30' }),
  });
  const fillLater2 = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userB.data.token}` },
    body: JSON.stringify({ service_id: 5, technician_id: 3, date: spanDate, start_time: '16:30' }),
  });
  assert(fillLater1.status === 200 && fillLater2.status === 200, 'later slot should be filled');

  const spanStart = await req('/api/appointments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userC.data.token}` },
    body: JSON.stringify({ service_id: 3, technician_id: 1, date: spanDate, start_time: '16:00' }),
  });
  assert(spanStart.status === 409 && spanStart.data.code === 'capacity', '90 min start must check later full slot');

  const listed = await req('/api/appointments', {
    headers: { Authorization: `Bearer ${userA.data.token}` },
  });
  assert(listed.data.items.length >= 1, 'customer should see orders');
  const cancelId = bookLong.data.item.id;
  const cancelled = await req(`/api/appointments/${cancelId}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${userA.data.token}` },
    body: JSON.stringify({ reason: '验收取消' }),
  });
  assert(cancelled.data.item.status === 'cancelled', 'customer cancel failed');

  console.log('API acceptance passed');
  console.log(JSON.stringify({
    date,
    long_end: bookLong.data.item.end_time,
    conflict_free: conflict.data.technician_free_starts,
    capacity_error: cap3.data,
    span_error: spanStart.data,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
