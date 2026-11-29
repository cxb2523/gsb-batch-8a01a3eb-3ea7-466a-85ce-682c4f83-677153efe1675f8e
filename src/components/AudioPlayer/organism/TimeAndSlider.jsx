import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Timing, SliderBar } from "../atoms";
import { AudioLinkSelector } from "../../../Utils/Helper";
import { useSelector } from "react-redux";
import usePlayer from "../../../hooks/usePlayer";

const EMPTY_TIME = "00:00";

const formatTime = (value) => {
  if (!Number.isFinite(value) || value < 0) return EMPTY_TIME;
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${minutes < 10 ? `0${minutes}` : minutes}:${
    seconds < 10 ? `0${seconds}` : seconds
  }`;
};

const TimeAndSlider = ({ current_song, setPaused, currentAudio }) => {
  const { repeat, upcomingSongs } = useSelector((state) => state.player);
  const { PlayNext } = usePlayer();
  const [musicTotalLength, setMusicTotalLength] = useState(EMPTY_TIME);
  const [musicCurrentTime, setMusicCurrentTime] = useState(EMPTY_TIME);
  const [audioProgress, setAudioProgress] = useState(0);
  const [domLoaded, setDomLoaded] = useState(false);
  // Tracks which media the progress/paused state belongs to, so a late event
  // from the outgoing <audio> can never update the new track's UI.
  const activeTrack = useRef(null);

  // Only the current track may provide the audio source. A missing track means
  // an empty player, never the previous song's audio.
  const audioSrc = current_song ? AudioLinkSelector(current_song) : null;
  // Identity of the media currently loaded: a new song, or the same song from
  // another source, must tear the previous media down instead of reusing it.
  const trackKey = current_song ? `${current_song.id}::${audioSrc}` : "empty";

  // Assign during render so an event fired by the outgoing <audio> while it is
  // being torn down is already recognised as stale.
  activeTrack.current = trackKey;

  useEffect(() => {
    setDomLoaded(true);
  }, []);

  // Whenever the effective source changes (new track, or same track from a
  // different source) the previous progress must not carry over and the
  // paused state must not be inherited from the outgoing track. The <audio>
  // element is keyed by the same value as well, so the outgoing media is torn
  // down instead of continuing to run under the new track's UI.
  useEffect(() => {
    setAudioProgress(0);
    setMusicCurrentTime(EMPTY_TIME);
    setMusicTotalLength(EMPTY_TIME);
    setPaused(true);
  }, [trackKey, setPaused]);

  const handleAudioUpdate = () => {
    if (!currentAudio.current) return console.log("No audio");
    // An event from a media element that no longer represents the current
    // track must not touch the progress bar or the paused state.
    if (activeTrack.current !== trackKey) return;

    const { duration, currentTime, paused } = currentAudio.current;
    const safeDuration = Number.isFinite(duration) ? duration : 0;

    if (safeDuration > 0 && currentTime >= safeDuration) {
      if (repeat) {
        currentAudio.current.play()?.catch?.(() => setPaused(true));
      } else if (upcomingSongs.length > 0) {
        PlayNext();
      } else {
        setPaused(true);
      }
    }

    setPaused(paused);

    setMusicTotalLength(formatTime(safeDuration));
    setMusicCurrentTime(formatTime(currentTime));

    const progress = Math.max(
      0,
      Math.min(100, parseInt((currentTime / safeDuration) * 100) || 0)
    );
    setAudioProgress(progress);
  };

  const handleMusicProgressBar = (e) => {
    if (!currentAudio.current) return console.log("No audio");
    if (!Number.isFinite(currentAudio.current.duration)) return;
    setAudioProgress(e.target.value);
    currentAudio.current.currentTime =
      (e.target.value * currentAudio.current.duration) / 100;
  };

  return (
    <div className="w-full">
      <audio
        key={trackKey}
        src={audioSrc || undefined}
        ref={currentAudio}
        onTimeUpdate={handleAudioUpdate}
        onLoadedMetadata={handleAudioUpdate}
        onLoadedData={() => {
          // A freshly loaded track starts from zero and plays; anything else
          // would leak the previous track's position or pause state. A load
          // event from the outgoing media is ignored.
          if (!currentAudio.current) return;
          if (activeTrack.current !== trackKey) return;
          currentAudio.current.currentTime = 0;
          setMusicCurrentTime(EMPTY_TIME);
          setAudioProgress(0);
          setPaused(false);
          currentAudio.current.play()?.catch?.(() => setPaused(true));
        }}
        onPause={() => {
          if (activeTrack.current !== trackKey) return;
          setPaused(true);
        }}
        id="myAudio"
      ></audio>

      <Timing
        musicCurrentTime={musicCurrentTime}
        musicTotalLength={musicTotalLength}
      />

      <SliderBar
        value={audioProgress}
        onchange={handleMusicProgressBar}
        disabled={!audioSrc}
      />

      {domLoaded &&
        createPortal(
          <div>
            <SliderBar
              value={audioProgress}
              position="absolute"
              onchange={handleMusicProgressBar}
              disabled={!audioSrc}
            />
          </div>,
          document.getElementById("bottom-audio-player")
        )}
    </div>
  );
};

export default TimeAndSlider;
