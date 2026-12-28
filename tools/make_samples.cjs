// Builds six synthetic shift report exports by driving the real shift report app (jsdom) and its own export code.
// Usage: node make_shifts.cjs <path to shift-report repo> <output dir> [<output dir> ...]
// Run with TZ=UTC: the fake clock below is Perth wall-clock time written as UTC, so dates and times read as local.
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');
const [appDir, ...outDirs] = process.argv.slice(2);
const read = f => fs.readFileSync(path.join(appDir, f), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- deterministic randomness ---------- */
let seed = 20261222;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const jit = (a, b) => a + (b - a) * rnd();
const r1 = x => Math.round(x * 10) / 10;

/* ---------- site setup: the demo Iron Wattle site with a full hauling fleet ---------- */
const T785 = ['DT11', 'DT12', 'DT13', 'DT14', 'DT16', 'DT17', 'DT18', 'DT19', 'DT20', 'DT21'];
const T777 = ['DT15', 'DT22', 'DT23', 'DT24'];
const trucks = [...T785, ...T777].sort();
const fleet = [
  { unit: 'EX01', type: 'Excavator', model: 'Hitachi EX2600' }, { unit: 'EX02', type: 'Excavator', model: 'Liebherr R9250' },
  ...trucks.map(u => ({ unit: u, type: 'Truck', model: T777.includes(u) ? 'CAT 777' : 'CAT 785' })),
  { unit: 'DR02', type: 'Drill', model: 'Epiroc D65' }, { unit: 'DZ01', type: 'Dozer', model: 'CAT D10' },
  { unit: 'GR01', type: 'Grader', model: 'CAT 16M' }, { unit: 'WC01', type: 'Water cart', model: 'CAT 777 water cart' }];
// who runs what, per crew (unit -> person)
const crewA = {
  supervisor: 'Priya Shah',
  ops: { EX01: 'D. Kowalski', EX02: 'H. Tran', DT11: 'B. Okafor', DT12: 'C. Murray', DT13: 'E. Silva', DT14: 'I. Haddad', DT15: 'J. Byrne', DT16: 'K. Tanaka', DT17: 'L. Mensah', DT18: 'M. Novak', DT19: 'N. Reid', DT20: 'O. Petrov', DT21: 'P. Fraser', DT22: 'Q. Abbott', DT23: 'R. Kaur', DT24: 'S. Duffy', DR02: 'F. Lindqvist', DZ01: 'G. Rossi', GR01: 'T. Walsh', WC01: 'U. Bianchi' } };
const crewB = {
  supervisor: 'Sam Carter',
  ops: { EX01: 'J. Nguyen', EX02: 'R. Patel', DT11: 'K. Wilson', DT12: 'L. Brown', DT13: 'M. Singh', DT14: 'V. Ahmed', DT15: 'W. Thompson', DT16: 'X. Lee', DT17: 'Y. Morales', DT18: 'Z. Costa', DT19: 'A. Ferguson', DT20: 'B. Ivanova', DT21: 'C. Yilmaz', DT22: 'D. Harris', DT23: 'E. Kim', DT24: 'F. Mitchell', DR02: 'T. Moore', DZ01: 'A. Clarke', GR01: 'G. Doyle', WC01: 'N. Hughes' } };
const roleOf = u => ({ Excavator: 'Excavator operator', Truck: 'Truck operator', Drill: 'Driller', Dozer: 'Dozer operator', Grader: 'Grader operator', 'Water cart': 'Water cart operator' })[fleet.find(f => f.unit === u).type];
const crewPeople = c => [{ name: c.supervisor, role: 'Supervisor' }, ...fleet.map(f => ({ name: c.ops[f.unit], role: roleOf(f.unit) }))];
const settings = {
  site: 'Iron Wattle (demo)', shiftHours: 12, bcmTarget: 22000, email: '',
  trucks: [{ type: 'CAT 777', bcm: 35 }, { type: 'CAT 785', bcm: 50 }, { type: 'CAT 789', bcm: 70 }],
  materials: [{ name: 'Ore', sg: 2.7 }, { name: 'Low grade', sg: 2.6 }, { name: 'Waste', sg: 2.4 }, { name: 'Topsoil', sg: 1.8 }],
  pits: [{ name: 'Pit 3' }, { name: 'Pit 1' }, { name: 'North cutback' }],
  fleet, crews: [{ name: 'A crew', people: crewPeople(crewA) }, { name: 'B crew', people: crewPeople(crewB) }],
  capture: { production: 'manual', equipment: 'manual', delays: 'manual' },
};

/* ---------- SMU readings carried from shift to shift ---------- */
const smu = { EX01: 12438.6, EX02: 9860.9, DR02: 6641.2, DZ01: 7772.5, GR01: 5310.4, WC01: 8822.0 };
trucks.forEach((u, i) => { smu[u] = r1(14000 + i * 1371.37 + (i % 3) * 211.74 + i * i * 3.13); });

// loads per operating hour by haul route (day shift); night shift cycles run about 6% slower
const RATE = { ore: 2.3, lg: 2.5, waste785: 3.0, waste777: 3.3 };
const EX01_FLEET = ['DT11', 'DT12', 'DT13', 'DT14', 'DT16', 'DT17'];
const EX02_785 = ['DT18', 'DT19', 'DT20', 'DT21'];
const EX02_777 = ['DT15', 'DT22', 'DT23', 'DT24'];

const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rid = (date, hhmm) => `SR-${date.replace(/-/g, '')}-${hhmm.replace(':', '')}-${Array.from({ length: 3 }, () => ALPH[Math.floor(rnd() * 32)]).join('')}`;

/* ---------- the six shifts ---------- */
const SHIFTS = [
  {
    date: '2026-12-22', shift: 'Day', crew: 'A crew', c: crewA, weather: 'Hot', created: '05:47', exported: ['2026-12-22', '18:24'],
    toolbox: 'Heat stress and hydration',
    safety: [{ type: 'Hazard', time: '14:15', desc: 'Windrow low on west side of ramp 1', action: 'Dozer DZ01 rebuilt windrow to half wheel height', reported: 'Superintendent' }],
    delays: [
      { unit: 'DT19', code: 'BD', start: '07:40', minutes: 55, comment: 'Low coolant alarm, fitter found loose hose clamp and topped up' },
      { unit: 'EX01', code: 'BL', start: '12:30', minutes: 45, comment: 'Pit cleared for blast 3-490-005' },
      { unit: 'EX02', code: 'BL', start: '12:30', minutes: 45, comment: 'Pit cleared for blast 3-490-005' },
      { unit: 'DR02', code: 'BL', start: '12:20', minutes: 55, comment: 'Rig trammed out of blast zone for 3-490-005' },
      { unit: 'DZ01', code: 'BL', start: '12:30', minutes: 45, comment: 'Pit cleared for blast 3-490-005' }],
    absent: [],
    ex01Lines: [{ material: 'Ore', source: '3-480-012', dest: 'ROM pad', share: 0.82 }, { material: 'Low grade', source: '3-480-013', dest: 'Low grade stockpile', share: 0.18 }],
    ex02Lines: { source785: '3-470-021', source777: '3-470-021' },
    drill: { pattern: '3-490-006', holes: 58, metres: 348 },
    blast: { fired: true, shot: '3-490-005', time: '12:45', bcm: '38900' },
    anc: { DZ01: 9.2, GR01: 8.4, WC01: 10.1 },
    notes: 'Good shift on both diggers. EX01 on ore at 3-480-012 with some low grade from 013. EX02 in waste at 3-470-021. Blast 3-490-005 fired at 12:45, no fly rock, pit open again at 13:15. DT19 lost 55 min to a coolant leak, fixed by the fitter.',
    next: 'EX01 has about 4 hrs left on 3-480-012 ore, then moves to 013. EX02 stays on 3-470-021. DR02 on pattern 3-490-006 with 116 holes to go. West windrow on ramp 1 rebuilt, keep an eye on it.',
  },
  {
    date: '2026-12-22', shift: 'Night', crew: 'B crew', c: crewB, weather: 'Fine', created: '17:46', exported: ['2026-12-23', '06:21'],
    toolbox: 'Fatigue on night shift',
    safety: [{ type: 'Near miss', time: '02:10', desc: 'Light vehicle entered haul road without radio call at ramp 2', action: 'Stopped traffic, driver re-briefed on radio protocol', reported: 'Superintendent' }],
    delays: [
      { unit: 'DT13', code: 'BD', start: '23:10', minutes: 130, comment: 'Cut tyre, right rear inner, changed at workshop' },
      { unit: 'EX01', code: 'BD', start: '03:20', minutes: 40, comment: 'Lost bucket tooth, fitter replaced GET' },
      { unit: 'EX02', code: 'OT', start: '00:40', minutes: 35, comment: 'Moved from 3-470-021 to 3-470-022 and set up new face' }],
    absent: [],
    ex01Lines: [{ material: 'Ore', source: '3-480-012', dest: 'ROM pad', share: 0.38 }, { material: 'Ore', source: '3-480-013', dest: 'ROM pad', share: 0.47 }, { material: 'Low grade', source: '3-480-013', dest: 'Low grade stockpile', share: 0.15 }],
    ex02Lines: { split: true, sourceA: '3-470-021', sourceB: '3-470-022', shareA: 0.4 },
    drill: { pattern: '3-490-006', holes: 52, metres: 312 },
    blast: { fired: false, shot: '', time: '', bcm: '' },
    anc: { DZ01: 7.6, GR01: 6.8, WC01: 5.4 },
    notes: 'Steady night. EX01 finished the ore on 3-480-012 at about 01:30 and moved on to 013. EX02 moved to 3-470-022 after midnight. DT13 out 2 hrs 10 min for a cut tyre. Near miss at ramp 2 with a light vehicle, driver re-briefed.',
    next: 'EX01 on ore at 3-480-013. EX02 on waste at 3-470-022. DR02 has 64 holes left on 3-490-006. DT12 is due for its 250 hr service at 12:00.',
  },
  {
    date: '2026-12-23', shift: 'Day', crew: 'A crew', c: crewA, weather: 'Hot', created: '05:49', exported: ['2026-12-23', '18:31'],
    toolbox: 'Isolating hoses and pressurised systems',
    safety: [{ type: 'Hazard', time: '10:25', desc: 'Hydraulic oil sprayed from a split boom hose on EX02', action: 'Unit isolated, area barricaded, spill kit used, field service called', reported: 'Maintenance supervisor' }],
    delays: [
      { unit: 'EX02', code: 'BD', start: '10:20', minutes: 150, comment: 'Split hydraulic hose on boom, replaced by field service' },
      { unit: 'DT12', code: 'PM', start: '12:00', minutes: 180, comment: '250 hr service' },
      { unit: 'DT15', code: 'WT', start: '10:30', minutes: 140, comment: 'Parked while EX02 was down' },
      { unit: 'DT22', code: 'WT', start: '10:30', minutes: 140, comment: 'Parked while EX02 was down' },
      { unit: 'DT23', code: 'WT', start: '10:30', minutes: 140, comment: 'Parked while EX02 was down' },
      { unit: 'DT24', code: 'WT', start: '10:30', minutes: 140, comment: 'Parked while EX02 was down' },
      { unit: 'DT11', code: 'WT', start: '11:15', minutes: 25, comment: 'Queued at EX01 with extra trucks from EX02' }],
    absent: [],
    move: { trucks: ['DT18', 'DT19', 'DT20', 'DT21'], hrs: 2.4 },   // EX02 785s sent to EX01 ore while EX02 was down
    ex01Lines: [{ material: 'Ore', source: '3-480-013', dest: 'ROM pad', share: 0.84 }, { material: 'Low grade', source: '3-480-013', dest: 'Low grade stockpile', share: 0.16 }],
    ex02Lines: { source785: '3-470-022', source777: '3-470-022' },
    drill: { pattern: '3-490-006', holes: 64, metres: 386 },
    blast: { fired: false, shot: '', time: '', bcm: '' },
    anc: { DZ01: 8.8, GR01: 8.1, WC01: 10.4 },
    notes: 'EX02 down 2.5 hrs on a split boom hose, which held waste movement back. Four EX02 785s went to EX01 on ore while it was down and the 777s parked. DT12 had its 250 hr service. Ore to the ROM held up. DR02 finished drilling 3-490-006.',
    next: 'EX01 on ore at 3-480-013, about half the block left. EX02 back on waste at 3-470-022. DR02 to start pattern 3-490-007. Charging of 3-490-006 starts tomorrow morning, blast planned for 13:00.',
  },
  {
    date: '2026-12-23', shift: 'Night', crew: 'B crew', c: crewB, weather: 'Storm', created: '17:44', exported: ['2026-12-24', '06:26'],
    toolbox: 'Wet weather driving and haul road conditions',
    safety: [{ type: 'Hazard', time: '03:20', desc: 'Ramp 2 slippery after the storm', action: 'Ramp closed until graded and sheeted, trucks used ramp 1', reported: 'Superintendent' }],
    delays: [
      ...['EX01', 'EX02', ...trucks, 'DR02', 'DZ01', 'GR01', 'WC01'].map(u => ({ unit: u, code: 'WX', start: '01:40', minutes: 95, comment: 'Storm with lightning, pit stood down' })),
      { unit: 'DT21', code: 'BD', start: '04:30', minutes: 90, comment: 'Retarder warning, auto electrician replaced a sensor' }],
    absent: [],
    ex01Lines: [{ material: 'Ore', source: '3-480-013', dest: 'ROM pad', share: 0.85 }, { material: 'Low grade', source: '3-480-013', dest: 'Low grade stockpile', share: 0.15 }],
    ex02Lines: { source785: '3-470-022', source777: '3-470-022' },
    drill: { pattern: '3-490-007', holes: 36, metres: 216 },
    blast: { fired: false, shot: '', time: '', bcm: '' },
    anc: { DZ01: 6.4, GR01: 8.2, WC01: 2.6 },
    nightSlow: 0.88,   // wet roads after the storm
    notes: 'Storm with lightning stood the pit down from 01:40 to 03:15. Ramp 2 was slippery after it and stayed closed until GR01 graded it, so trucks went the long way on ramp 1. DT21 lost 1.5 hrs to a retarder sensor. DR02 started pattern 3-490-007.',
    next: 'Ramp 2 graded and open again, watch for soft spots near the bottom. EX01 on ore at 3-480-013. EX02 on waste at 3-470-022. Blast crew charging 3-490-006 from 06:30 for a 13:00 fire. DT17 due for its 500 hr service at 07:00.',
  },
  {
    date: '2026-12-24', shift: 'Day', crew: 'A crew', c: crewA, weather: 'Dusty', created: '05:51', exported: ['2026-12-24', '18:19'],
    toolbox: 'Blast exclusion zone and clearance',
    safety: [
      { type: 'First aid', time: '06:20', desc: 'Truck operator cut a finger on the cab door latch at prestart', action: 'First aid given, back to work, latch reported to the workshop', reported: 'Superintendent' },
      { type: 'Hazard', time: '15:30', desc: 'Dust cutting visibility on the waste dump in the afternoon wind', action: 'Water cart kept on the dump, trucks told to slow down', reported: 'Day shift log' }],
    delays: [
      { unit: 'DT17', code: 'PM', start: '07:00', minutes: 240, comment: '500 hr service' },
      { unit: 'EX01', code: 'BL', start: '12:40', minutes: 50, comment: 'Pit cleared for blast 3-490-006' },
      { unit: 'EX02', code: 'BL', start: '12:40', minutes: 50, comment: 'Pit cleared for blast 3-490-006' },
      { unit: 'DR02', code: 'BL', start: '12:25', minutes: 65, comment: 'Rig trammed out of blast zone for 3-490-006' },
      { unit: 'DZ01', code: 'BL', start: '12:40', minutes: 50, comment: 'Pit cleared for blast 3-490-006' },
      { unit: 'GR01', code: 'BL', start: '12:40', minutes: 50, comment: 'Pit cleared for blast 3-490-006' },
      { unit: 'EX02', code: 'WX', start: '15:30', minutes: 30, comment: 'Dust on the waste dump, loading paused until the water cart caught up' }],
    absent: [],
    ex01Lines: [{ material: 'Ore', source: '3-480-013', dest: 'ROM pad', share: 0.66 }, { material: 'Low grade', source: '3-480-014', dest: 'Low grade stockpile', share: 0.34 }],
    ex02Lines: { split: true, sourceA: '3-470-022', sourceB: '3-470-023', shareA: 0.55 },
    drill: { pattern: '3-490-007', holes: 42, metres: 252 },
    blast: { fired: true, shot: '3-490-006', time: '13:00', bcm: '41500' },
    anc: { DZ01: 8.6, GR01: 7.9, WC01: 10.9 },
    notes: 'Blast 3-490-006 fired at 13:00, no fly rock, pit open again at 13:30. EX01 finished the ore on 3-480-013 at about 15:00 and moved to low grade on 014. EX02 moved to 3-470-023 after the blast. Afternoon wind made dust a problem on the waste dump. DT17 had its 500 hr service. One first aid at prestart.',
    next: 'EX01 on low grade at 3-480-014, ore on 014 should be exposed late in the shift. EX02 on waste at 3-470-023. DR02 has done 78 holes on 3-490-007. Keep the water cart on the dump if the wind keeps up.',
  },
  {
    date: '2026-12-24', shift: 'Night', crew: 'B crew', c: crewB, weather: 'Fine', created: '17:48', exported: ['2026-12-25', '06:23'],
    toolbox: 'Wildlife on haul roads',
    safety: [{ type: 'Hazard', time: '23:40', desc: 'Kangaroo on the haul road near the waste dump entry', action: 'Trucks slowed, light vehicle moved it off the road', reported: 'Night shift log' }],
    delays: [
      { unit: 'DT20', code: 'NO', start: '18:00', minutes: 720, comment: 'Operator away, no relief available, truck parked' },
      { unit: 'DZ01', code: 'BD', start: '21:30', minutes: 120, comment: 'Ripper pin worn, fitter replaced it' },
      { unit: 'EX01', code: 'OT', start: '02:50', minutes: 30, comment: 'Geologist marked out the ore and low grade boundary on 3-480-014' }],
    absent: ['B. Ivanova'],
    ex01Lines: [{ material: 'Low grade', source: '3-480-014', dest: 'Low grade stockpile', share: 0.42 }, { material: 'Ore', source: '3-480-014', dest: 'ROM pad', share: 0.58 }],
    ex02Lines: { source785: '3-470-023', source777: '3-470-023' },
    drill: { pattern: '3-490-007', holes: 54, metres: 324 },
    blast: { fired: false, shot: '', time: '', bcm: '' },
    anc: { DZ01: 5.6, GR01: 6.9, WC01: 5.1 },
    notes: 'Quiet night. DT20 parked all shift with no operator. EX01 started ore on 3-480-014 after the geologist marked the boundary at about 03:20. DZ01 down 2 hrs for a worn ripper pin. Kangaroo on the waste dump road, no contact.',
    next: 'EX01 on ore at 3-480-014. EX02 on waste at 3-470-023. DT20 needs an operator for day shift. DR02 has 132 holes done on 3-490-007.',
  },
];

/* ---------- turn a shift plan into a report ---------- */
function build(p) {
  const night = p.shift === 'Night';
  const slow = (night ? 0.94 : 1) * (p.nightSlow || 1);
  const H = 12;
  const logged = u => p.delays.filter(d => d.unit === u).reduce((a, d) => a + d.minutes, 0) / 60;
  const opHrs = {};
  const ops = { ...p.c.ops };
  for (const f of fleet) {
    const u = f.unit;
    if (p.absent.includes(ops[u])) ops[u] = '';
    let op;
    if (p.anc[u] != null) op = p.anc[u] - (night ? jit(0, 0.3) : jit(0, 0.2));
    else if (u === 'DR02') op = H - logged(u) - (night ? jit(2.0, 2.6) : jit(1.6, 2.2));   // tramming, setup and crib
    else op = H - logged(u) - (night ? jit(1.25, 1.65) : jit(1.0, 1.4));   // crib, shift change and fuelling aren't logged
    if (p.blast.fired && f.type === 'Truck') op -= 0.7;   // trucks park outside the blast zone too, but supervisors don't log every truck
    if (!ops[u]) op = 0;
    op = Math.max(0, r1(op));
    const room = H - logged(u);   // operating + down + standby can't pass the shift length
    opHrs[u] = Math.max(0, Math.min(op, r1(room - 0.1)));
  }
  // truck loads from operating hours and haul cycle
  const loads = u => opHrs[u] * jit(0.95, 1.05) * slow;
  const moved = p.move ? p.move.trucks : [];
  let ex01 = EX01_FLEET.reduce((a, u) => a + loads(u) * RATE.ore, 0);
  let w785 = 0, w777 = 0;
  for (const u of EX02_785) {
    const total = loads(u);
    if (moved.includes(u)) { const part = p.move.hrs / opHrs[u]; ex01 += total * part * RATE.ore; w785 += total * (1 - part) * RATE.waste785; }
    else w785 += total * RATE.waste785;
  }
  for (const u of EX02_777) w777 += loads(u) * RATE.waste777;
  // low grade lines haul a bit shorter: nudge by the share
  const production = p.ex01Lines.map(l => ({ digger: 'EX01', material: l.material, source: l.source, dest: l.dest, truck: 'CAT 785', loads: String(Math.round(ex01 * l.share * (l.material === 'Low grade' ? RATE.lg / RATE.ore : 1))) }));
  const x = p.ex02Lines;
  if (x.split) {
    production.push({ digger: 'EX02', material: 'Waste', source: x.sourceA, dest: 'Waste dump', truck: 'CAT 785', loads: String(Math.round(w785 * x.shareA)) });
    production.push({ digger: 'EX02', material: 'Waste', source: x.sourceA, dest: 'Waste dump', truck: 'CAT 777', loads: String(Math.round(w777 * x.shareA)) });
    production.push({ digger: 'EX02', material: 'Waste', source: x.sourceB, dest: 'Waste dump', truck: 'CAT 785', loads: String(Math.round(w785 * (1 - x.shareA))) });
    production.push({ digger: 'EX02', material: 'Waste', source: x.sourceB, dest: 'Waste dump', truck: 'CAT 777', loads: String(Math.round(w777 * (1 - x.shareA))) });
  } else {
    production.push({ digger: 'EX02', material: 'Waste', source: x.source785, dest: 'Waste dump', truck: 'CAT 785', loads: String(Math.round(w785)) });
    production.push({ digger: 'EX02', material: 'Waste', source: x.source777, dest: 'Waste dump', truck: 'CAT 777', loads: String(Math.round(w777)) });
  }
  const equipment = fleet.map(f => {
    const s = smu[f.unit], e = r1(s + opHrs[f.unit]);
    smu[f.unit] = e;   // next shift starts from this shift's end reading
    return { unit: f.unit, type: f.type, operator: ops[f.unit], smuStart: s.toFixed(1), smuEnd: e.toFixed(1) };
  });
  const people = crewPeople(p.c).map(x => ({ ...x, present: !p.absent.includes(x.name) }));
  const drillHrs = r1(Math.min(opHrs.DR02 - 0.6, p.drill.metres / jit(36, 42)));
  return {
    v: 3, id: rid(p.date, p.created), revision: 0, exportedAt: null, status: 'draft', config: null, configLocked: false,
    fallback: { production: false, equipment: false, delays: false },
    details: { date: p.date, shift: p.shift, pit: 'Pit 3', supervisor: p.c.supervisor, crew: p.crew, weather: p.weather, start: night ? '18:00' : '06:00', end: night ? '06:00' : '18:00' },
    safety: { prestart: true, toolbox: p.toolbox, items: p.safety },
    personnel: people, production, equipment,
    delays: p.delays.map(d => ({ unit: d.unit, code: d.code, start: d.start, minutes: String(d.minutes), comment: d.comment })),
    drill: [{ rig: 'DR02', pattern: p.drill.pattern, holes: String(p.drill.holes), metres: String(p.drill.metres), hours: String(drillHrs) }],
    blast: p.blast, handover: { notes: p.notes, next: p.next }, updated: null,
  };
}

/* ---------- drive the real app ---------- */
async function runApp(report, createdAt, exportAt) {
  const html = read('index.html').replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.test/', pretendToBeVisual: true });
  const w = dom.window, errors = [];
  w.addEventListener('error', e => errors.push(e.message));
  // fake clock: Perth wall-clock time, written as UTC (run under TZ=UTC)
  w.eval(`(() => { const Real = Date; let now = 0;
    class FakeDate extends Real { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } }
    FakeDate.UTC = Real.UTC; FakeDate.parse = Real.parse; window.Date = FakeDate; window.__setNow = t => { now = t; }; })()`);
  w.__setNow(Date.parse(createdAt + 'Z'));
  w.localStorage.setItem('shiftReport.settings.v1', JSON.stringify(settings));
  w.localStorage.setItem('shiftReport.report.v1', JSON.stringify(report));
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLAnchorElement.prototype.click = function () {};
  w.scrollTo = () => {}; w.URL.createObjectURL = () => 'blob:test'; w.URL.revokeObjectURL = () => {};
  w.Element.prototype.scrollIntoView = function () {};
  w.eval(read('vendor/exceljs.min.js'));
  for (const f of ['app.js', 'export.js', 'setup-io.js']) w.eval(read(f));
  await sleep(20);
  const S = w.Shift;
  const c = S.calc();
  const issues = S.validate(c).list, todo = S.missing(c);
  if (!exportAt) return { w };
  w.__setNow(Date.parse(exportAt + 'Z'));
  w.ShiftLastExport = null;
  await w.ShiftExport(true);
  const last = w.ShiftLastExport;
  if (!last) throw new Error(`${report.details.date} ${report.details.shift}: export refused: ${w.document.getElementById('exportMsg').textContent} | ${[...issues, ...todo].join(' | ')}`);
  if (errors.length) throw new Error(errors.join('; '));
  return { name: last.name, buf: Buffer.from(last.buf), c, w };
}

/* ---------- demo test cases: files with something wrong, for the pipeline's checks ---------- */
const TEST_PLANS = {
  '2026-12-25 Day': {
    date: '2026-12-25', shift: 'Day', crew: 'A crew', c: crewA, weather: 'Hot', created: '05:50', exported: ['2026-12-25', '11:42'],
    toolbox: 'Heat stress and hydration', safety: [],
    delays: [{ unit: 'DT16', code: 'BD', start: '08:05', minutes: 45, comment: 'Air leak on park brake line, fixed by fitter' }],
    absent: [],
    ex01Lines: [{ material: 'Ore', source: '3-480-014', dest: 'ROM pad', share: 1 }],
    ex02Lines: { source785: '3-470-023', source777: '3-470-023' },
    drill: { pattern: '3-490-007', holes: 22, metres: 132 },
    blast: { fired: false, shot: '', time: '', bcm: '' },
    anc: { DZ01: 8.4, GR01: 7.8, WC01: 10.6 },
    notes: 'Mid-shift backup. EX01 on ore at 3-480-014, EX02 on waste at 3-470-023.', next: '',
  },
  '2026-12-25 Night': {
    date: '2026-12-25', shift: 'Night', crew: 'B crew', c: crewB, weather: 'Fine', created: '17:45', exported: ['2026-12-26', '06:24'],
    toolbox: 'Fatigue on night shift', safety: [],
    delays: [{ unit: 'EX02', code: 'BD', start: '22:15', minutes: 70, comment: 'Slew motor fault light, electrician reset and checked' }],
    absent: [],
    ex01Lines: [{ material: 'Ore', source: '3-480-014', dest: 'ROM pad', share: 0.8 }, { material: 'Low grade', source: '3-480-014', dest: 'Low grade stockpile', share: 0.2 }],
    ex02Lines: { source785: '3-470-023', source777: '3-470-023' },
    drill: { pattern: '3-490-007', holes: 50, metres: 300 },
    blast: { fired: false, shot: '', time: '', bcm: '' },
    anc: { DZ01: 7.4, GR01: 6.6, WC01: 5.2 },
    notes: 'Steady night. EX02 lost 70 min to a slew motor fault. EX01 on ore and low grade at 3-480-014.',
    next: 'EX01 on ore at 3-480-014. EX02 on waste at 3-470-023. DR02 has 182 holes done on 3-490-007.',
  },
  '2026-12-26 Day': {
    date: '2026-12-26', shift: 'Day', crew: 'A crew', c: crewA, weather: 'Hot', created: '05:48', exported: ['2026-12-26', '18:22'],
    toolbox: 'Isolation and tag-out', safety: [],
    delays: [{ unit: 'DT21', code: 'PM', start: '06:30', minutes: 120, comment: '250 hr service' }],
    absent: [],
    ex01Lines: [{ material: 'Ore', source: '3-480-014', dest: 'ROM pad', share: 0.86 }, { material: 'Low grade', source: '3-480-015', dest: 'Low grade stockpile', share: 0.14 }],
    ex02Lines: { source785: '3-470-023', source777: '3-470-023' },
    drill: { pattern: '3-490-007', holes: 60, metres: 360 },
    blast: { fired: false, shot: '', time: '', bcm: '' },
    anc: { DZ01: 9.0, GR01: 8.3, WC01: 10.5 },
    notes: 'Good shift. EX01 on ore at 3-480-014, EX02 on waste at 3-470-023. DT21 had its 250 hr service.',
    next: 'EX01 nearly through the ore on 3-480-014. DR02 has 242 holes done on 3-490-007.',
  },
};

async function exportAgain(w, at, final) {
  w.__setNow(Date.parse(at + 'Z'));
  w.ShiftLastExport = null;
  await w.ShiftExport(final);
  const last = w.ShiftLastExport;
  if (!last) throw new Error('export refused: ' + w.document.getElementById('exportMsg').textContent);
  return { name: last.name, buf: Buffer.from(last.buf) };
}

async function testCases(windows, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const out = [];
  const save = (f, why) => { fs.writeFileSync(path.join(outDir, f.name), f.buf); out.push({ file: f.name, expect: why }); };

  // 1. Rev 2 of 23 Dec night: the supervisor corrected EX02's 777 loads after checking the truck tally the next morning
  const w = windows['2026-12-23 Night'], R = w.Shift.report;
  const line = R.production.find(p => p.digger === 'EX02' && p.truck === 'CAT 777');
  line.loads = String(Number(line.loads) + 8);
  R.handover.notes += ' Rev 2: EX02 777 loads corrected by +8 after checking the truck tally sheet.';
  save(await exportAgain(w, '2026-12-24T07:15:00', true), 'Loaded: replaces rev 1 in the clean views');

  // 2. 25 Dec day, exported as a draft backup mid-shift
  const d = build(TEST_PLANS['2026-12-25 Day']);
  d.equipment.forEach(e => { e.smuEnd = ''; });   // SMU end readings aren't taken until end of shift
  d.production.forEach(p => { p.loads = String(Math.round(Number(p.loads) * 0.45)); });
  d.drill[0].hours = '';
  const dw = (await runApp(d, '2026-12-25T05:50:00', null)).w;
  save(await exportAgain(dw, '2026-12-25T11:42:00', false), 'Rejected: Report is not Final');

  // 3. 25 Dec night, final, but a minus sign typed in front of one line's loads
  const n = build(TEST_PLANS['2026-12-25 Night']);
  const typo = n.production.find(p => p.digger === 'EX02' && p.truck === 'CAT 777');
  typo.loads = '-' + typo.loads;
  const nw = (await runApp(n, '2026-12-25T17:45:00', null)).w;
  save(await exportAgain(nw, '2026-12-26T06:24:00', true), 'Rejected: Negative Loads and BCM');

  // 4. 26 Dec day, final, but DT14's SMU end has a typo (one digit out), giving 30 operating hours.
  //    The app would refuse to mark this final, so its checks are switched off here: this stands in for a file
  //    edited after export, or one from a tool without the app's checks.
  const t = build(TEST_PLANS['2026-12-26 Day']);
  const dt14 = t.equipment.find(e => e.unit === 'DT14');
  dt14.smuEnd = (Number(dt14.smuEnd) + 20).toFixed(1);
  const tw = (await runApp(t, '2026-12-26T05:48:00', null)).w;
  tw.Shift.validate = () => ({ list: [], units: new Set(), dupes: new Set(), overlaps: new Set() });
  save(await exportAgain(tw, '2026-12-26T18:22:00', true), 'Rejected: Hours over 12 for DT14');
  console.table(out);
}

(async () => {
  const summary = [];
  let lastW;
  const windows = {};
  for (const p of SHIFTS) {
    const report = build(p);
    const created = `${p.date}T${p.created}:00`;
    const exp = `${p.exported[0]}T${p.exported[1]}:00`;
    const { name, buf, c, w } = await runApp(report, created, exp);
    lastW = w; windows[`${p.date} ${p.shift}`] = w;
    for (const d of outDirs) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, name), buf); }
    summary.push({ file: name, id: report.id, loads: c.loads, bcm: Math.round(c.bcm), tonnes: Math.round(c.tonnes), metres: c.metres, avail: +(c.avail * 100).toFixed(1), util: +(c.util * 100).toFixed(1) });
  }
  // the site setup these reports were made with, as the app saves it
  let setup;
  lastW.ShiftSaveBlob = (n, blob) => new Promise(res => { const fr = new lastW.FileReader(); fr.onload = () => { setup = { n, buf: Buffer.from(fr.result) }; res(); }; fr.readAsArrayBuffer(blob); });
  await lastW.ShiftSetupIO.save(settings);
  for (const d of outDirs) fs.writeFileSync(path.join(d, setup.n), setup.buf);
  console.table(summary);
  console.log('setup:', setup.n);
  if (process.env.TEST_OUT) await testCases(windows, process.env.TEST_OUT);
})().catch(e => { console.error(e); process.exit(1); });
