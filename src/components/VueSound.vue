<template>
  <div
    class="vue-sound"
    tabindex="0"
    @mouseenter="onMouseEnter"
    @mouseleave="onMouseLeave"
    @focus="onFocus"
    @blur="onBlur"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
  >
    <div v-if="image" class="player-image">
      <img :src="image" :alt="title" />
    </div>
    <div class="player">
      <div class="player-controls">
        <a
          v-if="showSkip && !livestream"
          class="player-back-15-icon"
          aria-label="go back 15 seconds"
          @click="goBack15"
        >
          <back15-icon />
        </a>
        <a
          class="player-play-pause-icon"
          :aria-label="playing ? 'pause' : 'play'"
          @click="togglePlay"
        >
          <play-icon v-if="!playing" />
          <pause-icon v-if="playing" />
        </a>
        <a
          v-if="showSkip && !livestream"
          class="player-ahead-15-icon"
          aria-label="go ahead 15 seconds"
          @click="goAhead15"
        >
          <ahead15-icon />
        </a>
        <div class="player-track">
          <div class="player-track-title">
            <a
              v-if="hasTitle && hasTitleLink"
              :href="titleLink"
              class="player-track-title-link"
            >
              {{ title }}
            </a>
            <span v-if="hasTitle && !hasTitleLink">{{ title }}</span>
            <span v-if="hasTitle && hasDetails"> - </span>
            <span
              v-if="hasDetails && !hasDetailsLink"
              class="player-track-title-details"
            >
              {{ details }}
            </span>
            <a
              v-if="hasDetails && hasDetailsLink"
              :href="detailsLink"
              class="player-track-title-details-link"
            >
              {{ details }}
            </a>
          </div>
          <template v-if="!livestream">
            <div class="player-track-progress" @click.prevent="seek">
              <div
                :style="{ width: percentComplete + '%' }"
                class="player-track-seeker"
              />
              <div
                :style="{ width: percentBuffered + '%' }"
                class="player-track-buffered"
              />
            </div>
            <div class="player-track-time">
              <span class="player-track-time-current">{{
                convertTimeHHMMSS(currentSeconds)
              }}</span>
              <span class="player-track-time-separator">/</span>
              <span class="player-track-time-total">{{
                convertTimeHHMMSS(durationSeconds)
              }}</span>
            </div>
          </template>
        </div>
        <div
          class="player-volume"
          @mouseover.prevent="showVolume = true"
          @mouseleave.prevent="showVolume = false"
        >
          <label for="playerVolume" class="hide-ally-element">
            volume slider
          </label>
          <transition name="slide-left">
            <input
              v-show="showVolume"
              id="playerVolume"
              v-model="volume"
              type="range"
              min="0"
              max="100"
            />
          </transition>
          <a
            tabindex="0"
            class="player-volume-icon"
            :aria-label="muted ? 'unmute' : 'mute'"
            @click="mute"
            @keypress.space.enter="mute"
          >
            <volume-icon v-if="!muted" />
            <volume-muted-icon v-if="muted" />
          </a>
        </div>
        <a
          v-if="showDownload && !livestream"
          tabindex="0"
          class="player-download-icon"
          aria-label="download"
          @click="download"
          @keypress.space.enter="download"
        >
          <download-icon />
        </a>
      </div>
      <audio
        ref="audioFile"
        :loop="innerLoop"
        preload="auto"
        style="display: none"
      />
    </div>
  </div>
</template>

<script>
import PlayIcon from '../components/svg/PlayIcon.vue'
import PauseIcon from '../components/svg/PauseIcon.vue'
import Back15Icon from '../components/svg/Back15Icon.vue'
import Ahead15Icon from '../components/svg/Ahead15Icon.vue'
import VolumeIcon from '../components/svg/VolumeIcon.vue'
import VolumeMutedIcon from '../components/svg/VolumeMutedIcon.vue'
import DownloadIcon from '../components/svg/DownloadIcon.vue'

