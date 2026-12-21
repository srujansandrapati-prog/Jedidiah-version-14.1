class PersistentAudioDock {
  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'metadata';
    this.queue = [];
    this.index = -1;
    this.currentObjectUrl = null;
    this.listeners = new Set();
    this.els = null;
    this._bound = false;
  }

  _ensureDom() {
    if (this._bound) return true;
    const dock = document.getElementById('audio-dock');
    if (!dock) return false;

    this.els = {
      dock,
      title: document.getElementById('dock-title'),
      sub: document.getElementById('dock-sub'),
      disc: document.getElementById('dock-disc'),
      seekBar: document.getElementById('dock-seek-bar'),
      fill: document.getElementById('dock-progress-fill'),
      playBtn: document.getElementById('dock-play'),
      playIcon: document.getElementById('dock-play-icon'),
      prevBtn: document.getElementById('dock-prev'),
      nextBtn: document.getElementById('dock-next'),
      closeBtn: document.getElementById('dock-close')
    };

    this.els.playBtn.addEventListener('click', () => this.toggle());
    this.els.prevBtn.addEventListener('click', () => this.prev());
    this.els.nextBtn.addEventListener('click', () => this.next());
    this.els.closeBtn.addEventListener('click', () => this.stopAndHide());

    this.els.seekBar.addEventListener('click', (e) => {
      if (!this.audio.duration) return;
      const rect = this.els.seekBar.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      this.audio.currentTime = ratio * this.audio.duration;
    });

    this.audio.addEventListener('timeupdate', () => this._syncProgress());
    this.audio.addEventListener('loadedmetadata', () => this._syncProgress());
    this.audio.addEventListener('play', () => this._syncPlayState());
    this.audio.addEventListener('pause', () => this._syncPlayState());
    this.audio.addEventListener('ended', () => {
      if (this.queue.length > 1) this.next();
      else this._syncPlayState();
    });

    this._bound = true;
    return true;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    const state = this.getState();
    this.listeners.forEach((fn) => fn(state));
  }

  getState() {
    return {
      track: this.queue[this.index] || null,
      playing: !this.audio.paused && Boolean(this.audio.src),
      currentTime: this.audio.currentTime || 0,
      duration: this.audio.duration || 0,
      queueLength: this.queue.length
    };
  }

  async loadQueue(tracks, startIndex = 0, autoplay = true) {
    if (!this._ensureDom() || !Array.isArray(tracks) || tracks.length === 0) return;
    this.queue = tracks;
    this.index = Math.max(0, Math.min(startIndex, tracks.length - 1));
    await this._loadCurrent(autoplay);
  }

  async _loadCurrent(autoplay = true) {
    const track = this.queue[this.index];
    if (!track || !this._ensureDom()) return;

    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }

    let src = track.url || '';
    if (track.blob instanceof Blob) {
      this.currentObjectUrl = URL.createObjectURL(track.blob);
      src = this.currentObjectUrl;
    }

    this.audio.src = src;
    this.els.title.textContent = track.title || 'Untitled Audio';
    this.els.dock.classList.remove('hidden');
    document.body.classList.add('dock-visible');

    this._updateMediaSession(track);

    if (autoplay) {
      try { await this.audio.play(); } catch (_) { this._syncPlayState(); }
    } else {
      this._syncPlayState();
    }
    this._emit();
  }

  _updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'Jedidiah Audio',
      artist: track.artist || 'Jedidiah Offline Library'
    });
    navigator.mediaSession.setActionHandler('play', () => this.play());
    navigator.mediaSession.setActionHandler('pause', () => this.pause());
    navigator.mediaSession.setActionHandler('previoustrack', () => this.prev());
    navigator.mediaSession.setActionHandler('nexttrack', () => this.next());
  }

  async play() {
    if (!this.audio.src) return;
    await this.audio.play().catch(() => {});
  }

  pause() {
    this.audio.pause();
  }

  toggle() {
    if (this.audio.paused) this.play();
    else this.pause();
  }

  next() {
    if (!this.queue.length) return;
    this.index = (this.index + 1) % this.queue.length;
    this._loadCurrent(true);
  }

  prev() {
    if (!this.queue.length) return;
    if (this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      return;
    }
    this.index = (this.index - 1 + this.queue.length) % this.queue.length;
    this._loadCurrent(true);
  }

  removeTrackById(trackId) {
    if (!this.queue.length) return;
    const current = this.queue[this.index];
    if (current && current.id === trackId) {
      this.stopAndHide();
    } else {
      this.queue = this.queue.filter((t) => t.id !== trackId);
      if (this.index >= this.queue.length) this.index = Math.max(0, this.queue.length - 1);
      this._emit();
    }
  }

  stopAndHide() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this.currentObjectUrl) {
      URL.revokeObjectURL(this.currentObjectUrl);
      this.currentObjectUrl = null;
    }
    this.queue = [];
    this.index = -1;
    if (this.els) this.els.dock.classList.add('hidden');
    document.body.classList.remove('dock-visible');
    this._emit();
  }

  _syncPlayState() {
    if (!this.els) return;
    const isPlaying = !this.audio.paused && Boolean(this.audio.src);
    this.els.disc.classList.toggle('spinning', isPlaying);
    this.els.playIcon.innerHTML = isPlaying
      ? '<path d="M6 5h4v14H6zm8 0h4v14h-4z"/>'
      : '<path d="M8 5v14l11-7z"/>';
    this._emit();
  }

  _syncProgress() {
    if (!this.els) return;
    const cur = this.audio.currentTime || 0;
    const dur = this.audio.duration || 0;
    const pct = dur > 0 ? (cur / dur) * 100 : 0;
    this.els.fill.style.width = `${pct}%`;
    this.els.sub.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
  }
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

export const audioDock = new PersistentAudioDock();
