import { toast } from './ui.js';

const getCap = () => window.Capacitor || null;
const getPlugin = (name) => getCap()?.Plugins?.[name] || null;

const backHandlers = [];
let backListenerWired = false;
let lastTriggerDedupKey = '';
let lastTriggerTs = 0;
let initializedGoogleClientId = '';

function getWebVoicesAsync() {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!synth) return resolve([]);
    const existing = synth.getVoices();
    if (existing.length > 0) return resolve(existing);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(synth.getVoices());
    };
    synth.onvoiceschanged = finish;
    setTimeout(finish, 450);
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

export const nativeBridge = {
  isNative() {
    return Boolean(getCap()?.isNativePlatform?.());
  },

  platform() {
    return getCap()?.getPlatform?.() || 'web';
  },

  async haptic(style = 'LIGHT') {
    const Haptics = getPlugin('Haptics');
    if (Haptics?.impact) {
      try { await Haptics.impact({ style }); return; } catch (_) {}
    }
    if (navigator.vibrate) navigator.vibrate(15);
  },

  async speak(text, lang = 'en-IN', rate = 1.0) {
    if (!text) return;
    const TTS = getPlugin('TextToSpeech');
    if (TTS?.speak) {
      await TTS.stop().catch(() => {});
      return TTS.speak({ text, lang, rate, pitch: 1.0, volume: 1.0, category: 'ambient' });
    }
    if ('speechSynthesis' in window) {
      const synth = window.speechSynthesis;
      synth.cancel();
      const voices = await getWebVoicesAsync();
      const shortLang = lang.split('-')[0].toLowerCase();
      const matchedVoice =
        voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(`${shortLang}-`)) ||
        voices.find((v) => v.lang.toLowerCase() === shortLang);

      if (shortLang === 'te' && !matchedVoice) {
        toast('Telugu TTS voice not installed on this device.', 'warn', 3200);
      }
      return new Promise((resolve) => {
        setTimeout(() => {
          const utter = new SpeechSynthesisUtterance(text);
          utter.lang = matchedVoice ? matchedVoice.lang : lang;
          if (matchedVoice) utter.voice = matchedVoice;
          utter.rate = rate;
          utter.onend = resolve;
          utter.onerror = resolve;
          synth.speak(utter);
        }, 60);
      });
    }
  },

  async stopSpeaking() {
    const TTS = getPlugin('TextToSpeech');
    if (TTS?.stop) await TTS.stop().catch(() => {});
    else if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  },

  async listen(lang = 'en-IN') {
    const SR = getPlugin('SpeechRecognition');
    if (SR?.start) {
      if (SR.requestPermissions) {
        const perm = await SR.requestPermissions();
        if (perm?.speechRecognition && perm.speechRecognition !== 'granted') {
          throw new Error('Microphone permission denied');
        }
      }
      const result = await SR.start({
        language: lang,
        maxResults: 1,
        prompt: lang.startsWith('te') ? 'మాట్లాడండి...' : 'Listening...',
        partialResults: false,
        popup: false
      });
      return result?.matches?.[0] || '';
    }
    const WebSR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!WebSR) throw new Error('Speech recognition is unavailable in this browser.');
    return new Promise((resolve, reject) => {
      const rec = new WebSR();
      rec.lang = lang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => resolve(e.results?.[0]?.[0]?.transcript || '');
      rec.onerror = (e) => reject(new Error(e.error || 'Voice recognition failed'));
      rec.start();
    });
  },

  /* ---------- NATIVE ALARM PLUGIN BRIDGE ---------- */
  async scheduleNativeAlarm(alarmPayload) {
    const P = getPlugin('JonathanAlarm');
    if (P?.schedule) return P.schedule(alarmPayload);
    return { simulated: true, id: alarmPayload.id };
  },

  async cancelNativeAlarm(id) {
    const P = getPlugin('JonathanAlarm');
    if (P?.cancel) return P.cancel({ id });
    return { simulated: true, id };
  },

  async syncAllNativeAlarms(alarmsArray = []) {
    const P = getPlugin('JonathanAlarm');
    if (P?.syncAllAlarms) return P.syncAllAlarms({ alarms: alarmsArray });
    return { simulated: true, synced: alarmsArray.length };
  },

  async clearAllNativeAlarms() {
    const P = getPlugin('JonathanAlarm');
    if (P?.clearAllAlarms) return P.clearAllAlarms();
    return { simulated: true, cleared: 0 };
  },

  async startNativeAlarm(payload) {
    const P = getPlugin('JonathanAlarm');
    if (P?.startRinging) return P.startRinging(payload);
    return { simulated: true };
  },

  async stopNativeAlarm() {
    const P = getPlugin('JonathanAlarm');
    if (P?.stopRinging) return P.stopRinging();
    return { simulated: true };
  },

  async isNativeRinging() {
    const P = getPlugin('JonathanAlarm');
    if (P?.isRinging) {
      const r = await P.isRinging().catch(() => ({ ringing: false }));
      return Boolean(r?.ringing);
    }
    return false;
  },

  async setKeepScreenOn(enabled) {
    const P = getPlugin('JonathanAlarm');
    if (P?.setKeepScreenOn) return P.setKeepScreenOn({ enabled: Boolean(enabled) }).catch(() => {});
  },

  async getAlarmPermissionStatus() {
    const P = getPlugin('JonathanAlarm');
    if (P?.getPermissionStatus) {
      return P.getPermissionStatus().catch(() => null);
    }
    return { simulated: true, notifications: true, exactAlarm: true, fullScreenIntent: true, sdkInt: 0 };
  },

  async openAlarmSettings(target = 'exact') {
    const P = getPlugin('JonathanAlarm');
    if (P?.openAlarmSettings) return P.openAlarmSettings({ target });
    toast('Native alarm settings are only available in the Android APK.');
  },

  onNativeAlarmTrigger(callback) {
    const safeDispatch = (payload) => {
      if (!payload || (!payload.alarmId && !payload.slotId && !payload.id)) return;
      const key = `${payload.mode || 'alarm'}:${payload.id || payload.alarmId || payload.slotId}`;
      const now = Date.now();
      if (key === lastTriggerDedupKey && now - lastTriggerTs < 3500) return;
      lastTriggerDedupKey = key;
      lastTriggerTs = now;
      callback(payload);
    };

    try {
      const P = getPlugin('JonathanAlarm');
      if (P?.addListener) {
        P.addListener('alarmTriggered', safeDispatch);
      }
      if (P?.checkPendingTrigger) {
        P.checkPendingTrigger().then(safeDispatch).catch(() => {});
      }
    } catch (_) {}

    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('alarmId') || params.get('slotId')) {
        safeDispatch({
          id: params.get('alarmId') || params.get('slotId'),
          alarmId: params.get('alarmId'),
          slotId: params.get('slotId'),
          mode: params.get('mode') || 'alarm',
          fromNative: false
        });
      }
    } catch (_) {}
  },

  /* ---------- HARDWARE BACK BUTTON GUARD (ANDROID) ---------- */
  registerBackHandler(handler) {
    backHandlers.push(handler);
    if (!backListenerWired) {
      backListenerWired = true;
      const AppPlugin = getPlugin('App');
      if (AppPlugin?.addListener) {
        AppPlugin.addListener('backButton', ({ canGoBack }) => {
          for (let i = backHandlers.length - 1; i >= 0; i--) {
            if (backHandlers[i]() === true) return;
          }
          if (!canGoBack) AppPlugin.minimizeApp?.();
        });
      }
    }
    return () => {
      const idx = backHandlers.indexOf(handler);
      if (idx >= 0) backHandlers.splice(idx, 1);
    };
  },


  /* ---------- NATIVE GOOGLE SIGN-IN (PRODUCTION-SAFE NON-SENSITIVE SCOPES) ---------- */
  hasNativeGoogleSignIn() {
    const SL = getPlugin('SocialLogin');
    return Boolean(this.isNative() && SL?.initialize && SL?.login);
  },

  async ensureSocialLoginInitialized(webClientId) {
    const SL = getPlugin('SocialLogin');
    if (!SL?.initialize || !SL?.login) {
      throw new Error('Native Google Sign-In plugin is not bundled in this APK. Rebuild with the latest workflow.');
    }
    const cleanId = String(webClientId || '').trim();
    if (!cleanId || !cleanId.includes('.apps.googleusercontent.com')) {
      throw new Error('Paste your Google Web Client ID (...apps.googleusercontent.com) in Hub → Cloud Sync first.');
    }
    if (initializedGoogleClientId !== cleanId) {
      await SL.initialize({
        google: {
          webClientId: cleanId,
          mode: 'online'
        }
      });
      initializedGoogleClientId = cleanId;
    }
    return SL;
  },

  async nativeGoogleSignIn(webClientId, { includeDrive = true } = {}) {
    const SL = await this.ensureSocialLoginInitialized(webClientId);
    // Uses ONLY non-sensitive drive.file scope so Google Auth Platform runs in Production mode (no CASA audit, no 7-day token expiry)
    const scopes = includeDrive
      ? ['email', 'profile', 'https://www.googleapis.com/auth/drive.file']
      : ['email', 'profile'];

    const res = await SL.login({
      provider: 'google',
      options: {
        scopes,
        filterByAuthorizedAccounts: false
      }
    });

    const payload = res?.result || res || {};
    const idToken = payload.idToken || null;
    const rawAccess = payload.accessToken;
    const accessToken = typeof rawAccess === 'string'
      ? rawAccess
      : (rawAccess?.token || null);

    if (!idToken && !accessToken) {
      throw new Error('Google did not return a sign-in token. Check your Web Client ID and SHA-1 fingerprint in Firebase.');
    }
    return { idToken, accessToken, profile: payload.profile || null };
  },

  async nativeGoogleRefresh(webClientId) {
    const SL = getPlugin('SocialLogin');
    if (!this.isNative() || !SL?.refresh) return null;
    try {
      await this.ensureSocialLoginInitialized(webClientId);
      const res = await SL.refresh({ provider: 'google', options: {} });
      const payload = res?.result || res || {};
      const rawAccess = payload.accessToken;
      const accessToken = typeof rawAccess === 'string'
        ? rawAccess
        : (rawAccess?.token || null);
      return accessToken ? { accessToken, idToken: payload.idToken || null } : null;
    } catch (_) {
      return null;
    }
  },

  async nativeGoogleSignOut() {
    const SL = getPlugin('SocialLogin');
    if (SL?.logout) {
      await SL.logout({ provider: 'google' }).catch(() => {});
    }
  },

  /* ---------- CROSS-PLATFORM FILE EXPORT (ANDROID FILESYSTEM + WEB BLOB) ---------- */
  async exportFile(filename, contentOrBlob, mimeType = 'application/octet-stream') {
    const Filesystem = getPlugin('Filesystem');
    const blob = contentOrBlob instanceof Blob
      ? contentOrBlob
      : new Blob([typeof contentOrBlob === 'string' ? contentOrBlob : JSON.stringify(contentOrBlob, null, 2)], { type: mimeType });

    if (this.isNative() && Filesystem?.writeFile) {
      try {
        const base64Data = await blobToBase64(blob);
        const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = `Jedidiah/${safeName}`;
        await Filesystem.writeFile({
          path,
          data: base64Data,
          directory: 'DOCUMENTS',
          recursive: true
        });
        toast(`Saved to Documents/${path}`, 'success', 3600);
        return { native: true, path };
      } catch (err) {
        // Fallback to cache directory if scoped Documents is restricted
        try {
          const base64Data = await blobToBase64(blob);
          const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
          await Filesystem.writeFile({
            path: safeName,
            data: base64Data,
            directory: 'DATA',
            recursive: true
          });
          toast(`Saved inside app storage: ${safeName}`, 'success', 3400);
          return { native: true, path: safeName };
        } catch (err2) {
          toast(`File save failed: ${err2?.message || err?.message}`, 'error');
          throw err2;
        }
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return { native: false, filename };
  }
};
