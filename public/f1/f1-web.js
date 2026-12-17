'use strict';

// Web data bridge for the F1 race-control page. It speaks the same contract as
// the launcher preload bridge, but pulls the public Jolpica feed from the
// browser. The rest of the launcher F1/engineer UI is reused unchanged.
(() => {
  const F1_API = 'https://api.jolpi.ca/ergast/f1';
  const F1_CACHE_MS = 60000;
  const F1_TIMEOUT_MS = 15000;

  const WATCH_LINKS = {
    timing: 'https://www.formula1.com/en/f1-live.html',
    where: 'https://www.formula1.com/en/information/f1-broadcast-information.45y3LNsT1D6VoK0ZmX8ciJ',
    channel4: 'https://www.channel4.com/programmes/formula-1',
    orf: 'https://on.orf.at/',
    servus: 'https://www.servustv.com/',
    rtbf: 'https://auvio.rtbf.be/categorie/formule-1-14',
    rtl: 'https://play.rtl.lu/live/rtl-zwee',
    m4: 'https://m4sport.hu/sportok/forma-1',
    srf: 'https://www.srf.ch/sport',
    rts: 'https://www.rts.ch/play/tv/emission/formule-1?id=53d50e42-43f9-3f99-9c74-372ba767f233',
    rsi: 'https://www.rsi.ch/play/',
    globo: 'https://ge.globo.com/motor/formula-1/',
    f1tv: 'https://f1tv.formula1.com/',
    youtube: 'https://www.youtube.com/@Formula1',
  };

  const F1_TEAM_COLORS = {
    mercedes: '#00d2be',
    ferrari: '#e10600',
    mclaren: '#ff8000',
    red_bull: '#1e41ff',
    rb: '#6692ff',
    aston_martin: '#006f62',
    alpine: '#ff87bc',
    haas: '#b6babd',
    audi: '#f50537',
    williams: '#00a0de',
    cadillac: '#c8a24a',
  };

  const F1_2026_CARS = [
    { id: 'mercedes', team: 'Mercedes', chassis: 'F1 W17', powerUnit: 'Mercedes M17', drivers: ['ANT', 'RUS'] },
    { id: 'ferrari', team: 'Ferrari', chassis: 'SF-26', powerUnit: 'Ferrari 067/6', drivers: ['LEC', 'HAM'] },
    { id: 'mclaren', team: 'McLaren', chassis: 'MCL40', powerUnit: 'Mercedes M17', drivers: ['NOR', 'PIA'] },
    { id: 'red_bull', team: 'Red Bull Racing', chassis: 'RB22', powerUnit: 'Red Bull Ford DM01', drivers: ['VER', 'HAD'] },
    { id: 'rb', team: 'Racing Bulls', chassis: 'VCARB 03', powerUnit: 'Red Bull Ford DM01', drivers: ['LAW', 'LIN'] },
    { id: 'aston_martin', team: 'Aston Martin', chassis: 'AMR26', powerUnit: 'Honda RA626H', drivers: ['ALO', 'STR'] },
    { id: 'alpine', team: 'Alpine', chassis: 'A526', powerUnit: 'Mercedes M17', drivers: ['GAS', 'COL'] },
    { id: 'haas', team: 'Haas', chassis: 'VF-26', powerUnit: 'Ferrari 067/6', drivers: ['OCO', 'BEA'] },
    { id: 'audi', team: 'Audi', chassis: 'R26', powerUnit: 'Audi AFR 26', drivers: ['HUL', 'BOR'] },
    { id: 'williams', team: 'Williams', chassis: 'FW48', powerUnit: 'Mercedes M17', drivers: ['ALB', 'SAI'] },
    { id: 'cadillac', team: 'Cadillac', chassis: 'MAC-26', powerUnit: 'Ferrari 067/6', drivers: ['PER', 'BOT'] },
  ];

  let f1Cache = null;
  let f1Pending = null;

  function teamColor(id) {
    return F1_TEAM_COLORS[id] || '#9aa4ad';
  }

  function carFor(id) {
    return F1_2026_CARS.find((car) => car.id === id) || null;
  }

  function driverCode(driver) {
    if (!driver) return '---';
    if (driver.code) return String(driver.code).toUpperCase();
    const family = String(driver.familyName || '').replace(/[^a-z]/gi, '');
    return (family.slice(0, 3) || '---').toUpperCase();
  }

  function driverName(driver) {
    if (!driver) return 'Unknown driver';
    return `${driver.givenName || ''} ${driver.familyName || ''}`.trim() || driverCode(driver);
  }

  function raceSummary(race) {
    const winner = Array.isArray(race && race.Results) ? race.Results[0] : null;
    if (!race || !winner) return null;
    const teamId = winner.Constructor && winner.Constructor.constructorId ? winner.Constructor.constructorId : '';
    return {
      round: Number(race.round) || 0,
      name: race.raceName || 'Grand Prix',
      country: (race.Circuit && race.Circuit.Location && race.Circuit.Location.country) || '',
      date: race.date || '',
      winner: driverName(winner.Driver),
      winnerCode: driverCode(winner.Driver),
      team: (winner.Constructor && winner.Constructor.name) || '',
      teamId,
      color: teamColor(teamId),
    };
  }

  async function f1Json(pathname) {
    const res = await fetch(`${F1_API}${pathname}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(F1_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`F1 feed responded ${res.status}`);
    return res.json();
  }

  async function buildF1Feed() {
    const [lastPayload, driverPayload, teamPayload, nextPayload, schedulePayload] = await Promise.all([
      f1Json('/current/last/results.json?limit=100'),
      f1Json('/current/driverStandings.json?limit=100'),
      f1Json('/current/constructorStandings.json?limit=100'),
      f1Json('/current/next.json?limit=1').catch(() => null),
      f1Json('/current.json?limit=100').catch(() => null),
    ]);

    const raceTable = lastPayload && lastPayload.MRData && lastPayload.MRData.RaceTable;
    const race = raceTable && Array.isArray(raceTable.Races) ? raceTable.Races[0] : null;
    if (!race || !Array.isArray(race.Results) || race.Results.length === 0) {
      throw new Error('The F1 feed returned no race results.');
    }

    const season = String(race.season || new Date().getUTCFullYear());
    const round = Number(race.round) || 0;
    const results = race.Results.map((entry) => {
      const teamId = entry.Constructor && entry.Constructor.constructorId ? entry.Constructor.constructorId : '';
      const fastest = Boolean(entry.FastestLap && String(entry.FastestLap.rank) === '1');
      return {
        pos: Number(entry.position) || 0,
        positionText: String(entry.positionText || entry.position || ''),
        code: driverCode(entry.Driver),
        name: driverName(entry.Driver),
        number: entry.Driver && entry.Driver.permanentNumber ? String(entry.Driver.permanentNumber) : '',
        team: (entry.Constructor && entry.Constructor.name) || '',
        teamId,
        color: teamColor(teamId),
        grid: Number(entry.grid) || 0,
        laps: Number(entry.laps) || 0,
        status: String(entry.status || ''),
        points: Number(entry.points) || 0,
        time: entry.Time && entry.Time.time ? String(entry.Time.time) : '',
        fastest,
        fastestTime: fastest && entry.FastestLap.Time && entry.FastestLap.Time.time ? String(entry.FastestLap.Time.time) : '',
      };
    });

    const recentPayloads = await Promise.all(
      [1, 2, 3, 4].map((offset) => {
        const pastRound = round - offset;
        return pastRound > 0
          ? f1Json(`/${season}/${pastRound}/results.json?limit=100`).catch(() => null)
          : null;
      }),
    );
    const previousRaces = recentPayloads
      .map((payload) => {
        const table = payload && payload.MRData && payload.MRData.RaceTable;
        return table && Array.isArray(table.Races) ? table.Races[0] : null;
      })
      .filter(Boolean);
    const previous = previousRaces.slice(0, 2).map(raceSummary).filter(Boolean);

    const driverRows = (driverPayload && driverPayload.MRData && driverPayload.MRData.StandingsTable
      && driverPayload.MRData.StandingsTable.StandingsLists
      && driverPayload.MRData.StandingsTable.StandingsLists[0]
      && driverPayload.MRData.StandingsTable.StandingsLists[0].DriverStandings) || [];
    const drivers = driverRows.map((row) => {
      const constructor = Array.isArray(row.Constructors) && row.Constructors.length ? row.Constructors[row.Constructors.length - 1] : null;
      const teamId = constructor && constructor.constructorId ? constructor.constructorId : '';
      const car = carFor(teamId);
      return {
        pos: Number(row.position) || 0,
        code: driverCode(row.Driver),
        name: driverName(row.Driver),
        number: row.Driver && row.Driver.permanentNumber ? String(row.Driver.permanentNumber) : '',
        teamId,
        team: (constructor && constructor.name) || (car && car.team) || '',
        color: teamColor(teamId),
        points: Number(row.points) || 0,
        wins: Number(row.wins) || 0,
      };
    });

    const teamRows = (teamPayload && teamPayload.MRData && teamPayload.MRData.StandingsTable
      && teamPayload.MRData.StandingsTable.StandingsLists
      && teamPayload.MRData.StandingsTable.StandingsLists[0]
      && teamPayload.MRData.StandingsTable.StandingsLists[0].ConstructorStandings) || [];
    const constructors = teamRows.map((row) => {
      const id = row.Constructor && row.Constructor.constructorId ? row.Constructor.constructorId : '';
      const car = carFor(id);
      return {
        pos: Number(row.position) || 0,
        id,
        name: (row.Constructor && row.Constructor.name) || (car && car.team) || 'Unknown team',
        color: teamColor(id),
        points: Number(row.points) || 0,
        wins: Number(row.wins) || 0,
        chassis: car ? car.chassis : '',
        powerUnit: car ? car.powerUnit : '',
        drivers: car ? car.drivers : [],
      };
    });

    const cars = F1_2026_CARS.map((car) => {
      const standing = constructors.find((team) => team.id === car.id);
      return {
        ...car,
        color: teamColor(car.id),
        pos: standing ? standing.pos : 99,
        points: standing ? standing.points : 0,
      };
    }).sort((a, b) => a.pos - b.pos || a.team.localeCompare(b.team));

    // Last five completed rounds, newest first. Used by the dashboard form card.
    const formRaces = [
      {
        round,
        name: race.raceName || 'Grand Prix',
        results: results.map((entry) => ({
          code: entry.code,
          pos: entry.pos,
          positionText: entry.positionText,
          points: entry.points,
          status: entry.status,
        })),
      },
      ...previousRaces.map((past) => ({
        round: Number(past.round) || 0,
        name: past.raceName || 'Grand Prix',
        results: (Array.isArray(past.Results) ? past.Results : []).map((entry) => ({
          code: driverCode(entry.Driver),
          pos: Number(entry.position) || 0,
          positionText: String(entry.positionText || entry.position || ''),
          points: Number(entry.points) || 0,
          status: String(entry.status || ''),
        })),
      })),
    ]
      .filter((entry) => entry.results.length > 0)
      .sort((a, b) => b.round - a.round)
      .slice(0, 5);

    const form = {
      rounds: formRaces.map((entry) => ({ round: entry.round, name: entry.name })),
      drivers: drivers.slice(0, 5).map((driver) => ({
        code: driver.code,
        name: driver.name,
        team: driver.team,
        color: driver.color,
        results: formRaces.map((entry) => {
          const hit = entry.results.find((row) => row.code === driver.code);
          return hit
            ? {
              round: entry.round,
              race: entry.name,
              pos: hit.pos,
              positionText: hit.positionText,
              points: hit.points,
              status: hit.status,
            }
            : { round: entry.round, race: entry.name, pos: 0, positionText: '—', points: 0, status: 'NO RESULT' };
        }),
      })),
    };

    const nextTable = nextPayload && nextPayload.MRData && nextPayload.MRData.RaceTable;
    const nextRace = nextTable && Array.isArray(nextTable.Races) ? nextTable.Races[0] : null;
    const next = nextRace ? {
      round: Number(nextRace.round) || 0,
      name: nextRace.raceName || 'Next Grand Prix',
      circuit: (nextRace.Circuit && nextRace.Circuit.circuitName) || '',
      locality: (nextRace.Circuit && nextRace.Circuit.Location && nextRace.Circuit.Location.locality) || '',
      country: (nextRace.Circuit && nextRace.Circuit.Location && nextRace.Circuit.Location.country) || '',
      date: nextRace.date || '',
      time: nextRace.time || '',
    } : null;

    const scheduleTable = schedulePayload && schedulePayload.MRData && schedulePayload.MRData.RaceTable;
    const scheduleRaces = scheduleTable && Array.isArray(scheduleTable.Races) ? scheduleTable.Races : [];
    const schedule = scheduleRaces.map((entry) => {
      const entryRound = Number(entry.round) || 0;
      return {
        round: entryRound,
        name: entry.raceName || 'Grand Prix',
        circuit: (entry.Circuit && entry.Circuit.circuitName) || '',
        locality: (entry.Circuit && entry.Circuit.Location && entry.Circuit.Location.locality) || '',
        country: (entry.Circuit && entry.Circuit.Location && entry.Circuit.Location.country) || '',
        date: entry.date || '',
        time: entry.time || '',
        completed: entryRound <= round,
      };
    });

    return {
      season,
      round,
      race: {
        name: race.raceName || 'Grand Prix',
        round,
        season,
        circuit: (race.Circuit && race.Circuit.circuitName) || '',
        locality: (race.Circuit && race.Circuit.Location && race.Circuit.Location.locality) || '',
        country: (race.Circuit && race.Circuit.Location && race.Circuit.Location.country) || '',
        date: race.date || '',
        time: race.time || '',
        laps: results[0] ? results[0].laps : 0,
      },
      results,
      previous,
      drivers,
      constructors,
      form,
      cars,
      next,
      schedule,
      fetchedAt: new Date().toISOString(),
    };
  }

  async function getF1Feed(force) {
    const now = Date.now();
    if (!force && f1Cache && now - f1Cache.at < F1_CACHE_MS) {
      return { ok: true, stale: false, data: f1Cache.data };
    }
    if (f1Pending) return f1Pending;

    f1Pending = (async () => {
      try {
        const data = await buildF1Feed();
        f1Cache = { at: Date.now(), data };
        return { ok: true, stale: false, data };
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        if (f1Cache) {
          return { ok: true, stale: true, error: 'Live feed offline — showing the last sync.', data: f1Cache.data };
        }
        return { ok: false, stale: false, error: `F1 feed unreachable (${message}). Check the connection and retry.`, data: null };
      } finally {
        f1Pending = null;
      }
    })();

    return f1Pending;
  }

  function watch(key) {
    const url = WATCH_LINKS[String(key || '')];
    if (!url) return { ok: false, error: 'Unknown official source.' };
    try {
      window.open(url, '_blank', 'noopener,noreferrer');
      return { ok: true };
    } catch {
      return { ok: false, error: 'Could not open the official source.' };
    }
  }

  async function bridgeF1(force) {
    const result = await getF1Feed(force);
    if (!result || !result.ok) window.dispatchEvent(new Event('rex:f1-fault'));
    return result;
  }

  window.rex = Object.assign(window.rex || {}, { f1: bridgeF1, watch });

  function setText(id, value) {
    const node = document.getElementById(id);
    if (node && node.textContent !== String(value)) node.textContent = String(value);
  }

  function tickClock() {
    const clock = document.getElementById('clock');
    if (clock) clock.textContent = new Date().toLocaleTimeString('en-GB', { hour12: false });
  }

  function setOnline() {
    setText('stateLabel', 'ONLINE');
    const state = document.querySelector('.tb-state');
    if (state) state.style.color = '#d4d4d4';
  }

  function setOffline() {
    setText('stateLabel', 'FEED FAULT');
    const state = document.querySelector('.tb-state');
    if (state) state.style.color = '#ff8a8a';
  }

  setText('buildReadout', 'JOLPICA LIVE');
  setText('linkReadout', 'ONLINE');
  setText('heroHint', 'Live F1 data · official viewing links · no account needed');
  setOnline();
  tickClock();
  window.setInterval(tickClock, 1000);

  window.addEventListener('rex:f1-feed', () => {
    setOnline();
    const feed = window.__rexF1LastFeed;
    if (feed && feed.season) document.title = `F1 ${feed.season} // RACE CONTROL · JARVIS`;
  });

  window.addEventListener('rex:f1-fault', setOffline);
})();
