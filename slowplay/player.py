import gettext
_ = gettext.gettext

# GStreamer is optional at import time: the player logic (time conversions,
# loop handling, atomic tempo changes) can be exercised with an injected fake
# backend on machines without GStreamer or without a sound card.
try:
    import gi
    gi.require_version('Gst', '1.0')
    from gi.repository import Gst # type: ignore
    Gst.init(None)
    GST_AVAILABLE = True
except (ImportError, ValueError):  # pragma: no cover - depends on the host
    Gst = None
    GST_AVAILABLE = False

try:
    from .tempo_change import (apply_tempo_change, pipeline_to_song,
                               song_to_pipeline, MIN_LOOP_GAP_PIPELINE)
except ImportError:  # script / flat import
    from tempo_change import (apply_tempo_change, pipeline_to_song,
                              song_to_pipeline, MIN_LOOP_GAP_PIPELINE)

if GST_AVAILABLE:
    TIME_FORMAT = Gst.Format(Gst.Format.TIME)
    PERCENT_FORMAT = Gst.Format(Gst.Format.PERCENT)
else:
    TIME_FORMAT = None
    PERCENT_FORMAT = None

NANOSEC = 1000000000

GST_DEFAULT_SINK = "autoaudiosink"

WAV_ENCODER = "wavenc"
MP3_ENCODER = "lamemp3enc"


class GstBackend():
    """Concrete GStreamer playback backend.

    ``slowPlayer`` only talks to this small interface, so tests (or alternative
    outputs) can supply their own object with the same methods.
    """

    def __init__(self, customsink=None):
        if not GST_AVAILABLE:
            raise RuntimeError(_("GStreamer is not available on this system."))

        # Creates a pipeline
        self.pipeline = Gst.Pipeline.new()

        # Use the Playbin3 element
        self.audiosrc = Gst.ElementFactory.make("playbin3", "player")
        self.pipeline.add(self.audiosrc)
        self.bin = Gst.Bin()

        self.tempopitch = Gst.ElementFactory.make("pitch")
        self.converter = Gst.ElementFactory.make("audioconvert")
        self.pipevolume = Gst.ElementFactory.make("volume")

        if self.tempopitch is None:
            raise SystemExit(_("You need to install the Gstreamer soundtouch elements for this program to work."))

        # Use a custom sink if specified on the command line
        if(customsink is not None):
            self.sink = Gst.ElementFactory.make(customsink)
            if(self.sink is None):
                print(_("Error: impossible to instantiate sink: '{}'. Reverting to default sink").format(customsink))
                self.sink = Gst.ElementFactory.make(GST_DEFAULT_SINK)
        else:
            self.sink = Gst.ElementFactory.make(GST_DEFAULT_SINK)

        self.bin.add(self.tempopitch)
        self.bin.add(self.converter)
        self.bin.add(self.pipevolume)
        self.bin.add(self.sink)

        self.converter.link(self.tempopitch)
        self.tempopitch.link(self.pipevolume)
        self.pipevolume.link(self.sink)

        sink_pad = Gst.GhostPad.new("sink", self.converter.get_static_pad("sink"))
        self.bin.add_pad(sink_pad)

        self.audiosrc.set_property("audio-sink", self.bin)

        self.bus = self.pipeline.get_bus()

    # --- queries ---------------------------------------------------------
    def query_position(self):
        retval, position = self.pipeline.query_position(TIME_FORMAT)
        if(retval):
            return(position)
        return(None)

    def query_duration(self):
        retval, duration = self.pipeline.query_duration(TIME_FORMAT)
        if(retval):
            return(duration)
        return(None)

    def query_percentage(self):
        retval, percent = self.audiosrc.query_position(PERCENT_FORMAT)
        if(retval):
            return(percent)
        return(None)

    def get_state(self):
        return(self.pipeline.get_state(Gst.CLOCK_TIME_NONE))

    # --- playback --------------------------------------------------------
    def seek(self, newPos):
        return(bool(self.pipeline.seek_simple(TIME_FORMAT, Gst.SeekFlags.FLUSH, newPos)))

    def set_tempo(self, tempo):
        self.tempopitch.set_property("tempo", tempo)

    def get_tempo(self):
        return(self.tempopitch.get_property("tempo"))

    def set_pitch(self, pitch):
        self.tempopitch.set_property("pitch", pitch)

    def get_pitch(self):
        return(self.tempopitch.get_property("pitch"))

    def set_volume(self, volume):
        self.pipevolume.set_property("volume", volume)

    def load(self, uri):
        self.pipeline.set_state(Gst.State.NULL)
        self.audiosrc.set_property("uri", uri)

    def play(self):
        self.pipeline.set_state(Gst.State.PLAYING)

    def pause(self):
        self.pipeline.set_state(Gst.State.PAUSED)

    def stop(self):
        self.pipeline.set_state(Gst.State.NULL)

    def pop_message(self, timeout_ms):
        return(self.bus.timed_pop_filtered(timeout_ms * Gst.MSECOND,
            Gst.MessageType.STATE_CHANGED | Gst.MessageType.ERROR |
            Gst.MessageType.TAG | Gst.MessageType.EOS))