// Only the most recently focused/hovered player reacts to global shortcuts,
// so several players on one page never respond to the same key press.
const activeInstances = []

function registerActive ( vm ) {
  const index = activeInstances.indexOf( vm )
  if ( index !== -1 ) activeInstances.splice( index, 1 )
  activeInstances.push( vm )
}

function unregisterActive ( vm ) {
  const index = activeInstances.indexOf( vm )
  if ( index !== -1 ) activeInstances.splice( index, 1 )
}

function isActive ( vm ) {
  return activeInstances[ activeInstances.length - 1 ] === vm
}

export default {
  name: 'VueSound',
  components: {
    PlayIcon,
    PauseIcon,
    Back15Icon,
    Ahead15Icon,
    VolumeIcon,
    VolumeMutedIcon,
    DownloadIcon
  },
  props: {
    autoPlay: {
      type: Boolean,
      default: false
    },
    details: {
      type: String,
      default: null
    },
    detailsLink: {
      type: String,
      default: null
    },
    file: {
      type: String,
      default: null
    },
    image: {
      type: String,
      default: null
    },
    livestream: {
      type: Boolean,
      default: false
    },
    loop: {
      type: Boolean,
      default: false
    },
    showDownload: {
      type: Boolean,
      default: false
    },
    showSkip: {
      type: Boolean,
      default: true
    },
    showTrack: {
      type: Boolean,
      default: true
    },
    title: {
      type: String,
      default: null
    },
    titleLink: {
      type: String,
      default: null
    }
  },
  data () {
    return {
      audio: undefined,
      currentSeconds: 0,
      durationSeconds: 0,
      buffered: 0,
      loaded: false,
      playing: false,
      previousVolume: 35,
      showVolume: false,
      volume: 100
    }
  },
  computed: {
    hasDetails () {
      return this.$props.details
    },
    hasDetailsLink () {
      return this.$props.detailsLink
    },
    hasTitle () {
      return this.$props.title
    },
    hasTitleLink () {
      return this.$props.titleLink
    },
    innerLoop () {
      return this.loop
    },
    muted () {
      return this.volume / 100 === 0
    },
    percentBuffered () {
      return this.toPercent( this.buffered )
    },
    percentComplete () {
      return this.toPercent( this.currentSeconds )
    }
  },
  watch: {
    file () {
      // Stop the previous session and reset every piece of playback state
      // before the new source is handed to the audio element.
      this.resetSession()
      this.loadSource()
    },
    playing ( value ) {
      this.applyPlayState( value )
    },
    volume () {
      if ( this.audio ) this.audio.volume = this.volume / 100
    }
  },
  created () {
    this.awaitingSource = false
    this.hasFocus = false
    this.isHovered = false
    this.playAttempt = 0
    this.keydownHandler = event => this.onWindowKeydown( event )
    this.mediaHandlers = {
      canplay: () => this.load(),
      durationchange: () => this.updateDuration(),
      ended: () => { this.playing = false },
      error: () => this.handleError(),
      loadeddata: () => this.load(),
      loadedmetadata: () => this.updateDuration(),
      pause: () => { this.playing = false },
      play: () => { this.playing = true },
      progress: () => this.updateBuffered(),
      timeupdate: () => this.update()
    }
  },
  mounted () {
    this.audio = this.$refs.audioFile
    if ( this.audio ) {
      this.audio.volume = this.volume / 100
      Object.keys( this.mediaHandlers ).forEach( event => {
        this.audio.addEventListener( event, this.mediaHandlers[ event ] )
      } )
    }
    this.loadSource()
    window.addEventListener( 'keydown', this.keydownHandler )
  },
  beforeUnmount () {
    window.removeEventListener( 'keydown', this.keydownHandler )
    unregisterActive( this )
    this.stopPlayback()
    if ( this.audio ) {
      Object.keys( this.mediaHandlers ).forEach( event => {
        this.audio.removeEventListener( event, this.mediaHandlers[ event ] )
      } )
    }
  },
  methods: {
    applyPlayState ( value ) {
      if ( !this.audio ) return
      if ( value ) {
        if ( !this.audio.src ) {
          // Nothing to play yet; keep the UI in sync with the real state.
          this.playing = false
          return
        }
        const attempt = ++this.playAttempt
        const result = this.audio.play()
        if ( result && typeof result.catch === 'function' ) {
          result.catch( () => {
            // Ignore rejections from a superseded session: a source swap or a
            // newer play attempt has already replaced this one.
            if ( attempt !== this.playAttempt ) return
            if ( this.playing ) this.playing = false
          } )
        }
        return
      }
      this.playAttempt++
      this.audio.pause()
    },
    clampTime ( seconds ) {
      const duration = this.durationSeconds
      if ( Number.isFinite( duration ) && duration > 0 ) {
        return Math.min( Math.max( seconds, 0 ), duration )
      }
      return Math.max( seconds, 0 )
    },
    convertTimeHHMMSS ( val ) {
      if ( !Number.isFinite( val ) || val < 0 ) return '00:00'
      const hhmmss = new Date( val * 1000 ).toISOString().substr( 11, 8 )
      return hhmmss.indexOf( '00:' ) === 0 ? hhmmss.substr( 3 ) : hhmmss
    },
    download () {
      this.stop()
      window.open( this.file, 'download' )
    },
    goAhead15 () {
      if ( !this.audio ) return
      this.audio.currentTime = this.clampTime( this.audio.currentTime + 15 )
    },
    goBack15 () {
      if ( !this.audio ) return
      this.audio.currentTime = this.clampTime( this.audio.currentTime - 15 )
    },
    handleError () {
      // An error for a source we already detached belongs to the previous
      // session; only the currently assigned source can be blamed.
      if ( this.audio && !this.audio.getAttribute( 'src' ) ) return
      // A failed source must not leave stale duration/progress behind and the
      // player stays interactive (no exception is thrown from the handler).
      this.playAttempt++
      this.awaitingSource = false
      this.loaded = false
      this.playing = false
      this.currentSeconds = 0
      this.durationSeconds = 0
      this.buffered = 0
    },
    isInteractiveTarget ( event ) {
      const target = event.target
      // Key events dispatched at window/document have no Element target.
      if ( !target || typeof target.nodeType !== 'number' ) return false
      if ( target === this.$el ) return false
      if ( typeof target.closest !== 'function' ) return false
      // Elements that own their own keyboard behaviour (links, form fields and
      // the mute/download actions bound to space/enter) keep it; the player's
      // play/pause and skip actions still respond for the rest of the widget.
      // This also covers controls outside the player: a hovered player must
      // not hijack a key press meant for them.
      return Boolean(
        target.closest(
          'a[href], button, input, select, textarea, [contenteditable="true"], .player-volume-icon, .player-download-icon'
        )
      )
    },
    load () {
      if ( !this.audio ) return
      // Wait until the media actually has data; playing during HAVE_METADATA
      // is rejected by browsers with a NotSupportedError.
      if ( this.audio.readyState < 2 ) {
        this.updateDuration()
        return
      }
      const newSource = this.awaitingSource
      this.awaitingSource = false
      this.loaded = true
      this.updateDuration()
      this.currentSeconds = Number.isFinite( this.audio.currentTime )
        ? this.audio.currentTime
        : 0
      this.updateBuffered()
      // Decide play/pause once per source load (so a file change honours
      // autoPlay) and never override a choice the user made afterwards.
      if ( newSource ) this.playing = this.autoPlay
    },
    loadSource () {
      if ( !this.audio || !this.file ) return
      this.awaitingSource = true
      // Assigning src starts the media load algorithm; no explicit load() is
      // needed (and calling it would fail in DOM implementations like jsdom).
      this.audio.src = this.file
    },
    mute () {
      if ( this.muted ) {
        this.volume = this.previousVolume
        return this.volume
      }
      this.previousVolume = this.volume
      this.volume = 0
    },
    onBlur () {
      this.hasFocus = false
      if ( !this.$el.contains( document.activeElement ) && !this.isHovered ) {
        unregisterActive( this )
      }
    },
    onFocus () {
      this.hasFocus = true
      registerActive( this )
    },
    onFocusIn () {
      this.hasFocus = true
      registerActive( this )
    },
    onFocusOut () {
      if ( !this.$el.contains( document.activeElement ) ) this.hasFocus = false
      if ( !this.hasFocus && !this.isHovered ) unregisterActive( this )
    },
    onMouseEnter () {
      this.isHovered = true
      registerActive( this )
    },
    onMouseLeave () {
      this.isHovered = false
      if ( !this.hasFocus && !this.$el.contains( document.activeElement ) ) {
        unregisterActive( this )
      }
    },
    onWindowKeydown ( event ) {
      if ( !isActive( this ) ) return
      if ( event.altKey || event.ctrlKey || event.metaKey ) return
      if ( this.isInteractiveTarget( event ) ) return

      switch ( event.code ) {
        case 'Space':
        case 'Enter':
          event.preventDefault()
          this.togglePlay()
          break
        case 'ArrowUp':
          event.preventDefault()
          if ( this.volume < 100 ) this.volume++
          break
        case 'ArrowDown':
          event.preventDefault()
          if ( this.volume > 0 ) this.volume--
          break
        case 'ArrowLeft':
          event.preventDefault()
          this.goBack15()
          break
        case 'ArrowRight':
          event.preventDefault()
          this.goAhead15()
          break
      }
    },
    resetSession () {
      this.playAttempt++
      this.awaitingSource = false
      this.stopPlayback()
      if ( this.audio ) {
        // Dropping the source aborts any in-flight load; the next assignment
        // starts a fresh session.
        this.audio.removeAttribute( 'src' )
      }
      this.loaded = false
      this.playing = false
      this.currentSeconds = 0
      this.durationSeconds = 0
      this.buffered = 0
    },
    seek ( e ) {
      const el = e.currentTarget || e.target
      if ( !this.loaded || !this.audio || !el || typeof el.getBoundingClientRect !== 'function' ) {
        return
      }
      if ( !Number.isFinite( this.durationSeconds ) || this.durationSeconds <= 0 ) return
      const rect = el.getBoundingClientRect()
      if ( !rect.width ) return
      const seekPos = ( e.clientX - rect.left ) / rect.width
      this.audio.currentTime = this.clampTime( this.durationSeconds * seekPos )
    },
    stop () {
      this.playing = false
      if ( this.audio ) {
        this.audio.currentTime = 0
        this.audio.pause()
      }
      this.currentSeconds = 0
    },
    stopPlayback () {
      if ( !this.audio ) return
      try {
        this.audio.pause()
      } catch ( error ) {
        // The element may already be detached; nothing to stop.
      }
    },
    toPercent ( seconds ) {
      const duration = this.durationSeconds
      if ( !Number.isFinite( duration ) || duration <= 0 ) return 0
      if ( !Number.isFinite( seconds ) ) return 0
      const percent = ( seconds / duration ) * 100
      return Number.isFinite( percent )
        ? Math.min( Math.max( percent, 0 ), 100 )
        : 0
    },
    togglePlay () {
      if ( !this.audio ) return
      this.playing = !this.playing
    },
    update () {
      if ( !this.audio ) return
      this.currentSeconds = Number.isFinite( this.audio.currentTime )
        ? this.audio.currentTime
        : 0
      this.updateBuffered()
    },
    updateBuffered () {
      if ( !this.audio ) return
      const ranges = this.audio.buffered
      let lastEnd = 0
      for ( let index = 0; ranges && index < ranges.length; index++ ) {
        try {
          // `end(index)` is only valid for an existing range, and some
          // implementations throw for a stale index.
          lastEnd = Math.max( lastEnd, ranges.end( index ) )
        } catch ( error ) {
          // Ignore a range that cannot be read.
        }
      }
      // With no buffered ranges yet (or an unseekable stream) this stays 0 so
      // the progress calculation yields 0% instead of NaN.
      this.buffered = Number.isFinite( lastEnd ) && lastEnd > 0 ? lastEnd : 0
    },
    updateDuration () {
      if ( !this.audio ) return
      const duration = this.audio.duration
      this.durationSeconds = Number.isFinite( duration ) && duration > 0
        ? duration
        : 0
    }
  }
}
</script>

