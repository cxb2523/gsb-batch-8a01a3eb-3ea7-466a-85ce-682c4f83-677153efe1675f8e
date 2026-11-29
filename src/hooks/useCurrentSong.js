import { useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { useLiveQuery } from "dexie-react-hooks";
import musicApi from "../Api/Api";
import { db } from "../App";
import { createCurrentSongController } from "../player/currentSongController";

const emptyState = () => ({ song: null, source: null, pending: false });

const currentOnline = () =>
  typeof navigator === "undefined" ? true : Boolean(navigator.onLine);

let browserOnline = currentOnline();

// A single controller is shared by every player surface so the offline and
// online sources can never race against each other through separate states.
let sharedController = null;
let consumers = 0;

const acquireController = () => {
  if (!sharedController) {
    sharedController = createCurrentSongController({
      fetchOnlineSong: (songId) => musicApi.SingleSong(songId),
    });
    sharedController.setOnline(browserOnline);
  }
  consumers += 1;
  return sharedController;
};

const releaseController = (controller) => {
  consumers = Math.max(0, consumers - 1);
  if (consumers === 0 && controller === sharedController) {
    // Leaving the player releases the audio/cover addresses of the last track.
    controller.dispose();
    sharedController = null;
  }
};

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    browserOnline = true;
    sharedController?.setOnline(true);
  });
  window.addEventListener("offline", () => {
    browserOnline = false;
    sharedController?.setOnline(false);
  });
}

/**
 * Returns `{ song, source, pending }` for the track that should be playing.
 * The returned `song` is either the API payload (online) or the IndexedDB row
 * with `url`/`image` pointing at freshly created object URLs (offline).
 */
const useCurrentSong = () => {
  const playingSongId = useSelector((state) => state.player.playingSongId);
  const offlineSongs = useLiveQuery(() => db.songs.toArray(), []);
  const controllerRef = useRef(null);
  const latest = useRef({ songId: playingSongId, songs: offlineSongs });
  latest.current = { songId: playingSongId, songs: offlineSongs };
  const [state, setState] = useState(() =>
    sharedController ? sharedController.getState() : emptyState()
  );

  useEffect(() => {
    const instance = acquireController();
    controllerRef.current = instance;
    const unsubscribe = instance.subscribe(setState);
    setState(instance.getState());

    // Pick up whatever happened while nobody was subscribed.
    const { songId, songs } = latest.current;
    instance.sync({ songId, online: currentOnline() });
    instance.setOfflineSongs(songs);

    return () => {
      unsubscribe();
      controllerRef.current = null;
      releaseController(instance);
    };
  }, []);

  useEffect(() => {
    // `navigator.onLine` is read on every change as well: tests (and some
    // browsers) flip it without necessarily dispatching the window event.
    const instance = controllerRef.current;
    if (!instance) return;
    instance.sync({ songId: playingSongId, online: currentOnline() });
    instance.setOfflineSongs(offlineSongs);
  }, [playingSongId, offlineSongs]);

  return state;
};

export default useCurrentSong;
