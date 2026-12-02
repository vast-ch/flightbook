// Creates an instructor, a school (instructor = admin team member, plus a
// second team member, who also owns a second school), its
// students (the first three with flights), a tandem pilot and a pilot with a
// login (also registered in the fake Keycloak) directly in Postgres, and mints
// a legacy JWT for the instructor
// (the API's CompositeAuthGuard falls back to JWT_SECRET-signed tokens when
// Keycloak rejects them). Appointments are created per test by the specs.
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JWT_SECRET, KEYCLOAK_URL, PG_CONTAINER, SEED } from '../tests/seed-data.js';

const AUTH_DIR = fileURLToPath(new URL('../.auth/', import.meta.url));

const psql = (sql) =>
  execFileSync('docker', ['exec', PG_CONTAINER, 'psql', '-U', 'fb', '-d', 'flightbook_test', '-tAqc', sql], { encoding: 'utf8' }).trim();
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (payload) => {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${body}.${createHmac('sha256', JWT_SECRET).update(body).digest('base64url')}`;
};

const newUser = (u) =>
  psql(`insert into data.app_user (email, firstname, lastname, enabled, created_at, validated_at, payment_exempted, last_login)
        values (${q(u.email)}, ${q(u.firstname)}, ${q(u.lastname)}, true, now() - interval '1 day', now(), true, now())
        returning id`);

const instructorId = newUser(SEED.instructor);
const schoolConfig = {
  schoolModule: { active: true, validateFlights: true, userCanEditControlSheet: true },
  tandemModule: { active: true },
};
const schoolId = psql(`
  insert into data.school (name, address1, plz, city, phone, email, language, config)
  values (${q(SEED.school.name)}, 'Seestrasse 1', '6376', 'Emmetten', '+41410000000', 'school@local.test', 'de', ${q(JSON.stringify(schoolConfig))})
  returning id`);
psql(`insert into data.team_member (admin, user_id, school_id) values (true, ${instructorId}, ${schoolId})`);
const coInstructorId = newUser(SEED.coInstructor);
psql(`insert into data.team_member (admin, user_id, school_id) values (false, ${coInstructorId}, ${schoolId})`);
// Not a student, so specs that subscribe "every student" leave it out.
psql(`insert into data.tandem_pilot (user_id, school_id) values (${newUser(SEED.tandemPilot)}, ${schoolId})`);
const studentUserIds = [];
for (const s of SEED.students) {
  const userId = newUser(s);
  studentUserIds.push(userId);
  psql(`insert into data.student (user_id, school_id) values (${userId}, ${schoolId})`);
}

// The co-instructor's own school, after the first one (the app selects a
// user's first school).
const second = SEED.secondSchool;
const secondSchoolId = psql(`
  insert into data.school (name, address1, plz, city, phone, email, language, config)
  values (${q(second.name)}, 'Bergstrasse 2', '6390', 'Engelberg', '+41410000001', 'second@local.test', 'de',
          ${q(JSON.stringify({ schoolModule: { active: true, validateFlights: false } }))})
  returning id`);
psql(`insert into data.team_member (admin, user_id, school_id) values (true, ${coInstructorId}, ${secondSchoolId})`);
psql(`insert into data.appointment_type (name, school_id, color) values (${q(second.appointmentType)}, ${secondSchoolId}, '#2e7d32')`);
psql(`insert into data.student (user_id, school_id) values (${newUser(second.student)}, ${secondSchoolId})`);

// Flights of the first students: own glider and places. Created a month ago,
// so they are older than any archiving a test does (archived students only
// show flights created before they were archived).
const flightOwners = [...new Set(SEED.flights.map((f) => f.student))];
const gear = {};
for (const i of flightOwners) {
  const u = studentUserIds[i];
  gear[i] = {
    glider: psql(`insert into data.glider (user_id, brand, name, tandem) values (${u}, ${q(SEED.glider.brand)}, ${q(SEED.glider.name)}, false) returning id`),
    start: psql(`insert into data.place (user_id, name, altitude, country) values (${u}, ${q(SEED.places.start)}, 1590, 'ch') returning id`),
    landing: psql(`insert into data.place (user_id, name, altitude, country) values (${u}, ${q(SEED.places.landing)}, 780, 'ch') returning id`),
  };
}
for (const [n, f] of SEED.flights.entries()) {
  const g = gear[f.student];
  const validation = f.validated
    ? `'VALIDATED', ${schoolId}, ${instructorId}, now() - interval '20 days'`
    : 'null, null, null, null';
  psql(`insert into data.flight (user_id, glider_id, start_id, landing_id, date, time, km, description, shv_alone, timestamp,
          validation_state, validation_school_id, validation_user_id, validation_timestamp)
        values (${studentUserIds[f.student]}, ${g.glider}, ${g.start}, ${g.landing}, '${f.date}', '${f.time}', ${f.km}, ${q(f.description)}, false,
          now() - interval '30 days' + make_interval(mins => ${n}), ${validation})`);
}

// The pilot who logs in: a Keycloak user first (its id goes in keycloak_id,
// the way the API stores real ones), then the Flightbook account. last_login
// is set so the first login is not a "welcome" one.
const pilot = SEED.existingPilot;
const kc = await fetch(`${KEYCLOAK_URL}/admin/realms/flightbook/users`, {
  method: 'POST',
  headers: { Authorization: 'Bearer seed', 'content-type': 'application/json' },
  body: JSON.stringify({ email: pilot.email, firstName: pilot.firstname, lastName: pilot.lastname, enabled: true,
    credentials: [{ type: 'password', value: pilot.password, temporary: false }] }),
});
if (kc.status !== 201) throw new Error(`fake keycloak: creating ${pilot.email} → ${kc.status}`);
const keycloakId = kc.headers.get('location').split('/').pop();
psql(`insert into data.app_user (email, firstname, lastname, enabled, created_at, validated_at, payment_exempted, last_login, keycloak_id)
      values (${q(pilot.email)}, ${q(pilot.firstname)}, ${q(pilot.lastname)}, true, now() - interval '1 day', now(), false, now(), ${q(keycloakId)})`);

const now = Math.floor(Date.now() / 1000);
const token = sign({ sub: Number(instructorId), email: SEED.instructor.email, iat: now, exp: now + 30 * 24 * 3600 });
fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.writeFileSync(AUTH_DIR + 'token.txt', token);
fs.writeFileSync(AUTH_DIR + 'school.txt', schoolId);

console.log(`seeded instructor #${instructorId}, school #${schoolId}, ${SEED.students.length} students, pilot ${pilot.email}`);