<style lang="scss">
$breakpoint: 768px;

:root {
  --player-background: #00123e;
  --player-font-family: "Open Sans", sans-serif;
  --player-font-size: 0.9rem;
  --player-font-size-small: 0.7rem;
  --player-font-weight: 300;
  --player-font-weight-bold: 600;
  --player-text-color: #ffffff;
  --player-icon-color: var(--player-text-color);
  --player-link-color: var(--player-text-color);
  --player-progress-color: #41b883;
  --player-buffered-color: #41b883;
  --player-seeker-color: #ffffff;
  --player-input-range-color: var(--player-text-color);
}

.vue-sound {
  position: relative;

  &:focus {
    outline: 2px solid var(--player-progress-color);
    outline-offset: 2px;
  }
}

.player-image {
  display: flex;
}

.player-image img {
  max-width: 100%;
  height: auto;
}

.player {
  background-color: var(--player-background);
  padding: 0.85rem;
  font-family: var(--player-font-family);
  font-weight: var(--player-font-weight);
  position: relative;
}

.player a,
.player a:visited,
.player a:active {
  color: var(--player-link-color);
  text-decoration: none;

  &:hover {
    text-decoration: underline;
  }
}

.player-controls {
  display: flex;
  align-items: center;
}

.player-back-15-icon,
.player-play-pause-icon,
.player-ahead-15-icon,
.player-download-icon,
.player-volume-icon {
  display: flex;
  fill: var(--player-icon-color);
}

