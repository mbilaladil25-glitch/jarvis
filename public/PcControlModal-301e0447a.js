// PC Control panel for the local Windows PC bridge.
// Readable source: type, keys, mouse, screen, apps, windows, browser and terminal.
import { r as runtime } from "./rolldown-runtime-7uEFuYyFw.js";
import { n as getReact } from "./jsx-runtime-ktrHrOdh4.js";
import {
  A as disconnectPc,
  D as consoleUrl,
  E as Modal,
  F as getPcConfig,
  I as pcCall,
  L as savePcConfig,
  M as getPairing,
  R as toast,
  j as getPcBase,
} from "./helix-0083267ca.js";

var React = runtime(getReact());
var h = React.createElement;
var useState = React.useState;
var useCallback = React.useCallback;
var useEffect = React.useEffect;
var useMemo = React.useMemo;

var KEY_PRESETS = [
  ["Enter", "enter"], ["Esc", "esc"], ["Tab", "tab"], ["Ctrl+L", "ctrl+l"], ["Ctrl+C", "ctrl+c"],
  ["Ctrl+V", "ctrl+v"], ["Ctrl+Z", "ctrl+z"], ["Ctrl+A", "ctrl+a"], ["Alt+Tab", "alt+tab"],
  ["Ctrl+W", "ctrl+w"], ["F5", "f5"],
];
var QUICK_APPS = ["chrome", "terminal", "notepad", "explorer", "spotify", "discord", "steam", "vscode"];
var TABS = [["type", "Type"], ["mouse", "Mouse"], ["apps", "Apps"], ["windows", "Windows"], ["browser", "Browser"], ["terminal", "Terminal"]];
var BROWSER_NAV = [
  ["New tab", "new_tab"], ["Close tab", "close_tab"], ["Reopen tab", "reopen_tab"], ["Reload", "reload"],
  ["Back", "back"], ["Forward", "forward"], ["Find", "find"],
];
var BROWSER_VIEW = [
  ["New window", "new_window"], ["Incognito", "incognito"], ["Downloads", "downloads"], ["History", "history"],
  ["Reload hard", "hard_reload"], ["Zoom in", "zoom_in"], ["Zoom out", "zoom_out"], ["Reset zoom", "zoom_reset"],
  ["Scroll ↓", "scroll_down"], ["Scroll ↑", "scroll_up"], ["Fullscreen", "fullscreen"],
];

var FIELD = "w-full bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[12px] outline-none focus:border-[#ff2d55]/50";
var FIELD_SM = "w-full bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-1.5 text-[12px] outline-none focus:border-[#ff2d55]/50";
var FIELD_MONO = "flex-1 bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[12px] font-mono outline-none focus:border-[#ff2d55]/50";
var BTN_PRIMARY = "px-3 py-1.5 rounded-md bg-[#ff2d55]/15 text-[12px] hover:bg-[#ff2d55]/25 disabled:opacity-40";
var BTN_GHOST = "px-3 py-1.5 rounded-md border border-[#1b2531] text-[11px] text-[#a9b4c2] hover:border-[#ff2d55]/50 disabled:opacity-40";
var BTN_ACCENT = "px-3 py-1.5 rounded-md border border-[#ff2d55]/40 text-[12px] text-[#ffb3c1] hover:bg-[#ff2d55]/10 disabled:opacity-40";
var BTN_DANGER = "px-3 py-1.5 rounded-md border border-rose-500/40 text-[11px] text-rose-300 hover:bg-rose-500/10 disabled:opacity-40";
var BTN_TINY = "px-2 py-0.5 text-[10px] uppercase tracking-[1.5px] border border-[#1b2531] rounded text-[#8592a3] hover:border-[#ff2d55]/50 disabled:opacity-40";
var BTN_TINY_DANGER = "px-2 py-0.5 text-[10px] uppercase tracking-[1.5px] border border-rose-500/40 rounded text-rose-300 hover:bg-rose-500/10 disabled:opacity-40";
var BTN_TOP = "px-2 py-1 text-[10px] uppercase tracking-[2px] border border-[#1b2531] rounded-md text-[#8592a3] hover:border-[#243141] disabled:opacity-40";
var LINK_BTN = "text-[10px] uppercase tracking-[2px] text-[#5d6a79] hover:text-[#ff8da3] disabled:opacity-40";
var TAB_ON = "px-3 py-1.5 text-[11px] uppercase tracking-[1.5px] rounded-md border border-[#ff2d55]/40 bg-[#ff2d55]/10 text-[#ffb3c1]";
var TAB_OFF = "px-3 py-1.5 text-[11px] uppercase tracking-[1.5px] rounded-md border border-transparent text-[#7d8a9b] hover:text-[#e8eef5]";
var HEADING = "text-[10px] uppercase tracking-[2px] text-[#8592a3]";
var NOTE = "text-[11px] text-[#5d6a79]";
var NOTE_LONG = "text-[11px] leading-relaxed text-[#7d8a9b]";
var CARD = "space-y-3 rounded-lg border border-[#1b2531] bg-[#060b12] p-3";
var LIST = "max-h-52 overflow-auto rounded-md border border-[#16202b]";
var ROW = "flex items-center gap-2 border-b border-[#0b1118] px-2 py-1.5 last:border-0";

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function section(title, children, extra) {
  return h("section", { className: "space-y-2", key: title || undefined },
    title ? h("div", { className: "flex items-center justify-between gap-2" },
      h("h3", { className: HEADING }, title),
      extra || null
    ) : null,
    children
  );
}

