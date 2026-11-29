(() => {
  'use strict';

  const cachedPS = {
    rememberVolume: true,
    rememberPlaybackSpeed: true,
    playPauseHotkeysEnabled: true,
    reduceRefreshRate: false,
    seekHotkeysEnabled: true,
    volumeHotkeysEnabled: true,
    forwardSeekTime: 5,
    backwardSeekTime: 5,
    playbackMode: 'pause',
    boostEnabled: false,
  };

  async function initCachedPS() {
    return new Promise((resolve) => {
      chrome.storage.local.get(null, (items) => {
        if (items) {
          if ('rememberVolume' in items) cachedPS.rememberVolume = items.rememberVolume;
          if ('rememberPlaybackSpeed' in items) cachedPS.rememberPlaybackSpeed = items.rememberPlaybackSpeed;
          if ('playPauseHotkeysEnabled' in items) cachedPS.playPauseHotkeysEnabled = items.playPauseHotkeysEnabled;
          if ('reduceRefreshRate' in items) cachedPS.reduceRefreshRate = items.reduceRefreshRate;
          if ('seekHotkeysEnabled' in items) cachedPS.seekHotkeysEnabled = items.seekHotkeysEnabled;
          if ('volumeHotkeysEnabled' in items) cachedPS.volumeHotkeysEnabled = items.volumeHotkeysEnabled;
          if ('forwardSeekTime' in items) cachedPS.forwardSeekTime = parseInt(items.forwardSeekTime, 10) || 5;
          if ('backwardSeekTime' in items) cachedPS.backwardSeekTime = parseInt(items.backwardSeekTime, 10) || 5;
          if ('playbackMode' in items) cachedPS.playbackMode = items.playbackMode;
          if ('boostEnabled' in items) cachedPS.boostEnabled = items.boostEnabled;
        }
        resolve();
      });
    });
  }

  const storageChangeCallbacks = {};

  chrome.storage.onChanged.addListener((changes) => {
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in cachedPS) {
        cachedPS[key] = key.includes('Time') ? parseInt(newValue, 10) || 5 : newValue;
        storageChangeCallbacks[key]?.(newValue);
      }
    }
  });

  const playerConfig = {
    minWidth: 300,
    minHeight: 40,
    defaultBottom: '20px',
    defaultRight: '100px',
    audioWidthOffset: 70,
    resizeHandleSize: 16,
    debounceMs: 200,
    waveColor: '#ddd',
    progressColor: '#ff8c00',
    cursorColor: '#ff8c00',
    barWidth: 2,
    barHeight: 0.8,
    barGap: 2,
    barRadius: 2,
    cursorWidth: 1,
    responsive: true,
    BOOST_THRESHOLD: 0.8,
    MAX_GAIN: 3.0,
    volumeNormalColor: '#ff8c00',
    volumeBoostColor: '#e05555',
  };

  function isMacOS() {
    if (navigator.userAgentData?.platform) {
      return navigator.userAgentData.platform.toLowerCase().includes('mac');
    }
    return navigator.platform.toUpperCase().indexOf('MAC') >= 0;
  }

  class PlayerStateManager {
    #storage = chrome.storage.local;

    async getSetting(key, defaultValue) {
      return new Promise((resolve) => {
        this.#storage.get(key, (items) => {
          resolve(key in items ? items[key] : defaultValue);
        });
      });
    }

    loadVolume(rememberVolume) {
      return new Promise((resolve) => {
        if (!rememberVolume) {
          resolve(0.8);
          return;
        }

        this.#storage.get('inlineAudioPlayerVolume', (items) => {
          resolve(items.inlineAudioPlayerVolume !== undefined ?
            parseFloat(items.inlineAudioPlayerVolume) : 0.8);
        });
      });
    }

    loadSpeed(rememberPlaybackSpeed) {
      return new Promise((resolve) => {
        if (!rememberPlaybackSpeed) {
          resolve(1);
          return;
        }

        this.#storage.get('inlineAudioPlayerSpeed', (items) => {
          resolve(items.inlineAudioPlayerSpeed !== undefined ?
            parseFloat(items.inlineAudioPlayerSpeed) : 1);
        });
      });
    }

    saveVolume(volume, rememberVolume) {
      if (rememberVolume) {
        this.#storage.set({ inlineAudioPlayerVolume: volume });
      }
    }

    saveSpeed(speed, rememberPlaybackSpeed) {
      if (rememberPlaybackSpeed) {
        this.#storage.set({ inlineAudioPlayerSpeed: speed });
      }
    }

    loadPlayerState() {
      return new Promise((resolve) => {
        this.#storage.get('inlineAudioPlayerState', (items) => {
          try {
            resolve(items.inlineAudioPlayerState ? JSON.parse(items.inlineAudioPlayerState) : null);
          } catch (e) {
            console.error('Error loading player state:', e);
            resolve(null);
          }
        });
      });
    }

    savePlayerState(state) {
      this.#storage.set({ inlineAudioPlayerState: JSON.stringify(state) });
    }

    loadGain(rememberVolume) {
      return new Promise((resolve) => {
        if (!rememberVolume) {
          resolve(0.8);
          return;
        }
        this.#storage.get('inlineAudioPlayerGain', (items) => {
          resolve(items.inlineAudioPlayerGain !== undefined ?
            parseFloat(items.inlineAudioPlayerGain) : 0.8);
        });
      });
    }

    saveGain(sliderPos, rememberVolume) {
      if (rememberVolume) {
        this.#storage.set({ inlineAudioPlayerGain: sliderPos });
      }
    }
  }

  class PlayerUI {
    #elements = {};
    #config = playerConfig;
    #loadingIndicator = null;

    constructor() {
      this.#initElements();
    }

    #createIcon(name, className = '', display = 'block') {
      const img = document.createElement('img');
      const svgPath = chrome.runtime.getURL(`img/player/${name}.svg`);
      img.src = svgPath;
      img.className = className;
      img.style.display = display;
      img.draggable = false;
      return img;
    }

    #initElements() {
      this.#elements = {
        playerBox: document.createElement('div'),
        dragHandle: document.createElement('div'),
        volumeContainer: document.createElement('div'),
        volumeBar: document.createElement('div'),
        volumeLevel: document.createElement('div'),
        waveformContainer: document.createElement('div'),
        controlsContainer: document.createElement('div'),
        playPauseBtn: document.createElement('button'),
        speedBtn: document.createElement('button'),
        speedMenu: document.createElement('div'),
        speedWrapper: document.createElement('div'),
        closeBtn: document.createElement('button'),
        resizeCorner: document.createElement('div'),
        currentTimeEl: null,
        durationEl: null,
      };

      Object.entries({
        playerBox: 'player-box',
        dragHandle: 'drag-handle',
        volumeContainer: 'volume-container',
        volumeBar: 'volume-bar',
        volumeLevel: 'volume-level',
        waveformContainer: 'waveform-container',
        controlsContainer: 'controls',
        playPauseBtn: 'play-pause-btn',
        speedBtn: 'speed-btn',
        speedMenu: 'speed-menu',
        speedWrapper: 'speed-wrapper',
        closeBtn: 'close-btn',
        resizeCorner: 'resize-corner'
      }).forEach(([key, className]) => {
        this.#elements[key].className = className;
      });

      this.#setupDragHandle();
      this.#setupResizeCorner();
      this.#setupPlayPauseButton();
      this.#setupSpeedControls();
      this.#setupVolumeControl();
      this.#assemblePlayer();
    }

    #setupDragHandle() {
      for (let i = 0; i < 4; i++) {
        const dot = document.createElement('div');
        dot.className = 'drag-dot';
        this.#elements.dragHandle.appendChild(dot);
      }
    }

    #setupResizeCorner() {
      ['dot-corner', 'dot-above', 'dot-left'].forEach(className => {
        const dot = document.createElement('div');
        dot.className = `drag-dot ${className}`;
        this.#elements.resizeCorner.appendChild(dot);
      });
    }

    #setupPlayPauseButton() {
      const playIcon = this.#createIcon('play', 'play-icon');
      const pauseIcon = this.#createIcon('pause', 'pause-icon', 'none');
      this.#elements.playPauseBtn.appendChild(playIcon);
      this.#elements.playPauseBtn.appendChild(pauseIcon);
    }

    #setupSpeedControls() {
      this.#elements.speedBtn.textContent = '1x';

      const speeds = [0.5, 1, 1.25, 1.5, 2, 3];
      speeds.forEach(speed => {
        const option = document.createElement('div');
        option.className = 'speed-option';
        option.textContent = `${speed}x`;
        option.dataset.speed = speed;
        this.#elements.speedMenu.appendChild(option);
      });

      const wrapper = this.#elements.speedWrapper;
      wrapper.style.position = 'relative';
      wrapper.style.display = 'flex';
      wrapper.append(this.#elements.speedBtn, this.#elements.speedMenu);
      this.#elements.controlsContainer.appendChild(wrapper);
    }

    #setupVolumeControl() {
      this.#elements.volumeBar.appendChild(this.#elements.volumeLevel);
      this.#elements.volumeContainer.appendChild(this.#elements.volumeBar);
    }

    #assemblePlayer() {
      this.#elements.closeBtn.appendChild(this.#createIcon('close'));
      this.#elements.controlsContainer.appendChild(this.#elements.playPauseBtn);
      this.#elements.playerBox.append(
        this.#elements.dragHandle, this.#elements.volumeContainer,
        this.#elements.waveformContainer, this.#elements.controlsContainer,
        this.#elements.resizeCorner, this.#elements.closeBtn
      );

      document.body.appendChild(this.#elements.playerBox);
    }

    getElement(name) {
      return this.#elements[name];
    }

    getAllElements() {
      return this.#elements;
    }

    updateVolumeBar(sliderPos) {
      const { BOOST_THRESHOLD, volumeNormalColor, volumeBoostColor } = this.#config;
      this.#elements.volumeLevel.style.height = `${sliderPos * 100}%`;
      const inBoost = cachedPS.boostEnabled && sliderPos > BOOST_THRESHOLD;
      this.#elements.volumeLevel.style.background = inBoost ? volumeBoostColor : volumeNormalColor;
    }

    updateSpeedUI(speed, selectedSpeed) {
      this.#elements.speedBtn.textContent = `${speed}x`;
      this.#elements.speedMenu.querySelectorAll('.speed-option').forEach(option => {
        const optionSpeed = parseFloat(option.dataset.speed);
        option.classList.toggle('selected', optionSpeed === selectedSpeed);
      });
    }

    updateTimeDisplay(currentTime, duration) {
      const formatTime = (seconds) => {
        const minutes = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${minutes}:${secs < 10 ? '0' : ''}${secs}`;
      };

      if (this.#elements.currentTimeEl) {
        this.#elements.currentTimeEl.textContent = formatTime(currentTime);
      }
      if (this.#elements.durationEl) {
        this.#elements.durationEl.textContent = formatTime(duration);
      }
    }

    showLoadingIndicator() {
      this.hideLoadingIndicator();
      this.#elements.waveformContainer.style.opacity = '0';

      const loadingIndicator = document.createElement('div');
      loadingIndicator.className = 'wavesurfer-loading';
      this.#elements.playerBox.appendChild(loadingIndicator);

      this.#loadingIndicator = loadingIndicator;
      return loadingIndicator;
    }

    hideLoadingIndicator(indicator) {
      // `undefined` means "hide whatever is currently shown"; an explicit
      // (possibly stale/null) indicator must never clear a newer session's loader.
      const target = indicator === undefined ? this.#loadingIndicator : indicator;
      if (!target) return;

      if (target === this.#loadingIndicator) {
        this.#loadingIndicator = null;
        this.#elements.waveformContainer.style.opacity = '1';
      }

      target.remove();
    }

    showErrorMessage(message) {
      this.hideErrorMessage();

      const text = chrome.i18n.getMessage(message) || message;
      const errorElement = document.createElement('div');
      errorElement.className = 'wavesurfer-error';
      errorElement.textContent = text;
      this.#elements.waveformContainer.appendChild(errorElement);

      setTimeout(() => {
        errorElement.style.opacity = '1';
      }, 0);
    }

    hideErrorMessage() {
      const existingErrors = this.#elements.waveformContainer.querySelectorAll('.wavesurfer-error');
      existingErrors.forEach(el => el.remove());
    }

    showPlayer() {
      this.#elements.playerBox.style.display = 'flex';
    }

    hidePlayer() {
      this.#elements.playerBox.style.display = 'none';
    }

    showSpeedMenu(btnRect) {
      this.#elements.speedMenu.classList.remove('above', 'below');

      if (btnRect.top > 30) {
        this.#elements.speedMenu.classList.add('above');
      } else {
        this.#elements.speedMenu.classList.add('below');
      }

      this.#elements.speedMenu.style.display = 'flex';
    }

    hideSpeedMenu() {
      this.#elements.speedMenu.style.display = 'none';
    }

    updatePlayPauseIcons(isPlaying) {
      const playIcon = this.#elements.playPauseBtn.querySelector('.play-icon');
      const pauseIcon = this.#elements.playPauseBtn.querySelector('.pause-icon');

      if (playIcon) playIcon.style.display = isPlaying ? 'none' : 'block';
      if (pauseIcon) pauseIcon.style.display = isPlaying ? 'block' : 'none';
    }

    updateWaveformSize(width, height) {
      this.#elements.playerBox.style.width = `${width}px`;
      this.#elements.playerBox.style.height = `${height}px`;
      this.#elements.waveformContainer.style.width = `${width - this.#config.audioWidthOffset}px`;
    }

    updatePlayerPosition(top, left) {
      this.#elements.playerBox.style.top = `${top}px`;
      this.#elements.playerBox.style.left = `${left}px`;
      this.#elements.playerBox.style.bottom = 'auto';
      this.#elements.playerBox.style.right = 'auto';
    }

    setDefaultPosition() {
      this.#elements.playerBox.style.bottom = this.#config.defaultBottom;
      this.#elements.playerBox.style.right = this.#config.defaultRight;
    }

    setDragHandleState(dragging) {
      this.#elements.dragHandle.classList.toggle('dragging', dragging);
    }

    setResizeCornerState(resizing) {
      this.#elements.resizeCorner.classList.toggle('resizing', resizing);
    }

    createTimeDisplay() {
      if (this.#elements.currentTimeEl) this.#elements.currentTimeEl.remove();
      if (this.#elements.durationEl) this.#elements.durationEl.remove();

      const currentTimeEl = document.createElement('div');
      currentTimeEl.className = 'wavesurfer-time current';
      currentTimeEl.textContent = '0:00';

      const durationEl = document.createElement('div');
      durationEl.className = 'wavesurfer-time duration';
      durationEl.textContent = '0:00';

      this.#elements.waveformContainer.appendChild(currentTimeEl);
      this.#elements.waveformContainer.appendChild(durationEl);
      this.#elements.currentTimeEl = currentTimeEl;
      this.#elements.durationEl = durationEl;
    }
  }

  class PlayerEventManager {
    #ui;
    #player;
    #stateManager;
    #dragX = 0;
    #dragY = 0;
    #resizeStartX = 0;
    #resizeStartY = 0;
    #startWidth = 0;
    #startHeight = 0;
    #isDragging = false;
    #isResizing = false;
    #isDraggingVolume = false;

    constructor(ui, player, stateManager) {
      this.#ui = ui;
      this.#player = player;
      this.#stateManager = stateManager;
      this.#setupEventListeners();
    }

    #setupEventListeners() {
      this.#setupDragAndResize();
      this.#setupVolumeControl();
      this.#setupSpeedControl();
      this.#setupCloseButton();
      this.#setupLinkInterception();
      this.#setupHotkeys();
    }

    #setupDragAndResize() {
      const debouncedSaveState = this.#debounce(() => {
        const rect = this.#ui.getElement('playerBox').getBoundingClientRect();
        this.#stateManager.savePlayerState({
          top: `${rect.top}px`,
          left: `${rect.left}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`
        });
      }, playerConfig.debounceMs);

      this.#ui.getElement('dragHandle').addEventListener('mousedown', (e) => {
        this.#isDragging = true;
        const rect = this.#ui.getElement('playerBox').getBoundingClientRect();
        this.#dragX = e.clientX - rect.left;
        this.#dragY = e.clientY - rect.top;
        this.#ui.setDragHandleState(true);
        e.preventDefault();
      });

      this.#ui.getElement('resizeCorner').addEventListener('mousedown', (e) => {
        this.#isResizing = true;
        this.#resizeStartX = e.clientX;
        this.#resizeStartY = e.clientY;
        const rect = this.#ui.getElement('playerBox').getBoundingClientRect();
        this.#startWidth = rect.width;
        this.#startHeight = rect.height;
        this.#ui.setResizeCornerState(true);
        e.preventDefault();
      });

      window.addEventListener('mousemove', (e) => {
        if (this.#isDragging) {
          const top = Math.max(0, Math.min(e.clientY - this.#dragY, window.innerHeight - this.#ui.getElement('playerBox').offsetHeight));
          const left = Math.max(0, Math.min(e.clientX - this.#dragX, window.innerWidth - this.#ui.getElement('playerBox').offsetWidth));
          this.#ui.updatePlayerPosition(top, left);
        } else if (this.#isResizing) {
          const maxWidth = window.innerWidth - parseFloat(this.#ui.getElement('playerBox').style.left || 0);
          const maxHeight = window.innerHeight - parseFloat(this.#ui.getElement('playerBox').style.top || 0);
          const newWidth = Math.max(playerConfig.minWidth, Math.min(this.#startWidth + (e.clientX - this.#resizeStartX), maxWidth));
          const newHeight = Math.max(playerConfig.minHeight, Math.min(this.#startHeight + (e.clientY - this.#resizeStartY), maxHeight));
          this.#ui.updateWaveformSize(newWidth, newHeight);

          if (cachedPS.reduceRefreshRate) {
            this.#ui.getElement('waveformContainer').style.opacity = '0';
          } else {
            this.#player.updateWaveformSize();
          }
        }
      });

      window.addEventListener('mouseup', () => {
        if (this.#isDragging) {
          this.#isDragging = false;
          this.#ui.setDragHandleState(false);
          debouncedSaveState();
        } else if (this.#isResizing) {
          this.#isResizing = false;
          this.#ui.setResizeCornerState(false);

          if (cachedPS.reduceRefreshRate) {
            this.#ui.getElement('waveformContainer').style.opacity = '1';
            this.#player.updateWaveformSize();
          }

          debouncedSaveState();
        }
      });
    }

    #setupVolumeControl() {
      const handleVolumeChange = (e) => {
        const rect = this.#ui.getElement('volumeBar').getBoundingClientRect();
        const y = e.clientY ?? e.touches?.[0]?.clientY;
        let volume = 1 - (y - rect.top) / rect.height;
        volume = Math.max(0, Math.min(1, volume));

        this.#player.setVolume(volume);
        this.#ui.updateVolumeBar(volume);
      };

      const startDrag = (e) => {
        this.#isDraggingVolume = true;
        handleVolumeChange(e);
        e.preventDefault();
        e.stopPropagation();
      };

      const onDrag = (e) => {
        if (!this.#isDraggingVolume) return;
        handleVolumeChange(e);
      };

      const stopDrag = () => {
        this.#isDraggingVolume = false;
      };

      this.#ui.getElement('volumeBar').addEventListener('mousedown', startDrag);
      window.addEventListener('mousemove', onDrag);
      window.addEventListener('mouseup', stopDrag);

      this.#ui.getElement('volumeContainer').addEventListener('click', (e) => {
        handleVolumeChange(e);
        e.preventDefault();
        e.stopPropagation();
      });

      this.#ui.getElement('volumeBar').addEventListener('mousedown', (e) => e.stopPropagation());
    }

    #setupSpeedControl() {
      const speedBtn = this.#ui.getElement('speedBtn');
      const speedMenu = this.#ui.getElement('speedMenu');

      speedBtn.addEventListener('click', (e) => {
        e.stopPropagation();

        if (speedMenu.style.display === 'flex') {
          this.#ui.hideSpeedMenu();
        } else {
          const rect = speedBtn.getBoundingClientRect();
          this.#ui.showSpeedMenu(rect);
        }
      });

      speedMenu.querySelectorAll('.speed-option').forEach(option => {
        option.addEventListener('click', (e) => {
          e.stopPropagation();
          const speed = parseFloat(option.dataset.speed);
          this.#player.setPlaybackSpeed(speed);
          this.#ui.hideSpeedMenu();
        });
      });

      document.addEventListener('click', () => this.#ui.hideSpeedMenu());
    }

    #setupCloseButton() {
      this.#ui.getElement('closeBtn').addEventListener('click', (e) => {
        e.stopPropagation();
        this.#player.destroy();
        this.#ui.hidePlayer();
      });
    }

    #setupLinkInterception() {
      document.addEventListener('click', async (e) => {
        const a = e.target.closest('a');
        if (!a) return;

        const href = a.href;
        if (!href) return;

        if (this.#player.hasAudioExtension(href)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          await this.#player.loadAudio(href);
          this.#ui.showPlayer();

          if (!this.#ui.getElement('playerBox').style.top && !this.#ui.getElement('playerBox').style.left &&
              !this.#ui.getElement('playerBox').style.bottom && !this.#ui.getElement('playerBox').style.right) {
            this.#ui.setDefaultPosition();
          }
          return;
        }

        e.preventDefault();
        e.stopImmediatePropagation();

        const isAudio = await this.#player.isAudioUrl(href);

        if (isAudio) {
          await this.#player.loadAudio(href);
          this.#ui.showPlayer();

          if (!this.#ui.getElement('playerBox').style.top && !this.#ui.getElement('playerBox').style.left &&
              !this.#ui.getElement('playerBox').style.bottom && !this.#ui.getElement('playerBox').style.right) {
            this.#ui.setDefaultPosition();
          }
        } else {
          window.open(href, '_blank');
        }
      }, true);
    }

    #setupHotkeys() {
      document.addEventListener('keydown', (e) => {
        if (!this.#player.isInitialized() || !this.#ui.getElement('playerBox').style.display || this.#ui.getElement('playerBox').style.display === 'none') return;

        const mac = isMacOS();
        const isCtrlPressed = !mac && (e.ctrlKey || e.key === 'Control');
        const isAltPressed = mac && (e.altKey || e.key === 'Alt' || e.key === 'Option');

        if (cachedPS.playPauseHotkeysEnabled && (isCtrlPressed || isAltPressed) && e.code === 'Space') {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation?.();
          this.#player.togglePlayPause();
          return;
        }

        if (cachedPS.seekHotkeysEnabled && (isCtrlPressed || isAltPressed)) {
          if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation?.();

            const offset = e.code === 'ArrowRight' ? cachedPS.forwardSeekTime : -cachedPS.backwardSeekTime;
            this.#player.seek(offset);
            return;
          }
        }

        if (cachedPS.volumeHotkeysEnabled && (isCtrlPressed || isAltPressed)) {
          if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation?.();

            const currentVolume = this.#player.getVolume();
            const newVolume = e.code === 'ArrowUp' ?
              Math.min(1, currentVolume + 0.1) :
              Math.max(0, currentVolume - 0.1);

            this.#player.setVolume(newVolume);
            this.#ui.updateVolumeBar(newVolume);
            return;
          }
        }
      }, true);
    }

    #debounce(fn, ms) {
      let timeout;
      return (...args) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => fn(...args), ms);
      };
    }
  }

  class AudioPlayer {
    // One live audio session at a time. A session owns a WaveSurfer instance,
    // its MediaElementSource/GainNode graph and AudioContext, plus every pending
    // callback (once-handlers and timers) that must be invalidated on switch.
    #session = null;
    #sourcedMedia = new WeakSet();
    #currentVolume = 0.8;
    #currentSliderPos = 0.8;
    #currentSpeed = 1;
    #ui;
    #stateManager;
    #eventManager;

    constructor() {
      this.#ui = new PlayerUI();
      this.#stateManager = new PlayerStateManager();
      this.#initialize();
    }

    async #initialize() {
      await this.#loadInitialSettings();
      this.#eventManager = new PlayerEventManager(this.#ui, this, this.#stateManager);
      this.#loadPlayerState();

      storageChangeCallbacks['boostEnabled'] = () => {
        this.#applyBoostSetting();
      };
    }

    async #loadInitialSettings() {
      const [sliderPos, speed] = await Promise.all([
        this.#stateManager.loadGain(cachedPS.rememberVolume),
        this.#stateManager.loadSpeed(cachedPS.rememberPlaybackSpeed),
      ]);

      this.#currentSliderPos = this.#clampSlider(sliderPos);
      this.#currentSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
      this.#currentVolume = this.#computeAudibility(this.#currentSliderPos).volume;
      this.#ui.updateVolumeBar(this.#currentSliderPos);
      this.#ui.updateSpeedUI(this.#currentSpeed, this.#currentSpeed);
    }

    // Keep the effective loudness stable while the slider scale switches between
    // normal and boosted ranges. Enabling compresses [0,1] into [0,BOOST_THRESHOLD];
    // disabling expands it back, clamping anything that was only reachable via gain.
    #applyBoostSetting() {
      const threshold = playerConfig.BOOST_THRESHOLD;
      const slider = this.#currentSliderPos;
      const rescaled = cachedPS.boostEnabled ? slider * threshold : slider / threshold;

      this.#currentSliderPos = this.#clampSlider(rescaled);
      this.#applyOutput(this.#session);
      this.#stateManager.saveGain(this.#currentSliderPos, cachedPS.rememberVolume);
      this.#ui.updateVolumeBar(this.#currentSliderPos);
    }

    async #loadPlayerState() {
      const state = await this.#stateManager.loadPlayerState();
      if (state) {
        const { top, left, width, height } = state;

        if (top) {
          this.#ui.getElement('playerBox').style.top = `${Math.max(0, Math.min(parseFloat(top), window.innerHeight - this.#ui.getElement('playerBox').offsetHeight))}px`;
        }
        if (left) {
          this.#ui.getElement('playerBox').style.left = `${Math.max(0, Math.min(parseFloat(left), window.innerWidth - this.#ui.getElement('playerBox').offsetWidth))}px`;
        }
        if (width) {
          this.#ui.getElement('playerBox').style.width = width;
          this.#ui.getElement('waveformContainer').style.width = `${parseInt(width) - playerConfig.audioWidthOffset}px`;
        }
        if (height) {
          this.#ui.getElement('playerBox').style.height = height;
        }

        if (!top && !left && !this.#ui.getElement('playerBox').style.bottom && !this.#ui.getElement('playerBox').style.right) {
          this.#ui.setDefaultPosition();
        }
      }
    }

    #clampSlider(value) {
      const num = Number(value);
      if (!Number.isFinite(num)) return 0.8;
      return Math.max(0, Math.min(1, num));
    }

    // Single source of truth for the slider -> (media volume, boost gain) mapping.
    // Both values are derived from the same clamped slider position so the UI bar,
    // the media element volume and the gain node can never disagree.
    #computeAudibility(sliderPos) {
      const { BOOST_THRESHOLD, MAX_GAIN } = playerConfig;
      const pos = this.#clampSlider(sliderPos);

      if (!cachedPS.boostEnabled) {
        return { volume: pos, gain: 1 };
      }

      if (pos <= BOOST_THRESHOLD) {
        return { volume: Math.max(0, Math.min(1, pos / BOOST_THRESHOLD)), gain: 1 };
      }

      const boostFraction = (pos - BOOST_THRESHOLD) / (1 - BOOST_THRESHOLD);
      return {
        volume: 1,
        gain: Math.max(1, Math.min(MAX_GAIN, 1 + boostFraction * (MAX_GAIN - 1))),
      };
    }

    // Push the current slider setting onto a session's media element and gain node.
    #applyOutput(session) {
      const { volume, gain } = this.#computeAudibility(this.#currentSliderPos);
      this.#currentVolume = volume;

      const ws = session && !session.destroyed ? session.wavesurfer : null;
      if (ws) {
        ws.setVolume(volume);
      }

      if (ws && session.gainNode) {
        try {
          // Assign directly: the boost toggle is the only thing that changes this
          // value, and keeping it in lockstep with the slider avoids moments where
          // `gain.value` briefly disagrees with the volume bar.
          session.gainNode.gain.value = gain;
        } catch {
          /* context torn down between check and write */
        }
      }

      if (ws && session.audioContext?.state === 'suspended') {
        try {
          session.audioContext.resume()?.catch?.(() => {});
        } catch {}
      }
    }

    // Build the MediaElementSource -> GainNode -> destination graph exactly once
    // per media element. Re-creating a source for the same element throws
    // InvalidStateError, so the element is tracked in a WeakSet as a guard.
    #setupGainNode(session) {
      const ws = session?.wavesurfer;
      if (!ws || session.destroyed) return;

      const mediaEl = ws.getMediaElement?.();
      if (!mediaEl || this.#sourcedMedia.has(mediaEl)) return;

      let ctx = session.audioContext;
      if (!ctx) {
        try {
          ctx = new AudioContext();
          session.audioContext = ctx;
        } catch (e) {
          console.warn('Sheetify: unable to create AudioContext', e);
          return;
        }
      }

      let source;
      try {
        source = ctx.createMediaElementSource(mediaEl);
      } catch (e) {
        // Element already owned by another context/source: play without boost.
        console.warn('Sheetify: unable to route audio through gain node', e);
        return;
      }
      this.#sourcedMedia.add(mediaEl);

      session.sourceNode = source;
      session.gainNode = ctx.createGain();
      source.connect(session.gainNode);
      session.gainNode.connect(ctx.destination);
      session.gainNode.gain.value = this.#computeAudibility(this.#currentSliderPos).gain;

      this.#applyOutput(session);
    }

    #isCurrentSession(session) {
      return session !== null && session === this.#session && !session.destroyed;
    }

    // Autoplay can be rejected by the browser (no user gesture, media tainted);
    // that is an expected outcome, not an error worth an unhandled rejection.
    #safePlay(wavesurfer) {
      try {
        const playback = wavesurfer.play();
        if (playback && typeof playback.catch === 'function') {
          playback.catch(() => {});
        }
      } catch {}
    }

    #schedule(session, fn, delay = 0) {
      const id = setTimeout(() => {
        session.timers.delete(id);
        if (this.#isCurrentSession(session)) fn();
      }, delay);
      session.timers.add(id);
      return id;
    }

    // Invalidate and tear down a session: pending once-listeners, delayed updates,
    // the gain graph and the AudioContext all belong to the session and die with it.
    #disposeSession(session) {
      if (!session || session.destroyed) return;

      session.destroyed = true;
      if (this.#session === session) this.#session = null;

      session.timers.forEach((id) => clearTimeout(id));
      session.timers.clear();

      session.listeners.forEach((off) => {
        try {
          off?.();
        } catch {
          /* listener already removed by the emitter */
        }
      });
      session.listeners = [];

      // Stop the media first: the gain graph and context may only be torn down
      // once nothing is still streaming through them.
      const ws = session.wavesurfer;
      session.wavesurfer = null;
      if (ws) {
        try {
          ws.stop();
        } catch {}
        try {
          ws.destroy();
        } catch (e) {
          console.warn('Sheetify: error destroying WaveSurfer', e);
        }
      }

      try {
        session.sourceNode?.disconnect();
      } catch {}
      try {
        session.gainNode?.disconnect();
      } catch {}
      session.sourceNode = null;
      session.gainNode = null;

      const ctx = session.audioContext;
      session.audioContext = null;
      if (ctx && ctx.state !== 'closed') {
        try {
          ctx.close?.().catch(() => {});
        } catch {}
      }

      if (session.loadingIndicator) {
        this.#ui.hideLoadingIndicator(session.loadingIndicator);
        session.loadingIndicator = null;
      }
    }

    // Create a brand new session, retiring the previous one first so that any
    // still-pending callbacks from the old load can no longer observe it.
    #createSession() {
      this.#disposeSession(this.#session);

      const wavesurfer = WaveSurfer.create({
        container: this.#ui.getElement('waveformContainer'),
        waveColor: playerConfig.waveColor,
        progressColor: playerConfig.progressColor,
        cursorColor: playerConfig.cursorColor,
        barWidth: playerConfig.barWidth,
        barHeight: playerConfig.barHeight,
        barGap: playerConfig.barGap,
        barRadius: playerConfig.barRadius,
        cursorWidth: playerConfig.cursorWidth,
        height: this.#ui.getElement('playerBox').offsetHeight,
        responsive: playerConfig.responsive,
        interact: true,
        hideScrollbar: true,
        autoCenter: true,
        dragToSeek: true,
        partialRender: true,
        normalize: false,
        splitChannels: false
      });

      const session = {
        url: null,
        wavesurfer,
        audioContext: null,
        sourceNode: null,
        gainNode: null,
        loadingIndicator: null,
        listeners: [],
        timers: new Set(),
        ready: false,
        failed: false,
        destroyed: false,
      };

      this.#session = session;
      wavesurfer.setVolume(this.#currentVolume);
      wavesurfer.setPlaybackRate(this.#currentSpeed);
      this.#bindSessionEvents(session);
      return session;
    }

    // Every long-lived WaveSurfer listener checks the session identity, so an
    // obsolete instance can never repaint the UI or trigger playback.
    #bindSessionEvents(session) {
      const ws = session.wavesurfer;

      ws.on('audioprocess', () => {
        if (!this.#isCurrentSession(session)) return;
        this.#ui.updateTimeDisplay(ws.getCurrentTime(), ws.getDuration());
      });

      ws.on('seek', () => {
        if (!this.#isCurrentSession(session)) return;
        this.#ui.updateTimeDisplay(ws.getCurrentTime(), ws.getDuration());
      });

      ws.on('click', () => {
        if (!this.#isCurrentSession(session)) return;
        this.#ui.updateTimeDisplay(ws.getCurrentTime(), ws.getDuration());
      });

      ws.on('finish', () => {
        if (!this.#isCurrentSession(session)) return;
        this.#ui.updatePlayPauseIcons(false);
        this.#stateManager.getSetting('playbackMode', 'pause').then((mode) => {
          if (mode !== 'loop' || !this.#isCurrentSession(session)) return;
          ws.seekTo(0);
          this.#safePlay(ws);
        });
      });

      ws.on('play', () => {
        if (this.#isCurrentSession(session)) this.#ui.updatePlayPauseIcons(true);
      });

      ws.on('pause', () => {
        if (this.#isCurrentSession(session)) this.#ui.updatePlayPauseIcons(false);
      });

      this.#ui.getElement('playPauseBtn').onclick = () => this.togglePlayPause();
    }

    async loadAudio(url) {
      this.#ui.showPlayer();

      const current = this.#session;
      if (current && !current.destroyed && current.url === url) {
        // Re-clicking the link that is already loaded toggles playback; while it
        // is still decoding keep the in-flight session untouched. A failed
        // session falls through so the same URL can be retried.
        if (current.ready) {
          this.#ui.hideLoadingIndicator();
          if (current.wavesurfer.isPlaying()) {
            current.wavesurfer.pause();
          } else {
            this.#safePlay(current.wavesurfer);
          }
          return;
        }
        if (!current.failed) return;
      }

      const session = this.#createSession();
      session.url = url;

      this.#ui.hideErrorMessage();
      this.#ui.createTimeDisplay();
      session.loadingIndicator = this.#ui.showLoadingIndicator();

      // `once` returns the unbind function in this WaveSurfer build; register it
      // with the session so switching sources cancels it before it can fire.
      const offReady = session.wavesurfer.once('ready', () => {
        if (!this.#isCurrentSession(session)) return;
        session.ready = true;

        this.#ui.hideErrorMessage();
        this.#ui.hideLoadingIndicator(session.loadingIndicator);
        session.loadingIndicator = null;
        this.#setupGainNode(session);
        this.#applyOutput(session);
        session.wavesurfer.setPlaybackRate(this.#currentSpeed);
        session.wavesurfer.seekTo(0);
        this.#ui.updateTimeDisplay(0, session.wavesurfer.getDuration());

        this.#schedule(session, () => {
          if (this.#isCurrentSession(session)) this.updateWaveformSize();
        }, 0);

        // Autoplay may be blocked without a user gesture; the error is expected
        // and must not become an unhandled rejection.
        this.#safePlay(session.wavesurfer);
      });

      const offError = session.wavesurfer.once('error', (error) => {
        if (!this.#isCurrentSession(session)) return;

        session.failed = true;
        // Media load failures are routine (offline host, CORS, bad URL); the UI
        // already reports them, so keep the console signal low-noise.
        console.debug?.('Sheetify: failed to load audio', error);
        this.#ui.hideLoadingIndicator(session.loadingIndicator);
        session.loadingIndicator = null;
        this.#ui.showErrorMessage('failedToLoadAudio');
      });

      session.listeners.push(offReady, offError);

      // WaveSurfer reports failures through its 'error' event; swallow the
      // rejected promise too so a superseded/failed request never surfaces as
      // an unhandled rejection.
      const loading = session.wavesurfer.load(url);
      if (loading && typeof loading.catch === 'function') {
        loading.catch(() => {});
      }
    }

    togglePlayPause() {
      const session = this.#session;
      if (!session || session.destroyed) return;

      if (session.wavesurfer.isPlaying()) {
        session.wavesurfer.pause();
      } else {
        this.#safePlay(session.wavesurfer);
      }
    }

    seek(offset) {
      const session = this.#session;
      if (session && !session.destroyed) {
        session.wavesurfer.skip(offset);
        this.#ui.updateTimeDisplay(session.wavesurfer.getCurrentTime(), session.wavesurfer.getDuration());
      }
    }

    setVolume(sliderPos) {
      this.#currentSliderPos = this.#clampSlider(sliderPos);
      this.#stateManager.saveGain(this.#currentSliderPos, cachedPS.rememberVolume);
      this.#applyOutput(this.#session);
      this.#ui.updateVolumeBar(this.#currentSliderPos);
    }

    getVolume() {
      return this.#currentSliderPos;
    }

    setPlaybackSpeed(speed) {
      const value = Number(speed);
      this.#currentSpeed = Number.isFinite(value) && value > 0 ? value : 1;
      this.#stateManager.saveSpeed(this.#currentSpeed, cachedPS.rememberPlaybackSpeed);

      const session = this.#session;
      if (session && !session.destroyed) {
        session.wavesurfer.setPlaybackRate(this.#currentSpeed);
      }

      this.#ui.updateSpeedUI(this.#currentSpeed, this.#currentSpeed);
    }

    updateWaveformSize() {
      const session = this.#session;
      if (session && !session.destroyed) {
        const height = this.#ui.getElement('playerBox').offsetHeight;
        session.wavesurfer.setOptions({ height });
      }
    }

    destroy() {
      this.#disposeSession(this.#session);
      this.#ui.hideLoadingIndicator();
      this.#ui.hideErrorMessage();

      if (!cachedPS.rememberPlaybackSpeed) {
        this.#currentSpeed = 1;
        this.#stateManager.saveSpeed(1, false);
        this.#ui.updateSpeedUI(1, 1);
      }

      if (!cachedPS.rememberVolume) {
        this.#currentSliderPos = 0.8;
        this.#currentVolume = this.#computeAudibility(0.8).volume;
        this.#stateManager.saveGain(0.8, false);
        this.#ui.updateVolumeBar(0.8);
      }
    }

    isInitialized() {
      return this.#session !== null && !this.#session.destroyed;
    }

    hasAudioExtension(url) {
      return /\.(wav|mp3|ogg|m4a|flac|aac|webm)(\?.*)?$/i.test(url);
    }

    async isAudioUrl(url) {
      if (this.hasAudioExtension(url)) return true;
      try {
        const resp = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' } });
        if (!resp.ok && resp.status !== 206) return false;
        const contentType = resp.headers.get('Content-Type') || '';
        return contentType.startsWith('audio/');
      } catch {
        return false;
      }
    }
  }

  initCachedPS().then(() => {
    new AudioPlayer();
  });
})();