.player-back-15-icon {
  margin-right: 1rem;
  width: 20px;
}

.player-ahead-15-icon {
  margin-left: 1rem;
  width: 20px;
}

.player-download-icon {
  display: none;
  @media all and (min-width: $breakpoint) {
    display: flex;
    margin-left: 1rem;
  }
}

.player-track {
  flex: auto;
  padding: 0 2rem;
  overflow: hidden;
  width: 100%;
}

.player-track-title {
  color: var(--player-text-color);
  font-size: var(--player-font-size);
  font-weight: var(--player-font-weight-bold);
  width: 100%;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}

.player-track-title-details,
.player-track-title-details-link {
  font-weight: var(--player-font-weight);
  color: var(--player-text-color);
  font-weight: 300;
}

.player-track-progress {
  position: absolute;
  background-color: var(--player-progress-color);
  cursor: pointer;
  min-width: 200px;
  top: 0;
  left: 0;
  right: 0;
  height: 5px;
  @media all and (min-width: $breakpoint) {
    top: -5px;
    height: 3px;
    margin-top: 0.75rem;
    position: relative;
  }
}

.player-track-progress .player-track-seeker {
  background-color: var(--player-seeker-color);
  bottom: 0;
  left: 0;
  position: absolute;
  top: 0;
  z-index: 20;
}

