import{r as e}from"./rolldown-runtime-7uEFuYyFw.js";
import{n as t,t as n}from"./jsx-runtime-ktrHrOdh4.js";
import{E as r,R as i,k as a}from"./helix-443250c5.js";
var o=e(t()),s=n();

const TABS = [
  { id: `overview`, label: `Overview`, hint: `At a glance` },
  { id: `system`, label: `System`, hint: `Core and voice` },
  { id: `activity`, label: `Activity`, hint: `Messages` },
  { id: `actions`, label: `Actions`, hint: `Quick launch` },
];

const QUICK_ACTIONS = [
  { label: `New chat`, hint: `Open the console`, to: `chat` },
  { label: `Apps`, hint: `All tools and apps`, to: `apps` },
  { label: `JARVIS Studio`, hint: `Image studio`, to: `imagestudio` },
  { label: `Team mode`, hint: `Multi-agent room`, to: `team` },
  { label: `Market`, hint: `Live markets`, to: `market` },
  { label: `Live flights`, hint: `Track aircraft`, to: `flights` },
  { label: `Flight radar`, hint: `Radar view`, to: `radar` },
  { label: `Police scanner`, hint: `Live scanner`, to: `policescanner` },
  { label: `Notes`, hint: `Open notes`, to: `studio` },
  { label: `Settings`, hint: `Preferences`, to: `settings` },
];

function fmtWhen(value) {
  if (!value) return `—`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? `—` : date.toLocaleString();
}

function fmtClock(value) {
  if (!value) return ``;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? `` : date.toLocaleTimeString([], { hour: `2-digit`, minute: `2-digit` });
}

