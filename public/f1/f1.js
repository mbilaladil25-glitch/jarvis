'use strict';

(() => {
  const bridge = window.rex;
  const $ = (id) => document.getElementById(id);
  const AUTO_REFRESH_MS = 60000;
  const F1_TABS = ['dashboard', 'latest', 'standings', 'schedule', 'garage', 'anatomy', 'engineer', 'watch'];
  let requestedTab = 'dashboard';
  let requestedMode = 'standard';
  try {
    const params = new URLSearchParams(window.location.search);
    const requested = String(params.get('tab') || window.location.hash.replace(/^#/, '')).toLowerCase();
    if (F1_TABS.includes(requested)) requestedTab = requested;
    if (params.get('embed') === '1') document.documentElement.classList.add('is-embed');
    const modeParam = String(params.get('mode') || '').toLowerCase();
    let storedMode = '';
    try { storedMode = localStorage.getItem('rex_f1_mode') || ''; } catch { /* ignore */ }
    if (modeParam === 'verstappen') {
      requestedMode = 'verstappen';
      try { localStorage.setItem('rex_f1_mode', 'verstappen'); } catch { /* ignore */ }
    } else if (modeParam === 'standard' || modeParam === 'normal' || modeParam === 'default') {
      try { localStorage.removeItem('rex_f1_mode'); } catch { /* ignore */ }
    } else if (storedMode === 'verstappen') {
      requestedMode = 'verstappen';
    }
  } catch { /* keep the dashboard default */ }
  document.documentElement.dataset.f1Mode = requestedMode;

  function closeF1() {
    if (document.documentElement.classList.contains('is-embed') || window.parent !== window) {
      const targetOrigin = window.location.protocol === 'file:' ? '*' : window.location.origin;
      window.parent.postMessage({ type: 'helix:close-f1' }, targetOrigin);
      return;
    }
    window.location.assign('/');
  }

  const ANATOMY_PARTS = [
    {
      id: 'front-wing',
      category: 'AERODYNAMICS',
      name: 'FRONT WING',
      desc: 'The first surface to meet the air. The mainplane, flaps and endplates create front-end load and shape the wake that feeds the floor and sidepods. Active aero can trim the wing on straights.',
      effect: 'FRONT GRIP / TURN-IN',
    },
    {
      id: 'rear-wing',
      category: 'AERODYNAMICS',
      name: 'REAR WING',
      desc: 'The rear wing loads the back axle and works with the beam wing to extract the diffuser. In low-drag mode the upper flap opens on designated straights.',
      effect: 'REAR STABILITY / TOP SPEED',
    },
    {
      id: 'floor',
      category: 'AERODYNAMICS',
      name: 'FLOOR & DIFFUSER',
      desc: 'The floor is the biggest downforce producer. Venturi tunnels and fences accelerate air beneath the car; the diffuser expands it at the rear to complete the low-pressure region.',
      effect: 'MID-CORNER LOAD',
    },
    {
      id: 'power-unit',
      category: 'POWER UNIT',
      name: 'POWER UNIT',
      desc: 'A 1.6-litre turbocharged V6 hybrid. The MGU-K recovers braking energy and deploys it under acceleration; the 2026 rules shift the balance further toward electrical power.',
      effect: 'DRIVE / EFFICIENCY',
    },
    {
      id: 'cooling',
      category: 'POWER UNIT',
      name: 'COOLING',
      desc: 'Radiators, charge coolers and louvres sit inside the sidepods and engine cover. They reject heat from the power unit, electronics and gearbox while shaping the airflow that exits at the rear.',
      effect: 'RELIABILITY / AERO',
    },
    {
      id: 'gearbox',
      category: 'CHASSIS',
      name: 'GEARBOX',
      desc: 'A seamless-shift gearbox lives in a structural carbon case behind the power unit. It carries the rear suspension and crash structure and sends drive through the differential.',
      effect: 'TRACTION / PACKAGING',
    },
    {
      id: 'suspension',
      category: 'CHASSIS',
      name: 'SUSPENSION',
      desc: 'Wishbones, pushrods or pullrods, torsion bars and dampers control wheel movement. The layout keeps the aerodynamic platform stable over kerbs, bumps and load changes.',
      effect: 'RIDE / PLATFORM CONTROL',
    },
    {
      id: 'cockpit',
      category: 'CHASSIS',
      name: 'COCKPIT & HALO',
      desc: 'The survival cell protects the driver and the halo carries huge loads in a crash. The steering wheel controls brake balance, differential, energy deployment and the start.',
      effect: 'SAFETY / DRIVER CONTROL',
    },
    {
      id: 'brakes',
      category: 'RUNNING GEAR',
      name: 'BRAKES',
      desc: 'Carbon-carbon discs and pads slow the car with enormous force. Brake-by-wire blends the rear brakes with energy recovery while ducts manage disc and caliper temperatures.',
      effect: 'STOPPING / ENERGY RECOVERY',
    },
    {
      id: 'tyres',
      category: 'RUNNING GEAR',
      name: 'TYRES',
      desc: '18-inch low-profile slicks. Compound choice, pressure and the temperature window decide grip, degradation and strategy; the tyres also shape the aerodynamic wake.',
      effect: 'GRIP / STRATEGY',
    },
  ];

  const ui = {
    card: $('f1Card'),
    modeStrip: $('f1ModeStrip'),
    modeMeta: $('f1ModeMeta'),
    sync: $('f1Sync'),
    syncWrap: $('f1SyncWrap'),
    refresh: $('f1Refresh'),
    season: $('f1Season'),
    round: $('f1Round'),
    country: $('f1Country'),
    raceDate: $('f1RaceDate'),
    race: $('f1Race'),
    circuit: $('f1Circuit'),
    results: $('f1Results'),
    previous: $('f1Previous'),
    drivers: $('f1Drivers'),
    teams: $('f1Teams'),
    cars: $('f1Cars'),
    garageNote: $('f1GarageNote'),
    schedule: $('f1Schedule'),
    scheduleNote: $('f1ScheduleNote'),
    next: $('f1Next'),
    nextName: $('f1NextName'),
    nextWhen: $('f1NextWhen'),
    nextCountdown: $('f1NextCountdown'),
    dashRound: $('dashRound'),
    dashNextName: $('dashNextName'),
    dashNextWhen: $('dashNextWhen'),
    dashCountdown: $('dashCountdown'),
    dashDrivers: $('dashDrivers'),
    dashPodium: $('dashPodium'),
    dashConstructors: $('dashConstructors'),
    dashForm: $('dashForm'),
    dashLastRound: $('dashLastRound'),
    dashLastRace: $('dashLastRace'),
    dashUpcoming: $('dashUpcoming'),
    anatomySystems: $('anatomySystems'),
    anatomySvg: $('anatomyCar'),
    anatomyDetail: $('anatomyDetail'),
    anatomyStageLabel: $('anatomyStageLabel'),
    anatomyStageCount: $('anatomyStageCount'),
    anatomyCategory: $('anatomyCategory'),
    anatomyNumber: $('anatomyNumber'),
    anatomyName: $('anatomyName'),
    anatomyDesc: $('anatomyDesc'),
    anatomyEffect: $('anatomyEffect'),
    anatomyPrev: $('anatomyPrev'),
    anatomyNext: $('anatomyNext'),
    stamp: $('f1Stamp'),
    alert: $('f1Alert'),
    watchStatus: $('watchStatus'),
    tabs: Array.from(document.querySelectorAll('[data-f1-tab]')),
    panels: Array.from(document.querySelectorAll('[data-f1-panel]')),
  };

  const closeButton = $('f1Close');
  if (closeButton) closeButton.addEventListener('click', closeF1);
  const tabCloseButton = $('f1TabClose');
  if (tabCloseButton) tabCloseButton.addEventListener('click', closeF1);

  if (!ui.card) return;

  let feed = null;
  let updatedAt = 0;
  let countdownAt = 0;
  let countdownTimer = 0;
  let stampTimer = 0;
  let refreshTimer = 0;
  let loading = false;
  let anatomyActive = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setText(node, value) {
    if (node && node.textContent !== String(value)) node.textContent = String(value);
  }

  function clear(node) {
    if (node) node.replaceChildren();
  }

  function pad2(value) {
    return String(Math.max(0, Math.floor(value))).padStart(2, '0');
  }

  function formatPoints(value) {
    const points = Number(value) || 0;
    return Number.isInteger(points) ? String(points) : points.toFixed(1);
  }

  function updateModeMeta(data) {
    if (!ui.modeMeta || requestedMode !== 'verstappen') return;
    const driver = (data && Array.isArray(data.drivers) ? data.drivers : [])
      .find((row) => String(row.code || '').toUpperCase() === 'VER');
    if (!driver) {
      setText(ui.modeMeta, 'AWAITING STANDINGS');
      return;
    }
    setText(ui.modeMeta, `P${driver.pos || '—'} · ${formatPoints(driver.points)} PTS · ${Number(driver.wins) || 0} WINS`);
  }

  function applyMode() {
    const active = requestedMode === 'verstappen';
    document.documentElement.dataset.f1Mode = active ? 'verstappen' : 'standard';
    if (ui.modeStrip) ui.modeStrip.hidden = !active;
    if (ui.card) ui.card.dataset.driverMode = active ? 'verstappen' : 'standard';
  }

  function raceTarget(date, time) {
    if (!date) return null;
    const stamp = `${date}T${time || '00:00:00Z'}`;
    const target = new Date(stamp);
    return Number.isNaN(target.getTime()) ? null : target;
  }

  function formatRaceWhen(date, time) {
    const target = raceTarget(date, time);
    if (!target) return 'DATE TBC';
    try {
      return target.toLocaleString([], {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'short',
      });
    } catch {
      return target.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function shortRaceName(name) {
    return String(name || 'Grand Prix').replace(/\s+Grand Prix$/i, '');
  }

  function formatScheduleDate(date) {
    if (!date) return 'DATE TBC';
    const parsed = new Date(`${date}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return String(date).toUpperCase();
    try {
      return parsed.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        timeZone: 'UTC',
      }).toUpperCase();
    } catch {
      return String(date).slice(5).replace('-', ' ');
    }
  }

  function compactDelay(diff) {
    const totalSeconds = Math.max(0, Math.floor(diff / 1000));
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    if (days > 0) return `${days}D ${pad2(hours)}H`;
    if (hours > 0) return `${pad2(hours)}H ${pad2(minutes)}M`;
    return `${minutes}M`;
  }

  function scheduleDelay(entry) {
    if (entry.completed) return 'DONE';
    const target = raceTarget(entry.date, entry.time);
    if (!target) return 'TBC';
    const diff = target.getTime() - Date.now();
    if (diff <= 0) return 'LIGHTS OUT';
    return compactDelay(diff);
  }

  function formatGap(result) {
    if (result.pos === 1) return 'WINNER';
    const time = String(result.time || '').trim();
    if (time) return time.startsWith('+') ? time : `+${time}`;
    if (result.status === 'Finished') return 'FIN';
    return result.status ? String(result.status).toUpperCase().slice(0, 11) : '—';
  }

  function setSync(kind, label) {
    ui.card.dataset.sync = kind;
    if (ui.syncWrap) ui.syncWrap.dataset.sync = kind;
    setText(ui.sync, label);
  }

  function renderResults(results) {
    clear(ui.results);
    const rows = Array.isArray(results) ? results : [];
    if (!rows.length) {
      ui.results.appendChild(el('li', 'feed-empty', 'NO RESULT DATA'));
      return;
    }
    rows.forEach((result) => {
      const row = el('li', 'result-row');
      if (result.pos === 1) row.classList.add('is-winner');
      if (result.fastest) row.classList.add('has-fastest');
      row.style.setProperty('--team', result.color || '#9aa4ad');
      row.appendChild(el('span', 'r-pos', result.positionText || String(result.pos || '—')));

      const code = el('span', 'r-code', result.code || '---');
      if (result.fastest) {
        const flag = el('span', 'r-fl', 'FL');
        flag.title = result.fastestTime ? `Fastest lap ${result.fastestTime}` : 'Fastest lap';
        code.appendChild(flag);
      }
      row.appendChild(code);
      row.appendChild(el('span', 'r-team', result.team || ''));
      row.appendChild(el('span', 'r-gap', formatGap(result)));
      row.appendChild(el('span', 'r-pts', formatPoints(result.points)));
      row.title = `${result.name || result.code} · ${result.team || ''} · ${result.status || ''}`;
      ui.results.appendChild(row);
    });
  }

  function renderPrevious(previous) {
    clear(ui.previous);
    const rows = Array.isArray(previous) ? previous : [];
    if (!rows.length) return;
    rows.forEach((race) => {
      const card = el('article', 'prev-card');
      card.style.setProperty('--team', race.color || '#9aa4ad');
      card.appendChild(el('span', 'prev-round', `R${race.round || '—'}`));
      card.appendChild(el('span', 'prev-name', shortRaceName(race.name).toUpperCase()));
      card.appendChild(el('span', 'prev-winner', race.winnerCode || '---'));
      card.title = `${race.name} · ${race.winner || 'Unknown'} · ${race.team}`;
      ui.previous.appendChild(card);
    });
  }

  function renderDrivers(drivers) {
    clear(ui.drivers);
    const rows = Array.isArray(drivers) ? drivers : [];
    if (!rows.length) {
      ui.drivers.appendChild(el('li', 'feed-empty', 'NO STANDINGS'));
      return;
    }
    rows.forEach((driver) => {
      const row = el('li', 'standing-row');
      if (driver.pos === 1) row.classList.add('is-leader');
      row.style.setProperty('--team', driver.color || '#9aa4ad');
      if (String(driver.code || '').toUpperCase() === 'VER') row.classList.add('is-verstappen');
      row.appendChild(el('span', 's-pos', driver.pos || '—'));
      row.appendChild(el('span', 's-dot'));
      row.appendChild(el('span', 's-code', driver.code || '---'));
      row.appendChild(el('span', 's-name', driver.team || ''));
      row.appendChild(el('span', 's-pts', formatPoints(driver.points)));
      row.title = `${driver.name} · ${driver.team} · ${formatPoints(driver.points)} pts · ${driver.wins} wins`;
      ui.drivers.appendChild(row);
    });
  }

  function renderTeams(teams) {
    clear(ui.teams);
    const rows = Array.isArray(teams) ? teams : [];
    if (!rows.length) {
      ui.teams.appendChild(el('li', 'feed-empty', 'NO STANDINGS'));
      return;
    }
    rows.forEach((team) => {
      const row = el('li', 'standing-row');
      if (team.pos === 1) row.classList.add('is-leader');
      row.style.setProperty('--team', team.color || '#9aa4ad');
      row.appendChild(el('span', 's-pos', team.pos || '—'));
      row.appendChild(el('span', 's-dot'));
      row.appendChild(el('span', 's-name s-team-name', team.name || ''));
      row.appendChild(el('span', 's-pts', formatPoints(team.points)));
      row.title = `${team.name} · ${formatPoints(team.points)} pts · ${team.wins} wins`;
      ui.teams.appendChild(row);
    });
  }

  function renderCars(cars) {
    clear(ui.cars);
    const rows = Array.isArray(cars) ? cars : [];
    if (!rows.length) {
      ui.cars.appendChild(el('p', 'feed-empty', 'NO CAR DATA'));
      return;
    }
    rows.forEach((car) => {
      const card = el('article', 'car-card');
      card.style.setProperty('--team', car.color || '#9aa4ad');
      if (String(car.id || '') === 'red_bull') card.classList.add('is-verstappen');
      const top = el('div', 'car-top');
      top.appendChild(el('span', 'car-pos', car.pos && car.pos < 99 ? `P${car.pos}` : '—'));
      top.appendChild(el('span', 'car-points', `${formatPoints(car.points)} PTS`));
      card.appendChild(top);
      card.appendChild(el('h4', 'car-team', car.team));
      card.appendChild(el('p', 'car-chassis', car.chassis || 'CHASSIS TBC'));
      card.appendChild(el('p', 'car-pu', car.powerUnit || 'POWER UNIT TBC'));
      const line = el('span', 'car-line');
      card.appendChild(line);
      const drivers = el('div', 'car-drivers');
      (Array.isArray(car.drivers) ? car.drivers : []).forEach((code) => drivers.appendChild(el('span', null, code)));
      card.appendChild(drivers);
      card.title = `${car.team} · ${car.chassis} · ${car.powerUnit}`;
      ui.cars.appendChild(card);
    });
  }

  function renderRace(data) {
    const race = data.race || {};
    setText(ui.season, `SEASON ${data.season || '—'} · ROUND ${data.round || '—'}`);
    setText(ui.round, `ROUND ${data.round || '—'}`);
    setText(ui.country, String(race.country || '').toUpperCase());
    let dateLabel = '';
    if (race.date) {
      const parsed = raceTarget(race.date, race.time);
      if (parsed) dateLabel = parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase().replace(',', '');
    }
    setText(ui.raceDate, dateLabel);
    setText(ui.race, race.name || 'Grand Prix');
    setText(ui.circuit, [race.circuit, race.locality].filter(Boolean).join(' · ').toUpperCase());
  }

  function renderNext(next) {
    if (!ui.next) return;
    if (!next) {
      ui.next.hidden = true;
      countdownAt = 0;
      tickCountdown();
      return;
    }
    ui.next.hidden = false;
    setText(ui.nextName, `${shortRaceName(next.name).toUpperCase()} GP`);
    setText(ui.nextWhen, formatRaceWhen(next.date, next.time));
    const target = raceTarget(next.date, next.time);
    countdownAt = target ? target.getTime() : 0;
    tickCountdown();
  }

  function renderSchedule(schedule, next) {
    if (!ui.schedule) return;
    clear(ui.schedule);
    const rows = Array.isArray(schedule) ? schedule.slice().sort((a, b) => a.round - b.round) : [];
    const nextRound = next && Number(next.round) || 0;
    if (!rows.length) {
      ui.schedule.appendChild(el('li', 'feed-empty', 'NO SCHEDULE DATA'));
      setText(ui.scheduleNote, 'AWAITING FEED');
      return;
    }

    const remaining = rows.filter((entry) => !entry.completed).length;
    const nextRow = rows.find((entry) => entry.round === nextRound) || rows.find((entry) => !entry.completed);
    setText(ui.scheduleNote, `${rows.length} ROUNDS · ${remaining} TO GO${nextRow ? ` · NEXT ${shortRaceName(nextRow.name).toUpperCase()}` : ''}`);

    const appendRow = (entry) => {
      const row = el('li', 'schedule-row');
      const isNext = nextRound ? entry.round === nextRound : (!entry.completed && entry === nextRow);
      if (entry.completed) row.classList.add('is-complete');
      if (isNext) row.classList.add('is-next');
      row.dataset.state = entry.completed ? 'done' : isNext ? 'next' : 'upcoming';

      row.appendChild(el('span', 'sch-round', entry.round ? `R${String(entry.round).padStart(2, '0')}` : 'R—'));

      const main = el('div', 'sch-main');
      const raceName = shortRaceName(entry.name).toUpperCase();
      main.appendChild(el('span', 'sch-name', raceName === 'GRAND PRIX' ? raceName : `${raceName} GP`));
      main.appendChild(el('span', 'sch-meta', `${(entry.locality || entry.country || 'CIRCUIT TBC').toUpperCase()} · ${formatScheduleDate(entry.date)}`));
      row.appendChild(main);

      const time = el('span', 'sch-time', entry.completed ? 'DONE' : scheduleDelay(entry));
      if (entry.completed) {
        time.dataset.state = 'done';
      } else {
        const target = raceTarget(entry.date, entry.time);
        if (target) time.dataset.start = String(target.getTime());
      }
      row.appendChild(time);
      row.title = `${entry.name} · ${entry.circuit || 'Circuit'} · ${formatRaceWhen(entry.date, entry.time)}`;
      ui.schedule.appendChild(row);
    };

    const upcoming = rows.filter((entry) => !entry.completed);
    const completed = rows.filter((entry) => entry.completed).reverse();
    upcoming.forEach(appendRow);
    if (upcoming.length && completed.length) {
      const divider = el('li', 'schedule-divider', 'COMPLETED');
      divider.setAttribute('aria-hidden', 'true');
      ui.schedule.appendChild(divider);
    }
    completed.forEach(appendRow);
  }

  function tickSchedule() {
    if (!ui.schedule) return;
    ui.schedule.querySelectorAll('.sch-time[data-start]').forEach((node) => {
      const target = Number(node.dataset.start);
      if (!target) return;
      const diff = target - Date.now();
      if (diff <= 0) {
        setText(node, 'LIGHTS OUT');
        node.dataset.state = 'live';
        delete node.dataset.start;
        return;
      }
      setText(node, compactDelay(diff));
    });
  }

  function paintStamp() {
    if (!updatedAt) {
      setText(ui.stamp, 'AWAITING FEED');
      return;
    }
    let time = '—';
    try {
      time = new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    } catch { /* keep the fallback */ }
    const age = Math.max(0, Math.round((Date.now() - updatedAt) / 60000));
    setText(ui.stamp, `UPDATED ${time}${age >= 1 ? ` · ${age}M AGO` : ''}`);
  }

  function formBadgeClass(result) {
    const pos = Number(result && result.pos) || 0;
    const text = String((result && result.positionText) || '');
    const status = String((result && result.status) || '');
    if (!pos || /^(R|DNF|DSQ|DNS|DNQ|WD|NC)$/i.test(text) || /(retir|disqualif|did not|not classified|withdraw)/i.test(status)) {
      return 'is-out';
    }
    if (pos === 1) return 'is-win';
    if (pos <= 3) return 'is-podium';
    if (pos <= 10) return 'is-points';
    return 'is-other';
  }

  function renderDashConstructors(constructors) {
    if (!ui.dashConstructors) return;
    clear(ui.dashConstructors);
    const teams = (Array.isArray(constructors) ? constructors : []).slice(0, 5);
    if (!teams.length) {
      ui.dashConstructors.appendChild(el('li', 'feed-empty', 'NO CONSTRUCTOR DATA'));
      return;
    }
    teams.forEach((team) => {
      const row = el('li', 'dash-team-row');
      row.style.setProperty('--team', team.color || '#9aa4ad');
      row.appendChild(el('span', 'dash-pos', team.pos || '—'));
      row.appendChild(el('span', 'dash-team-name', team.name || team.id || 'TEAM'));
      row.appendChild(el('span', 'dash-team-points', `${formatPoints(team.points)} PTS`));
      row.title = `${team.name || team.id} · ${formatPoints(team.points)} points${team.wins ? ` · ${team.wins} wins` : ''}`;
      ui.dashConstructors.appendChild(row);
    });
  }

  function renderDashForm(formDrivers) {
    if (!ui.dashForm) return;
    clear(ui.dashForm);
    const drivers = (Array.isArray(formDrivers) ? formDrivers : []).slice(0, 5);
    if (!drivers.length) {
      ui.dashForm.appendChild(el('p', 'feed-empty', 'NO FORM DATA'));
      return;
    }
    drivers.forEach((driver) => {
      const row = el('div', 'dash-form-row');
      row.style.setProperty('--team', driver.color || '#9aa4ad');
      if (String(driver.code || '').toUpperCase() === 'VER') row.classList.add('is-verstappen');
      row.appendChild(el('span', 'dash-form-code', driver.code || '---'));
      const badges = el('span', 'dash-form-badges');
      const results = (Array.isArray(driver.results) ? driver.results : []).slice().reverse();
      results.forEach((result) => {
        const badge = el('span', 'form-badge', result.positionText || '—');
        badge.classList.add(formBadgeClass(result));
        badge.title = `R${result.round} · ${result.race || 'Grand Prix'} · ${result.positionText || '—'}${result.status ? ` · ${result.status}` : ''}`;
        badges.appendChild(badge);
      });
      if (!results.length) badges.appendChild(el('span', 'form-badge is-out', '—'));
      row.appendChild(badges);
      ui.dashForm.appendChild(row);
    });
  }

  function renderDashboard(data) {
    if (!ui.dashDrivers) return;
    const next = data.next || null;
    setText(ui.dashRound, next ? `R${pad2(next.round || 0)}` : 'R—');
    setText(ui.dashNextName, next ? `${shortRaceName(next.name).toUpperCase()} GP` : 'NEXT RACE TBC');
    setText(ui.dashNextWhen, next ? formatRaceWhen(next.date, next.time) : 'DATE TBC');
    tickCountdown();

    clear(ui.dashDrivers);
    const drivers = (Array.isArray(data.drivers) ? data.drivers : []).slice(0, 3);
    if (!drivers.length) {
      ui.dashDrivers.appendChild(el('li', 'feed-empty', 'NO STANDINGS'));
    } else {
      drivers.forEach((driver) => {
        const row = el('li', 'dash-item');
        row.style.setProperty('--team', driver.color || '#9aa4ad');
        row.appendChild(el('span', 'dash-pos', driver.pos || '—'));
        row.appendChild(el('span', 'dash-code', driver.code || '---'));
        row.appendChild(el('span', 'dash-sub', driver.team || driver.name || ''));
        row.appendChild(el('span', 'dash-pts', `${formatPoints(driver.points)} PTS`));
        row.title = `${driver.name} · ${driver.team} · ${formatPoints(driver.points)} points`;
        ui.dashDrivers.appendChild(row);
      });
    }

    renderDashConstructors(data.constructors);
    renderDashForm(data.form && Array.isArray(data.form.drivers) ? data.form.drivers : []);

    clear(ui.dashPodium);
    const lastRace = data.race || {};
    const podium = (Array.isArray(data.results) ? data.results : []).slice(0, 3);
    setText(ui.dashLastRound, `ROUND ${data.round || '—'}`);
    setText(ui.dashLastRace, lastRace.name || 'LAST RACE TBC');
    if (!podium.length) {
      ui.dashPodium.appendChild(el('li', 'feed-empty', 'NO RESULT DATA'));
    } else {
      podium.forEach((result) => {
        const row = el('li', 'dash-item');
        row.style.setProperty('--team', result.color || '#9aa4ad');
        row.appendChild(el('span', 'dash-pos', result.positionText || result.pos || '—'));
        row.appendChild(el('span', 'dash-code', result.code || '---'));
        row.appendChild(el('span', 'dash-sub', result.team || result.name || ''));
        row.appendChild(el('span', 'dash-gap', formatGap(result)));
        row.title = `${result.name || result.code} · ${result.team || ''} · ${formatGap(result)}`;
        ui.dashPodium.appendChild(row);
      });
    }

    clear(ui.dashUpcoming);
    const upcoming = (Array.isArray(data.schedule) ? data.schedule : []).filter((entry) => !entry.completed).slice(0, 3);
    if (!upcoming.length) {
      ui.dashUpcoming.appendChild(el('li', 'feed-empty', 'NO UPCOMING RACES'));
    } else {
      upcoming.forEach((entry) => {
        const row = el('li', 'dash-up');
        row.appendChild(el('span', 'dash-round', entry.round ? `R${pad2(entry.round)}` : 'R—'));
        const main = el('span', 'dash-up-main');
        main.appendChild(el('span', 'dash-up-name', `${shortRaceName(entry.name).toUpperCase()} GP`));
        main.appendChild(el('span', 'dash-up-date', `${formatScheduleDate(entry.date)} · ${entry.locality || entry.country || 'CIRCUIT'}`.toUpperCase()));
        row.appendChild(main);
        row.appendChild(el('span', 'dash-up-time', entry.completed ? 'DONE' : scheduleDelay(entry)));
        row.title = `${entry.name} · ${entry.circuit || 'Circuit'} · ${formatRaceWhen(entry.date, entry.time)}`;
        ui.dashUpcoming.appendChild(row);
      });
    }
  }

  function renderFeed(data) {
    if (!data || typeof data !== 'object') return;
    renderRace(data);
    renderResults(data.results);
    renderPrevious(data.previous);
    renderDrivers(data.drivers);
    renderTeams(data.constructors);
    renderCars(data.cars);
    renderSchedule(data.schedule, data.next);
    renderNext(data.next);
    renderDashboard(data);
    updateModeMeta(data);
    updatedAt = data.fetchedAt ? Date.parse(data.fetchedAt) : Date.now();
    if (Number.isNaN(updatedAt)) updatedAt = Date.now();
    paintStamp();
    setText(ui.garageNote, `${data.cars && data.cars.length ? data.cars.length : '—'} TEAMS · ${data.season || '2026'} SPEC`);
    ui.card.classList.remove('is-offline');
    window.__rexF1LastFeed = data;
    window.dispatchEvent(new CustomEvent('rex:f1-feed', { detail: data }));
  }

  function tickCountdown() {
    const targets = [ui.nextCountdown, ui.dashCountdown].filter(Boolean);
    if (!targets.length) return;
    const paint = (value) => targets.forEach((node) => setText(node, value));
    if (!countdownAt) {
      paint('TBC');
      return;
    }
    const diff = countdownAt - Date.now();
    if (diff <= 0) {
      paint('LIGHTS OUT');
      if (ui.next) ui.next.dataset.state = 'live';
      return;
    }
    const totalSeconds = Math.floor(diff / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (days > 0) paint(`${days}D ${pad2(hours)}H ${pad2(minutes)}M`);
    else paint(`${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`);
    if (ui.next) ui.next.dataset.state = days === 0 && hours < 6 ? 'soon' : 'waiting';
  }

  function selectAnatomy(index) {
    if (!ANATOMY_PARTS.length) return;
    const total = ANATOMY_PARTS.length;
    anatomyActive = ((Number(index) || 0) % total + total) % total;
    const part = ANATOMY_PARTS[anatomyActive];
    setText(ui.anatomyStageLabel, `${pad2(anatomyActive + 1)} // ${part.category}`);
    setText(ui.anatomyStageCount, `${pad2(anatomyActive + 1)} / ${pad2(total)}`);
    setText(ui.anatomyCategory, part.category);
    setText(ui.anatomyNumber, pad2(anatomyActive + 1));
    setText(ui.anatomyName, part.name);
    setText(ui.anatomyDesc, part.desc);
    setText(ui.anatomyEffect, part.effect);
    if (ui.anatomySystems) {
      ui.anatomySystems.querySelectorAll('.anatomy-system').forEach((button, buttonIndex) => {
        const selected = buttonIndex === anatomyActive;
        button.classList.toggle('is-active', selected);
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
      });
    }
    if (ui.anatomySvg) {
      ui.anatomySvg.classList.add('has-selection');
      ui.anatomySvg.querySelectorAll('.an-part').forEach((partNode) => {
        partNode.classList.toggle('is-active', partNode.dataset.anatomyPart === part.id);
      });
    }
    if (ui.anatomyDetail) ui.anatomyDetail.dataset.part = part.id;
  }

  function initAnatomy() {
    if (!ui.anatomySystems || !ui.anatomySvg) return;
    ui.anatomySystems.replaceChildren();
    ANATOMY_PARTS.forEach((part, index) => {
      const button = el('button', 'anatomy-system');
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      button.appendChild(el('span', 'anatomy-system-no', pad2(index + 1)));
      button.appendChild(el('span', 'anatomy-system-name', part.name));
      button.addEventListener('click', () => selectAnatomy(index));
      ui.anatomySystems.appendChild(button);
    });
    ui.anatomySvg.querySelectorAll('.an-part').forEach((partNode) => {
      partNode.addEventListener('click', () => {
        const index = ANATOMY_PARTS.findIndex((part) => part.id === partNode.dataset.anatomyPart);
        if (index >= 0) selectAnatomy(index);
      });
    });
    if (ui.anatomyPrev) ui.anatomyPrev.addEventListener('click', () => selectAnatomy(anatomyActive - 1));
    if (ui.anatomyNext) ui.anatomyNext.addEventListener('click', () => selectAnatomy(anatomyActive + 1));
    selectAnatomy(0);
  }

  function selectTab(name, focus) {
    if (!F1_TABS.includes(name)) return;
    ui.tabs.forEach((tab) => {
      const selected = tab.dataset.f1Tab === name;
      tab.classList.toggle('is-active', selected);
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus();
    });
    ui.panels.forEach((panel) => {
      panel.hidden = panel.dataset.f1Panel !== name;
    });
    ui.card.dataset.tab = name;
  }

  function scheduleRefresh() {
    if (refreshTimer) window.clearInterval(refreshTimer);
    refreshTimer = window.setInterval(() => {
      if (!document.hidden) load(false);
    }, AUTO_REFRESH_MS);
  }

  async function load(force) {
    if (loading) return;
    loading = true;
    setSync(feed ? 'sync' : 'idle', 'SYNCING');
    ui.refresh.classList.add('is-spinning');
    ui.refresh.disabled = true;
    ui.refresh.setAttribute('aria-busy', 'true');
    try {
      const result = await bridge.f1(force === true);
      if (!result || !result.data) {
        throw new Error((result && result.error) || 'No F1 data available.');
      }
      feed = result.data;
      renderFeed(feed);
      setSync(result.stale ? 'stale' : 'live', result.stale ? 'STALE' : 'AUTO 60S');
      ui.card.classList.toggle('is-stale', Boolean(result.stale));
      ui.alert.hidden = !result.error;
      setText(ui.alert, result.error || '');
    } catch (err) {
      setSync('offline', 'OFFLINE');
      ui.card.classList.add('is-offline');
      ui.alert.hidden = false;
      setText(ui.alert, err && err.message ? err.message : 'F1 feed unavailable.');
    } finally {
      loading = false;
      ui.refresh.classList.remove('is-spinning');
      ui.refresh.disabled = false;
      ui.refresh.setAttribute('aria-busy', 'false');
      scheduleRefresh();
    }
  }

  ui.tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab.dataset.f1Tab));
    tab.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // Read the current DOM order so arrow keys follow a tab strip the host
      // has reordered without needing a reload.
      const currentTabs = Array.from(document.querySelectorAll('[data-f1-tab]'));
      const currentIndex = Math.max(0, currentTabs.indexOf(tab));
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const target = currentTabs[event.key === 'Home' ? 0 : currentTabs.length - 1];
        selectTab(target.dataset.f1Tab, true);
        return;
      }
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const nextIndex = (currentIndex + step + currentTabs.length) % currentTabs.length;
      selectTab(currentTabs[nextIndex].dataset.f1Tab, true);
    });
  });

  document.querySelectorAll('[data-dash-go]').forEach((button) => {
    button.addEventListener('click', () => selectTab(button.dataset.dashGo, true));
  });

  initAnatomy();

  if (ui.refresh) ui.refresh.addEventListener('click', () => load(true));

  document.querySelectorAll('[data-watch]').forEach((button) => {
    button.addEventListener('click', async () => {
      if (!bridge || typeof bridge.watch !== 'function') {
        setText(ui.watchStatus, 'BRIDGE OFFLINE');
        return;
      }
      if (!button.dataset.watch) return;
      setText(ui.watchStatus, 'OPENING');
      button.disabled = true;
      try {
        const result = await bridge.watch(button.dataset.watch);
        setText(ui.watchStatus, result && result.ok ? 'OPENED OFFICIAL SOURCE' : 'LINK FAILED');
      } catch {
        setText(ui.watchStatus, 'LINK FAILED');
      } finally {
        window.setTimeout(() => {
          button.disabled = false;
          setText(ui.watchStatus, 'READY');
        }, 2200);
      }
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - updatedAt > AUTO_REFRESH_MS) load(false);
  });

  countdownTimer = window.setInterval(() => {
    tickCountdown();
    tickSchedule();
  }, 1000);
  stampTimer = window.setInterval(paintStamp, 30000);

  applyMode();
  selectTab(requestedTab);

  if (!bridge || typeof bridge.f1 !== 'function') {
    setSync('offline', 'OFFLINE');
    setText(ui.stamp, 'LAUNCHER BRIDGE OFFLINE');
    ui.alert.hidden = false;
    setText(ui.alert, 'F1 telemetry needs the JARVIS launcher bridge.');
    return;
  }

  if (ui.next) ui.next.hidden = true;
  load(false);

  window.addEventListener('beforeunload', () => {
    if (countdownTimer) window.clearInterval(countdownTimer);
    if (stampTimer) window.clearInterval(stampTimer);
    if (refreshTimer) window.clearInterval(refreshTimer);
  });
})();