.player-track-progress .player-track-buffered {
  background-color: var(--player-buffered-color);
  bottom: 0;
  left: 0;
  position: absolute;
  top: 0;
  z-index: 10;
}

.player-track-progress .player-track-playhead {
  position: absolute;
  height: 22px;
  width: 22px;
  margin: -8px -16px;
  transform: scale(0, 0);
  left: 0;
  opacity: 0;
  bottom: 0;
  transition: opacity 0.2s linear, transform 0.2s;

  &::after {
    content: "";
    height: 22px;
    width: 22px;
    background-color: var(--player-buffered-color);
    border-radius: 50%;
    opacity: 1;
    display: block;
    position: absolute;
    left: calc(50% - 11px);
    top: calc(50% - 11px);
  }
}

.player-track-time {
  display: flex;
  color: var(--player-text-color);
  font-size: var(--player-font-size-small);
  font-weight: var(--player-font-weight-bold);
  @media all and (min-width: $breakpoint) {
    justify-content: flex-end;
  }
}

.player-track-time .player-track-time-current {
  opacity: 1;
  margin-right: 0.25rem;
}

.player-track-time .player-track-time-separator {
  opacity: 0.6;
}

.player-track-time .player-track-time-total {
  opacity: 0.6;
  margin-left: 0.25rem;
}