function c({
  messages: e = [],
  notes: t = [],
  reminders: n = [],
  settings: c = {},
  setSettings: l,
  micReady: u,
  onRequestMic: d,
  onClose: f,
  onNavigate: p,
}) {
  const [health, setHealth] = (0, o.useState)(null);
  const [livekit, setLivekit] = (0, o.useState)(null);
  const [restartingVoice, setRestartingVoice] = (0, o.useState)(false);
  const [lastChecked, setLastChecked] = (0, o.useState)(null);
  const [refreshing, setRefreshing] = (0, o.useState)(false);
  const [mics, setMics] = (0, o.useState)([]);
  const [tab, setTab] = (0, o.useState)(`overview`);

  const listMics = (0, o.useCallback)(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMics(
        devices
          .filter((device) => device.kind === `audioinput` && device.deviceId)
          .filter((device) => device.deviceId !== `default` && device.deviceId !== `communications`)
          .map((device, index) => ({ id: device.deviceId, label: device.label || `Microphone ${index + 1}` })),
      );
    } catch {
      setMics([]);
    }
  }, []);

  (0, o.useEffect)(() => {
    listMics();
    const devices = navigator.mediaDevices;
    if (devices?.addEventListener) {
      devices.addEventListener(`devicechange`, listMics);
      return () => devices.removeEventListener(`devicechange`, listMics);
    }
  }, [listMics, u]);

  const refreshHealth = (0, o.useCallback)(async () => {
    setRefreshing(true);
    try {
      const res = await fetch(`./api/health`, { cache: `no-store` });
      if (!res.ok) throw Error(`HTTP ${res.status}`);
      setHealth(await res.json());
    } catch {
      setHealth(null);
    } finally {
      setLastChecked(Date.now());
      setRefreshing(false);
    }
  }, []);

  const refreshLivekit = (0, o.useCallback)(async () => {
    try {
      const res = await fetch(`./api/livekit/status`, { cache: `no-store` });
      setLivekit(res.ok ? await res.json() : null);
    } catch {
      setLivekit(null);
    }
  }, []);

  (0, o.useEffect)(() => {
    refreshHealth();
    refreshLivekit();
    const timer = window.setInterval(() => {
      refreshHealth();
      refreshLivekit();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [refreshHealth, refreshLivekit]);

  const restartVoice = (0, o.useCallback)(async () => {
    setRestartingVoice(true);
    try {
      const res = await fetch(`./api/livekit/restart`, { method: `POST` });
      const data = await res.json();
      if (!res.ok || !data.ok) throw Error(data.error || `HTTP ${res.status}`);
      i(`Restarting the voice room — the agent rejoins in a few seconds.`, `info`);
      window.setTimeout(() => refreshLivekit(), 10000);
    } catch (error) {
      i(`Voice restart failed: ${error.message}`, `error`);
    } finally {
      setRestartingVoice(false);
    }
  }, [refreshLivekit]);

  const messages = Array.isArray(e) ? e : [];
  const notes = Array.isArray(t) ? t : [];
  const reminders = Array.isArray(n) ? n : [];
  const upcoming = reminders.filter((item) => !item.done).length;
  const done = reminders.filter((item) => item.done).length;
  const pending = Math.max(0, reminders.length - upcoming - done);

  const coreRows = [
    [`Provider`, c.provider || `—`],
    [`Model`, c.provider === `brain` ? `auto (best per prompt)` : c.model || `server default`],
    [`Server core`, health ? health.service || health.provider || `workers-ai` : `unreachable`],
  ];
  if (health?.local) {
    coreRows.push([`Local model`, health.localModel ? `${health.localModels || 1} available` : `Ollama offline`]);
    coreRows.push([`Ollama`, health.ollamaUrl || `—`]);
  } else {
    coreRows.push([`Workers AI`, health ? (health.ai ? `bound` : `not bound`) : `—`]);
  }
  coreRows.push([`Server key`, health ? (health.key ? `configured` : health.local ? `keyless (cloud core)` : `missing`) : `—`]);
  if (health?.version) coreRows.push([`Version`, health.version]);

  const voiceRoom = livekit
    ? livekit.mode === `cloud`
      ? `LiveKit Cloud`
      : livekit.ready
        ? `LiveKit · ready`
        : livekit.server
          ? livekit.agent
            ? `LiveKit · warming`
            : `LiveKit · starting`
          : `not running`
    : `—`;
  coreRows.push([`Voice room`, voiceRoom]);

  const localModelOffline = !!health && health.local === true && health.localModel === false;
  const degraded = !!health && health.ok === false;
  const statusLabel = health ? (degraded ? `Degraded` : localModelOffline ? `Online · cloud` : `Online`) : `Unreachable`;
  const statusNote = health
    ? degraded
      ? `Core reported a problem`
      : health.local && !health.localModel
        ? `Cloud core ready · local model offline`
        : `All systems nominal`
    : `Core did not answer`;

  const go = (to) => {
    f();
    p?.(to);
  };

  const actionButton = (action) =>
    (0, s.jsxs)(
      `button`,
      {
        type: `button`,
        className: `dash-action`,
        onClick: () => go(action.to),
        children: [
          (0, s.jsx)(`span`, { className: `dash-action-label`, children: action.label }),
          (0, s.jsx)(`small`, { children: action.hint }),
        ],
      },
      action.label,
    );

  const metric = (label, value, sub, accent = false) =>
    (0, s.jsxs)(
      `div`,
      {
        className: `dash-metric${accent ? ` is-accent` : ``}`,
        children: [
          (0, s.jsxs)(`div`, {
            className: `dash-metric-label`,
            children: [(0, s.jsx)(`span`, { className: `dash-dot` }), label],
          }),
          (0, s.jsx)(`div`, { className: `dash-metric-value`, children: value }),
          (0, s.jsx)(`div`, { className: `dash-metric-sub`, children: sub }),
        ],
      },
      label,
    );

  const activityList = (limit, full = false) => {
    if (messages.length === 0) {
      return (0, s.jsx)(`p`, { className: `dash-empty`, children: `> No activity yet.` });
    }
    const items = messages.slice(-limit).reverse();
    return (0, s.jsx)(`ul`, {
      className: `dash-activity${full ? ` is-full` : ``}`,
      children: items.map((message, index) => {
        const isUser = message?.role === `user`;
        const at = fmtClock(message?.ts);
        return (0, s.jsxs)(
          `li`,
          {
            children: [
              (0, s.jsxs)(`span`, {
                className: `dash-role${isUser ? ` is-user` : ``}`,
                children: [isUser ? `You` : `JARVIS`, at ? (0, s.jsx)(`em`, { children: at }) : null],
              }),
              (0, s.jsx)(`span`, { className: `dash-msg`, children: message?.content || `…` }),
            ],
          },
          message?.id || `${message?.ts || index}-${index}`,
        );
      }),
    });
  };

  const tabs = (0, s.jsx)(`div`, {
    className: `dash-tabs`,
    role: `group`,
    "aria-label": `Dashboard sections`,
    children: TABS.map((item) => {
      const active = tab === item.id;
      const badge = item.id === `overview` ? upcoming : item.id === `activity` ? messages.length : null;
      return (0, s.jsxs)(
        `button`,
        {
          type: `button`,
          className: `dash-tab${active ? ` is-active` : ``}`,
          onClick: () => setTab(item.id),
          "aria-pressed": active,
          children: [
            (0, s.jsx)(`span`, { className: `dash-tab-label`, children: item.label }),
            (0, s.jsxs)(`span`, {
              className: `dash-tab-sub`,
              children: [item.hint, badge ? ` · ${badge}` : ``],
            }),
          ],
        },
        item.id,
      );
    }),
  });

  const overviewPanel = (0, s.jsxs)(`div`, {
    className: `dash-view`,
    children: [
      (0, s.jsxs)(`div`, {
        className: `dash-metrics`,
        children: [
          metric(`Upcoming`, upcoming, `${done} done · ${pending} pending`, true),
          metric(
            `Messages`,
            messages.length,
            messages.length ? `Last ${fmtWhen(messages[messages.length - 1]?.ts)}` : `No messages yet`,
          ),
          metric(`Notes`, notes.length, notes.length === 1 ? `Saved note` : `Saved notes`),
        ],
      }),
      (0, s.jsxs)(`div`, {
        className: `dash-two`,
        children: [
          (0, s.jsxs)(`section`, {
            className: `dash-panel`,
            children: [
              (0, s.jsxs)(`div`, {
                className: `dash-panel-head`,
                children: [
                  (0, s.jsx)(`h3`, { className: `dash-title`, children: `Recent activity` }),
                  (0, s.jsx)(`button`, {
                    type: `button`,
                    className: `dash-mini-btn`,
                    onClick: () => setTab(`activity`),
                    children: `View all`,
                  }),
                ],
              }),
              activityList(5),
            ],
          }),
          (0, s.jsxs)(`section`, {
            className: `dash-panel`,
            children: [
              (0, s.jsxs)(`div`, {
                className: `dash-panel-head`,
                children: [
                  (0, s.jsx)(`h3`, { className: `dash-title`, children: `Quick launch` }),
                  (0, s.jsx)(`button`, {
                    type: `button`,
                    className: `dash-mini-btn`,
                    onClick: () => setTab(`actions`),
                    children: `All actions`,
                  }),
                ],
              }),
              (0, s.jsx)(`div`, {
                className: `dash-actions`,
                children: QUICK_ACTIONS.slice(0, 4).map(actionButton),
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const toggles = [
    { key: `voiceEnabled`, label: `Voice output`, hint: `Speaks replies out loud` },
    { key: `micEnabled`, label: `Mic input`, hint: `Hold Left Ctrl to talk` },
  ];

  const systemPanel = (0, s.jsxs)(`div`, {
    className: `dash-view dash-system`,
    children: [
      (0, s.jsxs)(`section`, {
        className: `dash-panel`,
        children: [
          (0, s.jsxs)(`div`, {
            className: `dash-panel-head`,
            children: [
              (0, s.jsx)(`h3`, { className: `dash-title`, children: `Core` }),
              (0, s.jsx)(`button`, {
                type: `button`,
                className: `dash-mini-btn`,
                onClick: () => refreshHealth(),
                disabled: refreshing,
                children: refreshing ? `Checking...` : `Refresh`,
              }),
            ],
          }),
          (0, s.jsx)(`dl`, {
            className: `dash-kv`,
            children: coreRows.map(([key, value]) =>
              (0, s.jsxs)(
                `div`,
                {
                  className: `dash-kv-row`,
                  children: [
                    (0, s.jsx)(`dt`, { children: key }),
                    (0, s.jsx)(`dd`, { children: value }),
                  ],
                },
                key,
              ),
            ),
          }),
          livekit?.mode === `local`
            ? (0, s.jsx)(`div`, {
                className: `dash-panel-actions`,
                children: (0, s.jsx)(`button`, {
                  type: `button`,
                  onClick: () => restartVoice(),
                  disabled: restartingVoice,
                  title: `Restart the local LiveKit server and Whisper agent`,
                  className: `dash-btn`,
                  children: restartingVoice ? `Restarting…` : `Restart voice`,
                }),
              })
            : null,
        ],
      }),
      (0, s.jsxs)(`section`, {
        className: `dash-panel`,
        children: [
          (0, s.jsx)(`div`, {
            className: `dash-panel-head`,
            children: (0, s.jsx)(`h3`, { className: `dash-title`, children: `Voice & microphone` }),
          }),
          (0, s.jsxs)(`div`, {
            className: `dash-voice-state`,
            children: [
              (0, s.jsx)(`span`, { className: `dash-dot${livekit?.ready || livekit?.mode === `cloud` ? ` is-live` : ``}` }),
              (0, s.jsxs)(`span`, { children: [`Voice room: `, voiceRoom] }),
            ],
          }),
          toggles.map(({ key, label, hint }) => {
            const isMic = key === `micEnabled`;
            const needsGrant = isMic && !u;
            const on = isMic ? c.micEnabled && u : !!c.voiceEnabled;
            return (0, s.jsxs)(
              `div`,
              {
                className: `dash-toggle-row`,
                children: [
                  (0, s.jsxs)(`div`, {
                    className: `dash-toggle-copy`,
                    children: [
                      (0, s.jsx)(`div`, { className: `dash-toggle-title`, children: label }),
                      (0, s.jsx)(`div`, {
                        className: `dash-toggle-hint`,
                        children: needsGrant ? `Click Allow to grant microphone access` : hint,
                      }),
                    ],
                  }),
                  (0, s.jsx)(`button`, {
                    type: `button`,
                    "aria-pressed": !!on,
                    title: needsGrant ? `Allow microphone access` : on ? `Mute ${label.toLowerCase()}` : `Unmute ${label.toLowerCase()}`,
                    onClick: async () => {
                      if (needsGrant) {
                        const granted = await d();
                        if (granted) l((settings) => ({ ...settings, micEnabled: true }));
                        i(granted ? `Microphone on` : `Microphone access was not granted.`, granted ? `info` : `error`);
                        return;
                      }
                      const next = isMic ? !c.micEnabled : !c.voiceEnabled;
                      l((settings) => (isMic ? { ...settings, micEnabled: next } : { ...settings, voiceEnabled: next }));
                      i(next ? (isMic ? `Microphone on` : `Voice on`) : isMic ? `Microphone muted` : `Voice muted`, `info`);
                    },
                    className: `dash-toggle${on || needsGrant ? ` is-on` : ``}`,
                    children: needsGrant ? `Allow` : on ? `On` : `Muted`,
                  }),
                ],
              },
              key,
            );
          }),
          (0, s.jsxs)(`div`, {
            className: `dash-field`,
            children: [
              (0, s.jsx)(`label`, { htmlFor: `helix-mic-device`, children: `Microphone device` }),
              (0, s.jsxs)(`select`, {
                id: `helix-mic-device`,
                value: c.micDeviceId || `default`,
                disabled: !u,
                onChange: (event) => {
                  const value = event.target.value;
                  const picked = mics.find((mic) => mic.id === value);
                  l((settings) => ({ ...settings, micDeviceId: value }));
                  i(`Microphone: ${picked?.label || `system default`}`, `info`);
                },
                className: `dash-select`,
                children: [
                  (0, s.jsx)(`option`, { value: `default`, children: `System default` }),
                  c.micDeviceId && c.micDeviceId !== `default` && !mics.some((mic) => mic.id === c.micDeviceId)
                    ? (0, s.jsx)(`option`, { value: c.micDeviceId, children: `Saved microphone (unavailable)` })
                    : null,
                  mics.map((mic) => (0, s.jsx)(`option`, { value: mic.id, children: mic.label }, mic.id)),
                ],
              }),
              (0, s.jsx)(`p`, {
                className: `dash-hint`,
                children: `Choose the laptop array if a USB headset echoes your voice. That echo is the headset's hardware sidetone, not JARVIS.`,
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const activityPanel = (0, s.jsx)(`div`, {
    className: `dash-view`,
    children: (0, s.jsxs)(`section`, {
      className: `dash-panel`,
      children: [
        (0, s.jsxs)(`div`, {
          className: `dash-panel-head`,
          children: [
            (0, s.jsx)(`h3`, { className: `dash-title`, children: `Activity` }),
            (0, s.jsx)(`span`, {
              className: `dash-chip`,
              children: `${messages.length} ${messages.length === 1 ? `message` : `messages`}`,
            }),
          ],
        }),
        activityList(messages.length, true),
      ],
    }),
  });

  const actionsPanel = (0, s.jsx)(`div`, {
    className: `dash-view`,
    children: (0, s.jsxs)(`section`, {
      className: `dash-panel`,
      children: [
        (0, s.jsxs)(`div`, {
          className: `dash-panel-head`,
          children: [
            (0, s.jsx)(`h3`, { className: `dash-title`, children: `Quick actions` }),
            (0, s.jsx)(`span`, { className: `dash-chip`, children: `${QUICK_ACTIONS.length} shortcuts` }),
          ],
        }),
        (0, s.jsx)(`div`, {
          className: `dash-actions dash-actions-all`,
          children: QUICK_ACTIONS.map(actionButton),
        }),
        (0, s.jsxs)(`a`, {
          href: a(),
          className: `dash-action dash-action-link`,
          children: [
            (0, s.jsx)(`span`, { className: `dash-action-label`, children: `Get the JARVIS app` }),
            (0, s.jsx)(`small`, { children: `Open the app page` }),
          ],
        }),
      ],
    }),
  });

  return (0, s.jsx)(r, {
    title: `Dashboard`,
    onClose: f,
    maxW: `max-w-[960px]`,
    sharp: !0,
    children: (0, s.jsxs)(`div`, {
      className: `dash-black`,
      children: [
        (0, s.jsxs)(`div`, {
          className: `dash-status`,
          children: [
            (0, s.jsxs)(`div`, {
              className: `dash-status-copy`,
              children: [
                (0, s.jsxs)(`div`, {
                  className: `dash-kicker`,
                  children: [
                    (0, s.jsx)(`span`, { className: `dash-diamond${degraded || !health ? ` is-warn` : ``}` }),
                    `JARVIS core status`,
                  ],
                }),
                (0, s.jsxs)(`div`, {
                  className: `dash-status-row`,
                  children: [
                    (0, s.jsx)(`strong`, { className: `dash-state`, children: statusLabel }),
                    (0, s.jsx)(`span`, { className: `dash-state-note`, children: statusNote }),
                  ],
                }),
                (0, s.jsx)(`div`, {
                  className: `dash-status-meta`,
                  children: lastChecked
                    ? `Checked ${new Date(lastChecked).toLocaleTimeString([], { hour: `2-digit`, minute: `2-digit`, second: `2-digit` })} · auto refresh 15s`
                    : `Checking...`,
                }),
              ],
            }),
            (0, s.jsxs)(`div`, {
              className: `dash-status-actions`,
              children: [
                localModelOffline
                  ? (0, s.jsx)(`button`, {
                      type: `button`,
                      onClick: () => window.open(`https://ollama.com/download`, `_blank`, `noopener,noreferrer`),
                      className: `dash-btn`,
                      children: `Install Ollama`,
                    })
                  : null,
                (0, s.jsx)(`button`, {
                  type: `button`,
                  onClick: () => refreshHealth(),
                  disabled: refreshing,
                  className: `dash-btn dash-btn-primary`,
                  "aria-label": `Refresh system status`,
                  title: `Refresh now`,
                  children: refreshing ? `Checking...` : `Refresh`,
                }),
              ],
            }),
          ],
        }),
        tabs,
        tab === `overview`
          ? overviewPanel
          : tab === `system`
            ? systemPanel
            : tab === `activity`
              ? activityPanel
              : actionsPanel,
      ],
    }),
  });
}

export{c as default};