function PcControlModal({ onClose }) {
  var online = consoleUrl();
  var [status, setStatus] = useState(null);
  var [tab, setTab] = useState("type");
  var [text, setText] = useState("");
  var [keys, setKeys] = useState("");
  var [appName, setAppName] = useState("");
  var [command, setCommand] = useState("");
  var [cwd, setCwd] = useState("");
  var [address, setAddress] = useState("");
  var [researchText, setResearchText] = useState("");
  var [busy, setBusy] = useState(false);
  var [error, setError] = useState("");
  var [windows, setWindows] = useState([]);
  var [apps, setApps] = useState([]);
  var [appFilter, setAppFilter] = useState("");
  var [host, setHost] = useState("");
  var [pairingOpen, setPairingOpen] = useState(false);
  var [pairingInfo, setPairingInfo] = useState(null);
  var [link, setLink] = useState(function () { return getPcConfig()?.url || ""; });
  var [token, setToken] = useState(function () { return getPcConfig()?.token || ""; });
  var [targetHwnd, setTargetHwnd] = useState("");
  var [clearFirst, setClearFirst] = useState(false);
  var [mouseX, setMouseX] = useState("");
  var [mouseY, setMouseY] = useState("");
  var [scrollAmount, setScrollAmount] = useState("3");
  var [shot, setShot] = useState(null);
  var [commandOutput, setCommandOutput] = useState("");

  var target = useMemo(function () {
    return windows.find(function (w) { return w.hwnd === targetHwnd; }) || null;
  }, [windows, targetHwnd]);

  var request = useCallback(async function (action, fields, silent, keepError) {
    setBusy(true);
    if (!silent) setError("");
    try {
      var res = await pcCall(action, fields || {});
      if (res && res.ok) {
        var base = getPcBase();
        if (base) setHost(hostOf(base));
      }
      if (res && res.needsPairing) {
        setPairingOpen(true);
        setError(String(res.error || "Connect a PC to continue."));
        return null;
      }
      if (res && res.ok === false) {
        var message = String(res.error || "PC control failed.");
        if (!silent) setError(message);
        return keepError ? res : null;
      }
      return res || null;
    } catch (err) {
      if (!silent) setError(String(err?.message || err));
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  var refreshStatus = useCallback(async function (silent) {
    var res = await request("status", {}, silent === true);
    if (res) {
      setStatus(res);
      setError("");
    }
    return res;
  }, [request]);

  var loadWindows = useCallback(async function (silent) {
    var res = await request("window", { windowAction: "list" }, silent !== false);
    if (res && Array.isArray(res.windows)) {
      setWindows(res.windows.filter(function (w) { return w && w.title; }));
    }
  }, [request]);

  var loadApps = useCallback(async function (silent) {
    var res = await request("apps", {}, silent !== false);
    if (res && Array.isArray(res.apps)) setApps(res.apps);
  }, [request]);

  var connectLocal = useCallback(async function (info) {
    var saved = info || pairingInfo;
    if (!saved || !saved.local || !saved.token) {
      setError("Pairing information is unavailable.");
      return;
    }
    savePcConfig(saved.local, saved.token);
    setError("");
    var res = await pcCall("status");
    if (res && res.ok) {
      setStatus(res);
      setHost(hostOf(getPcBase()));
      setPairingOpen(false);
      toast("Connected to the PC", "success");
      void loadWindows(true);
    } else {
      setError(String(res?.error || "Could not reach the PC."));
    }
  }, [pairingInfo, loadWindows]);

  useEffect(function () {
    var alive = true;
    (async function () {
      var st = await request("status", {}, true);
      if (!alive) return;
      if (st) {
        setStatus(st);
        setError("");
        void loadWindows(true);
        return;
      }
      var saved = getPcConfig();
      if (saved && saved.url) {
        setPairingOpen(true);
        return;
      }
      var pair = await getPairing();
      if (!alive) return;
      if (pair && pair.ok && pair.local && pair.token) {
        if (pair.local) setLink(pair.local);
        setToken(pair.token);
        setPairingInfo(pair);
        savePcConfig(pair.local, pair.token);
        var after = await pcCall("status");
        if (!alive) return;
        if (after && after.ok) {
          setStatus(after);
          setHost(hostOf(getPcBase()));
          setError("");
          setPairingOpen(false);
          toast("Connected to the PC", "success");
          void loadWindows(true);
          return;
        }
      }
      if (!alive) return;
      setPairingOpen(true);
    })();
    return function () { alive = false; };
  }, [request, loadWindows]);

  useEffect(function () {
    if (tab === "apps" && !apps.length) void loadApps(true);
    if ((tab === "type" || tab === "mouse" || tab === "windows") && !windows.length) void loadWindows(true);
  }, [tab, apps.length, windows.length, loadApps, loadWindows]);

  var openPairing = async function () {
    setPairingOpen(true);
    var info = await getPairing();
    if (info && info.ok) {
      setPairingInfo(info);
      if (info.local) setLink(info.local);
      if (info.token) setToken(info.token);
      setError("");
    } else {
      setPairingInfo(null);
    }
  };

  var connectSaved = async function () {
    if (!link.trim()) {
      setError("Paste the PC link first.");
      return;
    }
    savePcConfig(link, token);
    setError("");
    var res = await pcCall("status");
    if (res && res.ok) {
      setStatus(res);
      setHost(hostOf(getPcBase()));
      setPairingOpen(false);
      toast("Connected to the PC", "success");
      void loadWindows(true);
    } else {
      setError(String(res?.error || "Could not reach that PC."));
    }
  };

  var disconnect = function () {
    disconnectPc();
    setHost("");
    setStatus(null);
    setPairingInfo(null);
    setPairingOpen(true);
    toast("Disconnected from the PC", "info");
  };

  var focusActive = async function () {
    var title = status?.window || "";
    if (!title) {
      setError("No active window detected.");
      return;
    }
    var res = await request("window", { windowAction: "focus", title: title });
    if (res) {
      toast(String(res.detail || "Focused"), "success");
      void refreshStatus(true);
    }
  };

  var runType = async function (submit) {
    if (!text.trim() && !clearFirst) return;
    var fields = { text: text, submit: submit === true };
    if (target) fields.hwnd = target.hwnd;
    if (clearFirst) fields.clear = true;
    var res = await request("type", fields);
    if (res) {
      toast(String(res.detail || (submit ? "Typed and pressed Enter" : "Typed")), "success");
      setText("");
      void refreshStatus(true);
    }
  };

  var runKeys = async function (value) {
    var raw = String(value == null ? keys : value).trim();
    if (!raw) return;
    var fields = { keys: raw };
    if (target) fields.hwnd = target.hwnd;
    var res = await request("keys", fields);
    if (res) {
      toast(String(res.detail || ("Pressed " + raw)), "success");
      setKeys("");
      void refreshStatus(true);
    }
  };

  var openApp = async function (name) {
    var app = String(name == null ? appName : name).trim();
    if (!app) return;
    var res = await request("app", { name: app });
    if (res) {
      toast(String(res.detail || ("Opened " + app)), "success");
      setAppName("");
    }
  };

  var closeApp = async function () {
    var app = appName.trim();
    if (!app) return;
    var res = await request("close", { name: app });
    if (res) {
      toast(String(res.detail || ("Closed " + app)), "success");
      setAppName("");
    }
  };

  var runMouse = async function (mouseAction, extra) {
    var fields = { mouseAction: mouseAction };
    if (extra) for (var k in extra) fields[k] = extra[k];
    if (target) fields.hwnd = target.hwnd;
    var res = await request("mouse", fields);
    if (res) {
      toast(String(res.detail || ("Mouse " + mouseAction.replace(/_/g, " "))), "success");
      void refreshStatus(true);
    }
  };

  var readCoord = function (raw) {
    var s = String(raw).trim();
    if (!s) return null;
    if (!/^-?\d+$/.test(s)) return NaN;
    return Number(s);
  };

  var clickWithInputs = function (mouseAction) {
    var x = readCoord(mouseX);
    var y = readCoord(mouseY);
    if (Number.isNaN(x) || Number.isNaN(y)) {
      setError("X and Y must be whole numbers.");
      return;
    }
    if ((x === null) !== (y === null)) {
      setError("Give both X and Y, or leave both empty.");
      return;
    }
    if (x === null && !target) {
      setError("Pick a target window or enter X and Y first.");
      return;
    }
    var extra = {};
    if (x !== null) {
      extra.x = x;
      extra.y = y;
    }
    void runMouse(mouseAction, extra);
  };

  var scrollBy = function (direction) {
    var amount = Number(String(scrollAmount).trim() || "3");
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) {
      setError("Scroll steps must be a whole number from 1 to 50.");
      return;
    }
    var x = readCoord(mouseX);
    var y = readCoord(mouseY);
    if (Number.isNaN(x) || Number.isNaN(y)) {
      setError("X and Y must be whole numbers.");
      return;
    }
    if ((x === null) !== (y === null)) {
      setError("Give both X and Y, or leave both empty.");
      return;
    }
    if (x === null && !target) {
      setError("Pick a target window or enter X and Y first.");
      return;
    }
    var extra = { direction: direction, amount: amount };
    if (x !== null) {
      extra.x = x;
      extra.y = y;
    }
    void runMouse("scroll", extra);
  };

  var takeShot = async function () {
    var res = await request("screenshot", { format: "png" });
    if (res && res.dataUrl) setShot({ dataUrl: res.dataUrl, width: res.width, height: res.height });
  };

  var clickShot = async function (ev) {
    if (!shot || busy || !ev || !ev.currentTarget) return;
    var rect = ev.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // The image uses object-fit: contain, so find the real picture box inside the element.
    var ratio = shot.width / shot.height;
    var drawW = rect.width;
    var drawH = rect.height;
    var offX = 0;
    var offY = 0;
    if (rect.width / rect.height > ratio) {
      drawW = rect.height * ratio;
      offX = (rect.width - drawW) / 2;
    } else {
      drawH = rect.width / ratio;
      offY = (rect.height - drawH) / 2;
    }
    var px = ev.clientX - rect.left - offX;
    var py = ev.clientY - rect.top - offY;
    if (px < 0 || py < 0 || px > drawW || py > drawH) return;
    var x = Math.max(0, Math.min(shot.width - 1, Math.round((px / drawW) * shot.width)));
    var y = Math.max(0, Math.min(shot.height - 1, Math.round((py / drawH) * shot.height)));
    var res = await request("mouse", { mouseAction: "click", x: x, y: y });
    if (res) toast("Clicked at " + x + ", " + y, "success");
  };

  var windowRun = async function (action, win) {
    if (!win) return;
    var res = await request("window", { windowAction: action, hwnd: win.hwnd });
    if (res) {
      toast(String(res.detail || ("Window " + action)), "success");
      void refreshStatus(true);
      void loadWindows(true);
    }
  };

  var runCommand = async function () {
    if (!command.trim()) return;
    var res = await request("run", { command: command }, false, true);
    if (res) setCommandOutput(String(res.detail || res.error || ""));
  };

  var openTerminal = async function () {
    var res = await request("terminal", { command: command, cwd: cwd });
    if (res) toast(String(res.detail || "Terminal opened"), "success");
  };

  var openWebsite = async function () {
    if (!address.trim()) return;
    var res = await request("url", { url: address });
    if (res) {
      toast("Opened " + address, "success");
      setAddress("");
    }
  };

  var navigateBrowser = async function () {
    var value = address.trim();
    if (!value) return;
    var res = await request("browser", { browserAction: "navigate", target: value });
    if (res) toast("Navigating to " + value, "success");
  };

  var browserActionRun = async function (action) {
    var res = await request("browser", { browserAction: action });
    if (res) toast("Browser: " + action.replace(/_/g, " "), "success");
  };

  var researchRun = async function (action, extra) {
    var fields = { researchAction: action };
    if (extra) for (var k in extra) fields[k] = extra[k];
    var data = await request("research", fields, false, true);
    if (!data) return;
    if (data.ok === false) {
      setResearchText(String(data.error || "The research browser could not load that page."));
      return;
    }
    var head = data.title || data.url ? ((data.title || "") + "\n" + (data.url || "")).trim() : "";
    var links = (data.links || []).slice(0, 12).map(function (l, i) {
      return (i + 1) + ". " + (l.text || l.href) + "\n   " + l.href;
    }).join("\n");
    var body = data.text || data.detail || "";
    setResearchText([head, body, links ? ("Links:\n" + links) : ""].filter(Boolean).join("\n\n"));
    if (action === "close") setResearchText("Research browser closed.");
  };

  var filteredApps = useMemo(function () {
    var q = appFilter.trim().toLowerCase();
    return apps.filter(function (a) { return !q || String(a.name || "").toLowerCase().includes(q); }).slice(0, 80);
  }, [apps, appFilter]);

  var copyText = async function (value, label) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast(label + " copied", "success");
    } catch {
      setError("Clipboard is blocked in this browser.");
    }
  };

  var localPair = Boolean(pairingInfo && pairingInfo.ok && pairingInfo.local && pairingInfo.token);

  var targetPicker = function () {
    return section("Target window",
      [
        h("select", {
          key: "target",
          value: target ? target.hwnd : "",
          onChange: function (ev) { setTargetHwnd(ev.target.value); },
          className: FIELD_SM,
        },
          h("option", { value: "" }, "Focused window (whatever is active now)"),
          windows.map(function (win) {
            return h("option", { key: win.hwnd, value: win.hwnd },
              win.title + (win.process ? " — " + win.process : "") + (win.minimized ? " (minimized)" : "")
            );
          })
        ),
        h("p", { key: "target-note", className: NOTE },
          target
            ? ("JARVIS focuses \"" + target.title + "\" first, so clicks on this panel do not steal your input.")
            : "No window chosen. JARVIS acts on the focused window. Pick a window to act inside another app."
        ),
      ],
      h("button", { type: "button", onClick: function () { void loadWindows(true); }, disabled: busy, className: LINK_BTN }, "Refresh")
    );
  };

  var header = h("div", { className: "flex items-center gap-3 rounded-lg border border-[#1b2531] bg-[#070c13] px-3 py-2" },
    h("span", { className: "h-2 w-2 rounded-full " + (status?.ok ? "bg-emerald-400" : "bg-rose-500") }),
    h("div", { className: "min-w-0 flex-1" },
      h("div", { className: "text-[10px] uppercase tracking-[2px] text-[#8592a3]" },
        status?.ok ? ("Connected · " + (host || "PC")) : (status === null && busy ? "Checking…" : "Not connected")
      ),
      h("div", { className: "truncate text-[13px]" }, status?.window || (status?.ok ? "PC" : "No active window"))
    ),
    h("button", { type: "button", onClick: function () { void refreshStatus(false); }, disabled: busy, className: BTN_TOP }, "Refresh"),
    h("button", { type: "button", onClick: function () { void focusActive(); }, disabled: busy || !status?.ok, className: BTN_TOP }, "Focus"),
    h("button", { type: "button", onClick: function () { void openPairing(); }, className: "px-2 py-1 text-[10px] uppercase tracking-[2px] border border-[#ff2d55]/40 rounded-md text-[#ff8da3] hover:bg-[#ff2d55]/10" },
      status?.ok ? "Pairing" : "Connect"
    ),
    status?.ok ? h("button", { type: "button", onClick: disconnect, className: "px-2 py-1 text-[10px] uppercase tracking-[2px] border border-[#1b2531] rounded-md text-[#8592a3] hover:border-rose-500/50" }, "Disconnect") : null
  );

  var errorBox = error ? h("div", { className: "rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-300" },
    error,
    /No PC connected|token|reach/i.test(error)
      ? h("div", { className: "mt-1 text-[11px] text-rose-200/70" }, "PC control works only on the Windows PC that runs JARVIS. Open JARVIS there, press Connect, and keep the PC awake.")
      : null
  ) : null;

  var pairingPanel = pairingOpen ? h("section", { className: CARD },
    h("div", { className: "flex items-center justify-between" },
      h("h3", { className: HEADING }, "Pairing"),
      h("button", { type: "button", onClick: function () { setPairingOpen(false); }, className: LINK_BTN }, "Close")
    ),
    localPair
      ? h(React.Fragment, null,
          h("p", { className: NOTE_LONG }, "This computer runs JARVIS. Press Connect to link this console to its PC controls. The token never leaves this computer."),
          h("div", { className: "space-y-1" },
            h("div", { className: "text-[10px] uppercase tracking-[2px] text-[#5d6a79]" }, "This PC"),
            h("div", { className: "flex items-center gap-2" },
              h("code", { className: "min-w-0 flex-1 truncate rounded border border-[#1b2531] bg-black/60 px-2 py-1.5 text-[11px] font-mono text-[#9fb0c0]" }, pairingInfo.local),
              h("button", { type: "button", onClick: function () { void copyText(pairingInfo.local, "Local link"); }, className: BTN_TOP }, "Copy")
            )
          ),
          h("div", { className: "space-y-1" },
            h("div", { className: "text-[10px] uppercase tracking-[2px] text-[#5d6a79]" }, "Access token"),
            h("div", { className: "flex items-center gap-2" },
              h("code", { className: "min-w-0 flex-1 truncate rounded border border-[#1b2531] bg-black/60 px-2 py-1.5 text-[11px] font-mono text-[#9fb0c0]" }, pairingInfo.token),
              h("button", { type: "button", onClick: function () { void copyText(pairingInfo.token, "Token"); }, className: BTN_TOP }, "Copy")
            )
          ),
          h("div", { className: "flex flex-wrap gap-2" },
            h("button", { type: "button", onClick: function () { void connectLocal(); }, disabled: busy, className: BTN_PRIMARY }, "Connect to this PC"),
            h("a", { href: online, target: "_blank", rel: "noreferrer", className: BTN_GHOST }, "Open online console")
          )
        )
      : h(React.Fragment, null,
          h("p", { className: NOTE_LONG }, "Paste the local PC link and its access token. On the same computer, pressing Connect loads them for you."),
          h("div", { className: "grid gap-2 sm:grid-cols-2" },
            h("input", {
              value: link,
              onChange: function (ev) { setLink(ev.target.value); },
              placeholder: "http://127.0.0.1:10000/api",
              className: FIELD,
            }),
            h("input", {
              value: token,
              onChange: function (ev) { setToken(ev.target.value); },
              placeholder: "Access token",
              className: FIELD + " font-mono",
            })
          ),
          h("div", { className: "flex flex-wrap gap-2" },
            h("button", { type: "button", onClick: function () { void connectSaved(); }, disabled: busy, className: BTN_PRIMARY }, "Connect"),
            h("button", { type: "button", onClick: function () { void refreshStatus(false); }, disabled: busy, className: BTN_GHOST }, "Try localhost"),
            h("a", { href: online, target: "_blank", rel: "noreferrer", className: BTN_GHOST }, "Open online console")
          )
        )
  ) : null;

  var tabBar = h("div", { className: "flex flex-wrap gap-2 border-b border-[#16202b] pb-2", "data-drag-tabs": "pc-control-panel" },
    TABS.map(function (item) {
      return h("button", {
        key: item[0],
        type: "button",
        onClick: function () { setTab(item[0]); },
        className: tab === item[0] ? TAB_ON : TAB_OFF,
      }, item[1]);
    }),
    h("button", {
      type: "button",
      "data-tab-close": "1",
      onClick: onClose,
      "aria-label": "Close PC Control panel",
      title: "Close panel",
      className: "ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent text-[16px] leading-none text-[#7d8a9b] transition-colors hover:border-[#ff2d55]/40 hover:text-[#ffb3c1]",
    }, "×")
  );

  var typeTab = tab === "type" ? h("div", { className: "space-y-4" },
    targetPicker(),
    section("Type into the window",
      [
        h("textarea", {
          key: "text",
          rows: 3,
          value: text,
          onChange: function (ev) { setText(ev.target.value); },
          placeholder: "Text to type…",
          className: "w-full bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[13px] outline-none focus:border-[#ff2d55]/50 resize-vertical",
          onKeyDown: function (ev) {
            if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
              ev.preventDefault();
              void runType(false);
            }
          },
        }),
        h("label", { key: "clear", className: "flex items-center gap-2 text-[11px] text-[#a9b4c2]" },
          h("input", { type: "checkbox", checked: clearFirst, onChange: function (ev) { setClearFirst(ev.target.checked); } }),
          "Clear the field first (select all, then replace)"
        ),
        h("div", { key: "buttons", className: "flex flex-wrap gap-2" },
          h("button", { type: "button", onClick: function () { void runType(false); }, disabled: busy || (!text.trim() && !clearFirst), className: BTN_PRIMARY }, "Type"),
          h("button", { type: "button", onClick: function () { void runType(true); }, disabled: busy || (!text.trim() && !clearFirst), className: BTN_ACCENT }, "Type + Enter"),
          h("button", { type: "button", onClick: function () { void focusActive(); }, disabled: busy || !status?.ok, className: BTN_GHOST }, "Focus active window")
        ),
        h("p", { key: "note", className: NOTE },
          target
            ? ("JARVIS focuses \"" + target.title + "\" and types there. Long text and symbols are pasted safely.")
            : "JARVIS types where the cursor is. Pick a target window above to type in another app or window."
        ),
      ]
    ),
    section("Keys",
      [
        h("div", { key: "presets", className: "flex flex-wrap gap-2" },
          KEY_PRESETS.map(function (item) {
            return h("button", {
              key: item[1],
              type: "button",
              onClick: function () { void runKeys(item[1]); },
              disabled: busy,
              className: "px-2.5 py-1.5 text-[11px] rounded-md border border-[#1b2531] text-[#a9b4c2] hover:border-[#ff2d55]/50",
            }, item[0]);
          })
        ),
        h("div", { key: "custom", className: "flex gap-2" },
          h("input", {
            value: keys,
            onChange: function (ev) { setKeys(ev.target.value); },
            placeholder: "Custom shortcut, e.g. ctrl+shift+t or enter,ctrl+s",
            className: FIELD,
            onKeyDown: function (ev) { if (ev.key === "Enter") void runKeys(""); },
          }),
          h("button", { type: "button", onClick: function () { void runKeys(""); }, disabled: busy || !keys.trim(), className: "px-3 rounded-md border border-[#1b2531] text-[11px] text-[#a9b4c2] hover:border-[#ff2d55]/50 disabled:opacity-40" }, "Send")
        ),
      ]
    )
  ) : null;

  var mouseTab = tab === "mouse" ? h("div", { className: "space-y-4" },
    targetPicker(),
    section("Mouse",
      [
        h("div", { key: "coords", className: "flex flex-wrap gap-2" },
          h("input", { value: mouseX, onChange: function (ev) { setMouseX(ev.target.value); }, placeholder: "X", style: { width: "84px" }, className: "bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[12px] outline-none focus:border-[#ff2d55]/50" }),
          h("input", { value: mouseY, onChange: function (ev) { setMouseY(ev.target.value); }, placeholder: "Y", style: { width: "84px" }, className: "bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[12px] outline-none focus:border-[#ff2d55]/50" }),
          h("button", { type: "button", onClick: function () { clickWithInputs("click"); }, disabled: busy, className: BTN_PRIMARY }, "Click"),
          h("button", { type: "button", onClick: function () { clickWithInputs("double_click"); }, disabled: busy, className: BTN_GHOST }, "Double click"),
          h("button", { type: "button", onClick: function () { clickWithInputs("right_click"); }, disabled: busy, className: BTN_GHOST }, "Right click"),
          h("button", { type: "button", onClick: function () { clickWithInputs("move"); }, disabled: busy, className: BTN_GHOST }, "Move")
        ),
        h("div", { key: "scroll", className: "flex flex-wrap gap-2" },
          h("input", { value: scrollAmount, onChange: function (ev) { setScrollAmount(ev.target.value); }, placeholder: "Steps", style: { width: "84px" }, className: "bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[12px] outline-none focus:border-[#ff2d55]/50" }),
          h("button", { type: "button", onClick: function () { scrollBy("up"); }, disabled: busy, className: BTN_GHOST }, "Scroll up"),
          h("button", { type: "button", onClick: function () { scrollBy("down"); }, disabled: busy, className: BTN_GHOST }, "Scroll down")
        ),
        h("p", { key: "note", className: NOTE },
          target
            ? ("X and Y are pixels from the top-left corner of \"" + target.title + "\" (the title bar counts). Leave X and Y empty to use the centre of that window.")
            : "X and Y are screen pixels. Pick a target window above, or enter X and Y, so a click cannot land on this panel. You can also take a screenshot and click the picture."
        ),
      ]
    ),
    section("Screen",
      [
        shot
          ? h("img", {
              key: "shot",
              src: shot.dataUrl,
              alt: "PC screenshot",
              onClick: function (ev) { void clickShot(ev); },
              draggable: false,
              className: "w-full rounded-md border border-[#1b2531]",
              style: { maxHeight: "320px", objectFit: "contain", cursor: "crosshair" },
            })
          : h("p", { key: "shot-note", className: NOTE }, "Take a screenshot to see this PC's screen. Click the picture to click at that spot on the PC."),
        shot ? h("p", { key: "shot-meta", className: NOTE }, shot.width + " × " + shot.height + " · Click the picture to left-click there on the PC. Use X and Y above for other clicks.") : null,
      ],
      h("button", { type: "button", onClick: function () { void takeShot(); }, disabled: busy, className: LINK_BTN }, busy ? "Working…" : (shot ? "Refresh screenshot" : "Take screenshot"))
    )
  ) : null;

  var appsTab = tab === "apps" ? h("div", { className: "space-y-4" },
    section("Open an app",
      [
        h("div", { key: "quick", className: "flex flex-wrap gap-2" },
          QUICK_APPS.map(function (name) {
            return h("button", {
              key: name,
              type: "button",
              onClick: function () { void openApp(name); },
              disabled: busy,
              className: "px-2.5 py-1.5 text-[11px] rounded-md border border-[#1b2531] text-[#a9b4c2] hover:border-[#ff2d55]/50 capitalize",
            }, name);
          })
        ),
        h("div", { key: "input", className: "flex gap-2" },
          h("input", {
            value: appName,
            onChange: function (ev) { setAppName(ev.target.value); },
            placeholder: "Any installed app, e.g. vscode, steam, paint",
            className: FIELD,
            onKeyDown: function (ev) { if (ev.key === "Enter") void openApp(""); },
          }),
          h("button", { type: "button", onClick: function () { void openApp(""); }, disabled: busy || !appName.trim(), className: BTN_PRIMARY }, "Open"),
          h("button", { type: "button", onClick: function () { void closeApp(); }, disabled: busy || !appName.trim(), className: BTN_DANGER }, "Close")
        ),
      ]
    ),
    section("Installed apps",
      [
        h("input", {
          key: "filter",
          value: appFilter,
          onChange: function (ev) { setAppFilter(ev.target.value); },
          placeholder: "Filter installed apps…",
          className: FIELD_SM,
        }),
        h("div", { key: "list", className: LIST },
          filteredApps.length === 0
            ? h("div", { className: "px-3 py-4 text-center text-[11px] text-[#5d6a79]" }, busy ? "Reading the Start menu…" : "No apps loaded yet.")
            : filteredApps.map(function (app) {
                return h("div", { key: app.appId || app.name, className: ROW },
                  h("span", { className: "min-w-0 flex-1 truncate text-[12px] text-[#c9d4e0]" }, app.name),
                  h("button", { type: "button", onClick: function () { void openApp(app.name); }, disabled: busy, className: BTN_TINY }, "Open")
                );
              })
        ),
      ],
      h("button", { type: "button", onClick: function () { void loadApps(false); }, disabled: busy, className: LINK_BTN }, "Refresh")
    )
  ) : null;

  var windowsTab = tab === "windows" ? h("div", { className: "space-y-2" },
    section("Open windows",
      [
        h("div", { key: "list", className: "max-h-64 overflow-auto rounded-md border border-[#16202b]" },
          windows.length === 0
            ? h("div", { className: "px-3 py-4 text-center text-[11px] text-[#5d6a79]" }, busy ? "Listing windows…" : "No windows listed yet.")
            : windows.map(function (win) {
                return h("div", { key: win.hwnd || (win.process + "-" + win.title), className: ROW },
                  h("div", { className: "min-w-0 flex-1" },
                    h("div", { className: "truncate text-[12px] text-[#c9d4e0]" }, win.title),
                    h("div", { className: "text-[10px] uppercase tracking-[1.5px] text-[#5d6a79]" }, (win.process || "") + (win.minimized ? " · minimized" : "") + (win.maximized ? " · maximized" : ""))
                  ),
                  h("button", { type: "button", onClick: function () { void windowRun("focus", win); }, disabled: busy, className: BTN_TINY }, "Focus"),
                  h("button", { type: "button", onClick: function () { void windowRun("maximize", win); }, disabled: busy, className: BTN_TINY }, "Max"),
                  h("button", { type: "button", onClick: function () { void windowRun("restore", win); }, disabled: busy, className: BTN_TINY }, "Restore"),
                  h("button", { type: "button", onClick: function () { void windowRun("minimize", win); }, disabled: busy, className: BTN_TINY }, "Min"),
                  h("button", { type: "button", onClick: function () { void windowRun("close", win); }, disabled: busy, className: BTN_TINY_DANGER }, "Close")
                );
              })
        ),
        h("p", { key: "note", className: NOTE }, "Focus a window, or pick it in Type or Mouse, before sending text or clicks. Closing a window sends the normal close message, so apps can still ask to save."),
      ],
      h("button", { type: "button", onClick: function () { void loadWindows(false); }, disabled: busy, className: LINK_BTN }, "Refresh")
    )
  ) : null;

  var browserTab = tab === "browser" ? h("div", { className: "space-y-4" },
    section("Research reader",
      [
        h("p", { key: "note", className: NOTE_LONG }, "Read page text and search results inside JARVIS. It does not open a window on the PC."),
        h("div", { key: "row", className: "flex flex-wrap gap-2" },
          h("input", {
            value: address,
            onChange: function (ev) { setAddress(ev.target.value); },
            placeholder: "Address or search terms",
            className: "min-w-[220px] flex-1 bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[12px] outline-none focus:border-[#ff2d55]/50",
            onKeyDown: function (ev) {
              if (ev.key !== "Enter") return;
              var raw = address.trim();
              if (!raw) return;
              var isUrl = /^https?:\/\//i.test(raw) || /\.[a-z]{2,}(\/|$)/i.test(raw);
              void researchRun(isUrl ? "open" : "search", isUrl ? { url: raw } : { query: raw });
            },
          }),
          h("button", { type: "button", onClick: function () { void researchRun("open", { url: address }); }, disabled: busy || !address.trim(), className: BTN_PRIMARY }, "Open"),
          h("button", { type: "button", onClick: function () { void researchRun("search", { query: address }); }, disabled: busy || !address.trim(), className: BTN_ACCENT }, "Search"),
          h("button", { type: "button", onClick: function () { void researchRun("read"); }, disabled: busy, className: BTN_GHOST }, "Read page"),
          h("button", { type: "button", onClick: function () { void researchRun("close"); }, disabled: busy, className: BTN_DANGER }, "Close")
        ),
        researchText ? h("pre", { key: "out", className: "max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-[#1b2531] bg-black/60 p-2 text-[11px] leading-relaxed text-[#9fb0c0]" }, researchText) : null,
      ]
    ),
    section("Website",
      [
        h("div", { key: "row", className: "flex flex-wrap gap-2" },
          h("input", {
            value: address,
            onChange: function (ev) { setAddress(ev.target.value); },
            placeholder: "https://example.com",
            className: "min-w-[220px] flex-1 bg-[#0a1018] border border-[#1b2531] rounded-md px-3 py-2 text-[12px] outline-none focus:border-[#ff2d55]/50",
            onKeyDown: function (ev) { if (ev.key === "Enter") void openWebsite(); },
          }),
          h("button", { type: "button", onClick: function () { void openWebsite(); }, disabled: busy || !address.trim(), className: BTN_PRIMARY }, "Open in browser"),
          h("button", { type: "button", onClick: function () { void navigateBrowser(); }, disabled: busy || !address.trim(), className: BTN_ACCENT }, "Go in active browser")
        ),
        h("p", { key: "note", className: NOTE }, "\"Open in browser\" launches your default browser. \"Go in active browser\" types the address into the browser window that has focus."),
      ]
    ),
    section("Tabs & navigation",
      h("div", { className: "flex flex-wrap gap-2" },
        BROWSER_NAV.map(function (item) {
          return h("button", { key: item[1], type: "button", onClick: function () { void browserActionRun(item[1]); }, disabled: busy, className: "px-2.5 py-1.5 text-[11px] rounded-md border border-[#1b2531] text-[#a9b4c2] hover:border-[#ff2d55]/50" }, item[0]);
        })
      )
    ),
    section("View & window",
      h("div", { className: "flex flex-wrap gap-2" },
        BROWSER_VIEW.map(function (item) {
          return h("button", { key: item[1], type: "button", onClick: function () { void browserActionRun(item[1]); }, disabled: busy, className: "px-2.5 py-1.5 text-[11px] rounded-md border border-[#1b2531] text-[#a9b4c2] hover:border-[#ff2d55]/50" }, item[0]);
        })
      )
    )
  ) : null;

  var terminalTab = tab === "terminal" ? h("div", { className: "space-y-4" },
    section("Run a command",
      [
        h("div", { key: "row", className: "flex gap-2" },
          h("input", {
            value: command,
            onChange: function (ev) { setCommand(ev.target.value); },
            placeholder: "Command to run on this PC…",
            className: FIELD_MONO,
            onKeyDown: function (ev) { if (ev.key === "Enter") void runCommand(); },
          }),
          h("button", { type: "button", onClick: function () { void runCommand(); }, disabled: busy || !command.trim(), className: BTN_PRIMARY }, "Run")
        ),
        commandOutput ? h("pre", { key: "out", className: "max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-[#1b2531] bg-black/60 p-2 text-[11px] font-mono text-[#9fb0c0]" }, commandOutput) : null,
      ]
    ),
    section("Open a terminal",
      [
        h("input", {
          key: "cwd",
          value: cwd,
          onChange: function (ev) { setCwd(ev.target.value); },
          placeholder: "Working folder (optional), e.g. C:\\Users\\you",
          className: FIELD + " font-mono",
        }),
        h("div", { key: "buttons", className: "flex flex-wrap gap-2" },
          h("button", { type: "button", onClick: function () { void openTerminal(); }, disabled: busy, className: BTN_PRIMARY }, command.trim() ? "Open terminal and run" : "Open terminal"),
          h("button", { type: "button", onClick: function () { setCommand(""); setCwd(""); setCommandOutput(""); }, className: BTN_GHOST }, "Clear")
        ),
        h("p", { key: "note", className: NOTE }, "Opens Windows Terminal (or PowerShell) visibly, so you can keep working in it."),
      ]
    )
  ) : null;

  return h(Modal, { title: "PC Control", onClose: onClose, maxW: "max-w-[820px]" },
    h("div", { className: "p-4 space-y-4 max-h-[72vh] overflow-auto text-[#e8eef5]" },
      header,
      errorBox,
      pairingPanel,
      tabBar,
      typeTab,
      mouseTab,
      appsTab,
      windowsTab,
      browserTab,
      terminalTab
    )
  );
}

export default PcControlModal;