class slowPlayer():
    def __init__(self, customsink = None, backend = None):
        # A backend implements the GStreamer-facing operations.  When omitted
        # the real GStreamer backend is created; tests can inject a fake one to
        # run without a sound card.
        if(backend is None):
            backend = GstBackend(customsink)
        self._backend = backend

        self.media = ""
        self.canPlay = False
        self.isPlaying = False
        self.songPosition = 0
        self.tempo = 1.0
        self.semitones = 0
        self.cents = 0
        self.volume = 0
        self.updateInterval = 0
        # Negative sentinels mean "loop point not set" (see resetValues()).
        self.startPoint = -2
        self.endPoint = -1
        self.loopEnabled = False

        self.title = ""
        self.artist = ""

    def handle_message(self):
        if not hasattr(self._backend, "pop_message"):
            return

        message = self._backend.pop_message(self.updateInterval)
        if(message):
            t = message.type
            if t == Gst.MessageType.EOS:
                self.Pause()
                self.Rewind()
            elif t == Gst.MessageType.TAG:
                if(self.artist == "" and self.title == ""):
                    tags = message.parse_tag()

                    ret = tags.get_string("artist")
                    if(ret[0]):
                        self.artist = ret[1]

                    ret = tags.get_string("title")
                    if(ret[0]):
                        self.title = ret[1]
            elif t ==  Gst.MessageType.STATE_CHANGED:
                oldState, newState, _ = message.parse_state_changed()
                if(newState == Gst.State.READY):
                    self.ReadyToPlay()
            elif t == Gst.MessageType.ERROR:
                self._backend.stop()
                err, debug = message.parse_error()
                print("Error: %s" % err, debug)

    def update_position(self):
        return(self.query_duration(), self.query_position())

    def seek_relative(self, newPos):
        duration, position = self.update_position()
        if(position is None):
            return
        newPos = position + self.pipeline_time(newPos)

        if(newPos < 0):
            newPos = 0

        if(newPos >= 0 and (duration is None or newPos < duration)):
            self.seek_absolute(newPos)

    def seek_absolute(self, newPos):
        if(self._backend.seek(newPos)):
            self.handle_message()

    def query_position(self):
        return(self._backend.query_position())

    def query_duration(self):
        return(self._backend.query_duration())

    def query_percentage(self):
        return(self._backend.query_percentage())

    def getState(self):
        return(self._backend.get_state())

    def get_speed(self):
        return(self.tempo)

    def set_speed(self, speed):
        # Keeps the logical tempo and the audio backend in sync in one call.
        # The UI must go through change_tempo() instead of calling this
        # directly, so the time conversions happen under the right tempos.
        self.tempo = speed
        self._backend.set_tempo(speed)

    def set_pitch(self, pitch):
        self._backend.set_pitch((2 ** (pitch / 12.0)))

    def set_volume(self, volume):
        self._backend.set_volume(volume)

    # Convert from song position to pipeline time
    def pipeline_time(self, t):
        return(song_to_pipeline(t, self.get_speed()))

    # Convert from pipeline time to song position
    def song_time(self, t):
        return(pipeline_to_song(t, self.get_speed()))

    def change_tempo(self, new_tempo, min_loop_gap_pipeline = None):
        """Single entry point for speed changes.

        Reads the current position / loop points in pipeline time, converts
        them to song time with the *old* tempo, converts back with the *new*
        tempo, then writes tempo and both loop points before issuing exactly
        one seek.  Returns a ``TempoChangeResult``.
        """
        return(apply_tempo_change(self, new_tempo,
                                  min_loop_gap_pipeline = min_loop_gap_pipeline))

    def loop_jump_target(self, position = None):
        """Pipeline position the next loop jump must target, or ``None``.

        Returns ``startPoint`` when ``position`` (queried when omitted) lies
        outside the [startPoint, endPoint) interval.  ``startPoint`` is always
        expressed in the current tempo's pipeline time, so the jump after a
        speed change lands on the converted start point.
        """
        if(position is None):
            position = self.query_position()

        if(position is None):
            return(None)

        if(position < self.startPoint or position >= self.endPoint):
            return(self.startPoint)

        return(None)

    def MediaLoad(self, mediafile):
        self._backend.stop()
        self.title = ""
        self.artist = ""

        if(str(mediafile).startswith('/')):
            mediafile = "file://" + mediafile
        self._backend.load(mediafile)

    def ReadyToPlay(self):
        self.canPlay = True
        return

    def fileSave(self, src, dest, callback = None):
        #print(f"Src: {src} - Dest: {dest}")

        if(not GST_AVAILABLE):
            raise RuntimeError(_("GStreamer is not available on this system."))

        if(str(dest).endswith("wav")):
            encoder = WAV_ENCODER
        else:
            encoder = MP3_ENCODER

        save_pipeline = Gst.Pipeline.new()

        save_audiosrc = Gst.ElementFactory.make("playbin3")
        save_pipeline.add(save_audiosrc)

        save_bin = Gst.Bin()

        save_tempopitch = Gst.ElementFactory.make("pitch")
        save_audioconvert = Gst.ElementFactory.make("audioconvert")
        save_audioresample = Gst.ElementFactory.make("audioresample")
        save_encoder = Gst.ElementFactory.make(encoder)
        save_mux = Gst.ElementFactory.make("id3v2mux")
        save_sink = Gst.ElementFactory.make("filesink")

        save_bin.add(save_tempopitch)
        save_bin.add(save_audioconvert)
        save_bin.add(save_audioresample)
        save_bin.add(save_encoder)
        save_bin.add(save_mux)
        save_bin.add(save_sink)

        save_tempopitch.link(save_audioconvert)
        save_audioconvert.link(save_audioresample)
        save_audioresample.link(save_encoder)
        save_encoder.link(save_mux)
        save_mux.link(save_sink)

        save_sink_pad = Gst.GhostPad.new("sink", save_tempopitch.get_static_pad("sink"))
        save_bin.add_pad(save_sink_pad)
        save_audiosrc.set_property("audio-sink", save_bin)

        save_bus = save_pipeline.get_bus()

        save_audiosrc.set_property("uri", src)
        save_tempopitch.set_property("tempo", self.get_speed())
        save_tempopitch.set_property("pitch", self._backend.get_pitch())
        save_sink.set_property("location", dest)

        # Sets the encoder to constant bitrate
        if(encoder == MP3_ENCODER):
            save_encoder.set_property("target", "bitrate")
            save_encoder.set_property("bitrate", 192)
            save_encoder.set_property("cbr", "true")

        save_pipeline.set_state(Gst.State.PLAYING)

        while True:
            if(callback):
                qp = save_pipeline.query_position(PERCENT_FORMAT)
                if(qp[0] and qp[1] >= 0):
                    curperc = qp[1] / 1000000
                    if(callback(curperc) == False):
                        save_pipeline.set_state(Gst.State.PAUSED)
                        save_pipeline.set_state(Gst.State.NULL)
                        break

            message = save_bus.timed_pop_filtered(self.updateInterval * Gst.MSECOND,
                        Gst.MessageType.STATE_CHANGED | Gst.MessageType.ERROR |
                        Gst.MessageType.EOS)

            if(message):
                t = message.type
                if t == Gst.MessageType.EOS:
                    save_pipeline.set_state(Gst.State.NULL)
                    break
                elif t ==  Gst.MessageType.STATE_CHANGED:
                    oldState, newState, _ = message.parse_state_changed()
                elif t == Gst.MessageType.ERROR:
                    self._backend.stop()
                    err, debug = message.parse_error()
                    print("Error: %s" % err, debug)
                    break

        save_pipeline = None

    def Rewind(self):
        if(self.loopEnabled):
            self.seek_absolute(self.startPoint)
        else:
            self.seek_absolute(0)

    def Play(self):
        self._backend.play()
        self.isPlaying = True

    def Pause(self):
        self._backend.pause()
        self.isPlaying = False