.player-volume {
  display: none;
  @media all and (min-width: $breakpoint) {
    display: flex;
    justify-content: flex-end;
  }
}

// input range base styles

input[type="range"] {
  -webkit-appearance: none; /* Hides the slider so that custom slider can be made */
  background: transparent; /* Otherwise white in Chrome */
  width: 100%; /* Chrome needs this */
  margin-right: 1.5rem;
}

input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
}

input[type="range"]:focus {
  outline: none; /* Removes the blue border. You should probably do some kind of focus styling for accessibility reasons though. */
}

input[type="range"]::-ms-track {
  width: 100%;
  cursor: pointer;

  // Hides the slider so custom styles can be added
  background: transparent;
  border-color: transparent;
  color: transparent;
}

// input range thumb

input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  height: 15px;
  width: 15px;
  border-radius: 50%;
  background: var(--player-input-range-color);
  cursor: pointer;
  margin-top: -6px; /* (thumb height/2 + track height/2) You need to specify a margin in Chrome, but in Firefox and IE it is automatic */
}

input[type="range"]::-moz-range-thumb {
  height: 15px;
  width: 15px;
  border-radius: 50%;
  background: var(--player-input-range-color);
  cursor: pointer;
}

input[type="range"]::-ms-thumb {
  height: 15px;
  width: 15px;
  border-radius: 50%;
  background: var(--player-input-range-color);
  cursor: pointer;
}

// input range track

input[type="range"]::-webkit-slider-runnable-track {
  width: 100%;
  height: 3px;
  cursor: pointer;
  background: var(--player-input-range-color);
}

input[type="range"]:focus::-webkit-slider-runnable-track {
  background: var(--player-input-range-color);
}

input[type="range"]::-moz-range-track {
  width: 100%;
  height: 3px;
  cursor: pointer;
  background: var(--player-input-range-color);
}

input[type="range"]::-ms-track {
  width: 100%;
  height: 3px;
  cursor: pointer;
  background: transparent;
  border-color: transparent;
  border-width: 16px 0;
  color: transparent;
}

input[type="range"]::-ms-fill-lower {
  background: var(--player-input-range-color);
}

input[type="range"]:focus::-ms-fill-lower {
  background: var(--player-input-range-color);
}

input[type="range"]::-ms-fill-upper {
  background: var(--player-input-range-color);
}

input[type="range"]:focus::-ms-fill-upper {
  background: var(--player-input-range-color);
}

// slide in transition

.slide-left-enter-active,
.slide-left-leave-active,
.slide-right-enter-active,
.slide-right-leave-active {
  transition-duration: var(--animation-duration);
  transition-property: height, opacity, transform;
  transition-timing-function: cubic-bezier(0.55, 0, 0.1, 1);
  overflow: hidden;
}

.slide-left-enter,
.slide-right-leave-active {
  opacity: 0;
  transform: translate(2em, 0);
}

.slide-left-leave-active,
.slide-right-enter {
  opacity: 0;
  transform: translate(-2em, 0);
}

.hide-ally-element {
  border: 0;
  clip: rect(1px 1px 1px 1px); /* IE6, IE7 */
  height: 1px;
  margin: -1px;
  overflow: hidden;
  padding: 0;
  position: absolute;
  width: 1px;
}
</style>
