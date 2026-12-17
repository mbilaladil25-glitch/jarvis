'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const ui = {
    panel: $('f1PanelEngineer'),
    car: $('engCar'),
    brief: $('engBrief'),
    next: $('engNext'),
    status: $('engStatus'),
    quick: $('engQuick'),
    form: $('engForm'),
    input: $('engInput'),
    output: $('engOutput'),
    reset: $('engReset'),
    carMap: $('carMap'),
    carMapTeam: $('carMapTeam'),
    carMapZone: $('carMapZone'),
    carMapHint: $('carMapHint'),
  };

  if (!ui.panel || !ui.form || !ui.output) return;

  const DANGER = /\b(smoke|fire|burning|flames?|fluid leak|leaking fluid|brake failure|steering failure|wheel loose|suspension (broke|failure)|puncture at speed)\b/i;
  const SAFETY_TEXT = 'STOP SAFELY OFF LINE. If there is fire, smoke or fluid loss, switch off and get clear. Follow marshal instructions.';

  const TEAM_NOTES = {
    mercedes: 'Start with rear stability and cooling margin. The M17 rewards a neutral platform before more wing.',
    ferrari: 'Check rear tyre temperatures and power-unit thermal margin first; make one change at a time.',
    mclaren: 'The MCL40 has a strong front end. Verify front tyre temperatures before adding more wing.',
    red_bull: 'Check energy deployment and rear locking before changing the mechanical balance.',
    rb: 'Same Ford power unit as Red Bull — compare engine modes and sensor logs before setup changes.',
    aston_martin: 'Check Honda ERS deployment and driveability before chasing a mechanical balance.',
    alpine: 'Cooling and rear traction are the first checks on the A526.',
    haas: 'Ferrari customer power unit — confirm both cars run the same engine mode and rear tyre temperatures.',
    audi: 'New power-unit package: verify loom and sensor integrity, then thermal margins.',
    williams: 'Low-drag trim makes braking stability sensitive. Check bias and ride height before aero changes.',
    cadillac: 'New-team baseline: verify loom routing, tyre pressures and cooling before hardware changes.',
  };

  const TOPICS = [
    {
      id: 'understeer',
      label: 'UNDERSTEER',
      tag: 'BALANCE',
      tone: 'setup',
      keywords: ['understeer', 'understeers', 'understeering', "won't turn", 'wont turn', 'front slides', 'front washes', 'pushes wide', 'pushing wide', 'misses the apex', 'misses apex', 'front grip', 'front end'],
      summary: 'The front axle is losing grip before the rear. Stabilise the front, then rebalance the rear.',
      causes: [
        'Front tyres outside their temperature or pressure window.',
        'Front wing or ride height is not loading the front axle.',
        'Entry speed or a sharp brake release is overwhelming the front.',
      ],
      checks: [
        'Front tyre temperatures across the tread and hot pressures.',
        'Front wing, endplate and floor edge for contact damage.',
        'Ride height, rake, plank wear, brake bias and differential entry.',
      ],
      fixes: [
        'Add front wing 1–2 clicks, then re-test.',
        'Bring hot pressures back to target before changing hardware.',
        'Soften the front bar or compression one step.',
      ],
      radio: 'Front is washing out mid-corner. I need more front grip or less entry speed — checking wing and pressures.',
    },
    {
      id: 'oversteer',
      label: 'OVERSTEER',
      tag: 'BALANCE',
      tone: 'setup',
      keywords: ['oversteer', 'oversteers', 'oversteering', 'rear slides', 'rear steps', 'back end', 'loose', 'snap', 'spins', 'rear grip'],
      summary: 'The rear axle is letting go. Protect rear grip first, then make the car easier to drive on throttle.',
      causes: [
        'Rear tyres overheating, too low in pressure or past their peak.',
        'Rear wing, floor or diffuser not producing enough stability.',
        'Differential, rear bar or spring too aggressive for the throttle phase.',
      ],
      checks: [
        'Rear tyre temperatures, pressures and wear pattern.',
        'Rear wing, floor and diffuser for damage or stall.',
        'Differential preload, power ramp and throttle map.',
      ],
      fixes: [
        'Add rear wing one click or raise rear ride height slightly.',
        'Set rear hot pressures back to target.',
        'Soften rear bar or spring, and smooth the throttle application.',
      ],
      radio: 'Rear is stepping out on exit. I need more rear stability — checking pressures and diff.',
    },
    {
      id: 'braking',
      label: 'BRAKING',
      tag: 'BRAKES',
      tone: 'caution',
      keywords: ['brake', 'brakes', 'braking', 'lockup', 'locks up', 'pedal', 'brake fade', 'brake bias', 'stopping'],
      summary: 'The braking phase is unstable. Separate brake hardware from aero and mechanical balance before changing the setup.',
      causes: [
        'Brake bias too far forward, or front tyres locking before the rear.',
        'Brake temperatures or pad condition outside the working window.',
        'Aero platform or suspension movement is unloading a wheel under braking.',
      ],
      checks: [
        'Brake temperatures, pad wear and pedal travel.',
        'Front tyre flat spots and brake fluid level or leaks.',
        'Brake bias, ride height and damper behaviour under braking.',
      ],
      fixes: [
        'Move bias rearward 0.5–1.0% in small steps.',
        'Adjust brake ducts toward the temperature window.',
        'Stabilise the aero platform before adding more front wing.',
      ],
      radio: 'Front locks on entry. Moving bias rearward and checking temperatures — I need a clean braking phase.',
    },
    {
      id: 'traction',
      label: 'TRACTION',
      tag: 'TRACTION',
      tone: 'setup',
      keywords: ['traction', 'wheelspin', 'wheel spin', 'spins up', 'exit grip', 'rear tyres on exit', 'throttle'],
      summary: 'The rear is spinning up instead of driving. Fix the tyre and differential first, then help the driver get to power.',
      causes: [
        'Rear tyres too hot, too cold or above target pressure.',
        'Differential power ramp or preload too aggressive.',
        'Rear ride height or aero is not keeping the axle loaded.',
      ],
      checks: [
        'Rear tyre temperatures and pressures after the run.',
        'Differential settings and throttle pedal sensor.',
        'Rear wing, ride height and suspension travel.',
      ],
      fixes: [
        'Soften the differential power ramp or reduce preload.',
        'Bring rear pressures back to target.',
        'Use a softer throttle map and open the corner exit line.',
      ],
      radio: 'Rear is spinning up on exit. I need more drive — checking pressures and differential.',
    },
    {
      id: 'tyres',
      label: 'TYRES',
      tag: 'TYRES',
      tone: 'tyres',
      keywords: ['tyre', 'tyres', 'tire', 'tires', 'graining', 'blister', 'degradation', 'wear', 'overheating tyres', 'pressure', 'compound', 'stint'],
      summary: 'Tyre state is dominating the balance. Read the temperatures and wear pattern before touching the setup.',
      causes: [
        'Pressure or temperature outside the operating window.',
        'Camber, toe or suspension geometry loading one edge.',
        'Stint length, traffic or track evolution exceeding the tyre life.',
      ],
      checks: [
        'Inner, middle and outer tyre temperatures.',
        'Hot pressures and the wear pattern across each tyre.',
        'Graining, blistering, flat spots and puncture damage.',
      ],
      fixes: [
        'Adjust pressures toward the hot target in small steps.',
        'Change camber or toe only after the pressure baseline is stable.',
        'Shorten the stint or change compound if the tyre is already gone.',
      ],
      radio: 'Tyres are going away. I need a pressure and wear read, then a shorter stint or a compound change.',
    },
    {
      id: 'power',
      label: 'POWER UNIT',
      tag: 'POWER UNIT',
      tone: 'urgent',
      urgent: true,
      keywords: ['engine', 'power unit', 'power-unit', 'pu ', 'overheat', 'coolant', 'power loss', 'derate', 'ers', 'battery', 'hybrid', 'fuel', 'temperature'],
      summary: 'Protect the power unit first. A thermal or deployment fault can end the run, so stabilise temperatures before chasing lap time.',
      causes: [
        'Cooling is blocked or the power unit is outside its thermal window.',
        'ERS or battery derate is limiting deployment.',
        'Fuel pressure, mixture or a sensor is outside its expected range.',
      ],
      checks: [
        'Water and oil temperatures and pressures.',
        'Coolant level, leaks and duct blockage.',
        'ERS and battery warnings, fuel pressure and sensor logs.',
      ],
      fixes: [
        'Lift and coast; switch to a safe power-unit mode.',
        'Open cooling and clear debris from the ducts.',
        'Pit if temperatures or pressures keep climbing.',
      ],
      radio: 'Power-unit temperature is high. I am lifting and coasting — give me a safe mode and a pit window.',
    },
    {
      id: 'gearbox',
      label: 'GEARBOX / ELECTRONICS',
      tag: 'ELECTRONICS',
      tone: 'electronics',
      keywords: ['gearbox', 'gear', 'shift', 'clutch', 'electronics', 'sensor', 'loom', 'wiring', 'ecu'],
      summary: 'Treat a shift or electronics fault as a reliability problem, not a setup problem. Confirm the signal before changing hardware.',
      causes: [
        'Shift actuator or gear-position sensor is misreading.',
        'Clutch calibration or ECU shift map is outside its window.',
        'Loom, connector or gearbox oil condition is marginal.',
      ],
      checks: [
        'Gear position, shift lights and missed-shift pattern.',
        'Clutch bite point and sensor logs.',
        'Connectors, loom routing and gearbox oil level or leaks.',
      ],
      fixes: [
        'Recalibrate the clutch and shift map.',
        'Select a safe shift mode and inspect the loom.',
        'Pit if missed shifts or a gear-position fault repeats.',
      ],
      radio: 'Gearbox is missing the shift. I need a calibration check and a safe shift mode before I push again.',
    },
    {
      id: 'damage',
      label: 'AERO / DAMAGE',
      tag: 'DAMAGE',
      tone: 'urgent',
      urgent: true,
      keywords: ['wing', 'floor', 'diffuser', 'damage', 'vibration', 'puncture', 'suspension', 'bodywork', 'contact', 'kerb'],
      summary: 'Stop tuning around damage. Identify what is broken, secure the car and replace the part before chasing the balance.',
      causes: [
        'Front wing, floor edge or diffuser has contact damage.',
        'Puncture, suspension or steering damage is changing the platform.',
        'Loose bodywork or a broken mount is causing vibration.',
      ],
      checks: [
        'Vibration through the chassis and steering pull.',
        'Wing, floor, diffuser and suspension members.',
        'Tyre pressures, puncture damage and fluid or smoke.',
      ],
      fixes: [
        'Pit for a visual inspection and replace the damaged part.',
        'Do not compensate with wing or ride height until the damage is repaired.',
        'Retire if the structure or steering is compromised.',
      ],
      radio: 'I have contact damage. The car is not safe to tune around — box for inspection.',
    },
    {
      id: 'steering',
      label: 'STEERING',
      tag: 'SAFETY',
      tone: 'urgent',
      urgent: true,
      keywords: ['steering', 'pulling', 'pulls left', 'pulls right', 'wheel offset', 'steering wheel', 'rack'],
      summary: 'A sudden steering offset or pull is a safety item. Find the cause before the next push lap.',
      causes: [
        'Tyre pressure or temperature mismatch across the front axle.',
        'Bent steering arm, track rod or alignment change after contact.',
        'Steering rack, column or brake drag is loading one side.',
      ],
      checks: [
        'Direction of pull and steering-wheel offset.',
        'Front tyre pressures and brake temperatures.',
        'Suspension and steering components for contact damage.',
      ],
      fixes: [
        'Pit immediately if the pull arrived suddenly or with vibration.',
        'Equalise front pressures and check brake drag.',
        'Do not continue with a structural or rack fault.',
      ],
      radio: 'The steering has gone off-centre. I am boxing — this is a safety check, not a setup change.',
    },
    {
      id: 'strategy',
      label: 'STRATEGY',
      tag: 'STRATEGY',
      tone: 'strategy',
      keywords: ['strategy', 'pit', 'undercut', 'overcut', 'safety car', 'compound', 'tyre choice', 'stint plan'],
      summary: 'Build the pit window around tyre life, traffic and the safety-car risk — not just the gap ahead.',
      causes: [
        'Tyre life is shorter than the planned stint.',
        'Traffic or a safety car would erase the undercut.',
        'Track evolution or weather is changing the compound choice.',
      ],
      checks: [
        'Gap to the car ahead and behind, plus pit loss.',
        'Tyre delta and remaining life on the current set.',
        'Safety-car probability and weather radar.',
      ],
      fixes: [
        'Extend the stint if the tyre delta is stable.',
        'Cover the undercut or take the cheap stop under a safety car.',
        'Switch compound only when the tyre life gain is real.',
      ],
      radio: 'Box this lap if the gap holds. Otherwise extend and cover the undercut — I need the tyre delta.',
    },
    {
      id: 'setup',
      label: 'SETUP BASELINE',
      tag: 'SETUP',
      tone: 'setup',
      keywords: ['setup', 'balance', 'fix', 'problem', 'help', 'diagnose', 'grip', 'ride height', 'spring', 'damping', 'arb', 'camber', 'toe'],
      summary: 'Start with the tyre and the phase of the corner. Change one thing, run a clean lap, and log the result.',
      causes: [
        'The complaint is not tied to entry, mid-corner or exit yet.',
        'Tyre state or pressures are masking the mechanical balance.',
        'Too many setup changes at once are hiding the real direction.',
      ],
      checks: [
        'Phase: entry, mid-corner or exit. Axle: front or rear.',
        'Tyre temperatures, pressures and wear pattern.',
        'Ride height, plank wear, wing position and aero mode.',
      ],
      fixes: [
        'Reset to the baseline and change one variable at a time.',
        'Set tyre pressures first, then mechanical balance, then aero.',
        'Log the change and the lap delta before the next run.',
      ],
      radio: 'Copy the symptom and the corner phase. We will change one thing, validate it, then move again.',
    },
  ];

  const ZONES = {
    understeer: { part: 'front-wing', label: 'FRONT WING' },
    oversteer: { part: 'rear-wing', label: 'REAR WING / DIFFUSER' },
    braking: { part: 'brakes', label: 'BRAKE DUCTS / BIAS' },
    traction: { part: 'tyres', label: 'REAR TYRES / TRACTION' },
    tyres: { part: 'tyres', label: 'TYRES / PRESSURES' },
    power: { part: 'power-unit', label: 'POWER UNIT / COOLING' },
    gearbox: { part: 'gearbox', label: 'GEARBOX / ELECTRONICS' },
    damage: { part: 'floor', label: 'FLOOR / AERO DAMAGE' },
    steering: { part: 'steering', label: 'STEERING / FRONT AXLE' },
    strategy: { part: 'tyres', label: 'TYRE STRATEGY' },
    setup: { part: 'suspension', label: 'SUSPENSION / PLATFORM' },
  };

  let feed = null;
  let carId = '';
  let lastQuery = '';
  let lastTopic = null;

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

  function formatPoints(value) {
    const points = Number(value) || 0;
    return Number.isInteger(points) ? String(points) : points.toFixed(1);
  }

  function shortRaceName(name) {
    return String(name || 'Grand Prix').replace(/\s+Grand Prix$/i, '');
  }

  function parseRace(race) {
    if (!race || !race.date) return null;
    const target = new Date(`${race.date}T${race.time || '00:00:00Z'}`);
    return Number.isNaN(target.getTime()) ? null : target;
  }

  function nextCountdown(next) {
    const target = parseRace(next);
    if (!target) return 'TBC';
    const diff = target.getTime() - Date.now();
    if (diff <= 0) return 'LIGHTS OUT';
    const total = Math.floor(diff / 1000);
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days > 0) return `${days}D ${String(hours).padStart(2, '0')}H`;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  function currentCar() {
    if (!feed || !Array.isArray(feed.cars)) return null;
    return feed.cars.find((car) => car.id === carId) || null;
  }

  function currentTeam() {
    if (!feed || !Array.isArray(feed.constructors)) return null;
    const car = currentCar();
    return feed.constructors.find((team) => team.id === (car ? car.id : carId)) || null;
  }

  function setCarMap(part, label) {
    if (!ui.carMap) return;
    ui.carMap.dataset.highlight = part || '';
    ui.carMap.dataset.state = part ? 'fault' : 'idle';
    ui.carMap.querySelectorAll('.cm-zone').forEach((zone) => {
      zone.classList.toggle('is-active', zone.dataset.part === part);
    });
    setText(ui.carMapZone, part ? label : 'NO FAULT MAPPED');
    setText(ui.carMapHint, part ? 'JARVIS FLAGGED THIS AREA FOR INSPECTION' : 'DIAGNOSE A SYMPTOM TO HIGHLIGHT THE REPAIR AREA');
  }

  function updateCarMap() {
    if (!ui.carMap) return;
    const car = currentCar();
    ui.carMap.style.setProperty('--car-color', car ? car.color : '#e10600');
    ui.carMap.setAttribute('aria-label', car ? `3D fault map for ${car.team} ${car.chassis}` : '3D car fault map');
    setText(ui.carMapTeam, car ? `${car.team.toUpperCase()} · ${car.chassis}` : 'AWAITING CAR');
    const zone = lastTopic ? ZONES[lastTopic.id] : null;
    setCarMap(zone ? zone.part : '', zone ? zone.label : 'NO FAULT MAPPED');
  }

  function matchTopic(text) {
    const lower = String(text || '').toLowerCase();
    let best = null;
    let bestScore = 0;
    for (const topic of TOPICS) {
      let score = 0;
      for (const keyword of topic.keywords) {
        if (lower.includes(keyword)) score += keyword.includes(' ') ? 3 : 2;
      }
      if (score > bestScore) {
        best = topic;
        bestScore = score;
      }
    }
    return best;
  }

  function listBlock(title, items) {
    const block = el('div', 'eng-block');
    block.appendChild(el('span', 'eng-block-title', title));
    const list = el('ul', 'eng-list');
    (Array.isArray(items) ? items : []).forEach((item) => list.appendChild(el('li', null, item)));
    block.appendChild(list);
    return block;
  }

  function renderShell(tagLabel, title, tone) {
    const head = el('div', 'eng-resp-head');
    const tag = el('span', 'eng-tag', tagLabel);
    tag.dataset.tone = tone || 'info';
    head.appendChild(tag);
    head.appendChild(el('span', 'eng-topic', title));
    head.appendChild(el('span', 'eng-engine', 'JARVIS'));
    ui.output.appendChild(head);
  }

  function renderIdle() {
    lastTopic = null;
    clear(ui.output);
    ui.output.appendChild(el('p', 'eng-idle-title', 'Tell me what the car is doing.'));
    ui.output.appendChild(el('p', 'eng-idle-copy', 'I’ll turn it into checks, setup changes and a radio call. Pick a symptom above or describe it in your own words.'));
    const hints = el('ul', 'eng-hint-list');
    ['“Front washes out in slow corners”', '“Rear steps out on throttle”', '“Brakes lock on entry”'].forEach((hint) => {
      hints.appendChild(el('li', null, hint));
    });
    ui.output.appendChild(hints);
    updateCarMap();
    if (ui.status) {
      setText(ui.status, feed ? 'ARMED' : 'LINKING');
      ui.status.dataset.state = feed ? 'ready' : 'waiting';
    }
  }

  function buildChecklist(topic, car, safety) {
    const lines = ['JARVIS RACE ENGINEER — ' + topic.label];
    lines.push(car ? `Car: ${car.team} · ${car.chassis} · ${car.powerUnit}` : 'Car: not selected');
    if (ZONES[topic.id]) lines.push(`3D MAP: ${ZONES[topic.id].label}`);
    lines.push('');
    if (safety) {
      lines.push('SAFETY: ' + SAFETY_TEXT);
      lines.push('');
    }
    lines.push('LIKELY CAUSES');
    topic.causes.forEach((item) => lines.push('- ' + item));
    lines.push('');
    lines.push('CHECKS');
    topic.checks.forEach((item) => lines.push('- ' + item));
    lines.push('');
    lines.push('ADJUST');
    topic.fixes.forEach((item) => lines.push('- ' + item));
    lines.push('');
    lines.push('RADIO: "' + topic.radio + '"');
    lines.push('');
    lines.push('Trackside guidance only. Verify before changing hardware.');
    return lines.join('\n');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* fall through to the legacy path */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function copyChecklist(topic, car, safety, button) {
    const ok = await copyText(buildChecklist(topic, car, safety));
    button.textContent = ok ? 'COPIED' : 'COPY FAILED';
    button.disabled = true;
    window.setTimeout(() => {
      button.textContent = 'COPY CHECKLIST';
      button.disabled = false;
    }, 1500);
  }

  function renderDiagnosis(topic, text) {
    lastTopic = topic;
    clear(ui.output);
    const zone = ZONES[topic.id];
    if (zone) setCarMap(zone.part, zone.label);
    const danger = DANGER.test(text);
    if (danger) {
      ui.output.appendChild(el('p', 'eng-danger', SAFETY_TEXT));
    } else if (topic.urgent) {
      ui.output.appendChild(el('p', 'eng-danger', `SAFETY FIRST — ${topic.label} can end the run. Stabilise the car before the next push lap.`));
    }
    renderShell(topic.tag, topic.label, topic.tone);
    ui.output.appendChild(el('p', 'eng-summary', topic.summary));
    const grid = el('div', 'eng-grid');
    grid.appendChild(listBlock('LIKELY CAUSES', topic.causes));
    grid.appendChild(listBlock('CHECKS', topic.checks));
    ui.output.appendChild(grid);
    ui.output.appendChild(listBlock('ADJUST', topic.fixes));

    const radio = el('p', 'eng-radio');
    radio.appendChild(el('span', 'eng-radio-label', 'RADIO'));
    radio.appendChild(document.createTextNode(`“${topic.radio}”`));
    ui.output.appendChild(radio);

    const car = currentCar();
    if (car) {
      const note = el('p', 'eng-car-note');
      note.appendChild(el('b', null, `${car.team} · ${car.chassis}`));
      note.appendChild(document.createTextNode(` — ${TEAM_NOTES[car.id] || 'Verify tyre state, aero mode and energy deployment before changing the setup.'}`));
      ui.output.appendChild(note);
    }

    if (zone) {
      const mapNote = el('p', 'eng-map-note');
      mapNote.appendChild(el('b', null, '3D MAP · '));
      mapNote.appendChild(document.createTextNode(`${zone.label} highlighted on ${car ? car.chassis : 'the selected car'}.`));
      ui.output.appendChild(mapNote);
    }

    ui.output.appendChild(el('p', 'eng-platform', '2026 PLATFORM — Active aero and hybrid deployment can feel like a mechanical balance fault. Confirm aero mode, energy mode and tyre state before turning wrenches.'));

    const actions = el('div', 'eng-actions');
    const copy = el('button', 'eng-copy', 'COPY CHECKLIST');
    copy.type = 'button';
    copy.addEventListener('click', () => copyChecklist(topic, car, danger || Boolean(topic.urgent), copy));
    actions.appendChild(copy);
    ui.output.appendChild(actions);

    setText(ui.status, 'DIAGNOSED');
    ui.status.dataset.state = 'ready';
  }

  function renderInfo(info) {
    clear(ui.output);
    if (info.zone) setCarMap(info.zone.part, info.zone.label);
    renderShell(info.tag || 'F1 DATA', info.title, info.tone || 'info');
    ui.output.appendChild(el('p', 'eng-summary', info.summary));
    if (Array.isArray(info.lines) && info.lines.length) {
      ui.output.appendChild(listBlock(info.linesTitle || 'FROM THE FEED', info.lines));
    }
    ui.output.appendChild(el('p', 'eng-car-note', 'Ask about the championship, the next race or the selected car — or describe a handling problem.'));
    setText(ui.status, 'FEED READ');
    ui.status.dataset.state = 'ready';
  }

  function renderFallback(text) {
    clear(ui.output);
    renderShell('NO MATCH', 'NEED MORE DETAIL', 'caution');
    ui.output.appendChild(el('p', 'eng-summary', 'I could not map that to a system yet. Name the phase, the axle and the condition.'));
    ui.output.appendChild(listBlock('TRY', [
      'Entry / mid-corner / exit',
      'Front / rear axle',
      'Cold / hot tyres · low / high speed',
      'Any warning light, smoke, leak or vibration',
    ]));
    const note = el('p', 'eng-car-note');
    note.appendChild(el('b', null, 'QUERY '));
    note.appendChild(document.createTextNode(`“${String(text).slice(0, 90)}”`));
    ui.output.appendChild(note);
    setText(ui.status, 'NO MATCH');
    ui.status.dataset.state = 'waiting';
  }

  function answerF1(text) {
    if (!feed) return null;
    const lower = String(text || '').toLowerCase();

    if (/\b(car map|3d|diagram|highlight|show.*car|where.*(fault|issue|fix))\b/.test(lower)) {
      const car = currentCar();
      if (!car) return { title: '3D CAR MAP', summary: 'Select a car first.', lines: [], tag: 'CAR MAP', tone: 'info' };
      const zone = lastTopic ? ZONES[lastTopic.id] : null;
      return {
        title: '3D CAR MAP',
        summary: zone
          ? `${zone.label} is highlighted on the ${car.team} ${car.chassis}.`
          : `The map is showing the ${car.team} ${car.chassis}. Diagnose a symptom to flag a component.`,
        lines: [
          `${car.chassis} · ${car.powerUnit}`,
          zone ? `MAP: ${zone.label}` : 'MAP: NO FAULT ZONE SELECTED',
          'Quick symptoms and free-text diagnoses update the map automatically.',
        ],
        tag: 'CAR MAP',
        tone: 'info',
        linesTitle: 'CAR MAP',
        zone,
      };
    }

    if (/\bwho (won|wins)\b/.test(lower)) {
      const win = feed.results && feed.results[0];
      if (!win) return { title: 'LAST RACE', summary: 'No completed race in the current feed.', lines: [], tag: 'F1 DATA' };
      const podium = feed.results.slice(0, 3).map((row) => `P${row.pos} ${row.code} · ${row.team}`);
      const fastest = feed.results.find((row) => row.fastest);
      if (fastest) podium.push(`FL ${fastest.code} · ${fastest.fastestTime || 'fastest lap'}`);
      return {
        title: 'LAST RACE',
        summary: `${win.name} won the ${feed.race.name} for ${win.team}.`,
        lines: podium,
        tag: 'F1 DATA',
      };
    }

    if (/\b(who('s| is)? (leading|winning)|leader|championship|standings|points gap)\b/.test(lower)) {
      const leader = feed.drivers && feed.drivers[0];
      const team = feed.constructors && feed.constructors[0];
      const lines = [];
      (feed.drivers || []).slice(0, 3).forEach((row) => lines.push(`P${row.pos} ${row.code} · ${formatPoints(row.points)} PTS`));
      if (team) lines.push(`TEAMS — ${team.name} · ${formatPoints(team.points)} PTS`);
      return {
        title: 'CHAMPIONSHIP',
        summary: `Drivers: ${leader ? `${leader.code} ${formatPoints(leader.points)}` : 'TBC'} · Constructors: ${team ? `${team.name} ${formatPoints(team.points)}` : 'TBC'}.`,
        lines,
        tag: 'F1 DATA',
      };
    }

    if (/\b(next race|next round|next gp|when.*(race|vegas)|calendar)\b/.test(lower)) {
      const next = feed.next;
      if (!next) return { title: 'NEXT ROUND', summary: 'The next round is not published yet.', lines: [], tag: 'F1 DATA' };
      return {
        title: 'NEXT ROUND',
        summary: `${next.name} · ${nextCountdown(next)}`,
        lines: [next.circuit, `${next.locality} · ${next.country}`, `${next.date} · ${next.time || 'TBC'}`],
        tag: 'F1 DATA',
      };
    }

    if (/\b(what|which) car\b|\bchassis\b|\bpower unit\b|\bline-?up\b|\bdrivers\b/.test(lower)) {
      const car = currentCar();
      const team = currentTeam();
      if (!car) return { title: 'CAR FILE', summary: 'Select a car first.', lines: [], tag: 'F1 DATA' };
      return {
        title: 'CAR FILE',
        summary: `${car.team} — P${team ? team.pos : '—'} · ${team ? formatPoints(team.points) : '—'} PTS.`,
        lines: [`${car.chassis} · ${car.powerUnit}`, `Drivers — ${car.drivers.join(' / ')}`],
        tag: 'F1 DATA',
      };
    }

    return null;
  }

  function run(query) {
    const text = String(query || '').trim();
    if (!text) {
      renderIdle();
      return;
    }
    lastQuery = text;
    const topic = matchTopic(text);
    if (topic) {
      renderDiagnosis(topic, text);
      return;
    }
    const info = answerF1(text);
    if (info) {
      renderInfo(info);
      return;
    }
    renderFallback(text);
  }

  function syncCars() {
    if (!feed || !Array.isArray(feed.cars) || feed.cars.length === 0 || !ui.car) return;
    const previous = carId || ui.car.value;
    clear(ui.car);
    feed.cars.forEach((car) => {
      const option = document.createElement('option');
      option.value = car.id;
      option.textContent = `${car.team} · ${car.chassis}`;
      ui.car.appendChild(option);
    });
    const preferred = document.documentElement.dataset.f1Mode === 'verstappen' ? 'red_bull' : '';
    const fallback = preferred && feed.cars.some((car) => car.id === preferred) ? preferred : feed.cars[0].id;
    carId = feed.cars.some((car) => car.id === previous) ? previous : fallback;
    ui.car.value = carId;
    ui.car.disabled = false;
  }

  function updateBrief() {
    updateCarMap();
    if (!feed) {
      setText(ui.brief, 'PULLING F1 CONTEXT…');
      setText(ui.next, 'DRIVERS / CONSTRUCTORS / NEXT ROUND');
      setText(ui.status, 'LINKING');
      ui.status.dataset.state = 'waiting';
      return;
    }
    const car = currentCar();
    const team = currentTeam();
    if (!car) {
      setText(ui.brief, 'SELECT A CAR TO LOAD ITS FILE');
      setText(ui.next, 'DRIVERS / CONSTRUCTORS / NEXT ROUND');
      return;
    }
    const line = `P${team ? team.pos : '—'} ${car.team.toUpperCase()} · ${team ? formatPoints(team.points) : '—'} PTS · ${car.chassis} / ${car.powerUnit}`;
    setText(ui.brief, line.toUpperCase());
    ui.brief.title = `${car.team} · ${car.chassis} · ${car.powerUnit} · drivers ${car.drivers.join(' / ')}`;

    const bits = [];
    if (feed.next) bits.push(`NEXT ${shortRaceName(feed.next.name).toUpperCase()} · ${nextCountdown(feed.next)}`);
    if (feed.drivers && feed.drivers[0]) bits.push(`DRIVERS ${feed.drivers[0].code} ${formatPoints(feed.drivers[0].points)}`);
    if (feed.constructors && feed.constructors[0]) bits.push(`TEAMS ${feed.constructors[0].name.toUpperCase()}`);
    setText(ui.next, bits.join(' · '));
    setText(ui.status, 'ARMED');
    ui.status.dataset.state = 'ready';
  }

  function bind() {
    if (ui.form) {
      ui.form.addEventListener('submit', (event) => {
        event.preventDefault();
        run(ui.input.value);
      });
    }

    if (ui.reset) {
      ui.reset.addEventListener('click', () => {
        ui.input.value = '';
        lastQuery = '';
        renderIdle();
        updateBrief();
        ui.input.focus();
      });
    }

    if (ui.quick) {
      ui.quick.addEventListener('click', (event) => {
        const button = event.target.closest('[data-symptom]');
        if (!button) return;
        const topic = TOPICS.find((item) => item.id === button.dataset.symptom);
        if (!topic) return;
        ui.input.value = topic.label;
        lastQuery = topic.label;
        renderDiagnosis(topic, topic.label);
      });
    }

    if (ui.car) {
      ui.car.addEventListener('change', () => {
        carId = ui.car.value;
        updateBrief();
        if (lastQuery) run(lastQuery);
      });
    }
  }

  function adoptFeed(next) {
    if (!next || typeof next !== 'object') return;
    feed = next;
    syncCars();
    updateBrief();
    if (lastQuery) run(lastQuery);
  }

  window.addEventListener('rex:f1-feed', (event) => adoptFeed(event.detail));

  bind();
  renderIdle();
  adoptFeed(window.__rexF1LastFeed);
  updateBrief();
})();
