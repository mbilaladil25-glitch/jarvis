/* JARVIS hands-free voice + reminder alerts.
 * Plain script shared by index.html and helix.html. It adds a small toggle
 * button. When on, the browser speech recognizer listens continuously, waits
 * for the wake word ("Jarvis"), and types the command into the chat box.
 * It also polls the server every 20 seconds and announces due reminders.
 */
(function () {
  'use strict';
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var WAKE = /^(?:hey|ok|okay|hi|hello)?[\s,.-]*(?:jarvis|jervis|jarvus|travis)\b[\s,.:;!-]*(.*)$/i;
  var POLL_MS = 20000;
  var enabled = false;
  var rec = null;
  var recRunning = false;
  var awaiting = false;
  var restartTimer = null;
  var btn = null;
  var toastEl = null;
  var toastTimer = null;
  var polling = false;
  var notified = {};
  var replyWatch = null;

  function honorific() {
    try {
      var s = JSON.parse(localStorage.getItem('helix_settings_v1') || '{}');
      return s && s.honorific === "ma'am" ? "ma'am" : 'sir';
    } catch (e) {
      return 'sir';
    }
  }

  function toast(text, ms) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'hf-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (toastEl) toastEl.style.display = 'none';
    }, ms || 6000);
  }

  function speaking() {
    try {
      return Boolean(window.speechSynthesis && (speechSynthesis.speaking || speechSynthesis.pending));
    } catch (e) {
      return false;
    }
  }

  function setButton() {
    if (!btn) return;
    btn.classList.toggle('hf-on', enabled);
    btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    btn.textContent = enabled ? 'Voice on' : 'Voice off';
    btn.title = enabled
      ? 'Hands-free voice is on. Say "Jarvis" and your command.'
      : 'Turn on hands-free voice (say "Jarvis" then your command)';
  }

  function delayRestart(ms) {
    clearTimeout(restartTimer);
    if (!enabled || !SR) return;
    restartTimer = setTimeout(startRecognition, ms);
  }

  function startRecognition() {
    if (!enabled || !SR || recRunning) return;
    if (speaking()) {
      delayRestart(900);
      return;
    }
    try {
      if (!rec) {
        rec = new SR();
        rec.lang = 'en-US';
        rec.continuous = true;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
      }
      rec.onstart = function () { recRunning = true; };
      rec.onend = function () {
        recRunning = false;
        if (enabled) delayRestart(700);
      };
      rec.onerror = function (ev) {
        recRunning = false;
        var err = ev && ev.error;
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          enabled = false;
          awaiting = false;
          setButton();
          toast('Microphone access was blocked. Allow the microphone in your browser and try again.', 8000);
          return;
        }
        if (err === 'audio-capture') {
          enabled = false;
          awaiting = false;
          setButton();
          toast('No microphone was found.', 7000);
        }
        // 'no-speech', 'aborted' and 'network' restart again from onend.
      };
      rec.onresult = function (ev) {
        if (!enabled || speaking()) return;
        var results = ev && ev.results ? ev.results : [];
        for (var i = ev.resultIndex || 0; i < results.length; i += 1) {
          var result = results[i];
          if (result && result.isFinal) {
            var alt = result[0];
            handlePhrase(String((alt && alt.transcript) || '').trim());
          }
        }
      };
      rec.start();
    } catch (e) {
      recRunning = false;
      delayRestart(1200);
    }
  }

  function handlePhrase(text) {
    if (!text) return;
    if (awaiting) {
      awaiting = false;
      sendCommand(text);
      return;
    }
    var match = WAKE.exec(text);
    if (!match) return;
    var rest = String(match[1] || '').trim();
    if (!rest) {
      awaiting = true;
      toast('Listening, ' + honorific() + '.', 4000);
      return;
    }
    sendCommand(rest);
  }

  function sendCommand(text) {
    var cmd = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    if (!cmd) return;
    var input = document.querySelector('.hc-cmd');
    var form = document.querySelector('.hc-chat-form') || (input && input.form);
    if (!input || !form) {
      toast('Open the chat box first, then speak again.', 5000);
      return;
    }
    try {
      var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, cmd);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      toast('Sent: ' + (cmd.length > 70 ? cmd.slice(0, 70) + '...' : cmd), 5000);
      // Give React one tick to store the new value before the form submits.
      setTimeout(function () {
        try {
          if (typeof form.requestSubmit === 'function') form.requestSubmit();
          else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        } catch (e) { /* ignore */ }
        watchReply();
      }, 80);
    } catch (e) {
      toast('Could not send the spoken command.', 5000);
    }
  }

  function cleanForSpeech(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_#>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 900);
  }

  function speakReply(text) {
    try {
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined' || speaking()) return false;
      var utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = 1;
      speechSynthesis.speak(utterance);
      return true;
    } catch (e) {
      return false;
    }
  }

  // Reads only the reply text, without the copy / say again / ask again buttons.
  function replyText(node) {
    var copy = node.cloneNode(true);
    var extra = copy.querySelectorAll('.hc-actions, button');
    for (var i = 0; i < extra.length; i += 1) extra[i].remove();
    return (copy.textContent || '').trim();
  }

  // If the app's own Spoken replies voice does not start, hands-free speaks the new reply.
  function watchReply() {
    if (replyWatch) clearInterval(replyWatch.timer);
    var selector = '.hc-log .hc-line:not(.hc-user-line)';
    var startCount = document.querySelectorAll(selector).length;
    var lastText = '';
    var lastChange = 0;
    var started = Date.now();
    var timer = setInterval(function () {
      if (!enabled) { clearInterval(timer); replyWatch = null; return; }
      if (speaking()) { clearInterval(timer); replyWatch = null; return; }
      if (Date.now() - started > 90000) { clearInterval(timer); replyWatch = null; return; }
      var lines = document.querySelectorAll(selector);
      if (lines.length <= startCount) return;
      var text = '';
      for (var i = startCount; i < lines.length; i += 1) text += ' ' + replyText(lines[i]);
      text = cleanForSpeech(text);
      if (!text) return;
      if (text !== lastText) { lastText = text; lastChange = Date.now(); return; }
      if (Date.now() - lastChange < 1400 || Date.now() - started < 1200) return;
      clearInterval(timer);
      replyWatch = null;
      speakReply(text);
    }, 350);
    replyWatch = { timer: timer };
  }

  function askNotifyPermission() {
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        var p = Notification.requestPermission();
        if (p && typeof p.catch === 'function') p.catch(function () {});
      }
    } catch (e) { /* ignore */ }
  }

  function toggle() {
    if (!SR) return;
    enabled = !enabled;
    awaiting = false;
    setButton();
    if (enabled) {
      askNotifyPermission();
      toast('Hands-free on. Say "Jarvis" then your command.', 5000);
      startRecognition();
    } else {
      clearTimeout(restartTimer);
      if (replyWatch) { clearInterval(replyWatch.timer); replyWatch = null; }
      recRunning = false;
      try { if (rec) rec.stop(); } catch (e) { /* ignore */ }
      toast('Hands-free off.', 3000);
    }
  }

  function notifyReminder(item) {
    var text = String((item && item.text) || '').trim();
    if (!text) return;
    var id = String((item && item.id) || '');
    if (id && notified[id] && Date.now() - notified[id] < 120000) return;
    if (id) notified[id] = Date.now();
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        var note = new Notification('JARVIS reminder', { body: text, icon: './icon.svg', tag: 'jarvis-reminder-' + id });
        note.onclick = function () {
          try { window.focus(); note.close(); } catch (e) { /* ignore */ }
        };
      }
    } catch (e) { /* ignore */ }
    toast('Reminder: ' + text, 12000);
    if (enabled && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined' && !speaking()) {
      try {
        var utterance = new SpeechSynthesisUtterance('Reminder, ' + honorific() + ': ' + text);
        utterance.lang = 'en-US';
        utterance.rate = 1;
        speechSynthesis.speak(utterance);
      } catch (e) { /* ignore */ }
    }
    if (id) {
      fetch('./api/reminders/done', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id }),
      }).catch(function () {});
    }
  }

  function pollReminders() {
    if (polling) return;
    polling = true;
    fetch('./api/reminders/due', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !data.ok || !Array.isArray(data.items)) return;
        data.items.forEach(notifyReminder);
      })
      .catch(function () { /* offline or hosted */ })
      .then(function () { polling = false; }, function () { polling = false; });
  }

  function init() {
    if (document.getElementById('hf-toggle')) return;
    btn = document.createElement('button');
    btn.id = 'hf-toggle';
    btn.type = 'button';
    btn.className = 'hf-btn';
    if (SR) {
      btn.addEventListener('click', toggle);
    } else {
      btn.disabled = true;
      btn.textContent = 'Voice off';
      btn.title = 'Speech recognition is not available in this browser.';
    }
    document.body.appendChild(btn);
    setButton();
    setTimeout(pollReminders, 3000);
    setInterval(pollReminders, POLL_MS);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
